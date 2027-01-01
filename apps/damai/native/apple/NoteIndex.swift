#if os(iOS) || NATIVE_NOTES_TEST
import Foundation

// Byte equality is important for UTF-16 ranges. Avoid walking a shared
// immutable buffer after a snapshot copy, including large documents.
func noteBytesEqual(_ a: String, _ b: String) -> Bool {
    let equal = a.utf8.withContiguousStorageIfAvailable { lhs in
        b.utf8.withContiguousStorageIfAvailable { rhs in
            lhs.count == rhs.count && (lhs.baseAddress == rhs.baseAddress || lhs.elementsEqual(rhs))
        }
    }
    if let equal, let result = equal { return result }
    return a.utf8.elementsEqual(b.utf8)
}

/// An immutable projection of the active vault. There is no filesystem or
/// network fallback for missing, ambiguous or out-of-vault link destinations.
struct NoteIndex: Sendable {
    private struct Item: Sendable {
        let name, key: String
        let folder: Bool
    }
    private struct Reference: Sendable {
        let name, id: String
    }
    private var children: [String: [Item]] = [:]
    private var paths: [String: [Reference]] = [:]
    private var names: [String: [Reference]] = [:]
    private var aliases: [String: Set<String>] = [:]
    private var titles: [String: String] = [:]
    private var locations: [String: String] = [:]
    private(set) var content: [String: NoteFacts] = [:]
    private var incoming: [String: [String]] = [:]

    private var navigationOnly = false

    static func navigation(entries: [NativeNote]) -> NoteIndex {
        NoteIndex(entries: entries, navigationOnly: true)
    }

    // changed may only be supplied for text edits and must cover all
    // unpublished changes since previous, including any cancelled tasks.
    static func build(snapshot: [String: NativeNote], previous: NoteIndex?, changed: [NativeNote]?) async -> NoteIndex {
        let task = Task.detached(priority: .utility) {
            if let changed, let previous, !previous.navigationOnly,
               let next = previous.updating(changed, partial: true) { return next }
            return NoteIndex(entries: Array(snapshot.values), previous: previous)
        }
        return await withTaskCancellationHandler {
            await task.value
        } onCancel: {
            task.cancel()
        }
    }

    static func build(entries: [NativeNote], previous: NoteIndex? = nil, changed: [NativeNote]? = nil) async -> NoteIndex {
        let task = Task.detached(priority: .utility) {
            NoteIndex(entries: entries, previous: previous, changed: changed)
        }
        return await withTaskCancellationHandler {
            await task.value
        } onCancel: {
            task.cancel()
        }
    }

    init(entries: [NativeNote], previous: NoteIndex? = nil, warm: [String: NoteFacts] = [:],
         changed: [NativeNote]? = nil, navigationOnly: Bool = false) {
        self.navigationOnly = navigationOnly
        if let previous, !previous.navigationOnly, let next = previous.updating(changed ?? entries, partial: changed != nil) {
            self = next
            return
        }
        let active = entries.filter { !$0.deleted }.sorted {
            $0.path == $1.path ? $0.id < $1.id : $0.path < $1.path
        }
        var folders = Set<String>()
        for note in active {
            if Task.isCancelled { return }
            let name = (note.path as NSString).lastPathComponent
            let title = note.title
            paths[note.path.lowercased(), default: []].append(.init(name: note.path, id: note.id))
            names[name.lowercased(), default: []].append(.init(name: name, id: note.id))
            titles[note.id] = title
            locations[note.id] = note.path
            var directory = note.folder
            children[directory, default: []].append(Item(name: title, key: note.id, folder: false))
            while !directory.isEmpty, folders.insert(directory).inserted {
                let part = directory as NSString
                let parent = part.deletingLastPathComponent
                children[parent, default: []].append(Item(name: part.lastPathComponent, key: directory, folder: true))
                directory = parent
            }
            guard !navigationOnly, note.asset == nil else { continue }
            // Keep the string's shared storage; UTF-16 ranges require byte
            // identity, not canonically equivalent Swift strings.
            let facts: NoteFacts
            if let prior = warm[note.id] ?? previous?.content[note.id], noteBytesEqual(prior.source, note.text) {
                facts = prior
            } else { facts = NoteFacts(note.text) }
            content[note.id] = facts
            for alias in facts.aliases { aliases[alias.lowercased(), default: []].insert(note.id) }
        }
        for key in children.keys {
            children[key]?.sort {
                if $0.folder != $1.folder { return $0.folder }
                let comparison = $0.name.localizedStandardCompare($1.name)
                return comparison == .orderedSame ? $0.key < $1.key : comparison == .orderedAscending
            }
        }
        if navigationOnly { return }
        // A backlink goes to a note. Repeated mentions in that note share
        // one destination row, while the outgoing list follows source order.
        for note in active {
            if Task.isCancelled { return }
            var seen = Set<String>()
            for link in content[note.id]?.links ?? [] {
                if let id = resolve(link.target, from: note, syntax: link.syntax), seen.insert(id).inserted {
                    incoming[id, default: []].append(note.id)
                }
            }
        }
    }

    // A snapshot can include several edits if an intervening build was
    // cancelled. Diff against the last published snapshot. A changed name,
    // path or alias can redirect a previously unrelated link, so rebuild the
    // bindings in that case, still reusing unchanged parse results.
    private func updating(_ entries: [NativeNote], partial: Bool) -> NoteIndex? {
        var next = self
        var active = 0
        for note in entries {
            if Task.isCancelled { return self }
            if note.deleted {
                if partial { return nil }
                continue
            }
            active += 1
            guard let path = locations[note.id], path.utf8.elementsEqual(note.path.utf8) else { return nil }
            guard let prior = content[note.id] else {
                if note.asset == nil { return nil }
                continue
            }
            guard note.asset == nil else { return nil }
            if noteBytesEqual(prior.source, note.text) { continue }
            let facts = NoteFacts(note.text)
            guard facts.aliases == prior.aliases else { return nil }
            next.content[note.id] = facts
            guard facts.links != prior.links else { continue }
            func destinations(_ links: [NoteFacts.Link]) -> Set<String> {
                Set(links.compactMap { resolve($0.target, from: note, syntax: $0.syntax) })
            }
            let old = destinations(prior.links)
            let new = destinations(facts.links)
            for id in old.subtracting(new) {
                next.incoming[id]?.removeAll { $0 == note.id }
                if next.incoming[id]?.isEmpty == true { next.incoming[id] = nil }
            }
            for id in new.subtracting(old) {
                var sources = next.incoming[id] ?? []
                let i = sources.firstIndex {
                    let other = locations[$0] ?? ""
                    return path == other ? note.id < $0 : path < other
                }
                sources.insert(note.id, at: i ?? sources.endIndex)
                next.incoming[id] = sources
            }
        }
        return partial || active == locations.count ? next : nil
    }

    /// Mirrors search/graph.ts. Bare wiki paths start at the vault, Markdown
    /// starts beside the source. Explicit relative paths never fall back.
    func resolve(_ target: String, from note: NativeNote, syntax: String = "wiki") -> String? {
        guard titles[note.id] != nil else { return nil }
        let raw = syntax == "wiki" ? String(target.prefix { $0 != "|" }) : target
        let path = raw.prefix { $0 != "#" }.trimmingCharacters(in: .whitespacesAndNewlines)
        if path.isEmpty { return raw.contains("#") ? note.id : nil }
        let name = (path.removingPercentEncoding ?? path).replacingOccurrences(of: "\\", with: "/")
        guard !name.hasPrefix("/"), !name.contains("\0"), !NoteFacts.external(name) else { return nil }
        func join(_ base: String) -> String? {
            var parts = base.split(separator: "/")
            for part in name.split(separator: "/") {
                if part == "." { continue }
                if part == ".." {
                    guard parts.popLast() != nil else { return nil }
                } else { parts.append(part) }
            }
            return parts.joined(separator: "/")
        }
        func unique(_ refs: [Reference], _ original: String) -> String? {
            if refs.count == 1 { return refs[0].id }
            let exact = refs.filter { $0.name == original }
            return exact.count == 1 ? exact[0].id : nil
        }
        guard let relative = join(note.folder) else { return nil }
        var choices = [relative]
        if !name.hasPrefix("./"), !name.hasPrefix("../"), let root = join(""), root != relative {
            choices = syntax == "markdown" ? [relative, root] : [root, relative]
        }
        let endings = name.isNotePath ? [""] : ["", ".md", ".markdown"]
        for choice in choices {
            for ending in endings {
                let candidate = choice + ending
                if let refs = paths[candidate.lowercased()] { return unique(refs, candidate) }
            }
        }
        guard !name.contains("/") else { return nil }
        for ending in endings {
            let candidate = name + ending
            if let refs = names[candidate.lowercased()] { return unique(refs, candidate) }
        }
        guard syntax == "wiki", let ids = aliases[name.lowercased()], ids.count == 1 else { return nil }
        return ids.first
    }

    func outgoingID(_ row: Int, from note: NativeNote) -> String? {
        guard let links = content[note.id]?.links, links.indices.contains(row) else { return nil }
        return resolve(links[row].target, from: note, syntax: links[row].syntax)
    }

    func rows(expanded: Set<String>) -> [(LibraryList.Row, String)] {
        var result = [(LibraryList.Row, String)]()
        func append(_ path: String, _ depth: Int) {
            for child in children[path] ?? [] {
                let open = child.folder ? expanded.contains(child.key) : nil
                result.append((.init(name: child.name, depth: depth, expanded: open), child.key))
                if open == true { append(child.key, depth + 1) }
            }
        }
        append("", 0)
        return result
    }

    func details(_ note: NativeNote) -> (DetailsPanel.Model, [NSRange], [String], [String]) {
        let facts = content[note.id]
        let headings = facts?.headings ?? []
        let backlinks = incoming[note.id] ?? []
        let links = facts?.links ?? []
        let modified = Date(timeIntervalSince1970: Double(note.updatedAt) / 1000)
        var properties: [DetailsPanel.Model.Property] = [
            .init(label: "Path", value: note.path),
            .init(label: "Modified", value: modified.formatted(date: .abbreviated, time: .shortened)),
        ]
        if let asset = note.asset {
            properties.append(.init(label: "Size", value: ByteCountFormatter.string(fromByteCount: Int64(asset.size), countStyle: .file)))
        } else if let facts {
            properties.append(.init(label: "Words", value: facts.words.formatted()))
            if !facts.tags.isEmpty { properties.append(.init(label: "Tags", value: facts.tags.joined(separator: ", "))) }
            if !facts.aliases.isEmpty { properties.append(.init(label: "Aliases", value: facts.aliases.joined(separator: ", "))) }
        }
        let model = DetailsPanel.Model(
            headings: headings.map { .init(title: $0.title, level: $0.level) },
            backlinks: backlinks.map { titles[$0] ?? $0 },
            outgoing: links.enumerated().map { index, link in
                .init(title: link.label, muted: outgoingID(index, from: note) == nil)
            },
            properties: properties, history: note.asset == nil)
        return (model, headings.map(\.range), backlinks, links.map(\.target))
    }
}

/// Index only the metadata used by the drawer. Keep UTF-16 offsets against
/// the original source, including CRLF and any non-BMP characters.
struct NoteFacts: Sendable {
    struct Heading: Sendable, Codable {
        let title: String
        let level: Int
        let range: NSRange
    }
    struct Link: Sendable, Codable, Equatable {
        let target, label, syntax: String
    }
    var headings: [Heading] = []
    var links: [Link] = []
    var aliases: [String] = []
    var tags: [String] = []
    var words = 0
    let source: String

    private static let scheme = try! NSRegularExpression(pattern: #"^[a-zA-Z][a-zA-Z\d+.-]*:|^//"#)
    static func external(_ target: String) -> Bool {
        scheme.firstMatch(in: target, range: NSRange(location: 0, length: target.utf16.count)) != nil
    }

    private static let header = try! NSRegularExpression(
        pattern: #"(?ms)\A\uFEFF?---[ \t]*\r?\n(.*?)^(?:---|\.\.\.)[ \t]*(?:\r?\n|\z)"#)
    private static let items = try! NSRegularExpression(pattern: #""[^"]*"|'[^']*'|[^,'"]+"#)
    private static let inline = try! NSRegularExpression(pattern: #"""
        (?x)
          \\.
        | \x60+[^\x60]*+\x60+
        | <!--.*?-->
        | !?\[\[([^\[\]\r\n]+)\]\]
        | !?\[([^\[\]\r\n]*)\]\(\s*(<[^>\r\n]+>|(?:\\.|[^\\\s()]|\([^()\s]*\))+)
          (?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)
        | (?<![\p{L}\p{M}\p{N}_\x23\\/])\x23([\p{L}\p{M}\p{N}_/-]+)
        """#)

    init(_ text: String) {
        self.source = text
        var space = true
        for scalar in text.unicodeScalars {
            let next = scalar.properties.isWhitespace
            if !next && space { words += 1 }
            space = next
        }
        guard text.contains("#") || text.contains("[") || text.contains("---") || text.contains("===") else { return }
        let source = text as NSString
        var start = 0
        if let match = Self.header.firstMatch(in: text, range: NSRange(location: 0, length: source.length)) {
            frontmatter(source.substring(with: match.range(at: 1)))
            start = NSMaxRange(match.range)
        }
        var fence: (Character, Int)?
        var previous: (String, NSRange)?
        var comment = false
        while start < source.length {
            if Task.isCancelled { return }
            var end = 0, tail = 0
            source.getLineStart(nil, end: &end, contentsEnd: &tail, for: NSRange(location: start, length: 0))
            let span = NSRange(location: start, length: tail - start)
            start = end
            let raw = source.substring(with: span)
            let line = raw.trimmingCharacters(in: .whitespaces)
            guard let first = line.first else { previous = nil; continue }
            let indented = raw.hasPrefix("    ") || raw.hasPrefix("\t")
            if let (mark, count) = fence {
                if !indented, first == mark, line.count >= count, line.allSatisfy({ $0 == mark }) { fence = nil }
                continue
            }
            if indented { previous = nil; continue }
            if comment || line.hasPrefix("<!--") {
                comment = !line.contains("-->")
                previous = nil
                continue
            }
            if first == "~" || first == "\u{60}" {
                let length = line.prefix { $0 == first }.count
                if length >= 3 { fence = (first, length); previous = nil; continue }
            }
            if (first == "=" || first == "-"), let (title, range) = previous, line.allSatisfy({ $0 == first }) {
                headings.append(.init(title: title, level: first == "=" ? 1 : 2, range: NSUnionRange(range, span)))
                previous = nil
                continue
            }
            previous = (line, span)
            if first == "#" {
                let level = line.prefix { $0 == "#" }.count
                let rest = line.dropFirst(level)
                if level <= 6, rest.first?.isWhitespace == true {
                    let title = rest.replacingOccurrences(of: #"\s+#+$"#, with: "", options: .regularExpression)
                        .trimmingCharacters(in: .whitespaces)
                    if !title.isEmpty { headings.append(.init(title: title, level: level, range: span)) }
                    previous = nil
                }
            }
            if line.contains("[") || line.contains("#") { parseInline(line) }
        }
        var seen = Set<String>()
        tags = tags.filter { seen.insert($0).inserted }
        seen.removeAll()
        aliases = aliases.filter { seen.insert($0).inserted }
    }

    private mutating func frontmatter(_ header: String) {
        var field = ""
        for raw in header.split(whereSeparator: \.isNewline) {
            var line = raw.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("- ") {
                line = String(line.dropFirst(2))
            } else {
                field = ""
                guard let colon = line.firstIndex(of: ":") else { continue }
                field = line[..<colon].lowercased()
                line = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
            }
            guard ["tag", "tags", "alias", "aliases"].contains(field) else { continue }
            var items = [line]
            if line.hasPrefix("["), line.hasSuffix("]") {
                let list = String(line.dropFirst().dropLast())
                items = Self.items.matches(in: list, range: NSRange(location: 0, length: list.utf16.count)).map {
                    (list as NSString).substring(with: $0.range)
                }
            }
            for item in items {
                var value = item.trimmingCharacters(in: .whitespaces)
                if value.count >= 2, value.first == value.last, value.first == "'" || value.first == "\"" {
                    value = String(value.dropFirst().dropLast())
                }
                if field.hasPrefix("tag"), value.hasPrefix("#") { value.removeFirst() }
                if value.isEmpty { continue }
                if field.hasPrefix("tag") { tags.append(value) } else { aliases.append(value) }
            }
        }
    }

    private mutating func parseInline(_ line: String) {
        let raw = line as NSString
        for m in Self.inline.matches(in: line, range: NSRange(location: 0, length: raw.length)) {
            var target: String
            var label = ""
            let wiki = m.range(at: 1).location != NSNotFound
            if wiki {
                let parts = raw.substring(with: m.range(at: 1)).split(separator: "|", maxSplits: 1, omittingEmptySubsequences: false)
                target = parts[0].trimmingCharacters(in: .whitespaces)
                if parts.count == 2 {
                    if target.hasSuffix("\\") { target.removeLast() }
                    label = parts[1].trimmingCharacters(in: .whitespaces)
                }
            } else if m.range(at: 3).location != NSNotFound {
                label = raw.substring(with: m.range(at: 2))
                target = raw.substring(with: m.range(at: 3))
                if target.hasPrefix("<") { target = String(target.dropFirst().dropLast()) }
                target = target.replacingOccurrences(of: #"\\([\\()\[\]<>#])"#, with: "$1", options: .regularExpression)
            } else {
                if m.range(at: 4).location != NSNotFound {
                    let tag = raw.substring(with: m.range(at: 4))
                    if tag.contains(where: { $0.isLetter || $0 == "_" || $0 == "-" }) { tags.append(tag) }
                }
                continue
            }
            guard !target.isEmpty, !Self.external(target.removingPercentEncoding ?? target) else { continue }
            if label.isEmpty {
                let path = String(target.prefix { $0 != "#" })
                label = path.isEmpty ? String(target.dropFirst()) : (path as NSString).lastPathComponent.removingNoteSuffix
                label = label.removingPercentEncoding ?? label
            }
            links.append(Link(target: target, label: label.isEmpty ? target : label, syntax: wiki ? "wiki" : "markdown"))
        }
    }
}
#endif

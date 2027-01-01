import Foundation

/// One row of an explicit Markdown blockquote. Keep the block kind on each
/// paragraph so a caret move never needs a scan back to the title.
struct NoteCallout: Hashable {
    private static let header = try! NSRegularExpression(pattern: #"^ {0,3}>[ \t]*\[!([a-zA-Z0-9_-]+)\][+-]?[ \t]*"#)
    let kind: String
    let marker: NSRange?
    let explicit: Bool
    let revealed: Bool
    let last: Bool

    var label: String {
        kind.prefix(1).uppercased() + kind.dropFirst().replacingOccurrences(of: "-", with: " ")
    }

    static func quoted(_ source: NSString, at start: Int) -> Bool {
        var i = start
        while i < source.length, i - start < 3, source.character(at: i) == 32 { i += 1 }
        return i < source.length && source.character(at: i) == 62
    }

    init?(_ text: String, line: NoteLine, previousQuote: Bool, previousKind: String?, last: Bool) {
        guard line.quoted else { return nil }
        self.last = last
        if previousQuote {
            guard let previousKind else { return nil }
            kind = previousKind
            marker = nil
            explicit = false
            revealed = false
        } else {
            let raw = text as NSString
            let sample = NSRange(location: 0, length: min(raw.length, 320))
            guard let match = Self.header.firstMatch(in: text, range: sample) else { return nil }
            kind = raw.substring(with: match.range(at: 1)).lowercased()
            let bracket = match.range(at: 1).location - 2
            marker = NSRange(location: bracket, length: NSMaxRange(match.range) - bracket)
            explicit = NSMaxRange(match.range) < sample.length
            revealed = line.active(match.range)
        }
    }
}

/// Source ranges stay in UTF-16 throughout, just like UITextView and the web editor.
/// Paragraphs with unsupported block constructs stay in the web editor.
struct NoteLine {
    struct Metrics {
        let size, height, before, after, tracking: CGFloat
    }

    struct Link {
        let range, label: NSRange
        let target, syntax: String

        var local: Bool {
            let decoded = (target.removingPercentEncoding ?? target).trimmingCharacters(in: .whitespacesAndNewlines)
            return !decoded.isEmpty && decoded.range(
                of: #"(?i)^(?:[a-z][a-z\d+.-]*:|[/\\]{2}|\\)|[\r\n\x00]"#, options: .regularExpression
            ) == nil
        }

        var followable: Bool {
            if local { return true }
            guard target.range(of: #"(?i)^https?://[^\s\\]+$"#, options: .regularExpression) != nil,
                  let url = URL(string: target), url.user == nil, url.password == nil else { return false }
            return url.host?.isEmpty == false
        }
    }

    static let maximumLength = 4096
    private static let heading = try! NSRegularExpression(pattern: #"^ {0,3}(#{1,6})[ \t]"#)
    private static let quote = try! NSRegularExpression(pattern: #"^ {0,3}>[ \t]?"#)
    private static let list = try! NSRegularExpression(pattern: #"^([ \t]*)([-+*]|\d{1,9}[.)])[ \t]+(\[[xX ]\][ \t]+)?"#)
    private static let links = try! NSRegularExpression(pattern: #"""
        (?ix)
        (?<!!)\[\[([^\[\]\n]+)\]\]
        | (?<!!)\[([^\[\]\n]+)\]\(\s*(<[^>\n]+>|(?:\\.|[^\\\s()]|\([^()\s]*\))+)
          (?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)
        | <(https?://[^\s<>]+)>
        | \b((?:www\.|https?://)[^\s<>]+)
        """#)

    private(set) var level = 0
    private(set) var quoted = false
    private(set) var hanging: CGFloat = 0
    private(set) var listMark: NSRange?
    private(set) var bulletPrefix: NSRange?
    private(set) var checked: NSRange?
    private(set) var inline: [(NSRange, InlinePresentationIntent)] = []
    private(set) var markers: [(NSRange, Bool)] = []
    private(set) var links: [Link] = []
    let selection: NSRange?

    func metrics(font: String, size: CGFloat, lineHeight: CGFloat, afterHeading: Bool) -> Metrics {
        guard level > 0 else {
            return Metrics(size: size, height: size * (afterHeading ? 1.06 : lineHeight),
                           before: 0, after: 0, tracking: font == "sans" ? -0.01 * size : 0)
        }
        let point = size * [0, 1.86, 1.26, 1.12, 1.06, 1, 0.94][level]
        let track: CGFloat = font == "serif" ? (level == 1 ? -0.024 : -0.012) : (level == 1 ? -0.033 : -0.026)
        return Metrics(size: point, height: point * (level == 1 ? 1.2 : 1.34),
                       before: point * (level == 1 ? 0.14 : 0.32), after: point * 0.08, tracking: track * point)
    }

    // Touch reveals an ATX prefix only while editing that prefix. Inline formatting
    // reveals the enclosing pair. A caret just after a token is outside it.
    func active(_ range: NSRange) -> Bool {
        guard let selection else { return false }
        return selection.length == 0 ? NSLocationInRange(selection.location, range)
            : NSIntersectionRange(selection, range).length > 0
    }

    init(_ text: String, selection: NSRange? = nil, live: Bool = true, inlineOnly: Bool = false) {
        self.selection = selection
        let raw = text as NSString
        guard live, raw.length > 0, raw.length <= Self.maximumLength else { return }
        let all = NSRange(location: 0, length: raw.length)
        if !inlineOnly, let match = Self.heading.firstMatch(in: text, range: all) {
            level = match.range(at: 1).length
            markers.append((match.range, active(match.range)))
        } else if !inlineOnly, let match = Self.quote.firstMatch(in: text, range: all) {
            quoted = true
            markers.append((match.range, active(match.range)))
        } else if !inlineOnly, let match = Self.list.firstMatch(in: text, range: all) {
            let marker = match.range(at: 2)
            let indent = raw.substring(with: match.range(at: 1)).reduce(0) { $0 + ($1 == "\t" ? 4 - $0 % 4 : 1) }
            hanging = 0.66 * CGFloat(indent) + 1.32 + 0.64 * CGFloat(max(0, marker.length - 2))
            listMark = marker
            let task = match.range(at: 3)
            if marker.length == 1 && task.length == 0 && !active(match.range) {
                bulletPrefix = match.range
            }
            if task.length > 0 && raw.character(at: task.location + 1) != 32 && !active(match.range) {
                checked = NSRange(location: NSMaxRange(task), length: raw.length - NSMaxRange(task))
            }
        }
        // A dense run of delimiters can create thousands of tiny parser
        // runs even on a short line. Preserve the source and block style.
        var punctuation = 0, inline = false
        for byte in text.utf8 {
            switch byte {
            case 42, 95, 126, 96: inline = true
            case 91, 93, 40, 41, 60, 62: break
            default: continue
            }
            punctuation += 1
            if punctuation > 192 { return }
        }
        if inline { addInline(text, raw) }
        if text.contains("[") || text.contains("://") || text.localizedCaseInsensitiveContains("www.") {
            addLinks(text, raw, all)
        }
    }

    // Apple's Markdown parser knows which underscores, escapes, nested runs and
    // backticks are real formatting. Only its source positions are used.
    private mutating func addInline(_ text: String, _ raw: NSString) {
        let options = AttributedString.MarkdownParsingOptions(
            interpretedSyntax: .inlineOnlyPreservingWhitespace, appliesSourcePositionAttributes: true
        )
        guard let parsed = try? AttributedString(markdown: text, options: options) else { return }
        var runs: [(NSRange, InlinePresentationIntent)] = []
        for run in parsed.runs {
            guard let position = run.markdownSourcePosition, let span = Range(position, in: text) else { continue }
            let range = NSRange(span, in: text)
            let intent = run.inlinePresentationIntent ?? []
            runs.append((range, intent))
            if !intent.isEmpty { inline.append((range, intent)) }
        }
        var groups: [NSRange: InlinePresentationIntent] = [:]
        for flag: InlinePresentationIntent in [.stronglyEmphasized, .emphasized, .strikethrough, .code] {
            var i = 0
            while i < runs.count {
                guard runs[i].1.contains(flag) else { i += 1; continue }
                let start = runs[i].0.location
                repeat { i += 1 } while i < runs.count && runs[i].1.contains(flag)
                let end = NSMaxRange(runs[i - 1].0)
                groups[NSRange(location: start, length: end - start), default: []].insert(flag)
            }
        }
        // Consume inner pairs first so the last three stars in **a *b***
        // have separate reveal ranges. Only hide parser-confirmed delimiters.
        var consumed = IndexSet()
        for (content, flags) in groups.sorted(by: { $0.key.length < $1.key.length }) {
            var start = content.location, end = NSMaxRange(content), pending = flags
            while start > 0 && consumed.contains(start - 1) { start -= 1 }
            while end < raw.length && consumed.contains(end) { end += 1 }
            while start > 0 && end < raw.length && !pending.isEmpty {
                let marker = raw.character(at: start - 1)
                guard marker == raw.character(at: end) else { break }
                let double = start >= 2 && end + 1 < raw.length
                    && raw.character(at: start - 2) == marker && raw.character(at: end + 1) == marker
                var width = 1
                if marker == 96 && pending.contains(.code) {
                    pending.remove(.code)
                    while start > width && end + width < raw.length && raw.character(at: start - width - 1) == marker
                        && raw.character(at: end + width) == marker { width += 1 }
                } else if marker == 126 && double && pending.contains(.strikethrough) {
                    pending.remove(.strikethrough)
                    width = 2
                } else if (marker == 42 || marker == 95) && double && pending.contains(.stronglyEmphasized) {
                    pending.remove(.stronglyEmphasized)
                    width = 2
                } else if (marker == 42 || marker == 95) && pending.contains(.emphasized) {
                    pending.remove(.emphasized)
                } else { break }
                let token = NSRange(location: start - width, length: end - start + 2 * width)
                markers.append((NSRange(location: start - width, length: width), active(token)))
                markers.append((NSRange(location: end, length: width), active(token)))
                consumed.insert(integersIn: start - width..<start)
                consumed.insert(integersIn: end..<end + width)
                start -= width
                end += width
            }
        }
    }

    private mutating func addLinks(_ text: String, _ raw: NSString, _ all: NSRange) {
        for match in Self.links.matches(in: text, range: all) {
            var range = match.range
            var start = range.location
            while start > 0 && raw.character(at: start - 1) == 92 { start -= 1 }
            guard (range.location - start).isMultiple(of: 2), range.length <= 8192,
                  !inline.contains(where: { $1.contains(.code) && NSLocationInRange(range.location, $0) })
                else { continue }
            var label: NSRange
            var target: String
            let wiki = match.range(at: 1).length > 0
            if wiki {
                let body = match.range(at: 1)
                let parts = raw.substring(with: body).split(separator: "|", maxSplits: 1, omittingEmptySubsequences: false)
                target = parts[0].trimmingCharacters(in: .whitespaces)
                if parts.count == 2 && target.hasSuffix("\\") { target.removeLast() }
                let alias = parts.count == 2 ? parts[1].trimmingCharacters(in: .whitespaces) : ""
                guard !target.isEmpty else { continue }
                if alias.isEmpty {
                    label = raw.range(of: target, options: .literal, range: body)
                    let path = (target as NSString).components(separatedBy: "#")[0] as NSString
                    let slash = path.range(of: "/", options: .backwards)
                    if slash.length > 0, NSMaxRange(slash) < path.length, !target.contains("://") {
                        label.location += NSMaxRange(slash)
                        label.length -= NSMaxRange(slash)
                    }
                } else {
                    label = raw.range(of: alias, options: [.literal, .backwards], range: body)
                }
            } else if match.range(at: 2).length > 0 {
                label = match.range(at: 2)
                target = raw.substring(with: match.range(at: 3))
                if target.hasPrefix("<") { target = String(target.dropFirst().dropLast()) }
                target = target.components(separatedBy: "|")[0].trimmingCharacters(in: .whitespaces)
            } else {
                let bare = match.range(at: 4).length == 0
                label = bare ? range : match.range(at: 4)
                target = raw.substring(with: label)
                if bare {
                    var excess = target.reduce(0) { $0 + ($1 == ")" ? 1 : $1 == "(" ? -1 : 0) }
                    while let last = target.last, ",.;:!?\"'".contains(last) || (last == ")" && excess > 0) {
                        if last == ")" { excess -= 1 }
                        target.removeLast()
                        range.length -= 1
                    }
                    label = range
                }
                if target.lowercased().hasPrefix("www.") { target = "https://" + target }
            }
            guard label.location != NSNotFound, label.length > 0, !target.isEmpty else { continue }
            let link = Link(range: range, label: label, target: target, syntax: wiki ? "wiki" : "markdown")
            links.append(link)
            // Never disguise an unsafe destination behind an innocent-looking alias.
            guard link.followable else { continue }
            if label.location > range.location {
                markers.append((NSRange(location: range.location, length: label.location - range.location), active(range)))
            }
            if NSMaxRange(label) < NSMaxRange(range) {
                markers.append((NSRange(location: NSMaxRange(label), length: NSMaxRange(range) - NSMaxRange(label)), active(range)))
            }
        }
    }
}

/// TextKit owns every character. Cache only which paragraphs have received
/// live attributes. Visiting a new part of a long note paints that neighborhood
/// once. Select All and paste do not expand the paint pass to the full source.
struct NoteWindow {
    private var painted = IndexSet()
    private var targets = IndexSet()
    private var count = 0

    // Work in whole lines, bounded by both characters and rows. A single
    // oversized line remains one uniform run without a parser or string copy.
    static func neighborhood(_ text: NSString, at index: Int) -> NSRange {
        guard text.length > 0 else { return NSRange() }
        let focus = min(max(0, index), text.length - 1)
        let line = text.lineRange(for: NSRange(location: focus, length: 0))
        var start = line.location, end = NSMaxRange(line)
        for _ in 0..<20 {
            guard start > 0, focus - start < 1024 else { break }
            let before = text.lineRange(for: NSRange(location: start - 1, length: 0))
            guard focus - before.location <= 1536 else { break }
            start = before.location
        }
        for _ in 0..<56 {
            guard end < text.length, end - focus < 2560 else { break }
            let after = text.lineRange(for: NSRange(location: end, length: 0))
            guard NSMaxRange(after) - focus <= 4096 else { break }
            end = NSMaxRange(after)
        }
        return NSRange(location: start, length: end - start)
    }

    mutating func plan(_ text: NSString, edit: NSRange?, old: NSRange?, selection: NSRange?,
                       caret: Int, viewport: NSRange?, reset: Bool, live: Bool, blocks: [NSRange] = []) -> [NSRange] {
        let delta = text.length - count
        count = text.length
        targets.removeAll()
        if reset || !live || count == 0 {
            painted.removeAll()
        } else if let edit {
            // Text storage reports post-edit offsets. Shift previously painted
            // paragraphs along with their characters, including after undo.
            let oldEnd = NSMaxRange(edit) - delta
            if oldEnd >= edit.location, oldEnd <= count - delta {
                painted.remove(integersIn: edit.location..<oldEnd)
                if delta != 0 { painted.shift(startingAt: oldEnd, by: delta) }
            } else { painted.removeAll() }
        }
        guard live, count > 0 else { return [] }
        let invalid = NotePaint.regions(text, edit: edit, old: old, selection: selection, force: reset)
        // Forget folded or revealed blocks, then bring back only the
        // paragraphs near the caret and viewport. A single focus change
        // must not measure an entire spreadsheet.
        for range in blocks { painted.remove(integersIn: range.location..<NSMaxRange(range)) }
        for range in invalid { painted.remove(integersIn: range.location..<NSMaxRange(range)) }

        func include(_ position: Int) {
            let index = min(max(position, 0), count - 1)
            guard !targets.contains(index), !painted.contains(index) else { return }
            let area = Self.neighborhood(text, at: index)
            targets.insert(integersIn: area.location..<NSMaxRange(area))
        }
        if reset { include(0) }
        if let edit {
            include(edit.location)
            include(NSMaxRange(edit))
        }
        if reset || old != selection || edit != nil { include(caret) }
        if let viewport, let first = missing(in: viewport) {
            include(first)
            include(NSMaxRange(viewport) - 1)
        }
        // The active line can be between two already painted viewport edges.
        // Restore old markers even when the selection left this screen.
        if !reset {
            for range in invalid where range.length > 0 {
                include(range.location)
                include(NSMaxRange(range) - 1)
            }
        }
        let missing = targets.subtracting(painted)
        painted.formUnion(missing)
        return missing.rangeView.map { NSRange($0) }
    }

    mutating func followQuote(at index: Int) -> Bool {
        guard !targets.contains(index) else { return true }
        // A changed opener in a very long callout is resolved on demand.
        painted.remove(integersIn: index..<count)
        return false
    }

    func missing(in range: NSRange) -> Int? {
        let span = range.location..<NSMaxRange(range)
        guard !painted.contains(integersIn: span) else { return nil }
        return IndexSet(integersIn: span).subtracting(painted).first
    }

    func contains(_ index: Int) -> Bool { painted.contains(index) }
}

struct NotePaint {
    typealias Attributes = [NSAttributedString.Key: Any]
    let range: NSRange
    let attributes: Attributes

    // Typing in a paragraph need not restyle its neighbors. An edit to a heading
    // can also change the compact blank immediately below it.
    static func regions(_ text: NSString, edit: NSRange?, old: NSRange?, selection: NSRange?, force: Bool) -> [NSRange] {
        if force { return [NSRange(location: 0, length: text.length)] }
        var touched = IndexSet()
        func add(_ input: NSRange?, following: Bool = false) {
            guard let input, input.location != NSNotFound else { return }
            let start = min(text.length, input.location)
            let line = text.lineRange(for: NSRange(location: start, length: min(input.length, text.length - start)))
            var end = NSMaxRange(line)
            // Adding or removing a > can round off the previous callout or
            // make the next quote into the start of a new block.
            if following && line.location > 0 && start - line.location <= 3 {
                let previous = text.lineRange(for: NSRange(location: line.location - 1, length: 0))
                if NoteCallout.quoted(text, at: previous.location) {
                    touched.insert(integersIn: previous.location..<line.location)
                }
            }
            // A newline can split a formerly styled heading into two rows.
            // The suffix is still indexed as painted after its offsets shift.
            if following, input.length > 0, end < text.length, end == NSMaxRange(input) {
                end = NSMaxRange(text.lineRange(for: NSRange(location: end, length: 0)))
            }
            if following && end < text.length && ([10, 13].contains(text.character(at: end))
                || NoteCallout.quoted(text, at: end)) {
                end = NSMaxRange(text.lineRange(for: NSRange(location: end, length: 0)))
            }
            touched.insert(integersIn: line.location..<end)
        }
        add(edit, following: true)
        if old != selection { add(old); add(selection) }
        return touched.rangeView.map { NSRange($0) }
    }

    // Compute a minimal patch without replacing text or stripping unrelated
    // attributes such as spelling, dictation and accessibility metadata.
    static func changes(_ desired: NSAttributedString, at offset: Int, in storage: NSAttributedString,
                        owning keys: Set<NSAttributedString.Key>) -> [Self] {
        var changes: [Self] = []
        desired.enumerateAttributes(in: NSRange(location: 0, length: desired.length)) { wanted, local, _ in
            let range = NSRange(location: local.location + offset, length: local.length)
            appendChanges(wanted, range: range, in: storage, owning: keys, to: &changes)
        }
        return changes
    }

    static func appendChanges(_ wanted: Attributes, range: NSRange, in storage: NSAttributedString,
                              owning keys: Set<NSAttributedString.Key>, to changes: inout [Self]) {
        storage.enumerateAttributes(in: range) { old, span, _ in
            let actual = old.filter { keys.contains($0.key) }
            if (actual as NSDictionary).isEqual(to: wanted) { return }
            var attributes = old.filter { !keys.contains($0.key) }
            attributes.merge(wanted) { _, value in value }
            changes.append(Self(range: span, attributes: attributes))
        }
    }
}

#if os(iOS)
import UIKit

private extension NSAttributedString.Key {
    static let noteBullet = Self("dev.damai.bullet")
    static let noteCallout = Self("dev.damai.callout")
    static let noteHasMath = Self("dev.damai.hasMath")
    static let noteFormula = Self("dev.damai.formula")
    static let noteDiagram = Self("dev.damai.diagram")
    static let noteTable = Self("dev.damai.table")
    static let noteImage = Self("dev.damai.image")
}

@MainActor
final class NoteTypography {
    private struct Style: Equatable {
        let font: String
        let size, lineHeight, imageWidth, tableWidth: CGFloat
        let dark: Bool
        let live: Bool
    }

    struct Illustration {
        var start: Int
        let source: String
        let size: CGSize
        let image: NoteArtwork
    }

    private struct Picture: Hashable {
        let index: Int
        let width, height, padding: CGFloat
    }

    private var illustrations: [Illustration]
    private let preferredImageWidth: CGFloat

    // Track only the few resolved source anchors from the launch viewport.
    // A later identical line (e.g. in a code fence) is never a second image.
    func shiftImages(_ edited: NSRange, delta: Int) {
        let oldEnd = NSMaxRange(edited) - delta
        for index in illustrations.indices {
            let start = illustrations[index].start
            if start >= oldEnd { illustrations[index].start += delta }
            else if start >= edited.location { illustrations[index].start = edited.location }
        }
    }

    private func imageWidth(in view: UITextView) -> CGFloat {
        guard preferredImageWidth > 0 else { return 0 }
        let width = view.bounds.width - view.textContainerInset.left - view.textContainerInset.right
        return width > 0 ? min(preferredImageWidth, width) : preferredImageWidth
    }

    private weak var owner: UITextView?
    private var style: Style?
    private var lastSelection: NSRange?
    private var composing: NSRange?
    private var window = NoteWindow()
    private let index = NoteBlockIndex()
    func revealDiagramSource(_ range: NSRange) { index.search = range }
    var onDiagramChange: (() -> Void)? { didSet { index.onChange = onDiagramChange } }
    private var body: NotePaint.Attributes = [:]
    private var applying = false
    private(set) var openingInset: CGFloat = 0
    private static let owned: Set<NSAttributedString.Key> = [
        .font, .kern, .paragraphStyle, .foregroundColor, .backgroundColor,
        .underlineStyle, .underlineColor, .strikethroughStyle, .strikethroughColor, .link, .noteBullet, .noteCallout, .noteImage, .noteTable, .noteDiagram, .noteFormula, .noteHasMath
    ]
    private static let action = URL(string: "damai://link")!
    static let prose = color(0x353b3c, 0xd6d9d8)
    static let ink = color(0x191d1e, 0xeceeed)
    static let muted = color(0x515758, 0xb8bebd)
    private static let faint = color(0x6b7172, 0xa1a6a7)
    static let accent = color(0x136c65, 0x75c7b5)
    private static let linkRule = color(0x136c65, 0x75c7b5, alpha: 0.35, darkAlpha: 0.35)
    static let code = color(0x18221f, 0xf1f6f4, alpha: 0.052, darkAlpha: 0.085)

    private let drawsMarks: Bool
    private struct Mark: Hashable {
        let row: NoteCallout
        let size: CGFloat
    }

    init(drawsBullets: Bool = false, illustrations: [Illustration] = []) {
        self.drawsMarks = drawsBullets
        self.illustrations = illustrations
        preferredImageWidth = illustrations.map(\.size.width).max() ?? 0
    }

    struct CalloutBox {
        let row: NoteCallout
        let size, baseline: CGFloat
        let marker: Int?
        var frame: CGRect
        var last: Bool
    }

    static func calloutStyle(_ kind: String) -> (symbol: String, tone: UIColor) {
        switch kind {
        case "note": return ("book.closed", accent)
        case "hint", "tip": return ("lightbulb", color(0x157565, 0x62c9b6))
        case "success", "check", "done": return ("checkmark", color(0x157565, 0x62c9b6))
        case "warning", "caution", "important": return ("exclamationmark.triangle", color(0xa05b12, 0xf1b775))
        case "danger", "error", "failure": return ("exclamationmark.circle", color(0xae4339, 0xff9587))
        case "question", "help": return ("questionmark.circle", color(0x386999, 0x87b7ec))
        default: return ("info.circle", color(0x386999, 0x87b7ec))
        }
    }

    // UIKit owns the text layout delegate. An edit can invalidate a fragment
    // during this layout pass. Resolve only the visible range before drawing.
    static func paintMarks(in view: UITextView, on layer: CAShapeLayer,
                           table: (NoteTableBand) -> Void,
                           diagram: (NoteTypeset, Int, CGRect) -> Void,
                           image: ((Int, Int, CGRect) -> Void)? = nil) -> [CalloutBox] {
        guard let manager = view.textLayoutManager,
              let viewport = manager.textViewportLayoutController.viewportRange else { return [] }
        let inset = view.textContainerInset
        let path = CGMutablePath()
        var boxes: [CalloutBox] = []
        manager.enumerateTextLayoutFragments(from: viewport.location, options: [.ensuresLayout]) { fragment in
            let frame = fragment.layoutFragmentFrame
            guard frame.minY + inset.top < view.bounds.maxY,
                  fragment.rangeInElement.location.compare(viewport.endLocation) == .orderedAscending else { return false }
            guard frame.maxY + inset.top > view.bounds.minY,
                  let text = (fragment.textElement as? NSTextParagraph)?.attributedString, text.length > 0 else { return true }
            if let art = text.attribute(.noteDiagram, at: 0, effectiveRange: nil) as? NoteTypeset,
               let content = manager.textContentManager {
                let start = content.offset(from: content.documentRange.location, to: fragment.rangeInElement.location)
                diagram(art, start + art.offset, CGRect(x: (view.bounds.width - art.size.width) / 2,
                                                       y: inset.top + frame.minY + 8,
                                                       width: art.size.width, height: art.size.height))
                return true
            }
            if text.attribute(.noteHasMath, at: 0, effectiveRange: nil) != nil, let content = manager.textContentManager {
                let origin = content.offset(from: content.documentRange.location, to: fragment.rangeInElement.location)
                text.enumerateAttribute(.noteFormula, in: NSRange(location: 0, length: text.length)) { value, span, _ in
                    guard let art = value as? NoteTypeset, art.size != .zero,
                          let line = fragment.textLineFragments.first(where: { NSLocationInRange(span.location, $0.characterRange) })
                    else { return }
                    let x = line.locationForCharacter(at: span.location).x
                    let y = line.typographicBounds.minY + line.glyphOrigin.y - art.baseline
                    let rect = CGRect(x: inset.left + frame.minX + line.typographicBounds.minX + x,
                                      y: inset.top + frame.minY + y, width: art.size.width, height: art.size.height)
                    diagram(art, origin + span.location + art.offset, rect)
                }
            }
            if let mark = text.attribute(.noteTable, at: 0, effectiveRange: nil) as? NoteTableMark,
               let content = manager.textContentManager {
                let start = content.offset(from: content.documentRange.location, to: fragment.rangeInElement.location)
                let rect = CGRect(x: max(0, inset.left - mark.layout.padding), y: inset.top + frame.minY,
                                  width: mark.layout.width, height: frame.height)
                table(NoteTableBand(mark: mark, frame: rect, start: start - mark.offset))
                return true
            }
            if let picture = text.attribute(.noteImage, at: 0, effectiveRange: nil) as? Picture,
               let content = manager.textContentManager {
                let start = content.offset(from: content.documentRange.location, to: fragment.rangeInElement.location)
                let rect = CGRect(x: (view.bounds.width - picture.width) / 2,
                                  y: inset.top + frame.minY + picture.padding, width: picture.width, height: picture.height)
                image?(picture.index, start, rect)
                return true
            }
            if let mark = text.attribute(.noteCallout, at: 0, effectiveRange: nil) as? Mark,
               let first = fragment.textLineFragments.first,
               let last = fragment.textLineFragments.last(where: { $0.characterRange.length > 0 }) {
                let row = mark.row
                let y = inset.top + frame.minY
                let top = y + first.typographicBounds.minY - (row.marker == nil ? 0 : 0.74 * mark.size)
                let bottom = y + last.typographicBounds.maxY + (row.last ? 0.78 * mark.size : 0)
                let rect = CGRect(x: inset.left, y: top, width: view.bounds.width - inset.left - inset.right,
                                  height: bottom - top)
                if row.marker == nil, boxes.last?.last == false {
                    let i = boxes.count - 1
                    boxes[i].frame = boxes[i].frame.union(rect)
                    boxes[i].last = row.last
                } else {
                    var marker: Int?
                    if let span = row.marker, !row.revealed, let content = manager.textContentManager {
                        let start = content.offset(from: content.documentRange.location, to: fragment.rangeInElement.location)
                        marker = start + span.location + 2
                    }
                    boxes.append(CalloutBox(row: row, size: mark.size,
                                            baseline: y + first.typographicBounds.minY + first.glyphOrigin.y,
                                            marker: marker, frame: rect, last: row.last))
                }
                return true
            }
            guard let prefix = text.attribute(.noteBullet, at: 0, effectiveRange: nil) as? Int,
                  let font = text.attribute(.font, at: 0, effectiveRange: nil) as? UIFont,
                  let line = fragment.textLineFragments.first, line.characterRange.location == 0,
                  prefix <= line.characterRange.length else { return true }
            let start = line.locationForCharacter(at: 0).x
            let end = line.locationForCharacter(at: prefix).x
            let x = inset.left + frame.minX + line.typographicBounds.minX
                + end + (start <= end ? -1 : 1) * font.pointSize * 0.76
            let y = inset.top + frame.minY + line.typographicBounds.minY + line.glyphOrigin.y - font.xHeight / 2
            let r = font.pointSize * 0.145
            path.addEllipse(in: CGRect(x: x - r, y: y - r, width: 2 * r, height: 2 * r))
            return true
        }
        guard !path.isEmpty || layer.path != nil else { return boxes }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer.path = path.isEmpty ? nil : path
        layer.fillColor = muted.resolvedColor(with: view.traitCollection).cgColor
        CATransaction.commit()
        return boxes
    }

    // TextKit returns an insertion position. At collapsed Markdown, this
    // can point to an opening delimiter even when the finger is on a letter.
    // Check the actual glyph on either side, skipping a whole collapsed run
    // in one lookup. Whitespace outside the line must never activate a link.
    func tap(at point: CGPoint, in view: UITextView) -> (index: Int, caret: Int?)? {
        let p = CGPoint(x: point.x - view.textContainerInset.left, y: point.y - view.textContainerInset.top)
        guard let manager = view.textLayoutManager, let content = manager.textContentManager,
              let fragment = manager.textLayoutFragment(for: p) else { return nil }
        let frame = fragment.layoutFragmentFrame
        let y = p.y - frame.minY
        guard let line = fragment.textLineFragment(forVerticalOffset: y, requiresExactMatch: true) else { return nil }
        let bounds = line.typographicBounds
        let x = p.x - frame.minX - bounds.minX
        guard x >= 0, x < bounds.width else { return nil }
        let origin = content.offset(from: content.documentRange.location, to: fragment.rangeInElement.location)
        let span = NSRange(location: origin + line.characterRange.location, length: line.characterRange.length)
        let storage = view.textStorage
        guard span.location >= 0, NSMaxRange(span) <= storage.length else { return nil }
        let position = line.characterIndex(for: CGPoint(x: x, y: y - bounds.minY))
        guard position >= line.characterRange.location, position <= NSMaxRange(line.characterRange) else { return nil }
        let hit = origin + position
        for forward in [true, false] {
            var index = forward ? hit : hit - 1
            guard NSLocationInRange(index, span) else { continue }
            var run = NSRange()
            let font = storage.attribute(.font, at: index, longestEffectiveRange: &run, in: span) as? UIFont
            let hidden = (font?.pointSize ?? 1) < 1
            if hidden {
                index = forward ? NSMaxRange(run) : run.location - 1
                guard NSLocationInRange(index, span) else { continue }
            }
            let glyph = storage.mutableString.rangeOfComposedCharacterSequence(at: index)
            guard NSIntersectionRange(glyph, span) == glyph else { continue }
            let a = line.locationForCharacter(at: glyph.location - origin).x
            let b = line.locationForCharacter(at: NSMaxRange(glyph) - origin).x
            guard x >= min(a, b), x < max(a, b) else { continue }
            let caret = abs(x - a) < abs(x - b) ? glyph.location : NSMaxRange(glyph)
            return (glyph.location, hidden ? caret : nil)
        }
        return nil
    }

    private static func color(_ light: Int, _ dark: Int, alpha: CGFloat = 1, darkAlpha: CGFloat = 1) -> UIColor {
        UIColor { traits in
            let night = traits.userInterfaceStyle == .dark
            let rgb = night ? dark : light
            return UIColor(red: CGFloat(rgb >> 16) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
                           blue: CGFloat(rgb & 255) / 255, alpha: night ? darkAlpha : alpha)
        }
    }

    private func face(_ font: String, _ size: CGFloat, _ weight: UIFont.Weight, italic: Bool = false) -> UIFont {
        let base = font == "mono" ? UIFont.monospacedSystemFont(ofSize: size, weight: weight)
            : UIFont.systemFont(ofSize: size, weight: weight)
        var descriptor = base.fontDescriptor
        if font == "serif" { descriptor = descriptor.withDesign(.serif) ?? descriptor }
        if italic { descriptor = descriptor.withSymbolicTraits(descriptor.symbolicTraits.union(.traitItalic)) ?? descriptor }
        return font == "serif" || italic ? UIFont(descriptor: descriptor, size: size) : base
    }

    // Reserve the reader's image box (including its .35em vertical padding)
    // without inserting an attachment character or touching the plain text.
    private func picture(_ source: String, raw: String, at start: Int, style: Style) -> NSMutableAttributedString? {
        guard !illustrations.isEmpty, style.live, raw.hasPrefix("!["),
              let index = illustrations.firstIndex(where: { $0.start == start && $0.source.utf16.elementsEqual(raw.utf16) })
        else { return nil }
        let size = illustrations[index].size
        let width = min(style.imageWidth, size.width)
        let image = Picture(index: index, width: width, height: width * size.height / size.width,
                            padding: 0.35 * style.size)
        let paragraph = NSMutableParagraphStyle()
        paragraph.minimumLineHeight = image.height + 2 * image.padding
        paragraph.maximumLineHeight = paragraph.minimumLineHeight
        return NSMutableAttributedString(string: source, attributes: [
            .font: UIFont.systemFont(ofSize: 0.001), .foregroundColor: UIColor.clear,
            .paragraphStyle: paragraph, .noteImage: image
        ])
    }

    // Keep all TeX delimiters and body characters in TextKit. A single
    // invisible leading glyph reserves the advance so a formula wraps as
    // one unit. Editing restores the original run and UTF-16 positions.
    private func formulas(in raw: String, line: NoteLine, at start: Int, style: Style,
                          storage: NSTextStorage, output: NSMutableAttributedString, reset: Bool) {
        for (span, body) in NoteTable.formulas(raw) {
            guard !line.links.contains(where: { NSIntersectionRange($0.range, span).length > 0 }) else { continue }
            let pos = start + span.location
            let full = NSRange(location: pos, length: span.length)
            let font = UIFont.monospacedSystemFont(ofSize: 0.87 * style.size, weight: .regular)
            let paragraph = output.attribute(.paragraphStyle, at: 0, effectiveRange: nil) as! NSParagraphStyle
            output.setAttributes([.font: font, .foregroundColor: Self.prose, .paragraphStyle: paragraph], range: span)
            guard !line.active(span), index.search.map({ NSIntersectionRange($0, full).length == 0 }) ?? true else { continue }
            let source = (raw as NSString).substring(with: body)
            let prior = storage.attribute(.noteFormula, at: pos, effectiveRange: nil) as? NoteTypeset
            let offset = body.location - span.location
            let art: NoteTypeset
            if !reset, let prior, prior.source == source, prior.offset == offset {
                art = prior
            } else {
                art = NoteTypeset(source: source, offset: offset, width: style.tableWidth - 16, dark: style.dark,
                                  kind: .formula(display: false, size: style.size * 1.05))
                art.onChange = { [weak self] in self?.onDiagramChange?() }
            }
            let first = NSRange(location: span.location, length: 1)
            output.addAttribute(.noteFormula, value: art, range: first)
            if art.size == .zero {
                _ = art.image()
                if art.pending { index.watch(art, at: pos) }
            }
            guard art.size != .zero else { continue }
            output.addAttribute(.noteHasMath, value: true, range: (raw as NSString).rangeOfComposedCharacterSequence(at: 0))
            let hidden = UIFont.systemFont(ofSize: 0.001)
            output.addAttributes([.font: hidden, .kern: 0, .foregroundColor: UIColor.clear], range: span)
            output.addAttribute(.kern, value: art.size.width, range: first)
            if art.size.height > paragraph.minimumLineHeight {
                let taller = paragraph.mutableCopy() as! NSMutableParagraphStyle
                taller.minimumLineHeight = art.size.height + 3
                taller.maximumLineHeight = taller.minimumLineHeight
                output.addAttribute(.paragraphStyle, value: taller, range: NSRange(location: 0, length: output.length))
            }
        }
    }

    private func render(_ source: String, line: NoteLine, style: Style, afterHeading: Bool,
                        callout: NoteCallout? = nil) -> NSMutableAttributedString {
        let m = line.metrics(font: style.font, size: style.size, lineHeight: style.lineHeight, afterHeading: afterHeading)
        let title = callout?.marker != nil
        let family = title || (line.level > 0 && style.font != "serif") ? "sans" : style.font
        let weight: UIFont.Weight = title ? .semibold : line.level > 0 ? .medium : .regular
        let paragraph = NSMutableParagraphStyle()
        paragraph.minimumLineHeight = m.height
        paragraph.maximumLineHeight = m.height
        paragraph.paragraphSpacingBefore = m.before
        paragraph.paragraphSpacing = m.after
        paragraph.firstLineHeadIndent = line.quoted ? style.size : 0
        paragraph.headIndent = paragraph.firstLineHeadIndent + line.hanging * style.size
        let body = face(family, m.size, weight)
        let bullet = drawsMarks ? line.bulletPrefix : nil
        if let callout {
            paragraph.headIndent = 2.55 * m.size
            paragraph.firstLineHeadIndent = paragraph.headIndent
            paragraph.tailIndent = -m.size
            paragraph.paragraphSpacingBefore = title ? 0.74 * m.size : 0
            paragraph.paragraphSpacing = (callout.last ? 0.78 : title ? 0.16 : 0) * m.size
            if let (quote, visible) = line.markers.first, visible {
                let raw = (source as NSString).substring(with: quote) as NSString
                let width = raw.size(withAttributes: [.font: face(family, m.size, .regular)]).width
                paragraph.firstLineHeadIndent = max(0, paragraph.headIndent - width)
            }
        }
        if let bullet {
            let prefix = (source as NSString).substring(with: bullet) as NSString
            let width = prefix.size(withAttributes: [.font: body, .kern: m.tracking]).width
            paragraph.headIndent = max(paragraph.headIndent, width)
            paragraph.firstLineHeadIndent = paragraph.headIndent - width
        }
        let tint = title ? Self.ink : (line.quoted && callout == nil) || line.level == 6 ? Self.muted
            : line.level > 0 ? Self.ink : Self.prose
        let result = NSMutableAttributedString(string: source, attributes: [
            .font: body, .paragraphStyle: paragraph,
            .kern: m.tracking, .foregroundColor: tint
        ])
        if let bullet {
            result.addAttributes([.foregroundColor: UIColor.clear, .noteBullet: bullet.length], range: bullet)
        } else if let list = line.listMark {
            result.addAttribute(.foregroundColor, value: Self.muted, range: list)
        }
        if let checked = line.checked {
            result.addAttributes([.foregroundColor: Self.muted, .strikethroughColor: Self.faint,
                                  .strikethroughStyle: NSUnderlineStyle.single.rawValue], range: checked)
        }
        for (span, intent) in line.inline {
            let strong = intent.contains(.stronglyEmphasized)
            let code = intent.contains(.code)
            let font = face(code ? "mono" : family, m.size * (code ? 0.89 : 1), strong ? .semibold : weight,
                            italic: intent.contains(.emphasized))
            result.addAttribute(.font, value: font, range: span)
            if strong || code { result.addAttribute(.foregroundColor, value: Self.ink, range: span) }
            if code { result.addAttributes([.backgroundColor: Self.code, .kern: 0], range: span) }
            if intent.contains(.strikethrough) {
                result.addAttributes([.strikethroughStyle: NSUnderlineStyle.single.rawValue,
                                      .strikethroughColor: Self.muted], range: span)
            }
        }
        for link in line.links where link.followable {
            let local = link.local
            let underline: NSUnderlineStyle = local ? .single : [.single, .patternDot]
            result.addAttributes([.foregroundColor: local ? Self.accent : tint,
                                  .underlineColor: local ? Self.linkRule : Self.faint,
                                  .underlineStyle: underline.rawValue], range: link.label)
            if !line.active(link.range) {
                // Never give UIKit an arbitrary URL from a note. The host resolves
                // taps through the same UTF-16 source positions as web commands.
                result.addAttribute(.link, value: Self.action, range: link.label)
            }
        }
        for (span, show) in line.markers {
            let font = show ? face(family, m.size, .regular) : UIFont.systemFont(ofSize: 0.001)
            result.addAttributes([.font: font, .foregroundColor: show ? Self.faint : UIColor.clear, .kern: 0], range: span)
            for key: NSAttributedString.Key in [.link, .backgroundColor, .underlineStyle, .strikethroughStyle] {
                result.removeAttribute(key, range: span)
            }
        }
        if let callout {
            result.addAttribute(.noteCallout, value: Mark(row: callout, size: m.size),
                                range: NSRange(location: 0, length: 1))
            if let marker = callout.marker {
                let show = callout.revealed
                let font = show ? body : UIFont.systemFont(ofSize: 0.001)
                result.addAttributes([.font: font, .foregroundColor: show ? Self.faint : UIColor.clear,
                                      .kern: 0], range: marker)
                if !callout.explicit && !show {
                    // Keep the generated title's baseline and advance in
                    // TextKit so the caret after ] lands after the label.
                    let attributes: NotePaint.Attributes = [.font: body]
                    let width = (callout.label as NSString).size(withAttributes: attributes).width
                    let raw = (source as NSString).substring(with: marker) as NSString
                    let delta = width - raw.size(withAttributes: attributes).width
                    result.addAttributes([.font: body, .kern: delta / CGFloat(marker.length)], range: marker)
                }
            }
        }
        return result
    }

    func link(at index: Int, in view: UITextView) -> (target: String, syntax: String, range: NSRange)? {
        let text = view.textStorage.mutableString
        guard index >= 0, index < text.length,
              view.textStorage.attribute(.link, at: index, effectiveRange: nil) as? URL == Self.action else { return nil }
        let line = text.lineRange(for: NSRange(location: index, length: 0))
        guard line.length <= NoteLine.maximumLength + 2 else { return nil }
        let parsed = NoteLine(text.substring(with: line).trimmingCharacters(in: .newlines))
        guard let link = parsed.links.first(where: { NSLocationInRange(index - line.location, $0.label) }),
              link.followable else { return nil }
        return (link.target, link.syntax, NSRange(location: line.location + link.range.location, length: link.range.length))
    }

    private func viewport(in view: UITextView) -> NSRange? {
        guard view.bounds.height > 0, let manager = view.textLayoutManager,
              let content = manager.textContentManager,
              let visible = manager.textViewportLayoutController.viewportRange else { return nil }
        let start = content.offset(from: content.documentRange.location, to: visible.location)
        let end = content.offset(from: content.documentRange.location, to: visible.endLocation)
        guard start >= 0, end > start, end <= view.textStorage.length else { return nil }
        return NSRange(location: start, length: end - start)
    }

    private func tableWidth(_ view: UITextView, size: CGFloat) -> CGFloat {
        // Let tables borrow their side padding from the prose gutters.
        let inset = view.textContainerInset
        return max(0, view.bounds.width - inset.left - inset.right + 2 * min(inset.left, inset.right, 0.45 * size))
    }

    func needsViewport(in view: UITextView) -> Bool {
        guard !applying, view.markedTextRange == nil else { return false }
        if let style, style.tableWidth != tableWidth(view, size: style.size)
            || style.dark != (view.traitCollection.userInterfaceStyle == .dark) { return true }
        if !illustrations.isEmpty && style?.imageWidth != imageWidth(in: view) { return true }
        guard let visible = viewport(in: view) else { return false }
        return window.missing(in: visible) != nil
    }

    // A cold jump can land in the middle of an as yet unpainted quote.
    // Bound the lookbehind and prefer a known neighboring row when present.
    private func quoteKind(at index: Int, in storage: NSTextStorage) -> String? {
        let text = storage.mutableString
        var start = index
        for _ in 0..<64 {
            if window.contains(start) {
                return (storage.attribute(.noteCallout, at: start, effectiveRange: nil) as? Mark)?.row.kind
            }
            let prior = start > 0 ? text.lineRange(for: NSRange(location: start - 1, length: 0)).location : nil
            guard let prior, NoteCallout.quoted(text, at: prior) else {
                var end = 0
                text.getLineStart(nil, end: nil, contentsEnd: &end, for: NSRange(location: start, length: 0))
                let raw = text.substring(with: NSRange(location: start, length: min(320, end - start)))
                return NoteCallout(raw, line: NoteLine(raw), previousQuote: false,
                                   previousKind: nil, last: false)?.kind
            }
            start = prior
        }
        return nil
    }

    /// Pass a post-edit range (zero length for deletion), or nil on focus/selection
    /// changes. A new document or wholesale source replacement needs force: true.
    func apply(to view: UITextView, font: String, size: CGFloat, lineHeight: CGFloat, live: Bool, reading: Bool,
               editedRange: NSRange? = nil, force: Bool = false) {
        guard !applying else { return }
        if let marked = view.markedTextRange {
            let start = view.offset(from: view.beginningOfDocument, to: marked.start)
            let range = NSRange(location: start, length: view.offset(from: marked.start, to: marked.end))
            composing = composing.map { NSUnionRange($0, range) } ?? range
            if force { style = nil }
            return
        }
        applying = true
        defer { applying = false }
        let next = Style(font: font, size: size, lineHeight: lineHeight, imageWidth: imageWidth(in: view),
                         tableWidth: tableWidth(view, size: size), dark: view.traitCollection.userInterfaceStyle == .dark, live: live)
        let reset = force || owner !== view || style != next
        let selected = !reading && live && view.isFirstResponder ? view.selectedRange : nil
        let storage = view.textStorage
        let text = storage.mutableString
        let edit = composing.map { NSUnionRange($0, editedRange ?? $0) } ?? editedRange
        let blocks = index.update(text, edit: edit, selection: selected, enabled: live && drawsMarks, reset: reset)
        let regions = window.plan(text, edit: edit, old: lastSelection, selection: selected,
                                  caret: view.selectedRange.location, viewport: viewport(in: view),
                                  reset: reset, live: live, blocks: blocks)
        if reset || text.length == 0 { openingInset = 0 }
        composing = nil
        owner = view
        style = next
        lastSelection = selected
        var changes: [NotePaint] = []
        if reset {
            let sample = render(" ", line: NoteLine(""), style: next, afterHeading: false)
            body = sample.attributes(at: 0, effectiveRange: nil)
        }
        // Initialize the unvisited portions in one pass over existing runs.
        // This also clears inherited tiny/transparent marker attributes on paste.
        let all = NSRange(location: 0, length: text.length)
        if let fill = reset ? all : edit.map({ NSIntersectionRange($0, all) }), fill.length > 0 {
            var plain = IndexSet(integersIn: fill.location..<NSMaxRange(fill))
            for region in regions { plain.remove(integersIn: region.location..<NSMaxRange(region)) }
            for span in plain.rangeView {
                NotePaint.appendChanges(body, range: NSRange(span), in: storage, owning: Self.owned, to: &changes)
            }
        }
        var through = 0
        var previousQuote = false
        var previousKind: String?
        for region in regions {
            var start = max(through, region.location)
            if start > through {
                let before = text.lineRange(for: NSRange(location: start - 1, length: 0)).location
                previousQuote = NoteCallout.quoted(text, at: before)
                previousKind = previousQuote && drawsMarks ? quoteKind(at: before, in: storage) : nil
            }
            var limit = NSMaxRange(region)
            while start < limit {
                var end = 0, contentEnd = 0
                text.getLineStart(nil, end: &end, contentsEnd: &contentEnd, for: NSRange(location: start, length: 0))
                let range = NSRange(location: start, length: end - start)
                if let row = index.line(text, at: start, width: next.tableWidth, size: size, dark: next.dark) {
                    if start == 0 { openingInset = 0 }
                    previousQuote = false
                    previousKind = nil
                    var attributes = body
                    switch row {
                    case .literal: break
                    case .code:
                        attributes[.font] = UIFont.monospacedSystemFont(ofSize: size * 0.87, weight: .regular)
                    case .table(let height, _), .diagram(let height, _):
                        let p = NSMutableParagraphStyle()
                        p.minimumLineHeight = height
                        p.maximumLineHeight = height
                        p.lineBreakMode = .byClipping
                        attributes = [.font: UIFont.systemFont(ofSize: 0.001), .foregroundColor: UIColor.clear,
                                      .paragraphStyle: p]
                        if case .table(_, let mark?) = row { attributes[.noteTable] = mark }
                        if case .diagram(_, let diagram?) = row { attributes[.noteDiagram] = diagram }
                    }
                    NotePaint.appendChanges(attributes, range: range, in: storage, owning: Self.owned, to: &changes)
                    start = end
                    continue
                }
                if contentEnd - start > NoteLine.maximumLength {
                    if start == 0 { openingInset = 0 }
                    previousQuote = false
                    previousKind = nil
                    NotePaint.appendChanges(body, range: range, in: storage, owning: Self.owned, to: &changes)
                    start = end
                    continue
                }
                let raw = text.substring(with: NSRange(location: start, length: contentEnd - start))
                let cursor = selected.flatMap { selection -> NSRange? in
                    guard selection.location < end && NSMaxRange(selection) >= start else { return nil }
                    if selection.length == 0 { return NSRange(location: selection.location - start, length: 0) }
                    let overlap = NSIntersectionRange(range, selection)
                    guard overlap.length > 0 else { return nil }
                    return NSRange(location: overlap.location - start, length: overlap.length)
                }
                let line = NoteLine(raw, selection: cursor, live: live)
                let more = line.quoted && NoteCallout.quoted(text, at: end)
                let callout = drawsMarks ? NoteCallout(raw, line: line, previousQuote: previousQuote,
                                                        previousKind: previousKind, last: !more) : nil
                // TextKit omits paragraphSpacingBefore on the document's
                // first line. Leave room for the card's upper corners there.
                if start == 0 { openingInset = callout == nil ? 0 : 0.74 * size }
                previousQuote = line.quoted
                previousKind = callout?.kind
                // Follow a changed opener only until the cached quote context
                // matches again. Ordinary typing has no block-sized scan.
                if drawsMarks, edit != nil, more, end >= limit {
                    let cached = storage.attribute(.noteCallout, at: end, effectiveRange: nil) as? Mark
                    if (cached?.row.kind != previousKind || cached?.row.marker != nil), window.followQuote(at: end) {
                        limit = NSMaxRange(text.lineRange(for: NSRange(location: end, length: 0)))
                    }
                }
                var compact = false
                if live && raw.isEmpty && start > 0 {
                    let prior = text.lineRange(for: NSRange(location: start - 1, length: 0))
                    let prefix = NSRange(location: prior.location, length: min(prior.length, 10))
                    compact = NoteLine(text.substring(with: prefix)).level > 0
                }
                let source = text.substring(with: range)
                let image = cursor == nil && selected?.location != contentEnd
                    ? picture(source, raw: raw, at: start, style: next) : nil
                let desired = image ?? render(source, line: line, style: next, afterHeading: compact, callout: callout)
                if image == nil, drawsMarks, next.tableWidth > 16 {
                    formulas(in: raw, line: line, at: start, style: next, storage: storage, output: desired, reset: reset)
                }
                changes.append(contentsOf: NotePaint.changes(desired, at: start, in: storage, owning: Self.owned))
                start = end
            }
            through = start
        }
        if !changes.isEmpty {
            let update = {
                storage.beginEditing()
                for change in changes { storage.setAttributes(change.attributes, range: change.range) }
                storage.endEditing()
            }
            if let manager = view.textLayoutManager?.textContentManager, !manager.hasEditingTransaction {
                manager.performEditingTransaction(update)
            } else { update() }
        }
        // A trailing collapsed marker must never make the next keystroke invisible.
        let caret = view.selectedRange
        if !reading, caret.length == 0, caret.location <= text.length,
           text.length == 0 || (caret.location > 0 && text.character(at: caret.location - 1) == 10)
            || view.typingAttributes[.noteBullet] != nil
            || view.typingAttributes[.noteCallout] != nil
            || view.typingAttributes[.noteHasMath] != nil
            || view.typingAttributes[.noteFormula] != nil
            || view.typingAttributes[.noteDiagram] != nil
            || view.typingAttributes[.noteTable] != nil
            || view.typingAttributes[.noteImage] != nil
            || (view.typingAttributes[.foregroundColor] as? UIColor)?.cgColor.alpha == 0
            || ((view.typingAttributes[.font] as? UIFont)?.pointSize ?? size) < 1 {
            view.typingAttributes = body
        }
    }
}
#endif

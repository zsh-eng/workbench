import Foundation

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

    init(_ text: String, selection: NSRange? = nil, live: Bool = true) {
        self.selection = selection
        let raw = text as NSString
        guard live, raw.length > 0, raw.length <= 16_384 else { return }
        let all = NSRange(location: 0, length: raw.length)
        if let match = Self.heading.firstMatch(in: text, range: all) {
            level = match.range(at: 1).length
            markers.append((match.range, active(match.range)))
        } else if let match = Self.quote.firstMatch(in: text, range: all) {
            quoted = true
            markers.append((match.range, active(match.range)))
        } else if let match = Self.list.firstMatch(in: text, range: all) {
            let marker = match.range(at: 2)
            let indent = raw.substring(with: match.range(at: 1)).reduce(0) { $0 + ($1 == "\t" ? 4 - $0 % 4 : 1) }
            hanging = 0.66 * CGFloat(indent) + 1.32 + 0.64 * CGFloat(max(0, marker.length - 2))
            listMark = marker
            let task = match.range(at: 3)
            if task.length > 0 && raw.character(at: task.location + 1) != 32 && !active(match.range) {
                checked = NSRange(location: NSMaxRange(task), length: raw.length - NSMaxRange(task))
            }
        }
        if text.contains(where: { "*_~`".contains($0) }) { addInline(text, raw) }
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
            links.append(Link(range: range, label: label, target: target, syntax: wiki ? "wiki" : "markdown"))
            if label.location > range.location {
                markers.append((NSRange(location: range.location, length: label.location - range.location), active(range)))
            }
            if NSMaxRange(label) < NSMaxRange(range) {
                markers.append((NSRange(location: NSMaxRange(label), length: NSMaxRange(range) - NSMaxRange(label)), active(range)))
            }
        }
    }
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
            if following && end < text.length && [10, 13].contains(text.character(at: end)) {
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
            storage.enumerateAttributes(in: range) { old, span, _ in
                let actual = old.filter { keys.contains($0.key) }
                if (actual as NSDictionary).isEqual(to: wanted) { return }
                var attributes = old.filter { !keys.contains($0.key) }
                attributes.merge(wanted) { _, value in value }
                changes.append(Self(range: span, attributes: attributes))
            }
        }
        return changes
    }
}

#if os(iOS)
import UIKit

@MainActor
final class NoteTypography {
    private struct Style: Equatable {
        let font: String
        let size, lineHeight: CGFloat
        let live: Bool
    }

    private weak var owner: UITextView?
    private var style: Style?
    private var lastSelection: NSRange?
    private var composing: NSRange?
    private var applying = false
    private static let owned: Set<NSAttributedString.Key> = [
        .font, .kern, .paragraphStyle, .foregroundColor, .backgroundColor,
        .underlineStyle, .underlineColor, .strikethroughStyle, .strikethroughColor, .link
    ]
    private static let action = URL(string: "damai://link")!
    private static let prose = color(0x353b3c, 0xd6d9d8)
    private static let ink = color(0x191d1e, 0xeceeed)
    private static let muted = color(0x515758, 0xb8bebd)
    private static let faint = color(0x6b7172, 0xa1a6a7)
    private static let accent = color(0x136c65, 0x75c7b5)
    private static let linkRule = color(0x136c65, 0x75c7b5, alpha: 0.35, darkAlpha: 0.35)
    private static let code = color(0x18221f, 0xf1f6f4, alpha: 0.052, darkAlpha: 0.085)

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

    private func render(_ source: String, line: NoteLine, style: Style, afterHeading: Bool) -> NSMutableAttributedString {
        let m = line.metrics(font: style.font, size: style.size, lineHeight: style.lineHeight, afterHeading: afterHeading)
        let family = line.level > 0 && style.font != "serif" ? "sans" : style.font
        let weight: UIFont.Weight = line.level > 0 ? .medium : .regular
        let paragraph = NSMutableParagraphStyle()
        paragraph.minimumLineHeight = m.height
        paragraph.maximumLineHeight = m.height
        paragraph.paragraphSpacingBefore = m.before
        paragraph.paragraphSpacing = m.after
        paragraph.firstLineHeadIndent = line.quoted ? style.size : 0
        paragraph.headIndent = paragraph.firstLineHeadIndent + line.hanging * style.size
        let tint = line.quoted || line.level == 6 ? Self.muted : line.level > 0 ? Self.ink : Self.prose
        let result = NSMutableAttributedString(string: source, attributes: [
            .font: face(family, m.size, weight), .paragraphStyle: paragraph,
            .kern: m.tracking, .foregroundColor: tint
        ])
        if let list = line.listMark { result.addAttribute(.foregroundColor, value: Self.muted, range: list) }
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
        for link in line.links {
            let local = link.local
            let underline: NSUnderlineStyle = local ? .single : [.single, .patternDot]
            result.addAttributes([.foregroundColor: local ? Self.accent : tint,
                                  .underlineColor: local ? Self.linkRule : Self.faint,
                                  .underlineStyle: underline.rawValue], range: link.label)
            if !line.active(link.range) && link.followable {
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
        return result
    }

    func link(at index: Int, in view: UITextView) -> (target: String, syntax: String, range: NSRange)? {
        let text = view.textStorage.mutableString
        guard index >= 0, index < text.length,
              view.textStorage.attribute(.link, at: index, effectiveRange: nil) as? URL == Self.action else { return nil }
        let line = text.lineRange(for: NSRange(location: index, length: 0))
        let parsed = NoteLine(text.substring(with: line).trimmingCharacters(in: .newlines))
        guard let link = parsed.links.first(where: { NSLocationInRange(index - line.location, $0.label) }),
              link.followable else { return nil }
        return (link.target, link.syntax, NSRange(location: line.location + link.range.location, length: link.range.length))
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
        let next = Style(font: font, size: size, lineHeight: lineHeight, live: live)
        let reset = force || owner !== view || style != next
        let selected = !reading && live && view.isFirstResponder ? view.selectedRange : nil
        let storage = view.textStorage
        let text = storage.mutableString
        let edit = composing.map { NSUnionRange($0, editedRange ?? $0) } ?? editedRange
        let regions = NotePaint.regions(text, edit: edit, old: lastSelection, selection: selected, force: reset)
        composing = nil
        owner = view
        style = next
        lastSelection = selected
        var changes: [NotePaint] = []
        for region in regions {
            var start = region.location
            while start < NSMaxRange(region) {
                var end = 0, contentEnd = 0
                text.getLineStart(nil, end: &end, contentsEnd: &contentEnd, for: NSRange(location: start, length: 0))
                let range = NSRange(location: start, length: end - start)
                let raw = text.substring(with: NSRange(location: start, length: contentEnd - start))
                let cursor = selected.flatMap { selection -> NSRange? in
                    guard selection.location < end && NSMaxRange(selection) >= start else { return nil }
                    if selection.length == 0 { return NSRange(location: selection.location - start, length: 0) }
                    let overlap = NSIntersectionRange(range, selection)
                    guard overlap.length > 0 else { return nil }
                    return NSRange(location: overlap.location - start, length: overlap.length)
                }
                let line = NoteLine(raw, selection: cursor, live: live)
                var compact = false
                if live && raw.isEmpty && start > 0 {
                    let prior = text.lineRange(for: NSRange(location: start - 1, length: 0))
                    let prefix = NSRange(location: prior.location, length: min(prior.length, 10))
                    compact = NoteLine(text.substring(with: prefix)).level > 0
                }
                let desired = render(text.substring(with: range), line: line, style: next, afterHeading: compact)
                changes.append(contentsOf: NotePaint.changes(desired, at: start, in: storage, owning: Self.owned))
                start = end
            }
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
            || ((view.typingAttributes[.font] as? UIFont)?.pointSize ?? size) < 1 {
            let body = render(" ", line: NoteLine(""), style: next, afterHeading: false)
            view.typingAttributes = body.attributes(at: 0, effectiveRange: nil)
        }
    }
}
#endif

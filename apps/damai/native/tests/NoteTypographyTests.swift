import Foundation

// Standalone macOS checks for the source planner and its exact attribute patches.
// Compile together with apple/NoteTypography.swift. No simulator or vault needed.
@main
enum NoteTypographyTests {
    private static var failures = 0
    private static func check(_ condition: Bool, line: UInt = #line) {
        guard !condition else { return }
        print("Failed typography check at line \(line)")
        failures += 1
    }

    static func main() {
        rhythm()
        inline()
        links()
        incremental()
        if failures > 0 { exit(EXIT_FAILURE) }
        print("Note typography: rhythm, Markdown, UTF-16 links and incremental patches passed")
    }

    private static func rhythm() {
        // Reference: src/editor/rich/theme.ts at the default 15pt, 1.5 leading.
        let sizes: [CGFloat] = [27.9, 18.9, 16.8, 15.9, 15, 14.1]
        let heights: [CGFloat] = [33.48, 25.326, 22.512, 21.306, 20.1, 18.894]
        for level in 1...6 {
            let line = NoteLine(String(repeating: "#", count: level) + " Title")
            let m = line.metrics(font: "sans", size: 15, lineHeight: 1.5, afterHeading: false)
            check(line.level == level)
            check(abs(m.size - sizes[level - 1]) < 0.0001)
            check(abs(m.height - heights[level - 1]) < 0.0001)
            check(abs(m.after - m.size * 0.08) < 0.0001)
            check(abs(m.before - m.size * (level == 1 ? 0.14 : 0.32)) < 0.0001)
        }
        let title = NoteLine("# Title").metrics(font: "serif", size: 15, lineHeight: 1.5, afterHeading: false)
        check(abs(title.tracking + 0.6696) < 0.0001)
        let body = NoteLine("A").metrics(font: "sans", size: 12, lineHeight: 1.25, afterHeading: false)
        check(body.size == 12 && body.height == 15 && body.tracking == -0.12)
        let blank = NoteLine("").metrics(font: "mono", size: 15, lineHeight: 1.5, afterHeading: true)
        check(abs(blank.height - 15.9) < 0.0001 && blank.tracking == 0)
        check(NoteLine("##").level == 0 && NoteLine("####### Title").level == 0)
        check(NoteLine("# Title", selection: NSRange(location: 1, length: 0)).markers.first?.1 == true)
        check(NoteLine("# Title", selection: NSRange(location: 2, length: 0)).markers.first?.1 == false)
        check(NoteLine("> quote").quoted && NoteLine("- [x] Done").checked?.length == 4)
        check(abs(NoteLine("  12. Item").hanging - 3.28) < 0.0001)
    }

    private static func preview(_ text: String, _ selection: NSRange? = nil) -> String {
        let line = NoteLine(text, selection: selection)
        let copy = NSMutableString(string: text)
        var hidden = IndexSet()
        for (range, visible) in line.markers where !visible {
            hidden.insert(integersIn: range.location..<NSMaxRange(range))
        }
        for range in hidden.rangeView.reversed() { copy.deleteCharacters(in: NSRange(range)) }
        return copy as String
    }

    private static func inline() {
        let sample = "📘 **bold** *em* ~~strike~~ `code` [Web](https://example.org) 中文"
        let styled = NoteLine(sample)
        check(styled.inline.first?.0 == NSRange(location: 5, length: 4))
        check(styled.inline.first?.1.contains(.stronglyEmphasized) == true)
        check(preview(sample) == "📘 bold em strike code Web 中文")
        check(preview("**a _nested_ test**") == "a nested test")
        check(preview("***both***") == "both")
        check(preview("**bold and *italic***") == "bold and italic")
        check(preview("***first** then italic*") == "first then italic")
        check(preview("**_nested_** and *__more__*") == "nested and more")
        check(preview(#"\*not an em*"#) == #"\*not an em*"#)
        check(preview("x **y**", NSRange(location: 2, length: 0)) == "x **y**")
        check(preview("x **y**", NSRange(location: 7, length: 0)) == "x y")
        check(preview("x **y**", NSRange(location: 0, length: 2)) == "x y")
        check(preview("`[[inside code]]`") == "[[inside code]]")
        check(NoteLine("## **keep**", live: false).markers.isEmpty)
        check(NoteLine("# " + String(repeating: "x", count: 16_384)).markers.isEmpty)
    }

    private static func links() {
        let sample = "🌊 [[Coast/Field recordings#Start]] [[山/海|道]] [Follow](<A B.md>)"
        let links = NoteLine(sample).links
        check(links.count == 3)
        guard links.count == 3 else { return }
        check(links[0].range.location == 3 && links[0].target == "Coast/Field recordings#Start")
        check(links[1].target == "山/海" && links[1].syntax == "wiki")
        check(links[2].target == "A B.md" && links[2].syntax == "markdown")
        check(preview(sample) == "🌊 Field recordings#Start 道 Follow")
        check(preview("See [[中文]]", NSRange(location: 6, length: 0)) == "See [[中文]]")
        check(NoteLine(#"\[[escaped]] and `[[unlinked]]`"#).links.isEmpty)
        check(NoteLine("<https://example.org>").links.first?.followable == true)
        check(NoteLine("www.example.org.").links.first?.target == "https://www.example.org")
        check(NoteLine("[link](https://example.org/a_(b))").links.first?.target == "https://example.org/a_(b)")
        for target in ["javascript:b", "https://secret@example.org", "//host", "%2F%2Fhost", "file:///tmp"] {
            check(NoteLine("[x](\(target))").links.first?.followable == false)
        }
    }

    private static func incremental() {
        let text = "# A\n\n中📘\nLast" as NSString
        let edit = NSRange(location: 1, length: 0)
        check(NotePaint.regions(text, edit: edit, old: nil, selection: nil, force: false)
                     == [NSRange(location: 0, length: 5)])
        let next = NSRange(location: 10, length: 0)
        check(NotePaint.regions(text, edit: nil, old: edit, selection: next, force: false)
                     == [NSRange(location: 0, length: 4), NSRange(location: 9, length: 4)])
        check(NotePaint.regions(text, edit: nil, old: next, selection: next, force: false).isEmpty)
        let ink = NSAttributedString.Key("test.ink")
        let unrelated = NSAttributedString.Key("test.spelling")
        let source = NSMutableAttributedString(string: text as String, attributes: [ink: "body"])
        let part = NSRange(location: 5, length: 1)
        source.addAttribute(unrelated, value: "keep", range: part)
        let desired = NSMutableAttributedString(string: "中📘", attributes: [ink: "body"])
        desired.addAttribute(ink, value: "accent", range: NSRange(location: 0, length: 1))
        let patches = NotePaint.changes(desired, at: 5, in: source, owning: [ink])
        check(patches.count == 1 && patches[0].range == part)
        for patch in patches { source.setAttributes(patch.attributes, range: patch.range) }
        check(source.string == text as String)
        check(source.attribute(unrelated, at: 5, effectiveRange: nil) as? String == "keep")
        check(NotePaint.changes(desired, at: 5, in: source, owning: [ink]).isEmpty)
    }
}

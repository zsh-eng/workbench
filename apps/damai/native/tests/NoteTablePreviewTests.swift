// Staged into a simulator-only target by note-tables.sh.
#if os(iOS) && targetEnvironment(simulator)
import UIKit

@MainActor
enum NoteTablePreviewTests {
    static func launch(in window: UIWindow) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 45) { exit(2) }
        let controller = UIViewController()
        window.rootViewController = controller
        let markdown = """
        # Shore 🎙️

        Text above the table

        | Stop | Time | Fare | Equipment | Conditions |
        | --- | :---: | ---: | --- | --- |
        | [Pier](https://example.org) | 09:00 | $17 | Stereo microphones | Clear skies and calm water |
        | Kusu | 10:00 | $16 | Recorder | Low tide |

        End
        """
        let surface = WritingSurface(text: markdown, selection: NSRange(), font: "sans", size: 17, lineHeight: 1.5, live: true)
        controller.view.addSubview(surface)
        surface.frame = CGRect(x: 0, y: 0, width: 360, height: 680)
        let editor = surface.textView
        func table() -> NoteTableView? {
            editor.subviews.compactMap { $0 as? NoteTableView }.first
        }
        func settle() async {
            for _ in 0..<3 {
                surface.layoutIfNeeded()
                editor.layoutIfNeeded()
                try? await Task.sleep(for: .milliseconds(40))
            }
        }
        Task { @MainActor in
            await settle()
            guard let grid = table() else { fatalError("Missing table") }
            precondition(editor.textLayoutManager != nil && editor.text == markdown)
            precondition(grid.contentSize.width > grid.bounds.width)
            let hit = grid.cell(at: CGPoint(x: 23, y: 62))
            precondition(hit?.link?.target == "https://example.org", "Missing link")
            let target = (markdown as NSString).range(of: "Clear skies")
            guard let box = surface.tableHighlight(target) else { fatalError("Missing search hit") }
            precondition(grid.contentOffset.x > 0 && box.maxX <= editor.bounds.width)
            precondition(grid.cell(at: grid.convert(CGPoint(x: box.midX, y: box.midY), from: editor))?.range.location == target.location)
            precondition(grid.cell(at: CGPoint(x: grid.bounds.minX + 23, y: 62))?.link?.target == "https://example.org")
            surface.frame.size.width = 800
            await settle()
            guard let expanded = table() else { fatalError("Lost table on resize") }
            precondition(expanded.contentSize.width <= expanded.bounds.width + 0.5)
            surface.setLive(false)
            await settle()
            precondition(table() == nil && editor.text == markdown)
            surface.setLive(true)
            await settle()
            precondition(table() != nil && editor.text == markdown)
            editor.becomeFirstResponder()
            let amount = (markdown as NSString).range(of: "$17")
            editor.selectedRange = NSRange(location: amount.location, length: 0)
            await settle()
            precondition(table() == nil && editor.text == markdown)
            editor.insertText("8")
            await settle()
            precondition(editor.text == markdown.replacingOccurrences(of: "$17", with: "8$17"))
            editor.undoManager?.undo()
            await settle()
            precondition(editor.text == markdown, "Undo failed to preserve the source")
            editor.selectedRange = NSRange(location: 0, length: 0)
            await settle()
            precondition(table() != nil)
            editor.insertText("🌊")
            await settle()
            let shifted = (editor.text as NSString).range(of: "$17")
            precondition(shifted.location == amount.location + 2 && surface.tableHighlight(shifted) != nil)
            editor.resignFirstResponder()
            surface.removeFromSuperview()
            let history = WritingSurface(text: markdown, selection: NSRange(), font: "sans", size: 17,
                                         lineHeight: 1.5, live: true, reading: true)
            history.frame = surface.frame
            controller.view.addSubview(history)
            try? await Task.sleep(for: .milliseconds(300))
            precondition(!history.textView.isEditable && history.tableHighlight(target) != nil)
            history.showPreview("Plain text", illustrations: [])
            try? await Task.sleep(for: .milliseconds(150))
            precondition(history.textView.subviews.allSatisfy { !($0 is NoteTableView) })
            // Run the bundled Pele script and real drawing code in a TextKit
            // surface. A source-only fallback must fail the positive checks.
            history.removeFromSuperview()
            let diagram = "# Ferry 🌊\n\n```mermaid\nflowchart LR\nA[Island] --> B[Pier]\n```\n\nHome"
            let writer = WritingSurface(text: diagram, selection: NSRange(), font: "sans", size: 17,
                                        lineHeight: 1.5, live: true)
            controller.view.addSubview(writer)
            writer.frame = CGRect(x: 0, y: 0, width: 360, height: 680)
            @MainActor func charts(_ view: UIView) -> [UIImageView] {
                if let picture = view as? UIImageView, ["note.diagram", "note.inlineMath", "note.equation"].contains(picture.accessibilityIdentifier ?? "") {
                    return [picture]
                }
                return view.subviews.flatMap { charts($0) }
            }
            @MainActor func wait(_ view: UIView, count: Int = 1) async {
                for _ in 0..<40 {
                    view.layoutIfNeeded()
                    try? await Task.sleep(for: .milliseconds(50))
                    if charts(view).count == count { return }
                }
                fatalError("Expected \(count) diagrams, found \(charts(view).count)")
            }
            await wait(writer)
            let text = writer.textView
            let start = (diagram as NSString).range(of: "flowchart").location
            let preview = charts(writer)[0]
            precondition(preview.image != nil && preview.tag == start && preview.frame.width <= writer.bounds.width)
            let initial = preview.image
            precondition(text.text == diagram)
            writer.overrideUserInterfaceStyle = .dark
            try? await Task.sleep(for: .milliseconds(300))
            await wait(writer)
            precondition(charts(writer)[0].image !== initial)
            writer.setLive(false)
            await wait(writer, count: 0)
            precondition(text.text == diagram)
            writer.setLive(true)
            await wait(writer)
            writer.revealDiagramSource((diagram as NSString).range(of: "Island"))
            await wait(writer, count: 0)
            precondition((text.textStorage.attribute(.font, at: start, effectiveRange: nil) as? UIFont)?.pointSize ?? 0 > 1)
            writer.revealDiagramSource((diagram as NSString).range(of: "Home"))
            await wait(writer)
            text.becomeFirstResponder()
            text.selectedRange = NSRange(location: start, length: 0)
            await wait(writer, count: 0)
            text.insertText("bad")
            text.selectedRange = NSRange()
            try? await Task.sleep(for: .milliseconds(350))
            precondition(charts(writer).isEmpty && text.text.contains("badflowchart"))
            text.undoManager?.undo()
            text.selectedRange = NSRange()
            await wait(writer)
            precondition(text.text == diagram)
            text.insertText("🍃")
            try? await Task.sleep(for: .milliseconds(200))
            precondition(charts(writer).first?.tag == start + 2)
            text.resignFirstResponder()
            writer.removeFromSuperview()
            controller.view.addSubview(history)
            for body in ["sequenceDiagram\nA->>B: Hello", "pie\n  \"Tea\" : 4\n  \"Coffee\" : 2",
                         "classDiagram\nAnimal <|-- Dog", "stateDiagram-v2\n[*] --> Start",
                         "erDiagram\nUSER ||--o{ NOTE : owns", "graph TD\nA[Alert] --> B\nstyle A fill:red"] {
                let source = "~~~pele\n" + body + "\n~~~"
                history.showPreview(source, illustrations: [])
                await wait(history)
                precondition(history.textView.text == source && !history.textView.isEditable)
                history.showPreview("Text", illustrations: [])
                await wait(history, count: 0)
            }
            history.showPreview(diagram + "!", illustrations: [])
            history.showPreview("Latest", illustrations: [])
            try? await Task.sleep(for: .milliseconds(250))
            precondition(charts(history).isEmpty && history.textView.text == "Latest")
            let equations = #"""
            🌱 The value $x_i^2$ and \(\alpha + \beta\) are defined.

            $$
            \frac{1}{n}\sum_{i=1}^n x_i
            $$

            `$ignored$` and $\brokenCommand{x}$.

            $$1\\2$$
            $$x\tag{2}$$
            $$x\mathrlap{+y}$$
            $$x+\smash{y^2}$$

            ~~~js
            $ignored$
            ~~~
            """#
            history.removeFromSuperview()
            let maths = WritingSurface(text: equations, selection: NSRange(), font: "sans", size: 17,
                                       lineHeight: 1.5, live: true)
            controller.view.addSubview(maths)
            maths.frame = CGRect(x: 0, y: 0, width: 360, height: 680)
            let view = maths.textView
            await wait(maths, count: 3)
            let inline = (equations as NSString).range(of: "x_i^2")
            let block = (equations as NSString).range(of: #"\frac"#)
            try? await Task.sleep(for: .milliseconds(250))
            let rendered = charts(maths)
            precondition(rendered.count == 3, "Unsupported commands must stay as source")
            precondition(rendered[0].tag == inline.location && rendered[2].tag == block.location)
            precondition(rendered.allSatisfy { $0.image != nil && $0.frame.minX >= 0 && $0.frame.maxX <= 360 })
            precondition(view.text == equations)
            maths.revealDiagramSource(inline)
            await wait(maths, count: 2)
            precondition(!charts(maths).contains { $0.tag == inline.location })
            maths.revealDiagramSource(block)
            await wait(maths, count: 2)
            precondition(!charts(maths).contains { $0.tag == block.location })
            view.becomeFirstResponder()
            view.selectedRange = NSRange(location: inline.location, length: 0)
            try? await Task.sleep(for: .milliseconds(200))
            precondition(!charts(maths).contains { $0.tag == inline.location })
            view.insertText("y")
            view.selectedRange = NSRange()
            await wait(maths, count: 3)
            precondition(view.text == equations.replacingOccurrences(of: "x_i^2", with: "yx_i^2"))
            view.undoManager?.undo()
            view.selectedRange = NSRange()
            await wait(maths, count: 3)
            precondition(view.text == equations)
            view.resignFirstResponder()
            maths.setLive(false)
            await wait(maths, count: 0)
            maths.frame.size.width = 315
            maths.overrideUserInterfaceStyle = .dark
            maths.setLive(true)
            await wait(maths, count: 3)
            precondition(view.text == equations)
            maths.removeFromSuperview()
            controller.view.addSubview(history)
            history.showPreview(equations, illustrations: [])
            await wait(history, count: 3)
            precondition(!history.textView.isEditable && history.textView.text == equations)
            history.showPreview("Another revision", illustrations: [])
            await wait(history, count: 0)
            print("PASS native KaTeX, inline and display, search, code fences, source, editing, undo and history")
            // A label edit may shift the following table but must not
            // reparse the untouched paragraphs above it on each keypress.
            let long = NSMutableString(string: String(repeating: "A line of ordinary prose.\n", count: 12000)
                + diagram + "\n\nA | B\n---|---\n1|2\n")
            let index = NoteBlockIndex()
            let label = long.range(of: "Island").location
            _ = index.update(long, edit: nil, selection: NSRange(location: label, length: 0), enabled: true, reset: true)
            let begin = CACurrentMediaTime()
            for i in 0..<100 {
                long.insert("x", at: label + i)
                _ = index.update(long, edit: NSRange(location: label + i, length: 1),
                                 selection: NSRange(location: label + i + 1, length: 0), enabled: true, reset: false)
            }
            print("100 native diagram index edits with 12000 preceding lines (ms)", 1000 * (CACurrentMediaTime() - begin))
            let header = long.range(of: "A | B").location
            guard case .table = index.line(long, at: header, width: 300, size: 17, dark: false) else {
                fatalError("Lost table after diagram edits")
            }
            print("PASS native diagrams, themes, source, invalid syntax, undo, UTF-16 shifts and read-only history")
            print("PASS native table preview, links, side scrolling, search, resize, edit, undo and history")
            fflush(stdout)
            exit(0)
        }
    }
}
#endif

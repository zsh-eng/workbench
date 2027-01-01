// Staged into a simulator-only target by note-tables.sh.
#if os(iOS) && targetEnvironment(simulator)
import UIKit

@MainActor
enum NoteTablePreviewTests {
    static func launch(in window: UIWindow) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 30) { exit(2) }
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
            print("PASS native table preview, links, side scrolling, search, resize, edit, undo and history")
            fflush(stdout)
            exit(0)
        }
    }
}
#endif

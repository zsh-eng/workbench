import Foundation

#if !os(iOS)
// The app models are nested in UIKit views. Mirror just their initializers
// for the native index test without a simulator.
enum LibraryList {
    struct Row { let name: String; let depth: Int; let expanded: Bool? }
}
enum DetailsPanel {
    struct Model {
        struct Heading { let title: String; let level: Int }
        struct Link { let title: String; let muted: Bool? }
        struct Property { let label: String; let value: String }
        let headings: [Heading]
        let backlinks: [String]
        let outgoing: [Link]
        let properties: [Property]
        let history: Bool
    }
}
#endif

@main
enum NoteIndexTests {
    static func main() {
        func make(_ id: String, _ path: String, _ text: String = "") -> NativeNote {
            let stamp = NativeNote.Stamp(n: 1, actor: "me")
            return NativeNote(id: id, path: path, kind: "note", text: text, createdAt: 0, updatedAt: 1,
                              nameAt: stamp, trashAt: stamp, editedAt: stamp, deleted: false)
        }
        let page = make("a", "drafts/first.md", """
            ---
            aliases: [Home, "Example, title"]
            tags:
              - first
            ---
            🌙 Before
            # Heading 🎤 ###
            [[End#part|Here]] [local](End.md) [[A%20B]] #second
            `[[ignored]]` \\[[escaped]]
            ~~~
            # Code
            [[ignored]]
            ~~~
            Second
            ------
            [web](https://example.org/) ![[a.png]] [[missing]]
            """.replacingOccurrences(of: "\n", with: "\r\n"))
        let root = make("b", "End.md", "[[Home]] [[Example, title]]")
        let local = make("c", "drafts/End.md")
        let other = make("d", "A B.markdown")
        var deleted = make("hidden", "lost.md")
        deleted.deleted = true
        let entries = [page, root, local, other, deleted, make("png", "media/a.png"),
                       make("x", "a/same.md"), make("y", "b/same.md")]
        let index = NoteIndex(entries: entries)
        precondition(index.resolve("../End", from: page) == "b")
        precondition(index.resolve("./End", from: page) == "c")
        precondition(index.resolve("#heading", from: page) == "a")
        precondition(index.resolve("Example, title", from: root) == "a")
        precondition(index.resolve("home", from: root, syntax: "markdown") == nil)
        for bad in ["same", "lost", "%2fEnd", "../../End", "%2e%2e/%2e%2e/End", "https://example.org"] {
            precondition(index.resolve(bad, from: page) == nil, bad)
        }
        let (info, ranges, incoming, outgoing) = index.details(page)
        precondition(incoming == ["b"])
        precondition(info.headings.map(\.title) == ["Heading 🎤", "Second"])
        precondition((page.text as NSString).substring(with: ranges[0]) == "# Heading 🎤 ###")
        precondition((page.text as NSString).substring(with: ranges[1]) == "Second\r\n------")
        precondition(info.properties.contains { $0.label == "Tags" && $0.value == "first, second" })
        precondition(outgoing == ["End#part", "End.md", "A%20B", "a.png", "missing"])
        precondition(info.outgoing.first?.title == "Here" && info.outgoing.last?.muted == true)
        precondition(outgoing.indices.map { index.outgoingID($0, from: page) } == ["b", "c", "d", "png", nil])
        let closed = index.rows(expanded: [])
        precondition(closed.map(\.1) == ["a", "b", "drafts", "media", "d", "b"])
        let opened = index.rows(expanded: ["drafts"])
        precondition(opened.filter { $0.0.depth == 1 }.map(\.1) == ["c", "a"])
        var changed = page
        changed.text = "## Replacement"
        let fresh = NoteIndex(entries: [root, changed], previous: index)
        precondition(fresh.resolve("Home", from: root) == nil)
        precondition(fresh.details(changed).0.headings.map(\.title) == ["Replacement"])
        precondition(fresh.details(root).2.isEmpty)
        print("PASS native outline, clipping, links, aliases, tree and reindex")
    }
}

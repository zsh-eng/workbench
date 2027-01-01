import Foundation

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
        // Replay deterministic edit bursts against a fresh build. The
        // working copy can span several edits before an index is published.
        var seed: UInt64 = 493
        func next(_ upper: Int) -> Int {
            seed = seed &* 6364136223846793005 &+ 1
            return Int(seed >> 32) % upper
        }
        var docs = (0..<25).map { make("doc\($0)", "n\($0).md", "[[n0]]") }
        var current = NoteIndex.navigation(entries: docs)
        precondition(current.resolve("n1", from: docs[0]) == "doc1")
        for step in 0..<140 {
            var edits = Set<Int>()
            for _ in 0...next(4) {
                let i = next(docs.count)
                edits.insert(i)
                let prefix = next(6) == 0 ? "---\nalias: token\n---\n" : ""
                let name = next(docs.count)
                docs[i].text = "\(prefix)# Step \(step)\n[[n\(name)]] [[n\(name)]] [[token]] [[n\(next(docs.count))]]"
            }
            if step % 14 == 0 { docs[next(docs.count)].deleted.toggle() }
            if step % 21 == 0 {
                let i = next(docs.count)
                docs[i].path = "sub/n\(i).md"
            }
            let changed = step % 7 == 0 ? nil : edits.map { docs[$0] }
            current = NoteIndex(entries: docs, previous: current, changed: changed)
            let reference = NoteIndex(entries: docs)
            for doc in docs where !doc.deleted {
                let a = current.details(doc), b = reference.details(doc)
                precondition(a.1 == b.1 && a.2 == b.2 && a.3 == b.3, "graph at step \(step)")
                for row in a.3.indices {
                    precondition(current.outgoingID(row, from: doc) == reference.outgoingID(row, from: doc))
                }
            }
        }
        print("PASS native outline, clipping, links, aliases, tree and reindex")
    }
}

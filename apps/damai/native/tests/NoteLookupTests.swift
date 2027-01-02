import Foundation

@main
enum NoteLookupTests {
    static func main() async throws {
        func note(_ n: Int, _ text: String) -> NativeNote {
            let stamp = NativeNote.Stamp(n: 1, actor: "local")
            return NativeNote(id: String(n), path: "Coast/Note \(n).md", kind: "note", text: text,
                              createdAt: 0, updatedAt: Int64(n), nameAt: stamp, trashAt: stamp,
                              editedAt: stamp, deleted: false)
        }
        let lookup = NoteLookup()
        var nested = note(1, "")
        nested.path = "Research/Café/reading.md"
        var archived = note(2, "")
        archived.path = "Private/retired.md"
        archived.deleted = true
        var alternate = note(3, "")
        alternate.path = "Projects/Café/book.md"
        let folders = await lookup.folders(["1": nested, "2": archived, "3": alternate], excluding: nested.folder)
        precondition(folders.map(\.row.id) == ["", "Projects", "Projects/Café", "Research"])
        let matching = try await lookup.destinations("cafe", in: folders, excluding: nested.folder)
        precondition(matching.rows.first?.id == "Projects/Café")
        let fuzzy = try await lookup.destinations("rsch", in: folders, excluding: nested.folder)
        precondition(fuzzy.rows.first?.id == "Research")
        let exact = try await lookup.destinations("projects/café", in: folders, excluding: nested.folder)
        precondition(exact.rows.count == 1 && exact.rows.first?.id == "Projects/Café")
        var oldIdeas = note(4, "")
        oldIdeas.path = "Archive/Ideas/history.md"
        var ideas = note(5, "")
        ideas.path = "Ideas/new.md"
        let duplicate = await lookup.folders(["4": oldIdeas, "5": ideas], excluding: "")
        precondition(duplicate.map(\.row.id) == ["Archive", "Archive/Ideas", "Ideas"])
        for query in ["Ideas", "ideas"] {
            let hits = try await lookup.destinations(query, in: duplicate, excluding: "")
            precondition(hits.rows.map(\.id) == ["Ideas", "Archive/Ideas"])
        }
        let create = try await lookup.destinations("New/Project", in: [], excluding: "")
        precondition(create.rows.first?.createFolder == true && create.rows.first?.id == "New/Project")
        for invalid in ["", "/outside", "Team/../Files", ".hidden", "Research/Café", "A//B", "A\\B"] {
            let page = try await lookup.destinations(invalid, in: folders, excluding: nested.folder)
            precondition(!page.rows.contains(where: \.createFolder))
        }

        let docs = (0..<100).map { i in
            note(i, "Common heading\n" + (i == 42 ? "🎵 Café ⑫ フェリー" : "Entry \(i)"))
        }
        var entries = Dictionary(uniqueKeysWithValues: docs.map { ($0.id, $0) })
        await lookup.prepare(entries)
        let order = await lookup.ordered(entries, recent: ["12", "12", "7"])
        let ranked = try await lookup.results("Note 1", text: false, in: order)
        precondition(ranked.rows.prefix(2).map(\.id) == ["1", "12"])
        let empty = try await lookup.results("", text: false, in: order)
        precondition(empty.rows.prefix(3).map(\.id) == ["12", "7", "99"])
        let query = "CoMMon"
        var ids = [String]()
        var cursor: Int? = 0
        while let start = cursor {
            let page = try await lookup.results(query, text: true, in: order, start: start)
            precondition(page.rows.count <= 24)
            ids.append(contentsOf: page.rows.map(\.id))
            cursor = page.next
        }
        precondition(ids == empty.rows.map(\.id))
        for (term, exact) in [("CAFE", "Café"), ("12 フェリー", "⑫ フェリー"), ("🎵", "🎵")] {
            let page = try await lookup.results(term, text: true, in: order)
            precondition(page.rows.count == 1)
            let hit = page.rows[0]
            precondition(hit.id == "42")
            precondition((docs[42].text as NSString).substring(with: hit.target!) == exact)
        }
        // Same ID/time, a decomposed spelling, and a new position. A warm
        // session must still point at its original exact source.
        entries["42"] = note(42, "A cafe\u{301} 🎵")
        await lookup.update([entries["42"]!])
        let updated = await lookup.ordered(entries, recent: [])
        let moved = try await lookup.results("🎵", text: true, in: updated)
        precondition(moved.rows[0].target?.location == 8)
        let old = try await lookup.results("🎵", text: true, in: order)
        precondition(old.rows[0].target?.location == 15)
        entries["42"]?.deleted = true
        await lookup.prepare(entries)
        let latest = await lookup.ordered(entries, recent: ["42"])
        let erased = try await lookup.results("🎵", text: true, in: latest)
        precondition(erased.rows.isEmpty)
        // Compare the candidate filter and paging to a source scan. Include
        // short needles, fullwidth forms, combining accents, CJK and emoji.
        var seed: UInt64 = 291
        func rand(_ limit: Int) -> Int {
            seed = seed &* 6364136223846793005 &+ 1
            return Int(seed >> 32) % limit
        }
        let terms = ["海", "Café", "e\u{301}", "FOO", "１２", "✏️", "Ⓓ", "🚲", "foo 🚲", "🏖️", "海岸", "mañana"]
        var corpus = [String: NativeNote]()
        for i in 0..<76 {
            corpus[String(i)] = note(i, (0..<9).map { _ in terms[rand(terms.count)] }.joined(separator: " "))
        }
        await lookup.prepare(corpus)
        for step in 0..<96 {
            let id = rand(corpus.count)
            let change = note(id, terms[rand(terms.count)])
            corpus[change.id] = change
            await lookup.update([change])
            let term = terms[rand(terms.count)]
            let order = await lookup.ordered(corpus, recent: [])
            var results = [String]()
            var cursor: Int? = 0
            while let start = cursor {
                let page = try await lookup.results(term, text: true, in: order, start: start)
                results.append(contentsOf: page.rows.map(\.id))
                cursor = page.next
            }
            let reference = order.filter { JournalSnippet.messageRange(in: $0.source!, query: term) != nil }
            precondition(results == reference.map(\.row.id), "query \(term) at step \(step)")
        }
        print("PASS native lookup, ranked pages, source ranges, stale snapshots and seeded search comparisons")
    }
}

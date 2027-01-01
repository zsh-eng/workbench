import Foundation

@main
enum NoteCatalogTests {
    static func note(_ id: String, _ text: String) -> NativeNote {
        let stamp = NativeNote.Stamp(n: 1, actor: "local")
        return NativeNote(id: id, path: "\(id).md", kind: "note", text: text, createdAt: 0,
                          updatedAt: 0, nameAt: stamp, trashAt: stamp, editedAt: stamp, deleted: false)
    }

    static func verify(_ index: NoteIndex, against entries: [NativeNote]) {
        let expected = NoteIndex(entries: entries)
        precondition(index.content.keys == expected.content.keys)
        for entry in entries where !entry.deleted {
            let left = index.details(entry), right = expected.details(entry)
            precondition(left.1 == right.1 && left.2 == right.2 && left.3 == right.3)
            precondition(left.0.headings.map(\.title) == right.0.headings.map(\.title))
            precondition(left.0.properties.map(\.value) == right.0.properties.map(\.value))
            precondition(index.content[entry.id]?.source.utf8.elementsEqual(entry.text.utf8) == true)
        }
    }

    static func main() async throws {
        let fm = FileManager.default
        let directory = fm.temporaryDirectory.appending(path: UUID().uuidString)
        try fm.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: directory) }
        let file = directory.appending(path: "outline.cache")
        let catalog = NoteCatalog(directory: directory)
        var entries = [
            note("a", "café\n# Header 🌅\n[[b]] #tag\nThis line belongs only to the note"),
            note("b", "---\naliases: [Coast]\n---\n## Another\n[[a]]"),
            note("c", "[[Coast]]")
        ]
        verify(await catalog.build(entries: entries), against: entries)
        let initial = try Data(contentsOf: file)
        precondition(initial.range(of: Data("This line belongs only to the note".utf8)) == nil)
        let before = Date(timeIntervalSince1970: 1_000_000)
        try fm.setAttributes([.modificationDate: before], ofItemAtPath: file.path)
        let warm = await catalog.build(entries: entries)
        verify(warm, against: entries)
        let stamp = try fm.attributesOfItem(atPath: file.path)[.modificationDate] as? Date
        precondition(stamp == before, "A warm open should not touch the cache")

        // Different UTF-16 lengths can compare equal in Swift. Even with
        // unchanged clocks a stale range must never reach the editor.
        entries[0].text = entries[0].text.decomposedStringWithCanonicalMapping
        entries[1].path = "moved.md"
        let edited = await NoteIndex.build(entries: entries, previous: warm)
        verify(edited, against: entries)
        let unchanged = try Data(contentsOf: file)
        precondition(unchanged == initial)
        verify(await catalog.build(entries: entries), against: entries)
        entries[1].deleted = true
        entries.append(note("d", "---\naliases: [Coast]\n---\n# New"))
        let reopened = await catalog.build(entries: entries)
        verify(reopened, against: entries)
        precondition(reopened.outgoingID(0, from: entries[2]) == "d")

        // Exercise stale, missing, truncated, silently altered and unwritable caches.
        var damaged = initial
        damaged[damaged.count / 2] ^= 1
        for bytes in [initial, Data(), Data(initial.prefix(64)), damaged] {
            try bytes.write(to: file, options: .atomic)
            verify(await catalog.build(entries: entries), against: entries)
            let fresh = try Data(contentsOf: file)
            precondition(fresh != bytes)
        }
        // Replay missed saves, restores and duplicate names against a
        // cold oracle. Never use editedAt or the path as content identity.
        var seed: UInt64 = 0x5a11
        func next(_ n: Int) -> Int {
            seed = seed &* 6364136223846793005 &+ 1442695040888963407
            return Int((seed >> 32) % UInt64(n))
        }
        for i in 0..<96 {
            let slot = next(entries.count)
            switch next(5) {
            case 0: entries[slot].deleted.toggle()
            case 1: entries[slot].path = "folder\(next(3))/\(entries[slot].id).md"
            case 2: entries[slot].text = "# 🔭 \(i)\n[[\(entries[next(entries.count)].id)]]"
            case 3: entries[slot].text = "---\naliases: [Coast]\n---\n[[a]]"
            default: try initial.write(to: file, options: .atomic)
            }
            verify(await catalog.build(entries: entries), against: entries)
        }
        try fm.removeItem(at: file)
        try fm.createDirectory(at: file, withIntermediateDirectories: false)
        verify(await catalog.build(entries: entries), against: entries)
        print("Note catalog warm, stale and damaged cache recovery passed")
    }
}

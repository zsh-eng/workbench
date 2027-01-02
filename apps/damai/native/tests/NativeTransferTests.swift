import Foundation

@main
enum NativeTransferTests {
    static func main() async throws {
        let fm = FileManager.default
        let root = fm.temporaryDirectory.appending(path: UUID().uuidString)
        let home = root.appending(path: "Notes")
        let folder = root.appending(path: "Input")
        let source = folder.appending(path: "Folder/Greek.md")
        try fm.createDirectory(at: source.deletingLastPathComponent(), withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: root) }

        let vault = NativeVault(home: home)
        let first = try await vault.start { _ in false }
        precondition(first.notes.isEmpty && first.manifest.active != "sample")
        precondition(first.manifest.profiles.first?.name == "My vault")
        let stamp = Date(timeIntervalSince1970: 1_650_000_000.125)
        let markdown = Data("\u{feff}ε\r\nζ\r雪\n🦉\re\u{301}\r\n".utf8)
        try markdown.write(to: source)
        try fm.setAttributes([.modificationDate: stamp], ofItemAtPath: source.path)
        let image = Data([0, 255, 1, 2])
        try image.write(to: folder.appending(path: "Picture.png"))
        try image.write(to: folder.appending(path: "Broken.md"))
        try Data("journal.json\0secret".utf8).write(to: folder.appending(path: "renamed.bin"))
        try fm.createSymbolicLink(at: folder.appending(path: "Link.md"), withDestinationURL: source)
        for dir in [".hidden", "node_modules", "__pycache__", "Backup"] {
            let child = folder.appending(path: dir)
            try fm.createDirectory(at: child, withIntermediateDirectories: true)
            try markdown.write(to: child.appending(path: "private.md"))
            if dir == "Backup" { try image.write(to: child.appending(path: "journal.sha256")) }
        }
        let oversize = folder.appending(path: "Too big.txt")
        try Data().write(to: oversize)
        let handle = try FileHandle(forWritingTo: oversize)
        try handle.truncate(atOffset: 8 * 1024 * 1024 + 1)
        try handle.close()
        let (loaded, skipped) = try await vault.ingest([folder])
        precondition(skipped == 8 && loaded.notes.count == first.notes.count + 2)
        let note = loaded.notes.first { $0.path == "Folder/Greek.md" }!
        let picture = loaded.notes.first { $0.path == "Picture.png" }!
        precondition(note.text == "ε\nζ\n雪\n🦉\ne\u{301}\n")
        precondition(note.updatedAt == 1_650_000_000_125 && note.exported == markdown)
        try Data("overwritten".utf8).write(to: source)
        let (again, paths) = try await vault.importReport([folder])
        precondition(paths.contains("Folder/Greek.md") && paths.contains("Broken.md"))
        let skippedAgain = paths.count
        precondition(skippedAgain == 10 && again.notes.count == loaded.notes.count)
        try fm.removeItem(at: folder)

        for (entry, data) in [(note, markdown), (picture, image)] {
            let file = try await vault.export(entry)
            defer { try? fm.removeItem(at: file.deletingLastPathComponent()) }
            let actual = try Data(contentsOf: file)
            let info = try file.resourceValues(forKeys: [.contentModificationDateKey])
            precondition(actual == data && file.lastPathComponent == (entry.path as NSString).lastPathComponent)
            precondition(Int64((info.contentModificationDate!.timeIntervalSince1970 * 1000).rounded()) == entry.updatedAt)
        }
        let changed = try await vault.update(note, text: note.text + "😀\n")
        let restarted = NativeVault(home: home)
        let reopened = try await restarted.start { _ in fatalError("Retried migration") }
        let restored = reopened.notes.first { $0.id == note.id }!
        precondition(changed.snapshot != nil && restored.snapshot == changed.snapshot && restored.text == changed.text)
        let original = try await restarted.bytes(picture.asset!)
        precondition(original == image)

        let personal = try await restarted.newVault("One")
        let profile = personal.manifest.active
        let sampleNote = try await restarted.create(path: "foo.md", text: "Preserved")
        let moved = try await restarted.update(sampleNote, path: "Research/foo.md")
        precondition(moved.id == sampleNote.id && moved.path == "Research/foo.md" && moved.text == sampleNote.text)
        for invalid in ["../foo.md", "/Research/foo.md", "Research//foo.md", ".hidden/foo.md"] {
            do {
                _ = try await restarted.update(moved, path: invalid)
                fatalError("Accepted invalid destination")
            } catch is NativeVault.Problem {}
        }
        for (original, typed, expected) in [
            ("foo.md", "Renamed", "Renamed.md"),
            ("foo.md", "Renamed.md", "Renamed.md"),
            ("foo.MD", "Renamed.md", "Renamed.MD"),
            ("foo.markdown", "Two.parts", "Two.parts.markdown"),
            ("foo.txt", "Renamed", "Renamed.txt")
        ] {
            var note = moved
            note.path = "Research/" + original
            let updated = try note.renamedPath(typed)
            precondition(updated == "Research/" + expected)
        }
        for invalid in ["", " ", ".secret", "Nested/Title", "Nested\\Title", "../foo"] {
            do {
                _ = try moved.renamedPath(invalid)
                fatalError("Title escaped its folder")
            } catch is NativeVault.Problem {}
        }
        _ = try await restarted.create(path: "Research/Taken.md")
        do {
            _ = try await restarted.update(moved, path: moved.renamedPath("Taken"))
            fatalError("Overwrote an existing filename")
        } catch is NativeVault.Problem {}
        let renamedNote = try await restarted.update(moved, path: moved.renamedPath("Renamed"))
        precondition(renamedNote.id == moved.id && renamedNote.text == moved.text && renamedNote.path == "Research/Renamed.md")
        do {
            _ = try await restarted.update(moved, path: "Elsewhere/foo.md")
            fatalError("Moved a stale version")
        } catch is NativeVault.Problem {}
        let renamed = try await restarted.renameVault("Two", id: profile)
        precondition(renamed.active == profile && renamed.profiles.last?.name == "Two")
        try await restarted.beginSync(profile: profile)
        do {
            _ = try await restarted.renameVault("Blocked", id: profile)
            fatalError("Renamed while reconciling")
        } catch is NativeVault.Problem {}
        await restarted.endSync()
        do {
            _ = try await restarted.renameVault("My vault", id: profile)
            fatalError("Accepted duplicate name")
        } catch is NativeVault.Problem {}

        let migratedHome = root.appending(path: "Migrated")
        let migrated = NativeVault(home: migratedHome)
        let result = try await migrated.start { stage in
            for name in ["entries", "objects", "drafts", "history", "departures"] {
                try FileManager.default.createDirectory(at: stage.appending(path: "0/" + name), withIntermediateDirectories: true)
            }
            try Data(#"{"profiles":[{"name":"Old","id":"old","directory":"0"}],"active":"old"}"#.utf8)
                .write(to: stage.appending(path: "manifest.json"))
            try JSONEncoder().encode(restored).write(to: stage.appending(path: "0/entries/0.json"))
            try JSONEncoder().encode(picture).write(to: stage.appending(path: "0/entries/1.json"))
            try image.write(to: stage.appending(path: "0/objects/" + picture.asset!.digest))
            for (dir, body) in [("drafts", "draft"), ("departures", "most recent"), ("history", "old text")] {
                try JSONSerialization.data(withJSONObject: ["id": note.id, "text": body, "at": 123])
                    .write(to: stage.appending(path: "0/\(dir)/0.json"))
            }
            return true
        }
        let copies = result.notes.filter { $0.path.hasPrefix("Recovered/") }
        precondition(Set(copies.map(\.text)) == ["draft", "most recent"])
        precondition(result.notes.first { $0.id == note.id }?.snapshot == changed.snapshot)
        precondition(fm.fileExists(atPath: migratedHome.appending(path: "0/history/0.json").path))
        for name in ["Folder", "Folder/Greek.md/child", "C:/outside", "nOde_Modules/index", "Folder/Greek.MD"] {
            do {
                if name == "Folder" { _ = try await vault.create(path: name, asset: picture.asset) }
                else { _ = try await vault.create(path: name) }
                preconditionFailure("Accepted conflicting path")
            } catch is NativeVault.Problem {}
        }
        let fresh = NativeVault(home: migratedHome)
        let page = await fresh.openingPage { _ in note.id }
        precondition(page?.profile == result.manifest.active && page?.note.snapshot == changed.snapshot)
        let assetPage = await fresh.openingPage { _ in picture.id }
        precondition(assetPage == nil)
        let next = try await migrated.newVault("Personal")
        let wrongProfile = await fresh.openingPage { _ in note.id }
        precondition(wrongProfile == nil)
        precondition(next.notes.isEmpty)
        let originalAgain = try await migrated.select(result.manifest.active)
        precondition(originalAgain.notes.count == result.notes.count)
        print("PASS native import, exact export, duplicate and private skips, durable saves, restart and migration")
    }
}

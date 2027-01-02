import Foundation

@main
enum NoteSyncTests {
    static func main() async throws {
        if CommandLine.arguments.count > 1 {
            try await integration(URL(fileURLWithPath: CommandLine.arguments[1]))
        } else {
            try await simulate()
        }
    }

    static func check(_ value: Bool, _ label: String = #function) {
        precondition(value, label)
    }

    static func rejects(_ action: () async throws -> Void) async {
        do { try await action(); preconditionFailure("Unexpected sync success") }
        catch {}
    }

    static func simulate() async throws {
        let key = String(repeating: "A", count: 32)
        for address in ["http://remote", "https://good@example.com", "https://example.com/a",
                        "https://example.com?key", "https://example.com#secret", "https://example.com:0"] {
            await rejects { _ = try NotePair(address: address, token: key) }
        }
        await rejects { _ = try NotePair(address: "https://example.com", token: "short") }
        let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let vault = NativeVault(home: root)
        let first = try await vault.start { _ in false }
        try await vault.beginSync(profile: first.manifest.active)
        await vault.endSync()
        await rejects { try await vault.beginSync(profile: "sample") }
        let active = try await vault.newVault("Offline").manifest.active
        let edit = try await vault.create(path: "Draft", text: "abc")
        try await vault.beginSync(profile: active)
        await rejects { _ = try await vault.select(first.manifest.active) }
        await rejects { _ = try await vault.newVault("Switch") }
        try await vault.publishSynced(edit)
        let concurrent = try await vault.update(edit, text: "abc!")
        check(!concurrent.sameRevision(as: edit) && concurrent.syncedGeneration == nil)
        await rejects { _ = try await vault.update(edit, text: "stale") }
        await vault.endSync()

        var before = edit
        before.nameAt = .init(n: 5, actor: "e\u{301}")
        var after = before
        after.nameAt = .init(n: 5, actor: "é")
        after.path = "Renamed.md"
        let merged = try before.merging(verified: after)
        check(before.nameAt != after.nameAt && merged.path == after.path)
        check(!before.sameRevision(as: merged) && merged.sameRevision(as: after))

        var seed = UInt64(ProcessInfo.processInfo.environment["DAMAI_NOTE_SYNC_SEED"] ?? "") ?? 1471
        let runs = Int(ProcessInfo.processInfo.environment["DAMAI_NOTE_SYNC_CASES"] ?? "") ?? 100
        print("DAMAI_NOTE_SYNC_SEED=\(seed) DAMAI_NOTE_SYNC_CASES=\(runs)")
        func next(_ n: Int) -> Int {
            seed = seed &* 6364136223846793005 &+ 1442695040888963407
            return Int((seed >> 32) % UInt64(n))
        }
        let samples = ["", "🦉", "🐣👩🏽‍💻", "é", "e\u{301}", "文", "line\nline\n"]
        for i in 0..<runs {
            let body = (0..<7).map { _ in samples[next(samples.count)] }.joined()
            let base = try await vault.create(path: "Test\(i)", text: "a" + body + "z", at: 1000)
            var branches = [NativeNote]()
            for branch in 0..<3 {
                var copy = base
                let prefix = branch == 0 ? "←" : ""
                let suffix = branch == 1 ? "→" : ""
                let text = prefix + base.text + suffix
                if text != base.text {
                    copy.snapshot = try NoteHistory.edit(id: copy.id, before: base.text, snapshot: nil,
                                                         after: text, at: Int64(1234 + branch))
                    copy.text = text
                    copy.editedAt = .init(n: 2, actor: String(branch))
                } else {
                    copy.nameAt = .init(n: 2, actor: "2")
                    copy.path = "Moved.md"
                    copy.trashAt = .init(n: 3, actor: "2")
                    copy.deleted = true
                }
                try copy.validatedForSync()
                branches.append(copy)
            }
            // Delayed deliveries, duplicate replies and JSON checkpoints.
            var schedule = [0, 1, 2] + (0..<10).map { _ in next(3) }
            var local = base
            while !schedule.isEmpty {
                let replica = branches[schedule.remove(at: next(schedule.count))]
                local = try local.merging(verified: replica)
                if next(3) == 1 {
                    local = try JSONDecoder().decode(NativeNote.self, from: JSONEncoder().encode(local))
                }
            }
            check(local.text.utf8.elementsEqual(("←" + base.text + "→").utf8))
            check(local.deleted && local.path == "Moved.md" && local.editedAt.actor == "1")
            try local.validatedForSync()
            var bad = local
            bad.text += "!"
            await rejects { try bad.validatedForSync() }
            bad = local
            bad.path = "../escape.md"
            await rejects { try bad.validatedForSync() }
        }
        print("PASS native Notes clocks, Loro convergence, replay, stale writes and vault fencing")
    }

    static func integration(_ root: URL) async throws {
        func set(_ value: String) throws {
            try value.write(to: root.appending(path: "fault"), atomically: true, encoding: .utf8)
        }
        let endpoint = try String(contentsOf: root.appending(path: "address"), encoding: .utf8)
        let key = try String(contentsOf: root.appending(path: "key"), encoding: .utf8)
        let pair = try NotePair(address: endpoint, token: key)
        let hub = try await pair.identify()
        let home = root.appending(path: "ios")
        var phone = NativeVault(home: home)
        _ = try await phone.start { _ in false }
        let id = try await phone.newVault("Local").manifest.active
        let original = try await phone.create(path: "Draft", text: "中🌒文")
        for i in 0..<204 { _ = try await phone.create(path: "Shelf/\(i)", text: "a\(i)") }
        let payload = Data([1, 2, 3, 4, 5])
        let file = root.appending(path: "photo.jpg")
        try payload.write(to: file)
        _ = try await phone.ingest([file])
        func sync(_ rescan: Bool = false) async throws {
            try await phone.syncNotes(profile: id, pair: pair, expecting: hub, rescan: rescan)
        }

        for mode in ["redirect", "wrong-hub", "bad-cursor", "bad-item", "lost-post"] {
            try set(mode)
            await rejects { try await sync() }
            check(try await phone.syncStatus(profile: id).pending == 206, mode)
        }
        // The first POST was committed, then its response was lost. Reopen
        // the app, deliver the same page and verify the retry drains safely.
        phone = NativeVault(home: home)
        _ = try await phone.start { _ in false }
        try set("")
        try await sync()
        check(try await phone.syncStatus(profile: id).pending == 0)
        try set("wrong-hub")
        await rejects { try await sync() }
        try set("cursor-behind")
        await rejects { try await sync() }
        try set("")
        try await sync(true)
        let latest = await phone.library.notes.first { $0.id == original.id }!
        _ = try await phone.update(latest, text: "←中🌒文")
        try set("desktop")
        try await sync()
        let merged = await phone.library.notes.first { $0.id == original.id }!
        check(merged.text == "←中🌒文→" && merged.path == "Desktop.md" && merged.deleted)
        check(try await phone.syncStatus(profile: id).pending == 0)

        // Pause after the hub commits. A delayed receipt is only valid for
        // the uploaded revision, even if the foreground task has kept typing.
        let active = phone
        let draft = await active.library.notes.first { $0.path == "Shelf/90.md" }!
        let offered = try await active.update(draft, text: "offered")
        try set("hold")
        let uploading = Task {
            try await active.syncNotes(profile: id, pair: pair, expecting: hub)
        }
        let held = root.appending(path: "held")
        for _ in 0..<500 {
            if FileManager.default.fileExists(atPath: held.path) { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        check(FileManager.default.fileExists(atPath: held.path))
        _ = try await active.update(offered, text: "typed while syncing")
        try set("")
        try await uploading.value
        check(try await active.syncStatus(profile: id).pending == 0)

        let tablet = NativeVault(home: root.appending(path: "tablet"))
        _ = try await tablet.start { _ in false }
        let second = try await tablet.newVault("Mirror").manifest.active
        try set("corrupt")
        await rejects { try await tablet.syncNotes(profile: second, pair: pair, expecting: hub) }
        check(await tablet.library.notes.allSatisfy { $0.asset == nil })
        try set("")
        try await tablet.syncNotes(profile: second, pair: pair, expecting: hub)
        let mirror = await tablet.library
        check(mirror.notes.count == 206)
        check(mirror.notes.first { $0.id == draft.id }?.text == "typed while syncing")
        check(mirror.notes.first { $0.id == original.id }?.text == merged.text)
        check(try await tablet.bytes(mirror.notes.compactMap(\.asset).first!) == payload)
        check(try await tablet.syncStatus(profile: second).pending == 0)
        let binding = try String(contentsOf: home.appending(path: "1/notes-sync.json"), encoding: .utf8)
        check(!binding.contains(key))
        print("PASS Swift ↔ Bun Notes hub, HTTP failures, paging, retry, verified media, simultaneous desktop edits and restart")
    }
}

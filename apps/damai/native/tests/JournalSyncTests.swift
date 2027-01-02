import Foundation

private struct Failed: Error, CustomStringConvertible {
    let description: String
    init(_ line: Int) { description = "assertion failed at line \(line)" }
}

private func check(_ condition: Bool, _ line: Int = #line) throws {
    if !condition { throw Failed(line) }
}

private func rejects<E: Error & Equatable>(_ reason: E, _ line: Int = #line,
                                           _ block: () async throws -> Void) async throws {
    do { try await block() }
    catch let error as E where error == reason { return }
    throw Failed(line)
}

private struct Hub: Decodable {
    let direct, proxy, id: String
}

private extension JournalLocal {
    func state() throws -> String? { try database().one("SELECT value FROM settings WHERE key='sync'") }

    func add(_ records: [JournalRecord], local: Bool = true) throws {
        let db = try database()
        try db.transaction { for record in records { try append(db, record, local: local) } }
    }

    func damage(_ file: JournalFile, replacement: Data? = nil) throws {
        let db = try database()
        if let replacement {
            try db.run("UPDATE objects SET content=? WHERE digest=?", [.data(replacement), .s(file.digest)])
        } else {
            try db.run("DELETE FROM objects WHERE digest=?", [.s(file.digest)])
        }
    }
}

private func id(_ n: Int) -> String { String(format: "12345678-c504-4c57-a652-%012llx", Int64(n)) }
private func text(_ value: String) -> JournalBody { JournalBody(kind: .text, text: value) }
private func entry(_ n: Int, _ parents: [JournalRecord] = []) throws -> JournalRecord {
    try JournalRecord.make(body: text("雨 \(n) — café e\u{301} 🐋\n\0"), author: id(14_000 + n % 3),
                           parents: parents, now: Date(timeIntervalSince1970: 1_700_000_000), id: id(n))
}

@main
private struct JournalSyncTests {
    let root: URL
    let hub: Hub
    let key: String
    var pair: JournalPairing { JournalPairing(address: hub.direct, token: key) }
    var proxy: JournalPairing { JournalPairing(address: hub.proxy, token: key) }
    func replica(_ name: String) -> JournalLocal { JournalLocal(home: root.appending(path: name)) }

    static func main() async {
        do {
            let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
            let fm = FileManager.default
            try fm.createDirectory(at: root, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
            defer { try? fm.removeItem(at: root) }
            let key = UUID().uuidString
            try check(fm.createFile(atPath: root.appending(path: "key").path, contents: Data(key.utf8),
                                    attributes: [.posixPermissions: 0o600]))
            let process = Process(), pipe = Pipe()
            process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
            let script = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appending(path: "journal-sync-hub.ts")
            process.arguments = ["bun", "--no-env-file", script.path]
            process.currentDirectoryURL = root
            process.standardOutput = pipe
            let env = ProcessInfo.processInfo.environment
            process.environment = ["PATH": env["PATH"] ?? "", "HOME": root.path, "DAMAI_TEST_FIXTURE": root.lastPathComponent]
            try process.run()
            defer {
                if process.isRunning { process.terminate() }
                process.waitUntilExit()
            }
            let hub = try JSONDecoder().decode(Hub.self, from: pipe.fileHandleForReading.availableData)
            let suite = Self(root: root, hub: hub, key: key)
            try await suite.pairing()
            try await suite.history()
            try await suite.media()
            try await suite.localRecovery()
            try await suite.concurrent()
            try await suite.replies()
            let replay = env["DAMAI_JOURNAL_SYNC_SEED"]
            guard let first = UInt64(replay ?? "301"),
                  let count = Int(env["DAMAI_JOURNAL_SYNC_CASES"] ?? (replay == nil ? "3" : "1")),
                  (1...32).contains(count) else { throw Failed(#line) }
            for n in 0..<count {
                let seed = first &+ UInt64(n)
                do { try await suite.simulate(seed, n) }
                catch { print("DAMAI_JOURNAL_SYNC_SEED=\(seed)"); throw error }
            }
            try await suite.fork()
            print("Journal sync checks passed real hub and \(count) three-writer schedules")
        } catch {
            print("Journal native sync failed: \(error)")
            exit(1)
        }
    }

    func fault(_ value: String = "") throws {
        try Data(value.utf8).write(to: root.appending(path: "fault"), options: .atomic)
        try Data().write(to: root.appending(path: "calls"))
    }

    func calls() throws -> [Substring] {
        try String(contentsOf: root.appending(path: "calls"), encoding: .utf8).split(separator: "\n")
    }

    func pairing() async throws {
        let db = replica("first")
        for bad in ["http://example.com", "http://localhost", "http://127.0.0.1.bad", "https://x:y@example.com",
                    "https://x?q", "https://x/#", "https://x:0", "https://x/%20", "https://x\r\ny"] {
            try await rejects(JournalSyncError.address) {
                precondition(JournalPairing.setupOrigin(bad) == nil)
                _ = try await db.connect(JournalPairing(address: bad, token: key))
            }
        }
        try await rejects(JournalSyncError.key) {
            _ = try await db.connect(JournalPairing(address: hub.direct, token: "x"))
        }
        try await rejects(JournalSyncError.refused(403)) {
            _ = try await db.connect(JournalPairing(address: hub.direct, token: UUID().uuidString))
        }
        try fault("redirect")
        try await rejects(JournalSyncError.refused(307)) { try await db.sync(proxy) }
        try fault("oversize")
        try await rejects(JournalSyncError.invalid) { try await db.sync(proxy) }
        try check(try await db.syncCounts() == JournalSyncCounts())
        try check(try await db.connect(pair) == hub.id)
        try check(try await db.state()?.contains(key) == false)
        try await db.add([entry(1)])
        try fault("identity")
        try await rejects(JournalProblem.disconnected) { try await db.sync(proxy) }
        try check(try calls() == ["hello"])
        try check(try await db.syncCounts() == JournalSyncCounts(pending: 1, backfilling: true, hub: hub.id))
    }

    func history() async throws {
        let writer = replica("first")
        let initial = replica("initial")
        try await initial.add([entry(701, [entry(1)])], local: false)
        try await initial.connect(pair)
        let start = try await initial.state()
        try await rejects(JournalProblem.invalid) { try await initial.sync(pair) }
        try check(try await initial.state() == start)
        try await writer.add((2...108).map { try entry($0) })
        try fault("lost-POST")
        try await rejects(JournalSyncError.refused(503)) { try await writer.sync(proxy) }
        try check(try await writer.syncCounts().pending == 108)
        try await replica("first").sync(pair)
        try check(try await writer.syncCounts().pending == 0)
        let witness = try await writer.state()
        try fault("regress")
        try await rejects(JournalSyncError.history) { try await writer.sync(proxy) }
        try check(try await writer.state() == witness)
        let reader = replica("cold")
        try fault("malformed")
        try await rejects(JournalSyncError.invalid) { try await reader.sync(proxy) }
        try fault("bad-parent")
        try await rejects(JournalProblem.invalid) { try await reader.sync(proxy) }
        try check(try await reader.page().isEmpty)
        try fault("stop-before")
        try await rejects(JournalSyncError.refused(503)) { try await reader.sync(proxy) }
        try check(try calls().prefix(3) == ["hello", "newest", "before"])
        try check(try await reader.syncCounts().backfilling)
        try check(try await reader.page(limit: 120).map(\.id) == (61...108).map(id))
        // A child may arrive before its parent during backfill. A completed
        // window must be closed over all parents, including previously staged
        // pages. Refuse the last page atomically and retry after a restart.
        let partial = replica("partial")
        try await partial.add([entry(700, [entry(109)])], local: false)
        try await rejects(JournalProblem.invalid) { try await partial.sync(pair) }
        try check(try await partial.syncCounts().backfilling)
        try check(try await partial.event(id(1)) == nil)
        try check(try await partial.event(id(108)) != nil)
        try await writer.add([entry(109)])
        try await writer.sync(pair)
        try await replica("partial").sync(pair)
        try check(try await partial.syncCounts().backfilling == false)
        try check(try await partial.head(id(109))?.tips == [id(700)])
        try fault()
        try await replica("cold").sync(proxy)
        try check(try calls().prefix(3) == ["hello", "after", "before"])
        try check(try await reader.page(limit: 120).map(\.id) == (1...109).map(id))
        try check(try await reader.event(id(1))?.body.text.utf8.elementsEqual(entry(1).body.text.utf8) == true)
        try check(try await reader.syncCounts() == JournalSyncCounts(hub: hub.id))
        try await replica("initial").sync(pair)
        try check(try await initial.head(id(1))?.tips == [id(701)])
    }

    func media() async throws {
        let writer = replica("first")
        let raw = Data((0..<8192).map { UInt8(truncatingIfNeeded: $0) }), small = Data([1, 2])
        let file = JournalFile(data: raw, type: "image/heic"), preview = JournalFile(data: small, type: "image/jpeg")
        let photo = JournalPhoto(file: file, preview: preview, name: "冬.heic", width: 64, height: 90,
                                 takenAt: nil, modifiedAt: nil)
        let body = JournalBody(kind: .photos, text: "Lake", photos: [photo])
        let album = try await writer.send(JournalDraft(body: body), replacing: nil,
                                          files: [file.digest: raw, preview.digest: small])
        for _ in 0..<2 {
            try fault("lost-PUT")
            try await rejects(JournalSyncError.refused(503)) { try await replica("first").sync(proxy) }
            try check(try calls().filter { $0 == "PUT" }.count == 1)
            try check(try await writer.syncCounts().pending == 1)
        }
        try fault()
        try await writer.sync(proxy)
        try check(try calls().filter { $0 == "HEAD" }.count == 2)
        try check(try !calls().contains("PUT"))
        let markdown = "\u{feff}# Field notes\n" + String(repeating: "e\u{301} 🏔 風\n", count: 350)
        let draft = JournalDraft(name: "Field notes", markdown: markdown)
        let doc = try await writer.send(draft, replacing: nil)
        let sound = Data([2, 3, 4]), audio = JournalFile(data: sound, type: "audio/mp4")
        let voice = JournalBody(kind: .voice, text: "", file: audio, duration: 330, peaks: [0, 255],
                                transcript: "Réserve")
        _ = try await writer.send(JournalDraft(body: voice), replacing: nil, files: [audio.digest: sound])
        try await writer.sync(pair)

        let reader = replica("cold")
        try fault("auth")
        try await rejects(JournalSyncError.refused(403)) { try await reader.sync(proxy) }
        try check(try calls().filter { $0 == "GET" }.count == 1)
        try check(try await reader.syncCounts().missing == 4)
        try fault("damaged")
        try await rejects(JournalProblem.corrupt) { try await reader.sync(proxy) }
        try check(try await reader.syncCounts().missing == 4)
        let path = root.appending(path: "hub/objects/" + preview.digest)
        let damaged = Data([9, 9])
        try damaged.write(to: path)
        try await rejects(JournalProblem.corrupt) { try await replica("cold").sync(pair) }
        try check(try await reader.syncCounts().missing == 1)
        try check(try await reader.bytes(file) == raw)
        try check(try await reader.bytes(audio) == sound)
        try check(try await reader.markdown(doc.event).utf8.elementsEqual(markdown.utf8))
        try check(try await reader.page(query: "field").map(\.id) == [doc.id])

        // One corrupt preview with over a batch of dependent edits cannot
        // stall an unrelated branch or overwrite previously committed bytes.
        let changes = try (200...266).map { n in
            try JournalRecord.make(body: body, author: id(350), parents: [album.event], id: id(n))
        }
        try await writer.add(changes + [entry(300, [entry(1)]), entry(301, [changes[0]])])
        try await rejects(JournalProblem.corrupt) { try await writer.sync(pair) }
        try check(try await writer.syncCounts().pending == changes.count + 1)
        try check(try Data(contentsOf: path) == damaged)
        try await rejects(JournalProblem.corrupt) { try await reader.sync(pair) }
        try check(try await reader.head(id(1))?.event.id == id(300))
        try check(try await reader.head(album.id)?.count == 1)
        try small.write(to: path)
        try await replica("first").sync(pair)
        try await reader.sync(pair)
        try check(try await reader.bytes(preview) == small)
        try check(try await reader.head(album.id)?.count == changes.count + 2)
        try check(try await reader.syncCounts() == JournalSyncCounts(hub: hub.id))

        // All 67 observed tips must be merged with legal wire revisions.
        guard let prior = try await reader.head(album.id) else { throw Failed(#line) }
        try check(prior.tips.count == 67)
        let resolution = JournalDraft(body: body, parents: prior.tips, base: album.id)
        let merged = try await reader.send(resolution, replacing: nil)
        try check(!merged.conflict && merged.count == prior.count + 2)
        try check(try await reader.syncCounts().pending == 2)
        try await replica("cold").sync(pair)
        try await writer.sync(pair)
        try check(try await writer.head(album.id) == merged)
        try check(try await reader.syncCounts().pending == 0)
    }

    func localRecovery() async throws {
        let source = replica("first"), db = replica("cold")
        let privateBytes = Data([31, 32, 33])
        let privateFile = JournalFile(data: privateBytes, type: "audio/mp4")
        let draft = JournalDraft(body: JournalBody(kind: .voice, text: "", file: privateFile, duration: 200, peaks: []))
        try await db.save(draft, replacing: nil, files: [privateFile.digest: privateBytes])
        // An inconsistent incoming alias must not capture or evict a good draft.
        let wrongSize = #"{"digest":"\#(privateFile.digest)","size":2,"type":"audio/mp4"}"#
        var invalid = draft.body
        invalid.file = try JSONDecoder().decode(JournalFile.self, from: Data(wrongSize.utf8))
        let bad = try JournalRecord.make(body: invalid, author: id(803), parents: [])
        try await rejects(JournalProblem.invalid) { try await db.add([bad], local: false) }
        try check(try await db.event(bad.id) == nil)
        try check(try await db.bytes(privateFile) == privateBytes)
        try await db.damage(privateFile, replacement: Data([1, 2, 3]))
        try await rejects(JournalProblem.corrupt) { _ = try await db.send(draft, replacing: draft.token) }
        try await db.damage(privateFile)
        try await rejects(JournalProblem.missing) { _ = try await db.bytes(privateFile) }
        try check(try await db.draft(draft.key) == draft)
        try check(try await db.syncCounts().missing == 0)
        try fault()
        try await db.sync(proxy)
        try check(try calls() == ["hello", "after"])

        // Two committed messages share bytes under different media types.
        // A failed send must leave the recovery request outside its rollback.
        let markdown = "An excerpt\n\nRecovery needle"
        let bytes = Data(markdown.utf8), voice = JournalFile(data: bytes, type: "audio/mp4")
        let clip = JournalBody(kind: .voice, text: "First", file: voice, duration: 200, peaks: [])
        let audio = try await source.send(JournalDraft(body: clip), replacing: nil, files: [voice.digest: bytes])
        let document = try await source.send(JournalDraft(name: "Shared", markdown: markdown), replacing: nil)
        try await source.sync(pair)
        try await db.sync(pair)
        var edit = JournalDraft(body: clip, parents: [audio.event.id], base: audio.id)
        edit.body.text = "Caption"
        try await db.save(edit, replacing: nil)
        try await db.damage(voice)
        try await rejects(JournalProblem.missing) { _ = try await db.send(edit, replacing: edit.token) }
        try check(try await db.draft(edit.key) == edit)
        try check(try await db.syncCounts() == JournalSyncCounts(missing: 1, hub: hub.id))
        try await replica("cold").sync(pair)
        try check(try await db.bytes(voice) == bytes)
        try await db.damage(voice, replacement: Data([1]))
        let previous = edit.token
        edit.token = id(804)
        edit.body.text += " changed offline"
        try await db.save(edit, replacing: previous)
        try check(try await db.draft(edit.key) == edit)
        try check(try await db.syncCounts().missing == 1)
        try await db.sync(pair)
        try check(try await db.bytes(voice) == bytes)

        // A response of the right length is not proof of integrity. Retry
        // exactly once per pass and repair every alias with one verified GET.
        try await db.damage(voice, replacement: Data(repeating: 65, count: bytes.count))
        try await rejects(JournalProblem.corrupt) { _ = try await db.markdown(document.event) }
        try await rejects(JournalProblem.corrupt) { _ = try await db.bytes(voice) }
        let alias = try await source.send(JournalDraft(name: "Alias", markdown: markdown), replacing: nil)
        try await source.sync(pair)
        try fault("damaged")
        try await rejects(JournalProblem.corrupt) { try await replica("cold").sync(proxy) }
        try check(try calls().filter { $0 == "GET" }.count == 1)
        try check(try await db.syncCounts().missing == 1)
        try check(try await db.page(query: "AAAAAAAA").isEmpty)
        try fault()
        try await replica("cold").sync(proxy)
        try check(try calls().filter { $0 == "GET" }.count == 1)
        try check(try await db.markdown(document.event) == markdown)
        try check(try await db.bytes(voice) == bytes)
        try check(try await Set(db.page(query: "Recovery needle").map(\.id)) == [document.id, alias.id])
        try check(try await db.draft(draft.key) == draft)

        // A local-only object has no upstream copy yet. Keep its whole
        // branch pending, but send a later message and fetch a good file.
        let text = "Pending local body"
        let blocked = try await db.send(JournalDraft(name: "Pending", markdown: text), replacing: nil)
        guard let file = blocked.body.file else { throw Failed(#line) }
        let independent = try entry(802, [entry(1)])
        try await db.add([entry(801, [blocked.event]), independent])
        try await db.damage(file, replacement: Data([0]))
        let healthy = try await source.send(JournalDraft(name: "Inbound", markdown: "New download"), replacing: nil)
        try await source.sync(pair)
        try fault()
        try await rejects(JournalProblem.corrupt) { try await db.sync(proxy) }
        try check(try !calls().contains("PUT"))
        try check(try await db.syncCounts() == JournalSyncCounts(pending: 2, missing: 1, hub: hub.id))
        try check(try await db.markdown(healthy.event) == "New download")
        try await source.sync(pair)
        try check(try await source.event(id(802)) == independent)
        try check(try await source.event(blocked.id) == nil)
        try check(try await source.event(id(801)) == nil)
        // A peer later supplies a valid alias. The original and child keep
        // their IDs and the first client recovers its local document.
        _ = try await source.send(JournalDraft(name: "Peer", markdown: text), replacing: nil)
        try await source.sync(pair)
        try await replica("cold").sync(pair)
        try check(try await db.markdown(blocked.event) == text)
        try check(try await db.syncCounts() == JournalSyncCounts(hub: hub.id))
        try await source.sync(pair)
        try check(try await source.head(blocked.id)?.tips == [id(801)])

        // A prior PUT succeeded, but its reply was lost. A successful HEAD
        // permits the POST and must also restore the damaged local copy.
        let last = try await source.send(JournalDraft(name: "Restart", markdown: "Last copy"), replacing: nil)
        guard let uploaded = last.body.file else { throw Failed(#line) }
        try fault("lost-PUT")
        try await rejects(JournalSyncError.refused(503)) { try await source.sync(proxy) }
        try await source.damage(uploaded, replacement: Data(repeating: 0, count: uploaded.size))
        try fault()
        try await replica("first").sync(proxy)
        let attempts = try calls()
        try check(attempts.contains("HEAD") && attempts.contains("POST") && !attempts.contains("PUT"))
        try check(attempts.filter { $0 == "GET" }.count == 1)
        try check(try await source.syncCounts() == JournalSyncCounts(hub: hub.id))
        try check(try await source.markdown(last.event) == "Last copy")
        try await db.sync(pair)
    }

    func waitUntilHeld() async throws {
        for _ in 0..<500 {
            if FileManager.default.fileExists(atPath: root.appending(path: "held").path) { return }
            try await Task.sleep(for: .milliseconds(5))
        }
        throw Failed(#line)
    }

    func concurrent() async throws {
        let db = replica("cold")
        let writer = replica("first")
        try await writer.add([entry(401)])
        try await writer.sync(pair)
        try fault("hold-after")
        let slow = Task { try await db.sync(proxy) }
        try await waitUntilHeld()
        try await writer.add([entry(402)])
        try await writer.sync(pair)
        try await replica("cold").sync(pair)
        let committed = try await db.state()
        try fault("stop-after")
        try FileManager.default.removeItem(at: root.appending(path: "held"))
        try await rejects(JournalSyncError.refused(503)) { try await slow.value }
        try check(try await db.state() == committed)
        try check(try await db.event(id(402)) == entry(402))

        // Cancellation while the hub holds a committed POST must leave a
        // replayable pending row. A second session can confirm it safely.
        try await db.add([entry(403)])
        try fault("hold-POST")
        let lost = Task { try await db.sync(proxy) }
        try await waitUntilHeld()
        lost.cancel()
        try FileManager.default.removeItem(at: root.appending(path: "held"))
        do { try await lost.value; throw Failed(#line) } catch is CancellationError {}
        try check(try await db.syncCounts().pending == 1)
        try await replica("cold").sync(pair)
        try check(try await db.syncCounts().pending == 0)
        try await writer.sync(pair)
        try check(try await writer.history(id(403)).count == 1)
    }


    func replies() async throws {
        let writer = replica("first"), reader = replica("cold")
        let original = try entry(900), seen = try entry(901, [original])
        let reply = JournalReply(message: original.id, revision: seen.id)
        var draft = JournalDraft(following: "Another thought", reply: reply)
        try check(!draft.resumeFollowing())
        draft.reply = nil
        try check(draft.resumeFollowing())

        let plain = try entry(902)
        let bytes = try JSONEncoder().encode(plain)
        let fields = try JSONSerialization.jsonObject(with: bytes) as? [String: Any]
        try check(plain.v == 1 && fields?["reply"] == nil)
        try await writer.add([plain])
        try fault("legacy")
        try await writer.sync(proxy)
        try check(try await writer.syncCounts().pending == 0)

        let sound = Data([7, 8, 9]), audio = JournalFile(data: sound, type: "audio/mp4")
        let body = JournalBody(kind: .voice, text: "", file: audio, duration: 200, peaks: [])

        // A cold device replies before an interrupted backfill finishes.
        // A legacy hub can serve the rest of the history and all its files.
        let partial = replica("legacy-backfill")
        try fault("stop-before")
        try await rejects(JournalSyncError.refused(503)) { try await partial.sync(proxy) }
        try check(try await partial.event(plain.id) == plain)
        try check(try await partial.syncCounts().backfilling)
        let target = JournalReply(message: plain.id, revision: plain.id)
        let held = try await partial.send(JournalDraft(body: body, reply: target), replacing: nil,
                                          files: [audio.digest: sound])
        try fault("legacy")
        try await rejects(JournalSyncError.incompatible) { try await partial.sync(proxy) }
        let reads = try calls()
        try check(reads.contains("before") && reads.contains("GET"))
        try check(!reads.contains("HEAD") && !reads.contains("PUT") && !reads.contains("POST"))
        try check(try await partial.event(id(1)) != nil)
        try check(try await partial.syncCounts() == JournalSyncCounts(pending: 1, hub: hub.id))
        try check(try await partial.event(held.id)?.reply == target)

        // A reply can arrive before its target. An edit can never retarget it.
        let sent = try await writer.send(JournalDraft(body: body, reply: reply), replacing: nil,
                                         files: [audio.digest: sound]).event
        try check(sent.v == 2 && sent.reply == reply && sent.clock == 1 && sent.parents.isEmpty)
        let edit = try entry(903, [sent])
        try check(edit.v == 2 && edit.reply == reply)
        try await writer.add([edit])
        try await rejects(JournalProblem.invalid) {
            _ = try JournalRecord.make(body: text("Self"), author: id(99), parents: [], id: original.id, reply: reply)
        }
        try await rejects(JournalProblem.invalid) {
            let changed = JournalReply(message: original.id, revision: original.id)
            _ = try JournalRecord.make(body: text("Edit"), author: id(99), parents: [sent], reply: changed)
        }
        var dropped = edit
        dropped.reply = nil
        try await rejects(JournalProblem.invalid) { try dropped.validate() }

        try fault("legacy")
        try await rejects(JournalSyncError.incompatible) { try await writer.sync(proxy) }
        try check(try calls() == ["hello", "after"])
        try check(try await writer.syncCounts().pending == 2)
        try await writer.sync(pair)
        try await rejects(JournalSyncError.incompatible) { try await reader.sync(proxy) }
        try check(try await reader.event(sent.id) == nil)
        try await reader.sync(pair)
        try check(try await reader.event(sent.id) == sent)
        try check(try await reader.head(sent.id)?.event == edit)
        try check(try await reader.event(seen.id) == nil)
        try await writer.add([original, seen])
        try await writer.sync(pair)
        try await reader.sync(pair)
        try check(try await reader.event(reply.revision) == seen)
        try check(try await reader.head(sent.id)?.event.reply == reply)
    }

    func simulate(_ seed: UInt64, _ index: Int) async throws {
        var state = seed
        func pick(_ count: Int) -> Int {
            state = state &* 6364136223846793005 &+ 1442695040888963407
            return Int(state >> 32) % count
        }

        let base = 1000 + 100 * index
        let origin = try entry(base)
        let names = ["first", "cold", "third"]
        try await replica(names[0]).add([origin])
        for name in names { try await replica(name).sync(pair) }
        var all = [origin], tips = [JournalRecord]()
        for (i, name) in names.enumerated() {
            var branch = [JournalRecord]()
            for j in 1...(pick(4) + 1) {
                branch.append(try entry(base + i * 10 + j, [branch.last ?? origin]))
            }
            try await replica(name).add(branch)
            all += branch
            tips.append(branch.last!)
        }
        // Shuffle independent offline branches and interrupt every writer at
        // a seeded boundary. Reopen their SQLite handles for every retry.
        var order = names
        while !order.isEmpty {
            let name = order.remove(at: pick(order.count))
            try fault(["stop-after", "stop-POST", "lost-POST"][pick(3)])
            try await rejects(JournalSyncError.refused(503)) { try await replica(name).sync(proxy) }
        }
        for name in names.reversed() { try await replica(name).sync(pair) }
        let winner = tips.max { ($0.clock, $0.id) < ($1.clock, $1.id) }
        for name in names {
            let db = replica(name)
            try await db.sync(pair)
            let result = try await db.head(origin.id)
            try check(result?.event == winner && result?.tips == tips.map(\.id).sorted())
            try check(try await db.history(origin.id).map(\.id).sorted() == all.map(\.id).sorted())
        }
        let resolved = try entry(base + 50, tips)
        let resolver = replica(names[pick(names.count)])
        try await resolver.add([resolved])
        try await resolver.sync(pair)
        for name in names {
            let db = replica(name)
            try await db.sync(pair)
            try check(try await db.head(origin.id) == JournalEntry(event: resolved, count: all.count + 1, tips: [resolved.id]))
            try check(try await db.syncCounts() == JournalSyncCounts(hub: hub.id))
        }
    }

    func fork() async throws {
        let db = replica("first")
        try await db.add([entry(500)])
        try fault("fork")
        try await rejects(JournalSyncError.history) { try await db.sync(proxy) }
        // The receipt must already be durable, even before the next pull.
        try check(try await db.syncCounts().pending == 0)
        let position = try await db.state()
        try await db.add([entry(501)])
        try fault()
        try await rejects(JournalSyncError.history) { try await replica("first").sync(proxy) }
        try check(try calls() == ["hello", "after"])
        try check(try await db.state() == position)
        try check(try await db.syncCounts().pending == 1)
    }
}

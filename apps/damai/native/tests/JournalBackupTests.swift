import Foundation
import SQLite3

private struct Failed: Error { let line: Int }
private func check(_ ok: Bool, line: Int = #line) throws {
    if !ok { throw Failed(line: line) }
}
private func rejects(line: Int = #line, _ action: () async throws -> Void) async throws {
    do { try await action() } catch { return }
    throw Failed(line: line)
}

private let hub = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
private let markdownBytes = Data("\u{feff}# Café\r\n\r\nDecomposed Cafe\u{301} 🌙\r\nHidden excerpt needle\r\n".utf8)
private let picture = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")!
private let voice = Data([82,73,70,70,40,0,0,0,87,65,86,69,102,109,116,32,16,0,0,0,1,0,1,0,
                          64,31,0,0,128,62,0,0,2,0,16,0,100,97,116,97,4,0,0,0,0,0,0,0])
private let author = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"

private extension JournalLocal {
    func sql(_ statement: String, _ args: [JournalSQL.Arg] = []) throws {
        try database().run(statement, args)
    }
    func count(_ table: String) throws -> Int {
        Int(try database().one("SELECT count(*) FROM \(table)") ?? "") ?? -1
    }
    func historyBytes() throws -> [Data] {
        try database().read("SELECT payload FROM revisions ORDER BY clock,id") { JournalSQL.bytes($0) }
    }

    func seed() throws {
        let db = try database()
        let rootID = "11111111-1111-4111-8111-111111111111"
        let root = JournalRecord(v: 1, id: rootID, message: rootID, actor: author, clock: 1, parents: [],
                                 createdAt: 0, editedAt: 1, offset: -840,
                                 source: .init(type: "telegram", key: String(repeating: "a", count: 64)),
                                 body: JournalBody(kind: .text, text: "A \"quoted: title\" and [brackets] \\ 🌙"))
        let date = Date(timeIntervalSince1970: 1_700_000_000)
        let png = JournalFile(data: picture, type: "image/png")
        let alt = JournalFile(data: picture, type: "image/x-png")
        let photo = JournalPhoto(file: alt, preview: png, name: "../keep this name.png",
                                 width: 1, height: 1, takenAt: 0, modifiedAt: nil)
        let audio = JournalFile(data: voice, type: "audio/wav")
        let doc = JournalFile(data: markdownBytes, type: "text/markdown")
        let empty = JournalFile(data: Data(), type: "text/markdown")
        try db.transaction {
            for (file, bytes) in [(png,picture), (audio,voice), (doc,markdownBytes), (empty,Data())] {
                try put(db, file, bytes)
            }
            try append(db, root, local: false)
            for caption in ["First edit", "Concurrent edit"] {
                let child = try JournalRecord.make(body: JournalBody(kind: .text, text: caption), author: author,
                                                   parents: [root], now: date)
                try append(db, child, local: false)
            }
            for body in [
                JournalBody(kind: .document, text: "", title: "A note", file: doc),
                JournalBody(kind: .document, text: "", title: "Empty source", file: empty),
                JournalBody(kind: .photos, text: "Double exposure", photos: [photo, photo]),
                JournalBody(kind: .voice, text: "Recording", file: audio, duration: 1, peaks: [0,255], transcript: "Wave"),
                JournalBody(kind: .place, text: "", latitude: -1.5, longitude: 2.375, accuracy: 0, label: "Coast")
            ] {
                let quote = body.kind == .photos ? JournalReply(message: rootID, revision: rootID) : nil
                try append(db, JournalRecord.make(body: body, author: author, parents: [], now: date, reply: quote), local: true)
            }
            try db.run("INSERT INTO settings VALUES('sync',?)", [.s("{\"hub\":\"\(hub)\",\"history\":\"0\",\"after\":0}")])
            try db.run("INSERT INTO settings VALUES('private', 'secret-sentinel')")
        }
        let privateBytes = Data("draft-only-original".utf8)
        let file = JournalFile(data: privateBytes, type: "text/markdown")
        let draft = JournalDraft(body: JournalBody(kind: .document, text: "draft-sentinel", title: "Private", file: file),
                                 markdown: "sensitive draft")
        try save(draft, replacing: nil, files: [file.digest: privateBytes])
    }

    // Cancel synchronously on the first restore write. No timing assumptions.
    func cancelOnWrite(_ enabled: Bool) throws {
        let handle = try database().read("SELECT 1") { sqlite3_db_handle($0) }.first!
        if enabled {
            sqlite3_update_hook(handle, { _, _, _, _, _ in withUnsafeCurrentTask { $0?.cancel() } }, nil)
        } else {
            sqlite3_update_hook(handle, nil, nil)
        }
    }
}

// Construct fresh, independently checksummed members so invalid metadata
// tests get past both the tar header and the manifest integrity check.
private func member(_ name: String, data: Data, at time: Int64) -> Data {
    var block = Data(count: 512)
    func put(_ offset: Int, _ text: String) {
        block.replaceSubrange(offset..<(offset + text.utf8.count), with: text.utf8)
    }
    put(0, name)
    put(100, "0000600\0" + "0000000\0" + "0000000\0")
    put(124, String(format: "%011o", data.count))
    put(136, String(format: "%011llo", time / 1000))
    put(148, "        0")
    put(257, "ustar\0" + "00")
    put(148, String(format: "%06o", block.reduce(0) { $0 + Int($1) }) + "\0")
    return block + data + Data(count: (512 - data.count % 512) % 512)
}

private func archive(_ data: Data, at time: Int64, files: [(String,Data)] = []) -> Data {
    let checksum = Data((JournalFile.hash(data) + "\n").utf8)
    var bytes = member("journal.json", data: data, at: time) + member("journal.sha256", data: checksum, at: time)
    for (name, data) in files { bytes.append(member(name, data: data, at: time)) }
    return bytes + Data(count: 1024)
}

@main
struct JournalBackupTests {
    static func main() async throws {
        let fm = FileManager.default
        let folder = fm.temporaryDirectory.appending(path: UUID().uuidString)
        try fm.createDirectory(at: folder, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        defer { try? fm.removeItem(at: folder) }
        let source = JournalLocal(home: folder.appending(path: "source"))
        try await source.seed()
        let file = folder.appending(path: "native.tar")
        let info = try await source.backup(to: file)
        try check(info.entries == 6 && info.revisions == 8 && info.files == 4)
        let attrs = try fm.attributesOfItem(atPath: file.path)
        try check(attrs[.posixPermissions] as? Int == 0o600)
        let bytes = try Data(contentsOf: file)
        for privateValue in [hub, "draft-only-original", "draft-sentinel", "sensitive draft", "secret-sentinel"] {
            try check(bytes.range(of: Data(privateValue.utf8)) == nil)
        }
        let history = try await source.historyBytes()
        let records = history.map { String(decoding: $0, as: UTF8.self) }.joined(separator: ",")
        let json = Data("{\"version\":1,\"savedAt\":\(info.savedAt),\"events\":[\(records)]}".utf8)
        let files = [(markdownBytes,"md"), (Data(),"md"), (picture,"png"), (voice,"wav")].map { data, ext in
            ("files/\(JournalFile.hash(data)).\(ext)", data)
        }.sorted { $0.0 < $1.0 }
        try check(info.digest == JournalFile.hash(json))
        try check(bytes == archive(json, at: info.savedAt, files: files))
        // A locally provisioned sample owns separate rows and cannot enter
        // the outbox, even after a restart, second staging or an edit.
        let sampleHome = folder.appending(path: "sample")
        let sample = JournalLocal(home: sampleHome, sampleOnly: true)
        try await rejects { try await source.openSample(from: file) }
        try await sample.openSample(from: file)
        try check(try await sample.syncCounts() == JournalSyncCounts())
        try check(try await sample.historyBytes() == history)
        let reopened = JournalLocal(home: sampleHome, sampleOnly: true)
        try await reopened.openSample(from: folder.appending(path: "no-longer-staged"))
        try check(try await reopened.historyBytes() == history)
        _ = try await reopened.send(JournalDraft(body: JournalBody(kind: .text, text: "Sample only")), replacing: nil)
        try await reopened.openSample(from: file)
        try check(try await reopened.page().count == 7)
        try check(try await reopened.syncCounts() == JournalSyncCounts())
        let privateCopy = folder.appending(path: "must-not-exist.tar")
        try await rejects { _ = try await reopened.backup(to: privateCopy) }
        try check(!fm.fileExists(atPath: privateCopy.path))
        try await rejects { _ = try await JournalLocal(home: sampleHome).page() }
        let endpoint = JournalPairing(address: "", token: "")
        do { try await reopened.sync(endpoint); throw JournalProblem.invalid }
        catch JournalSyncError.localOnly {}
        do { _ = try await reopened.connect(endpoint); throw JournalProblem.invalid }
        catch JournalSyncError.localOnly {}
        let target = JournalLocal(home: folder.appending(path: "restored"))
        try check(try await target.inspectBackup(at: file) == info)
        try await pristine(target)
        try await target.restoreBackup(at: file, expected: info)
        try check(try await target.historyBytes() == history)
        try check(try await target.count("objects") == 4)
        try check(try await target.count("drafts") == 0)
        try check(try await target.syncCounts() == JournalSyncCounts(pending: 8))
        let entries = try await target.page()
        try check(entries.count == 6 && entries.first?.count == 3 && entries.first?.conflict == true)
        guard let reply = entries.first(where: { $0.body.kind == .photos })?.event.reply else {
            throw JournalProblem.invalid
        }
        try check(try await target.quoted(reply)?.clock == 1)
        let hits = try await target.page(query: "needle")
        try check(hits.count == 1)
        try check(try await target.markdown(hits[0].event).utf8.elementsEqual(markdownBytes))
        for (_, raw) in files {
            try check(try await target.bytes(JournalFile(data: raw, type: "test/bytes")) == raw)
        }
        try await rejects { try await target.restoreBackup(at: file, expected: info) }
        try await rejects { _ = try await target.inspectBackup(at: file) }
        try check(try await target.historyBytes() == history)
        try await invalidFiles(folder, file, bytes, info)
        try await wrongHistory(folder, info)
        try await sharedDocuments(folder)
        try await guards(folder, file, source, info)
        try await staging(folder, file, bytes)
        print("Native Journal backup passed tar, graph, integrity, atomicity, draft and pairing checks")
        let env = ProcessInfo.processInfo.environment
        if let path = env["JOURNAL_BACKUP_EXPORT"] {
            let result = try await source.backup(to: URL(fileURLWithPath: path))
            print("Synthetic native export", result)
        }
        if let path = env["JOURNAL_BACKUP_IMPORT"] {
            let external = URL(fileURLWithPath: path)
            let fresh = JournalLocal(home: folder.appending(path: "interop"))
            let result = try await fresh.inspectBackup(at: external)
            try await fresh.restoreBackup(at: external, expected: result)
            try check(try await fresh.count("pending") == result.revisions)
            try check(try await fresh.count("heads") == result.entries)
            try check(try await fresh.count("objects") == result.files)
            try check(try await fresh.count("needed") == 0)
            print("Synthetic external restore", result)
        }
    }

    private static func staging(_ folder: URL, _ source: URL, _ bytes: Data) async throws {
        let fm = FileManager.default
        let temp = folder.appending(path: "private-picker")
        let inbox = folder.appending(path: "Inbox")
        for dir in [temp, inbox] { try fm.createDirectory(at: dir, withIntermediateDirectories: false) }
        let stage = JournalStaging(temporary: temp, inbox: inbox)
        try await rejects { _ = try stage.importingCopy(source) }
        let alias = temp.appending(path: "alias.tar")
        try fm.createSymbolicLink(at: alias, withDestinationURL: source)
        try await rejects { _ = try stage.importingCopy(alias) }

        for dir in [temp, inbox] {
            let picked = dir.appending(path: "document")
            try fm.copyItem(at: source, to: picked)
            let stagedPath: String
            do {
                let held = try stage.importingCopy(picked)
                stagedPath = held.url.path
                try withExtendedLifetime(held) {
                    try check(try Data(contentsOf: held.url) == bytes)
                    try check(!fm.fileExists(atPath: picked.path))
                }
            }
            try check(!fm.fileExists(atPath: stagedPath))
        }

        // Model a kill after choosing an export name and before cleanup.
        let held = try stage.exporting()
        let next = try stage.exporting()
        let other = temp.appending(path: UUID().uuidString)
        try fm.createDirectory(at: other, withIntermediateDirectories: false)
        try withExtendedLifetime((held, next)) {
            try bytes.write(to: held.url)
            try bytes.write(to: next.url)
            try check(held.url != next.url)
            _ = JournalStaging(temporary: temp)
            try check(!fm.fileExists(atPath: held.url.path) && !fm.fileExists(atPath: next.url.path))
            try check(fm.fileExists(atPath: other.path))
        }
        try check(try Data(contentsOf: source) == bytes)
    }

    private static func pristine(_ db: JournalLocal) async throws {
        for table in ["pending","objects","revisions","heads","links","refs","needed","search","drafts","staged"] {
            try check(try await db.count(table) == 0)
        }
        try check(try await db.count("settings") == 1)
    }

    private static func invalidFiles(_ folder: URL, _ valid: URL, _ bytes: Data, _ expected: JournalBackupInfo) async throws {
        let db = JournalLocal(home: folder.appending(path: "attacked"))
        let url = folder.appending(path: "damaged.tar")
        let size = Int(String(decoding: bytes[124..<135], as: UTF8.self), radix: 8)!
        let checksum = 512 + ((size + 511) / 512) * 512
        let firstFile = checksum + 1024
        var invalid = [bytes.dropLast(), bytes + Data(count: 512), bytes.prefix(700)]
        for offset in [0, 100, 124, 148, 156, 257, 350, 511, 520, checksum + 512, checksum + 577,
                       firstFile, firstFile + 156, bytes.count - 1025, bytes.count - 1] {
            var changed = bytes
            changed[offset] ^= 1
            invalid.append(changed)
        }
        var altered = bytes
        altered[bytes.range(of: voice)!.lowerBound] ^= 1
        invalid.append(altered)
        let extra = member("../unexpected", data: Data(), at: expected.savedAt)
        invalid.append(bytes.dropLast(1024) + extra + Data(count: 1024))
        for bad in invalid {
            try bad.write(to: url)
            try await rejects { _ = try await db.inspectBackup(at: url) }
            try await rejects { try await db.restoreBackup(at: url, expected: expected) }
            try await pristine(db)
        }
        try await db.sql("CREATE TEMP TRIGGER cut BEFORE INSERT ON pending BEGIN SELECT RAISE(ABORT,'cut'); END")
        try await rejects { try await db.restoreBackup(at: valid, expected: expected) }
        try await pristine(db)
        try await db.sql("DROP TRIGGER temp.cut")
        try await db.cancelOnWrite(true)
        let cancelled = Task { try await db.restoreBackup(at: valid, expected: expected) }
        do { try await cancelled.value; throw Failed(line: #line) } catch is CancellationError {}
        try await db.cancelOnWrite(false)
        try await pristine(db)
        try await db.restoreBackup(at: valid, expected: expected)
    }

    private static func wrongHistory(_ folder: URL, _ original: JournalBackupInfo) async throws {
        let db = JournalLocal(home: folder.appending(path: "untrusted"))
        let url = folder.appending(path: "untrusted.tar")
        let first = try JournalRecord.make(body: JournalBody(kind: .text, text: "One"), author: author, parents: [])
        let second = try JournalRecord.make(body: JournalBody(kind: .text, text: "Two"), author: author, parents: [first])
        let a = String(decoding: try JSONEncoder().encode(first), as: UTF8.self)
        let b = String(decoding: try JSONEncoder().encode(second), as: UTF8.self)
        func package(_ events: String) -> String {
            "{\"version\":1,\"savedAt\":1,\"events\":[\(events)]}"
        }
        let valid = package(a + "," + b)
        for wrong in [
            package(""), package(b), package(a + "," + a), package(b + "," + a),
            package(a + "," + b.replacingOccurrences(of: "\"clock\":2", with: "\"clock\":5")),
            package(a.replacingOccurrences(of: "\"body\":{", with: "\"body\":{\"title\":null,")),
            package(a.replacingOccurrences(of: "\"body\":{", with: "\"body\":{\"secret\":\"value\",")),
            valid.replacingOccurrences(of: "\"version\":1", with: "\"version\":1,\"version\":1"),
            valid.replacingOccurrences(of: "\"version\":1", with: "\"version\":2"),
            valid.replacingOccurrences(of: "\"savedAt\":1", with: "\"savedAt\":8589934592000"),
            valid.replacingOccurrences(of: ",\"events\":[", with: ",\"events\":[],\"events\":["),
            valid.replacingOccurrences(of: "]}", with: "],}"),
            valid.replacingOccurrences(of: "One", with: "\\uD800"),
            "\u{feff}" + valid
        ] {
            try archive(Data(wrong.utf8), at: 1).write(to: url)
            try await rejects { _ = try await db.inspectBackup(at: url) }
        }
        let bad = Data([0xc3,0x28])
        let file = JournalFile(data: bad, type: "text/markdown")
        let doc = try JournalRecord.make(body: JournalBody(kind: .document, text: "", title: "X", file: file),
                                         author: author, parents: [])
        let payload = Data(package(String(decoding: try JSONEncoder().encode(doc), as: UTF8.self)).utf8)
        try archive(payload, at: 1, files: [("files/\(file.digest).md",bad)]).write(to: url)
        try await rejects { _ = try await db.inspectBackup(at: url) }
        try archive(Data(valid.utf8), at: 1).write(to: url)
        let different = try await db.inspectBackup(at: url)
        try check(different.digest != original.digest && different.files == 0)
        try await rejects { try await db.restoreBackup(at: url, expected: original) }
        try await pristine(db)

        // Same counts and time, different committed text after confirmation.
        let swapped = Data(valid.replacingOccurrences(of: "One", with: "New").utf8)
        try archive(swapped, at: 1).write(to: url)
        try await rejects { try await db.restoreBackup(at: url, expected: different) }
        try await pristine(db)

        let limit: Int64 = 8_589_934_591_999
        let full = Data(repeating: 97, count: 512)
        let ref = JournalFile(data: full, type: "text/markdown")
        let boundary = try JournalRecord.make(body: JournalBody(kind: .document, text: "", title: "Block", file: ref),
                                              author: author, parents: [])
        let pretty = JSONEncoder()
        pretty.outputFormatting = [.prettyPrinted, .sortedKeys]
        let raw = String(decoding: try pretty.encode(boundary), as: UTF8.self)
        let envelope = Data("{\"events\" : [ \(raw) ], \"savedAt\":\(limit), \"version\":1}".utf8)
        try archive(envelope, at: limit, files: [("files/\(ref.digest).md",full)]).write(to: url)
        let latest = try await db.inspectBackup(at: url)
        try check(latest.savedAt == limit && latest.files == 1)
        try await db.restoreBackup(at: url, expected: latest)
        try check(try await db.bytes(ref) == full)
    }

    private static func sharedDocuments(_ folder: URL) async throws {
        let db = JournalLocal(home: folder.appending(path: "shared"))
        let url = folder.appending(path: "shared.tar")
        let bytes = Data(("Café\n" + String(repeating: "body ", count: 4096) + "Needle").utf8)
        let file = JournalFile(data: bytes, type: "text/markdown")
        let date = Date(timeIntervalSince1970: 1_700_000_000)
        var events = [JournalRecord]()
        func edit(_ title: String, parents: [JournalRecord] = [], at offset: Double = 0) throws -> JournalRecord {
            let body = JournalBody(kind: .document, text: "Excerpt", title: title, file: file)
            let id = String(format: "11111111-1111-4111-8111-%012d", events.count + 1)
            let record = try JournalRecord.make(body: body, author: author, parents: parents,
                                                now: date.addingTimeInterval(offset), id: id)
            events.append(record)
            return record
        }
        var head = try edit("Original")
        for index in 1...64 { head = try edit("Edit \(index)", parents: [head]) }
        // The winner sorts between the other two tips at the same clock.
        _ = try edit("Earlier branch", parents: [head], at: 1)
        let winner = try edit("Final", parents: [head], at: 2)
        _ = try edit("Other branch", parents: [head], at: 1)
        for index in 1...12 { _ = try edit("Copy \(index)") }
        events.sort { ($0.clock, $0.id) < ($1.clock, $1.id) }
        let raw = String(decoding: try JSONEncoder().encode(events), as: UTF8.self)
        let json = Data("{\"version\":1,\"savedAt\":1,\"events\":\(raw)}".utf8)
        try archive(json, at: 1, files: [("files/\(file.digest).md", bytes)]).write(to: url)
        let info = try await db.inspectBackup(at: url)
        try check(info.entries == 13 && info.files == 1 && info.revisions == events.count)

        // Count actual index writes, including intermediate rows that would
        // be invisible after INSERT OR REPLACE. Only one full body should fit.
        try await db.sql("CREATE TEMP TABLE writes(n INTEGER)")
        try await db.sql("""
            CREATE TEMP TRIGGER quota AFTER INSERT ON search BEGIN
              INSERT INTO writes VALUES(length(CAST(NEW.body AS BLOB)));
              SELECT CASE WHEN (SELECT sum(n) FROM writes) > \(bytes.count + 4096) THEN raise(ABORT,'full') END;
            END
            """)
        try await db.sql("INSERT INTO writes VALUES(4096)")
        try await rejects { try await db.restoreBackup(at: url, expected: info) }
        try await pristine(db)
        try await db.sql("DELETE FROM writes")
        try await db.restoreBackup(at: url, expected: info)
        try check(try await db.count("writes") == info.entries + 1)
        try check(try await db.count("pending") == events.count)
        try check(try await db.page(query: "needle").count == info.entries)
        try check(try await db.page(query: "excerpt\ncafe").count == info.entries)
        try check(try await db.page(query: "branch").isEmpty)
        try check(try await db.page(query: "Edit 64").isEmpty)
        let hits = try await db.page(query: "Final")
        try check(hits.count == 1 && hits[0].event.id == winner.id && hits[0].conflict)
        try await db.sql("DROP TRIGGER temp.quota")
        let edited = JournalDraft(parents: [winner.id], name: "Revised", markdown: "Unrelated",
                                  base: winner.message)
        _ = try await db.send(edited, replacing: nil)
        try check(try await db.page(query: "needle").count == info.entries - 1)
        try check(try await db.page(query: "Unrelated").first?.id == winner.message)
    }

    private static func guards(_ folder: URL, _ file: URL, _ source: JournalLocal, _ info: JournalBackupInfo) async throws {
        let fm = FileManager.default
        let db = JournalLocal(home: folder.appending(path: "blocked"))
        let other = JournalLocal(home: folder.appending(path: "blocked"))
        let url = folder.appending(path: "blocked.tar")
        try await rejects { _ = try await db.backup(to: url) }
        try await rejects { _ = try await source.backup(to: file) }
        try check(try await db.inspectBackup(at: file) == info)
        let text = JournalDraft(body: JournalBody(kind: .text, text: "Keep me"))
        try await other.save(text, replacing: nil)
        try await rejects { try await db.restoreBackup(at: file, expected: info) }
        try await rejects { _ = try await db.inspectBackup(at: file) }
        try check(try await other.draft(text.key) == text)
        try await other.discard(text.key, token: text.token)
        try await other.sql("INSERT INTO settings VALUES('sync',?)", [.s("{\"hub\":\"\(hub)\",\"history\":\"0\"}")])
        try await rejects { try await db.restoreBackup(at: file, expected: info) }
        try await rejects { _ = try await db.inspectBackup(at: file) }
        try check(try await db.syncCounts().hub == hub)
        try await db.sql("DELETE FROM settings WHERE key='sync'")
        let link = folder.appending(path: "link")
        try fm.createSymbolicLink(at: link, withDestinationURL: file)
        try await rejects { _ = try await source.backup(to: link) }
        try await rejects { _ = try await db.inspectBackup(at: link) }
        let alias = folder.appending(path: "alias")
        try fm.createSymbolicLink(at: alias, withDestinationURL: folder)
        try await rejects { _ = try await source.backup(to: alias.appending(path: "blocked.tar")) }
        try await rejects { _ = try await db.inspectBackup(at: alias.appending(path: "native.tar")) }
        try await pristine(db)
        let cancelled = Task {
            withUnsafeCurrentTask { $0?.cancel() }
            return try await source.backup(to: url)
        }
        do { _ = try await cancelled.value; throw Failed(line: #line) } catch is CancellationError {}
        let incomplete = JournalLocal(home: folder.appending(path: "incomplete"))
        try await incomplete.seed()
        try await incomplete.sql("UPDATE settings SET value=? WHERE key='sync'", [.s("{\"hub\":\"\(hub)\",\"history\":\"0\"}")])
        try await rejects { _ = try await incomplete.backup(to: url) }
        try check(!fm.fileExists(atPath: url.path))
        let backfill = "{\"hub\":\"\(hub)\",\"before\":2,\"after\":3,\"history\":\"3:\(String(repeating: "b", count: 32))\"}"
        try await incomplete.sql("UPDATE settings SET value=? WHERE key='sync'", [.s(backfill)])
        try await rejects { _ = try await incomplete.backup(to: url) }
        try await incomplete.sql("DELETE FROM settings WHERE key='sync'")
        try await incomplete.sql("UPDATE heads SET n=n+1 WHERE kind='text'")
        try await rejects { _ = try await incomplete.backup(to: url) }
        try await incomplete.sql("UPDATE heads SET n=n-1 WHERE kind='text'")
        let digest = JournalFile.hash(picture)
        try await incomplete.sql("UPDATE objects SET content=zeroblob(length(content)) WHERE digest=?", [.s(digest)])
        try await rejects { _ = try await incomplete.backup(to: url) }
        try await incomplete.sql("DELETE FROM objects WHERE digest=?", [.s(digest)])
        try await rejects { _ = try await incomplete.backup(to: url) }
        try check(try await incomplete.count("needed") == 0)
        try check(!fm.fileExists(atPath: url.path))
        try check(try fm.contentsOfDirectory(atPath: folder.path).allSatisfy { !$0.hasSuffix(".partial") })
    }
}

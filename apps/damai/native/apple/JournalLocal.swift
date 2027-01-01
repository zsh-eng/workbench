import Foundation
import SQLite3
import Darwin

// A dedicated store outside the vault and its agent API. Database handles,
// image hashing, revision validation and body search all live off the UI actor.
final class JournalSQL {
    enum Arg {
        case s(String), i(Int64), data(Data)
    }
    private let handle: OpaquePointer

    init(_ folder: URL) throws {
        // Darwin's /var alias is itself a symlink. Resolve only the system
        // directory so SQLite can still refuse a substituted database file.
        guard let root = realpath(folder.path, nil) else { throw JournalProblem.storage }
        defer { free(root) }
        let filename = String(cString: root) + "/entries.sqlite"
        var db: OpaquePointer?
        let flags = SQLITE_OPEN_CREATE | SQLITE_OPEN_READWRITE | SQLITE_OPEN_FULLMUTEX | SQLITE_OPEN_NOFOLLOW
        guard sqlite3_open_v2(filename, &db, flags, nil) == SQLITE_OK, let opened = db else {
            sqlite3_close(db)
            throw JournalProblem.storage
        }
        handle = opened
        sqlite3_busy_timeout(handle, 5000)
    }
    deinit { sqlite3_close_v2(handle) }

    func run(_ sql: String, _ args: [Arg] = []) throws {
        _ = try read(sql, args) { _ in () }
    }

    func read<Value>(_ sql: String, _ args: [Arg] = [], row: (OpaquePointer) throws -> Value) throws -> [Value] {
        var ref: OpaquePointer?
        guard sqlite3_prepare_v2(handle, sql, -1, &ref, nil) == SQLITE_OK, let stmt = ref else {
            throw JournalProblem.storage
        }
        defer { sqlite3_finalize(stmt) }
        let copy = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
        guard sqlite3_bind_parameter_count(stmt) == args.count else { throw JournalProblem.storage }
        for (index, arg) in args.enumerated() {
            let i = Int32(index + 1)
            let code: Int32
            switch arg {
            case .s(let text):
                code = sqlite3_bind_text(stmt, i, text, Int32(text.utf8.count), copy)
            case .i(let value): code = sqlite3_bind_int64(stmt, i, value)
            case .data(let data):
                code = data.isEmpty ? sqlite3_bind_zeroblob(stmt, i, 0) : data.withUnsafeBytes {
                    sqlite3_bind_blob(stmt, i, $0.baseAddress, Int32($0.count), copy)
                }
            }
            guard code == SQLITE_OK else { throw JournalProblem.storage }
        }
        var results: [Value] = []
        while true {
            switch sqlite3_step(stmt) {
            case SQLITE_ROW: results.append(try row(stmt))
            case SQLITE_DONE: return results
            default: throw JournalProblem.storage
            }
        }
    }

    static func bytes(_ stmt: OpaquePointer, _ column: Int32 = 0) -> Data {
        let count = Int(sqlite3_column_bytes(stmt, column))
        guard count > 0, let start = sqlite3_column_blob(stmt, column) else { return Data() }
        return Data(bytes: start, count: count)
    }
    static func string(_ stmt: OpaquePointer, _ column: Int32 = 0) -> String {
        String(decoding: bytes(stmt, column), as: UTF8.self)
    }
    func one(_ sql: String, _ args: [Arg] = []) throws -> String? {
        try read(sql, args) { Self.string($0) }.first
    }
    func data(_ sql: String, _ args: [Arg] = []) throws -> Data? {
        try read(sql, args) { Self.bytes($0) }.first
    }
    func transaction<T>(_ block: () throws -> T) throws -> T {
        try run("BEGIN IMMEDIATE")
        do {
            let result = try block()
            try run("COMMIT")
            return result
        } catch {
            try? run("ROLLBACK")
            throw error
        }
    }
}

struct JournalPhotoIssue: LocalizedError {
    let index: Int
    let count: Int
    let originalUnavailable: Bool

    var errorDescription: String? {
        let subject = count == 1 ? "This photo" : "Photo \(index + 1) of \(count)"
        if !originalUnavailable {
            return "\(subject) couldn’t be previewed. The original is still in your draft. Nothing was sent."
        }
        let next = count == 1 ? "Keep the draft, or remove this photo before adding it again." : "Remove that photo to send the others."
        return "\(subject) has no readable original. Nothing was sent. \(next)"
    }
}

struct JournalCalendarDay: Equatable, Sendable {
    let message: String
    let count: Int
    let preview: JournalFile?
}

actor JournalLocal {
    static let personal = JournalLocal(home: URL.applicationSupportDirectory.appending(path: "Journal", directoryHint: .isDirectory))
    static let sample = JournalLocal(home: URL.applicationSupportDirectory.appending(path: "Journal Sample", directoryHint: .isDirectory),
                                     sampleOnly: true)
    let home: URL
    let sampleOnly: Bool
    private var connection: JournalSQL?
    private var encoder = JSONEncoder()
    private let decoder = JSONDecoder()

    init(home: URL, sampleOnly: Bool = false) {
        self.home = home
        self.sampleOnly = sampleOnly
        encoder.outputFormatting = [.withoutEscapingSlashes, .sortedKeys]
    }

    func database() throws -> JournalSQL {
        if let connection { return connection }
        var attributes: [FileAttributeKey: Any] = [.posixPermissions: 0o700]
        #if os(iOS)
        attributes[.protectionKey] = FileProtectionType.completeUntilFirstUserAuthentication
        #endif
        try FileManager.default.createDirectory(at: home, withIntermediateDirectories: true, attributes: attributes)
        if sampleOnly {
            var directory = home
            var settings = URLResourceValues()
            settings.isExcludedFromBackup = true
            try directory.setResourceValues(settings)
        }
        let db = try JournalSQL(home)
        try db.run("PRAGMA journal_mode=WAL")
        try db.run("PRAGMA synchronous=FULL")
        try db.run("PRAGMA foreign_keys=ON")
        try db.transaction {
            switch try db.one("PRAGMA user_version") {
            case "0":
                for sql in [
                    "CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL)",
                    "CREATE TABLE revisions(id TEXT PRIMARY KEY, message TEXT NOT NULL, clock INTEGER NOT NULL, edited INTEGER NOT NULL, payload BLOB NOT NULL)",
                    "CREATE INDEX history ON revisions(message,clock DESC,edited DESC,id DESC)",
                    "CREATE TABLE links(parent TEXT NOT NULL, child TEXT NOT NULL, PRIMARY KEY(parent,child)) WITHOUT ROWID",
                    "CREATE TABLE heads(message TEXT PRIMARY KEY, created INTEGER NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL REFERENCES revisions(id), n INTEGER NOT NULL, tips BLOB NOT NULL)",
                    "CREATE INDEX timeline ON heads(created,message)",
                    "CREATE INDEX filtered ON heads(kind,created,message)",
                    "CREATE TABLE search(message TEXT PRIMARY KEY, body TEXT NOT NULL)",
                    "CREATE TABLE objects(digest TEXT PRIMARY KEY, content BLOB NOT NULL)",
                    "CREATE TABLE refs(digest TEXT NOT NULL, revision TEXT NOT NULL, size INTEGER NOT NULL, PRIMARY KEY(digest,revision)) WITHOUT ROWID",
                    "CREATE TABLE drafts(key TEXT PRIMARY KEY, token TEXT NOT NULL, content BLOB NOT NULL)",
                    "CREATE TABLE staged(key TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(key,digest)) WITHOUT ROWID",
                    "CREATE TABLE pending(clock INTEGER NOT NULL, id TEXT NOT NULL, PRIMARY KEY(clock,id)) WITHOUT ROWID",
                    "CREATE TABLE needed(digest TEXT PRIMARY KEY, priority INTEGER NOT NULL, ref BLOB NOT NULL)",
                    "PRAGMA user_version=1"
                ] { try db.run(sql) }
                try db.run("INSERT INTO settings VALUES ('author',?)", [.s(UUID().uuidString.lowercased())])
            case "1", "2": break
            default: throw JournalProblem.version
            }
            try db.run("CREATE INDEX IF NOT EXISTS needed_priority ON needed(priority,digest)")
        }
        if !sampleOnly, try db.one("SELECT value FROM settings WHERE key='sample'") != nil {
            throw JournalProblem.invalid
        }
        connection = db
        return db
    }

    func event(_ id: String) throws -> JournalRecord? {
        guard let data = try database().data("SELECT payload FROM revisions WHERE id=?", [.s(id)]) else { return nil }
        return try decoder.decode(JournalRecord.self, from: data)
    }
    // Revisions can arrive before the entry they quote. Resolve only the
    // precise pair. A later edit cannot retroactively change the quotation.
    func quoted(_ reply: JournalReply) throws -> JournalRecord? {
        guard let event = try event(reply.revision), event.message == reply.message else { return nil }
        return event
    }

    func history(_ message: String, limit: Int = 64, skip: Int = 0) throws -> [JournalRecord] {
        try database().read("""
            SELECT payload FROM revisions WHERE message=? ORDER BY clock DESC,edited DESC,id DESC LIMIT ? OFFSET ?
            """, [.s(message), .i(Int64(limit)), .i(Int64(skip))]) {
            try decoder.decode(JournalRecord.self, from: JournalSQL.bytes($0))
        }
    }

    // Local projections use indexed settings lookups for the relevant
    // rows only. A changed caption can reuse speech, a replaced clip cannot.
    private static let speechKey = "speech:tinyasr10:en:"
    private static let heads = """
        SELECT r.payload,h.n,h.tips,CASE WHEN h.kind='text' THEN
            (SELECT value FROM settings WHERE key='preview:' || h.message) END,
            CASE WHEN h.kind='voice' THEN (SELECT value FROM settings
                WHERE key='\(speechKey)' || h.message || ':' || json_extract(CAST(r.payload AS TEXT),'$.body.file.digest')) END
        FROM heads h JOIN revisions r ON r.id=h.id
        """

    private func entry(_ statement: OpaquePointer) throws -> JournalEntry {
        try JournalEntry(event: decoder.decode(JournalRecord.self, from: JournalSQL.bytes(statement)),
                         count: Int(sqlite3_column_int64(statement, 1)),
                         tips: decoder.decode([String].self, from: JournalSQL.bytes(statement, 2)),
                         preview: sqlite3_column_type(statement, 3) == SQLITE_NULL ? nil :
                            JournalPreviewChoice(key: JournalSQL.string(statement, 3)),
                         localSpeech: sqlite3_column_type(statement, 4) == SQLITE_NULL ? nil :
                            JournalSQL.string(statement, 4))
    }

    func head(_ message: String) throws -> JournalEntry? {
        try database().read(Self.heads + " WHERE h.message=?", [.s(message)], row: entry).first
    }

    private func savePreview(_ db: JournalSQL, _ choice: JournalPreviewChoice, message: String) throws {
        try db.run("INSERT OR REPLACE INTO settings VALUES(?,?)", [.s("preview:" + message), .s(choice.key)])
    }

    func setPreview(_ choice: JournalPreviewChoice, message: String, revision: String) throws {
        let db = try database()
        try db.transaction {
            try Task.checkCancellation()
            guard try db.one("SELECT id FROM heads WHERE message=? AND kind='text'", [.s(message)]) == revision
            else { throw JournalProblem.changed }
            try savePreview(db, choice, message: message)
        }
    }

    // The calendar and a day tap use the same visible heads and reading order.
    // The newest photo is independent of which entry opens the day.
    private typealias DayRow = (message: String, count: Int, photo: String?)

    private func dayRows(_ days: Range<Int64>, kind: JournalKind?) throws -> [Int64: DayRow] {
        guard days.lowerBound >= 0, days.upperBound <= 3_000_000, days.count <= 42 else {
            throw JournalProblem.invalid
        }
        try Task.checkCancellation()
        if days.isEmpty { return [:] }
        let padding: Int64 = 14 * 60 * 60_000
        var sql = """
            SELECT h.message,h.created,json_extract(CAST(r.payload AS TEXT),'$.offset'),
                   CASE WHEN h.kind='photos' THEN h.id END
            FROM heads h JOIN revisions r ON r.id=h.id AND r.message=h.message
            WHERE h.created>=? AND h.created<?
            """
        var args: [JournalSQL.Arg] = [
            .i((days.lowerBound - 1) * JournalRecord.dayMillis - padding),
            .i((days.upperBound - 1) * JournalRecord.dayMillis + padding)
        ]
        if let kind {
            sql += " AND h.kind=?"
            args.append(.s(kind.rawValue))
        }
        sql += kind == .document ? " ORDER BY h.created DESC,h.message DESC" : " ORDER BY h.created,h.message"
        var found = [Int64: DayRow]()
        _ = try database().read(sql, args) { row in
            try Task.checkCancellation()
            let time = sqlite3_column_int64(row, 1), offset = sqlite3_column_int64(row, 2)
            guard JournalRecord.validTime(time), sqlite3_column_type(row, 2) == SQLITE_INTEGER,
                  (-840...840).contains(offset) else { throw JournalProblem.invalid }
            let day = JournalRecord.localDay(time, offset: Int(offset))
            guard days.contains(day) else { return }
            if found[day] == nil { found[day] = (JournalSQL.string(row), 0, nil) }
            found[day]?.count += 1
            // Photo rows are visited oldest first, including the message-ID tie break.
            if sqlite3_column_type(row, 3) != SQLITE_NULL { found[day]?.photo = JournalSQL.string(row, 3) }
        }
        return found
    }

    func calendarDays(_ days: Range<Int64>, kind: JournalKind?) throws -> [Int64: String] {
        try dayRows(days, kind: kind).mapValues { $0.message }
    }

    func calendarMonth(_ days: Range<Int64>, kind: JournalKind?) throws -> [Int64: JournalCalendarDay] {
        let rows = try dayRows(days, kind: kind)
        let ids = rows.values.compactMap { $0.photo }
        var previews = [String: JournalFile]()
        if !ids.isEmpty {
            // Project only the first small preview for at most 42 winning albums.
            // A committed reference may be waiting for its bytes during backfill.
            let slots = Array(repeating: "?", count: ids.count).joined(separator: ",")
            let sql = """
                SELECT r.id,json_extract(CAST(r.payload AS TEXT),'$.body.photos[0].preview')
                FROM revisions r JOIN refs f ON f.revision=r.id
                 AND f.digest=json_extract(CAST(r.payload AS TEXT),'$.body.photos[0].preview.digest')
                 AND f.size=json_extract(CAST(r.payload AS TEXT),'$.body.photos[0].preview.size')
                WHERE r.id IN (\(slots))
                """
            _ = try database().read(sql, ids.map { .s($0) }) { row in
                try Task.checkCancellation()
                guard let file = try? decoder.decode(JournalFile.self, from: JournalSQL.bytes(row, 1)),
                      file.valid(upTo: 4), ["image/jpeg", "image/png", "image/webp", "image/avif"].contains(file.type)
                else { return }
                previews[JournalSQL.string(row)] = file
            }
        }
        return rows.mapValues { row in
            JournalCalendarDay(message: row.message, count: row.count, preview: row.photo.flatMap { previews[$0] })
        }
    }

    func calendarBounds(kind: JournalKind?) throws -> ClosedRange<Int64>? {
        // Offsets can reorder the end days. Probe the timeline index at both
        // ends and inspect just the adjacent civil days, never the whole log.
        let db = try database()
        let filter = kind == nil ? "" : " WHERE kind=?"
        let args: [JournalSQL.Arg] = kind.map { [.s($0.rawValue)] } ?? []
        func edge(_ newest: Bool) throws -> Int64? {
            try Task.checkCancellation()
            let order = newest ? "DESC" : "ASC"
            guard let raw = try db.one("SELECT created FROM heads\(filter) ORDER BY created \(order) LIMIT 1", args)
            else { return nil }
            guard let time = Int64(raw), JournalRecord.validTime(time) else { throw JournalProblem.invalid }
            let utc = JournalRecord.localDay(time)
            let days = try dayRows(utc-1..<utc+2, kind: kind).keys
            return newest ? days.max() : days.min()
        }
        guard let first = try edge(false), let last = try edge(true) else { return nil }
        guard first <= last else { throw JournalProblem.invalid }
        return first...last
    }

    func page(kind: JournalKind? = nil, edge: JournalRecord? = nil, newer: Bool = false,
              limit: Int = 41, query: String? = nil) throws -> [JournalEntry] {
        var sql = Self.heads + " WHERE 1"
        var args: [JournalSQL.Arg] = []
        if let kind {
            sql += " AND h.kind=?"
            args.append(.s(kind.rawValue))
        }
        if let edge {
            sql += " AND (h.created,h.message)" + (newer ? ">" : "<") + "(?,?)"
            args += [.i(edge.createdAt), .s(edge.message)]
        }
        if let query, !query.isEmpty {
            let needle = Self.fold(query)
            let document = "'doc:' || json_extract(CAST(r.payload AS TEXT),'$.body.file.digest')"
            if needle.utf8.contains(10) {
                // Preserve searches across the original metadata/body boundary.
                sql += """
                     AND EXISTS(SELECT 1 FROM search s LEFT JOIN search d ON h.kind='document' AND d.message=\(document)
                       WHERE s.message=h.message AND instr(s.body || coalesce(char(10) || d.body,''),?)>0)
                    """
                args.append(.s(needle))
            } else {
                // The uncorrelated subquery searches each shared body once,
                // even if thousands of visible entries refer to that file.
                sql += """
                     AND (EXISTS(SELECT 1 FROM search s WHERE s.message=h.message AND instr(s.body,?)>0)
                       OR (h.kind='document' AND (\(document)) IN
                         (SELECT message FROM search WHERE message GLOB 'doc:*' AND instr(body,?)>0)))
                    """
                args += [.s(needle), .s(needle)]
            }
        }
        sql += newer ? " ORDER BY h.created,h.message" : " ORDER BY h.created DESC,h.message DESC"
        sql += " LIMIT ?"
        args.append(.i(Int64(limit)))
        let rows = try database().read(sql, args, row: entry)
        return newer ? rows : rows.reversed()
    }

    private static func fold(_ text: String) -> String {
        text.precomposedStringWithCompatibilityMapping.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: Locale(identifier: "en_US_POSIX"))
    }

    // Message keys are UUIDs. A separate digest key lets a restored archive
    // share Markdown among heads without rewriting existing search rows.
    func indexSharedDocument(_ db: JournalSQL, digest: String, bytes: Data) throws {
        try db.run("INSERT INTO search VALUES(?,?)", [.s("doc:" + digest), .s(Self.fold(String(decoding: bytes, as: UTF8.self)))])
    }

    private func index(_ db: JournalSQL, _ event: JournalRecord, verified: Data? = nil) throws {
        let body = event.body
        var transcript = body.transcript
        if body.kind == .voice, let file = body.file, transcript?.trimmingCharacters(in: .journalSpaces).isEmpty != false {
            transcript = try db.one("SELECT value FROM settings WHERE key=?",
                                    [.s(Self.speechKey + event.message + ":" + file.digest)])
        }
        var text = [body.title, body.text, body.label, transcript?.isEmpty == false ? transcript : nil].compactMap { $0 }.joined(separator: "\n")
        if let photos = body.photos { for photo in photos { text += "\n" + photo.name } }
        if body.kind == .document, let file = body.file,
           try db.one("SELECT 1 FROM search WHERE message=?", [.s("doc:" + file.digest)]) == nil {
            if let verified {
                text += "\n" + String(decoding: verified, as: UTF8.self)
            } else if case .success(let bytes) = try readObject(db, file) {
                text += "\n" + String(decoding: bytes, as: UTF8.self)
            } else {
                try need(db, file, for: event)
            }
        }
        try db.run("INSERT OR REPLACE INTO search VALUES(?,?)", [.s(event.message), .s(Self.fold(text))])
    }

    private func need(_ db: JournalSQL, _ file: JournalFile, for record: JournalRecord) throws {
        let small = record.body.kind == .document || record.body.photos?.contains { $0.preview.digest == file.digest } == true
        try db.run("""
            INSERT INTO needed VALUES(?,?,?) ON CONFLICT(digest)
             DO UPDATE SET priority=min(priority,excluded.priority)
            """, [.s(file.digest), .i(small ? 0 : 1), .data(try encoder.encode(file))])
    }

    private func readObject(_ db: JournalSQL, _ file: JournalFile) throws -> Result<Data, JournalProblem> {
        guard let data = try db.data("SELECT content FROM objects WHERE digest=?", [.s(file.digest)]) else {
            return .failure(.missing)
        }
        guard data.count == file.size, JournalFile.hash(data) == file.digest else { return .failure(.corrupt) }
        return .success(data)
    }

    // Only a committed revision may authorize a network lookup. Drafts
    // share the local object table but never supply a digest to sync.
    // Recheck under the write lock in case another reader already repaired it.
    func localCopy(_ file: JournalFile) throws -> Result<Data, JournalProblem> {
        let db = try database()
        let result = try readObject(db, file)
        guard case .failure = result else { return result }
        return try db.transaction {
            let current = try readObject(db, file)
            if case .failure = current,
               let data = try db.data("""
                SELECT r.payload FROM refs f JOIN revisions r ON r.id=f.revision
                WHERE f.digest=? AND f.size=? LIMIT 1
                """, [.s(file.digest), .i(Int64(file.size))]) {
                let owner = try decoder.decode(JournalRecord.self, from: data)
                if let ref = owner.body.files.first(where: { $0.digest == file.digest && $0.size == file.size }) {
                    try need(db, ref, for: owner)
                }
            }
            return current
        }
    }

    func bytes(_ file: JournalFile) throws -> Data {
        try localCopy(file).get()
    }

    func markdown(_ record: JournalRecord) throws -> String {
        guard let file = record.body.file, record.body.kind == .document else { throw JournalProblem.invalid }
        // Foundation's String(data:encoding:) consumes a leading BOM. Keep
        // it as part of the editable source and reject invalid UTF-8.
        let data = try bytes(file), text = String(decoding: data, as: UTF8.self)
        guard text.utf8.elementsEqual(data) else { throw JournalProblem.invalid }
        return text
    }

    func hasDocumentDraft() throws -> Bool {
        try database().one("SELECT token FROM drafts WHERE key='document:new'") != nil
    }

    func draft(_ key: String) throws -> JournalDraft? {
        guard let data = try database().data("SELECT content FROM drafts WHERE key=?", [.s(key)]) else { return nil }
        return try decoder.decode(JournalDraft.self, from: data)
    }

    private func unstage(_ db: JournalSQL, _ key: String, token: String?) throws {
        guard let token, try db.one("SELECT token FROM drafts WHERE key=?", [.s(key)]) == token else { return }
        let files = try db.read("SELECT digest FROM staged WHERE key=?", [.s(key)]) { JournalSQL.string($0) }
        try db.run("DELETE FROM drafts WHERE key=?", [.s(key)])
        try db.run("DELETE FROM staged WHERE key=?", [.s(key)])
        for digest in files {
            try db.run("""
                DELETE FROM objects WHERE digest=? AND NOT EXISTS(SELECT 1 FROM refs WHERE digest=?)
                 AND NOT EXISTS(SELECT 1 FROM staged WHERE digest=?)
                """, [.s(digest), .s(digest), .s(digest)])
        }
    }

    func discard(_ key: String, token: String?) throws {
        let db = try database()
        try db.transaction { try unstage(db, key, token: token) }
    }

    // V1 decoders ignore the new field, so they must stop before writing
    // over a reply or a parked reply draft. Keep an ordinary V1 journal
    // readable by previous builds until the first reply actually commits.
    private func protectReplies(_ db: JournalSQL, _ target: JournalReply?) throws {
        guard target != nil else { return }
        switch try db.one("PRAGMA user_version") {
        case "1": try db.run("PRAGMA user_version=2")
        case "2": break
        default: throw JournalProblem.version
        }
    }

    func save(_ value: JournalDraft, replacing token: String?, files: [String: Data] = [:]) throws {
        let db = try database()
        try db.transaction {
            guard try db.one("SELECT token FROM drafts WHERE key=?", [.s(value.key)]) == token else { throw JournalProblem.changed }
            let old = try db.read("SELECT digest FROM staged WHERE key=?", [.s(value.key)]) { JournalSQL.string($0) }
            try db.run("DELETE FROM staged WHERE key=?", [.s(value.key)])
            for ref in value.body.files {
                if let data = files[ref.digest] { try put(db, ref, data) }
                let length = try db.one("SELECT length(content) FROM objects WHERE digest=?", [.s(ref.digest)])
                if length != String(ref.size) {
                    // A previously staged original can become unreadable.
                    // Keep the exact private reference and caption for recovery.
                    // Sending still verifies every file. Never fetch a draft.
                    if value.base == nil, value.parents.isEmpty, old.contains(ref.digest),
                       try draft(value.key)?.body.files.contains(ref) == true {
                        try db.run("INSERT OR IGNORE INTO staged VALUES(?,?)", [.s(value.key), .s(ref.digest)])
                        continue
                    }
                    // Caption edits can outlive a partial download. Only a
                    // committed parent can supply a reference without bytes.
                    // Its revision keeps the file queued and owns it on disk.
                    var owner: JournalRecord?
                    for id in value.parents {
                        if let parent = try event(id), parent.message == value.base, parent.body.files.contains(ref) {
                            owner = parent
                            break
                        }
                    }
                    guard let parent = owner else { throw length == nil ? JournalProblem.missing : JournalProblem.corrupt }
                    try need(db, ref, for: parent)
                    continue
                }
                try db.run("INSERT OR IGNORE INTO staged VALUES(?,?)", [.s(value.key), .s(ref.digest)])
            }
            try protectReplies(db, value.reply)
            try db.run("INSERT OR REPLACE INTO drafts VALUES(?,?,?)", [.s(value.key), .s(value.token), .data(try encoder.encode(value))])
            for digest in old where !value.body.files.contains(where: { $0.digest == digest }) {
                try db.run("""
                    DELETE FROM objects WHERE digest=? AND NOT EXISTS(SELECT 1 FROM refs WHERE digest=?)
                     AND NOT EXISTS(SELECT 1 FROM staged WHERE digest=?)
                    """, [.s(digest), .s(digest), .s(digest)])
            }
        }
    }

    func put(_ db: JournalSQL, _ file: JournalFile, _ data: Data) throws {
        guard file.size == data.count, JournalFile.hash(data) == file.digest else { throw JournalProblem.corrupt }
        try db.run("INSERT OR REPLACE INTO objects VALUES (?,?)", [.s(file.digest), .data(data)])
        try db.run("DELETE FROM needed WHERE digest=?", [.s(file.digest)])
        let documents = try db.read("""
            SELECT r.payload FROM refs f JOIN revisions r ON r.id=f.revision
            JOIN heads h ON h.message=r.message AND h.id=r.id
            WHERE f.digest=? AND h.kind='document'
            """, [.s(file.digest)]) { try decoder.decode(JournalRecord.self, from: JournalSQL.bytes($0)) }
        for doc in documents { try index(db, doc, verified: data) }
    }

    // Validate both sides of every link. A newer page can include children
    // before their parents have arrived, including during a partial restart.
    @discardableResult
    func append(_ db: JournalSQL, _ record: JournalRecord, local: Bool, requireParents: Bool = false,
                indexWinner: Bool = true) throws -> Bool {
        try record.validate()
        if let existing = try event(record.id) {
            guard try encoder.encode(existing) == encoder.encode(record) else { throw JournalProblem.invalid }
            return false
        }
        let payload = try encoder.encode(record)
        guard payload.count <= 256 * 1024 else { throw JournalProblem.tooLarge }
        let known = try record.parents.compactMap { try event($0) }
        if (local || requireParents) && known.count != record.parents.count { throw JournalProblem.invalid }
        try record.verify(known)
        let previous = try head(record.message)
        if let before = previous?.event {
            guard before.createdAt == record.createdAt, before.offset == record.offset,
                  before.source == record.source, before.reply == record.reply else {
                throw JournalProblem.invalid
            }
        }
        let children = try db.read("SELECT child FROM links WHERE parent=?", [.s(record.id)]) { JournalSQL.string($0) }
        try protectReplies(db, record.reply)
        try db.run("INSERT INTO revisions VALUES (?,?,?,?,?)",
                   [.s(record.id), .s(record.message), .i(record.clock), .i(record.editedAt), .data(payload)])
        for parent in record.parents { try db.run("INSERT INTO links VALUES(?,?)", [.s(parent), .s(record.id)]) }
        for id in children {
            guard let child = try event(id) else { throw JournalProblem.invalid }
            try child.verify(try child.parents.compactMap { try event($0) })
        }
        for ref in record.body.files {
            if let length = try db.one("SELECT size FROM refs WHERE digest=? LIMIT 1", [.s(ref.digest)]),
               length != String(ref.size) { throw JournalProblem.invalid }
            try db.run("INSERT OR IGNORE INTO refs VALUES(?,?,?)", [.s(ref.digest), .s(record.id), .i(Int64(ref.size))])
            let length = try db.one("SELECT length(content) FROM objects WHERE digest=?", [.s(ref.digest)])
            if length != String(ref.size) {
                guard !local else { throw length == nil ? JournalProblem.missing : JournalProblem.corrupt }
                // A valid local object (including a staged one) proves the
                // claimed remote size is wrong. Never invalidate that copy.
                if length != nil, let stored = try db.data("SELECT content FROM objects WHERE digest=?", [.s(ref.digest)]),
                   JournalFile.hash(stored) == ref.digest { throw JournalProblem.invalid }
                try need(db, ref, for: record)
            }
        }
        var tips = (previous?.tips ?? []).filter { !record.parents.contains($0) }
        if children.isEmpty { tips.append(record.id) }
        let winner = previous.map { record.wins(over: $0.event) ? record : $0.event } ?? record
        let count = Int64(previous?.count ?? 0) + 1
        try db.run("INSERT OR REPLACE INTO heads VALUES (?,?,?,?,?,?)",
                   [.s(record.message), .i(record.createdAt), .s(winner.body.kind.rawValue), .s(winner.id), .i(count),
                    .data(try encoder.encode(tips.sorted()))])
        if indexWinner && winner.id == record.id { try index(db, winner) }
        if local && !sampleOnly { try db.run("INSERT INTO pending VALUES(?,?)", [.i(record.clock), .s(record.id)]) }
        return true
    }

    /// Seek over voice heads only, newest first. Skip unavailable recordings
    /// without scheduling network fetches. Yield the store between short
    /// indexed reads so a long archive never monopolizes foreground queries.
    func nextSpeech(before edge: JournalRecord?, skipping failed: Set<String>) async throws -> JournalRecord? {
        var cursor = edge
        while true {
            try Task.checkCancellation()
            let page = try page(kind: .voice, edge: cursor, limit: 16)
            for entry in page.reversed() where entry.needsSpeech && !failed.contains(entry.event.id) {
                guard let file = entry.body.file,
                      try database().one("SELECT 1 FROM objects WHERE digest=? AND length(content)=?",
                                         [.s(file.digest), .i(Int64(file.size))]) != nil else { continue }
                return entry.event
            }
            guard page.count == 16 else { return nil }
            cursor = page.first?.event
            await Task.yield()
        }
    }

    /// Automatic recognition produces device-local search data. It neither
    /// competes with offline edits nor adds a new revision while browsing.
    /// A successful empty result caches silence. Failed reads and cancelled
    /// inference remain retryable when the file arrives or the app resumes.
    func recognize(_ event: JournalRecord, using infer: @Sendable (Data) async throws -> String) async throws -> JournalEntry? {
        guard event.body.kind == .voice, let file = event.body.file,
              let current = try head(event.message), current.body.file == file else { return nil }
        guard current.needsSpeech else { return current }
        try Task.checkCancellation()
        // Use verified local bytes only. Recognition cannot request a download.
        let audio = try readObject(database(), file).get()
        let result = try await infer(audio).trimmingCharacters(in: .journalSpaces)
        try Task.checkCancellation()
        guard result.utf16.count <= 32_768 else { throw JournalProblem.tooLarge }
        let db = try database()
        return try db.transaction {
            guard let latest = try head(event.message), latest.body.file == file else { return nil }
            guard latest.needsSpeech else { return latest }
            try Task.checkCancellation()
            try db.run("INSERT INTO settings VALUES(?,?)",
                       [.s(Self.speechKey + event.message + ":" + file.digest), .s(result)])
            try index(db, latest.event)
            return try head(event.message)
        }
    }

    /// Recognition may finish after a caption edit or a sync. Add the text to
    /// the current unambiguous version of the same recording. Never resolve
    /// a fork, replace a caption or consume someone's pending edit.
    func addTranscript(_ value: String, for original: JournalRecord) throws -> JournalEntry {
        try Task.checkCancellation()
        let transcript = value.trimmingCharacters(in: .journalSpaces)
        guard original.body.kind == .voice, let file = original.body.file, !transcript.isEmpty,
              transcript.utf16.count <= 32_768 else { throw JournalProblem.invalid }
        let db = try database()
        return try db.transaction {
            guard let prior = try event(original.id), prior.message == original.message, prior.body.file == file,
                  let latest = try head(original.message), !latest.conflict,
                  latest.body.kind == .voice, latest.body.file == file else { throw JournalProblem.changed }
            if latest.body.transcript != nil { return latest }
            guard try draft("message:" + original.message) == nil else { throw JournalProblem.changed }
            guard let author = try db.one("SELECT value FROM settings WHERE key='author'") else {
                throw JournalProblem.storage
            }
            var body = latest.body
            body.transcript = transcript
            let next = try JournalRecord.make(body: body, author: author, parents: [latest.event])
            try Task.checkCancellation()
            try append(db, next, local: true)
            guard let result = try head(next.message) else { throw JournalProblem.storage }
            return result
        }
    }

    func send(_ draft: JournalDraft, replacing token: String?, files: [String: Data] = [:],
              at now: Date = .now, followingToken: String? = nil,
              rebuildPreview: (@Sendable (Data) throws -> Data)? = nil) throws -> JournalEntry {
        let db = try database()
        var body = draft.body
        var attachments = files
        if let text = draft.markdown {
            guard !text.trimmingCharacters(in: .journalSpaces).isEmpty, let title = draft.name else {
                throw JournalProblem.invalid
            }
            let data = Data(text.utf8)
            guard data.count <= 8 * 1024 * 1024 else { throw JournalProblem.tooLarge }
            let file = JournalFile(data: data, type: "text/markdown")
            attachments[file.digest] = data
            let name = title.trimmingCharacters(in: .journalSpaces)
            // Swift treats CRLF as one character. Keep the source bytes intact
            // and ignore the BOM and duplicate title only for the list preview.
            let skip = CharacterSet.journalSpaces.union(CharacterSet(charactersIn: "#*>"))
            let excerpt = text.prefix(2048).split(whereSeparator: \.isNewline)
                .lazy.map { $0.trimmingCharacters(in: skip) }
                .first { !$0.isEmpty && $0 != name } ?? ""
            // UTF-16 wire limit. Cut at a grapheme boundary.
            var short = ""
            for ch in excerpt.prefix(180) {
                if short.utf16.count + ch.utf16.count > 640 { break }
                short.append(ch)
            }
            body = JournalBody(kind: .document, text: short, title: name, file: file)
        }
        guard let author = try db.one("SELECT value FROM settings WHERE key='author'") else { throw JournalProblem.storage }
        guard draft.parents.isEmpty == (draft.base == nil), Set(draft.parents).count == draft.parents.count
        else { throw JournalProblem.invalid }
        // Keep recovery independent of a failed send. Existing objects are
        // immutable by digest. append checks their presence again under lock.
        if draft.base == nil, body.kind == .photos, var photos = body.photos, let rebuildPreview {
            guard body.valid() else { throw JournalProblem.invalid }
            func verified(_ file: JournalFile) throws -> Data {
                guard let data = files[file.digest] else { return try bytes(file) }
                guard data.count == file.size, JournalFile.hash(data) == file.digest else { throw JournalProblem.corrupt }
                return data
            }

            // A camera capture may exist only in this draft. Verify one original
            // at a time. Never substitute a preview, mutate the stored draft, or
            // rewrite an existing message to repair its caption.
            for (index, photo) in photos.enumerated() {
                let original: Data
                do { original = try verified(photo.file) }
                catch JournalProblem.missing, JournalProblem.corrupt {
                    throw JournalPhotoIssue(index: index, count: photos.count, originalUnavailable: true)
                }
                do { _ = try verified(photo.preview) }
                catch JournalProblem.missing, JournalProblem.corrupt {
                    guard let jpeg = try? rebuildPreview(original) else {
                        throw JournalPhotoIssue(index: index, count: photos.count, originalUnavailable: false)
                    }
                    // Encoders may change across OS versions. The new bytes
                    // and reference enter SQLite only with the outgoing event.
                    let preview = JournalFile(data: jpeg, type: "image/jpeg")
                    attachments[preview.digest] = jpeg
                    photos[index] = JournalPhoto(file: photo.file, preview: preview, name: photo.name,
                                                width: photo.width, height: photo.height,
                                                takenAt: photo.takenAt, modifiedAt: photo.modifiedAt)
                }
            }
            body.photos = photos
        } else {
            for ref in body.files where attachments[ref.digest] == nil { _ = try bytes(ref) }
        }
        return try db.transaction {
            for ref in body.files {
                if let data = attachments[ref.digest] { try put(db, ref, data) }
            }
            // A resolution may span more than one wire revision. Fold only
            // the observed parents, never tips that arrived during editing.
            // A failed step rolls back the entire chain and leaves the draft.
            var remaining = draft.parents[...]
            var parents = [JournalRecord]()
            while true {
                while parents.count < JournalRecord.parentLimit, let id = remaining.popFirst() {
                    guard let parent = try event(id), parent.message == draft.base else { throw JournalProblem.invalid }
                    parents.append(parent)
                }
                let record = try JournalRecord.make(body: body, author: author, parents: parents, now: now,
                                                    reply: draft.reply)
                try append(db, record, local: true)
                if remaining.isEmpty {
                    if let choice = draft.preview, body.kind == .text,
                       try db.one("SELECT id FROM heads WHERE message=?", [.s(record.message)]) == record.id {
                        try savePreview(db, choice, message: record.message)
                    }
                    if let text = draft.following, !text.isEmpty {
                        // A previous Send failed while the composer was already
                        // accepting the next thought. Hand off the private slot
                        // before commit, even if the app never draws again.
                        guard draft.markdown == nil, draft.base == nil else { throw JournalProblem.invalid }
                        guard try db.one("SELECT token FROM drafts WHERE key=?", [.s(draft.key)]) == token else {
                            throw JournalProblem.changed
                        }
                        try unstage(db, draft.key, token: token)
                        var next = JournalDraft(body: JournalBody(kind: .text, text: text))
                        if let followingToken { next.token = followingToken }
                        try db.run("INSERT INTO drafts VALUES(?,?,?)",
                                   [.s(next.key), .s(next.token), .data(try encoder.encode(next))])
                    } else {
                        try unstage(db, draft.key, token: token)
                    }
                    guard let result = try head(record.message) else { throw JournalProblem.storage }
                    return result
                }
                parents = [record]
            }
        }
    }
}

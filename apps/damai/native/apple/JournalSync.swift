import Foundation

// Pairing material belongs to the current session only. The sole persistent
// binding is an authenticated hub UUID plus its last witnessed history.
struct JournalPairing: Sendable {
    static let origin = "https://journal.damai.invalid"
    let address: String
    let token: String

    // The setup screen may remember only a validated origin, never a
    // credential, path or token pasted into the address field.
    static func setupOrigin(_ address: String) -> URL? {
        let raw = address.trimmingCharacters(in: .journalSpaces)
        guard raw.range(of: #"^https?://(?:[a-zA-Z0-9.-]+|\[[0-9a-fA-F:]+\])(?::[0-9]{1,5})?/?\z"#,
                        options: .regularExpression) != nil,
              let parts = URLComponents(string: raw), let host = parts.host, !host.isEmpty,
              parts.scheme == "https" || host == "127.0.0.1" || host == "[::1]" || host == "::1",
              (1...65535).contains(parts.port ?? 443), let url = parts.url
        else { return nil }
        return url
    }

    func endpoint() throws -> URLRequest {
        guard let url = Self.setupOrigin(address) else { throw JournalSyncError.address }
        let key = token.trimmingCharacters(in: .journalSpaces)
        guard key.range(of: #"^[a-zA-Z0-9_-]{32,256}\z"#, options: .regularExpression) != nil
        else { throw JournalSyncError.key }
        var request = URLRequest(url: url.appending(path: "api/journal"))
        request.httpShouldHandleCookies = false
        request.timeoutInterval = 90
        request.setValue("Bearer " + key, forHTTPHeaderField: "Authorization")
        request.setValue("1", forHTTPHeaderField: "X-Damai")
        request.setValue(Self.origin, forHTTPHeaderField: "Origin")
        return request
    }
}

struct JournalSyncCounts: Equatable, Sendable {
    var pending = 0
    var missing = 0
    var backfilling = false
    var hub: String?
}

enum JournalSyncError: LocalizedError, Equatable {
    case address, key, incompatible, offline, invalid, history, refused(Int), localOnly

    var errorDescription: String? {
        switch self {
        case .localOnly: return "The sample journal stays on this device."
        case .address: return "Enter the HTTPS address of your Journal hub or a loopback address."
        case .key: return "Check the journal pairing key."
        case .incompatible: return "Update the Journal hub before syncing."
        case .offline: return "Couldn’t reach your Journal hub. Your entries are still on this device."
        case .invalid: return "The Journal hub returned an invalid response."
        case .history: return "The hub’s history changed. Restore the original Journal hub before syncing again."
        case .refused(403): return "Check the journal pairing key and the hub’s allowed origins."
        case .refused(let status): return "The Journal hub refused the request (HTTP \(status))."
        }
    }
}

extension JournalLocal {
    func syncCounts() throws -> JournalSyncCounts {
        let db = try database()
        let cursor = try position(db)
        guard let waiting = try db.one("SELECT count(*) FROM pending").flatMap(Int.init),
              let missing = try db.one("SELECT count(*) FROM needed").flatMap(Int.init)
        else { throw JournalProblem.storage }
        return JournalSyncCounts(pending: waiting, missing: missing, backfilling: cursor.map { $0.after == nil || $0.before != nil } ?? false,
                                 hub: cursor?.hub)
    }

    @discardableResult
    func connect(_ pairing: JournalPairing) async throws -> String {
        guard !sampleOnly else { throw JournalSyncError.localOnly }
        let exchange = try JournalExchange(self, pairing)
        return try await exchange.connect()
    }

    func sync(_ pairing: JournalPairing, progress: @Sendable () async -> Void = {}) async throws {
        guard !sampleOnly else { throw JournalSyncError.localOnly }
        let exchange = try JournalExchange(self, pairing)
        try await exchange.run(progress)
    }
}

// The POST receipt can be newer than the last pulled page. Advancing 'after'
// to the receipt would silently skip concurrent writes by another device.
private struct JournalCursor: Codable, Sendable, Equatable {
    let hub: String
    var after: Int64?
    var before: Int64?
    var history = "0"

    static func sequence(_ receipt: String) throws -> Int64 {
        if receipt == "0" { return 0 }
        guard receipt.range(of: #"^[1-9][0-9]{0,15}:[a-f0-9]{32}\z"#, options: .regularExpression) != nil,
              let seq = Int64(receipt.prefix { $0 != ":" }), seq <= 9_007_199_254_740_991
        else { throw JournalSyncError.invalid }
        return seq
    }

    func accepting(_ receipt: String, minimum: Int64) throws -> Self {
        let seq = try Self.sequence(receipt), previous = try Self.sequence(history)
        guard seq > previous || history == receipt else { throw JournalSyncError.history }
        guard seq >= minimum else { throw JournalSyncError.invalid }
        var next = self
        next.history = receipt
        return next
    }
}

private struct JournalWindow: Decodable {
    static let limit = 48
    let events: [JournalRecord]
    let low, high: Int64
    let more: Bool
    let history: String

    func advancing(_ cursor: JournalCursor, older: Bool) throws -> JournalCursor {
        let newest = cursor.after == nil
        let forward = !newest && !older
        let edge = (older ? cursor.before : cursor.after) ?? 0
        var next = try cursor.accepting(history, minimum: max(high, cursor.after ?? 0))
        let tip = try JournalCursor.sequence(history)
        if events.isEmpty {
            guard !older, !more, low == 0, high == 0 else { throw JournalSyncError.invalid }
        } else {
            guard events.count <= Self.limit, Set(events.map(\.id)).count == events.count,
                  low >= 1, high >= low, high - low >= Int64(events.count - 1),
                  events.count > 1 || low == high, !forward || low > edge,
                  !older || high < edge, forward || !more || low > 1
            else { throw JournalSyncError.invalid }
        }
        if forward {
            guard (tip > max(edge, high)) == more else { throw JournalSyncError.invalid }
            next.after = max(edge, high)
        } else {
            if newest {
                guard tip == high else { throw JournalSyncError.invalid }
                next.after = high
            }
            next.before = more ? low : nil
        }
        return next
    }
}

private extension JournalLocal {
    func position(_ db: JournalSQL) throws -> JournalCursor? {
        guard let data = try db.data("SELECT value FROM settings WHERE key='sync'") else { return nil }
        guard let cursor = try? JSONDecoder().decode(JournalCursor.self, from: data),
              UUID(uuidString: cursor.hub) != nil,
              let seq = try? JournalCursor.sequence(cursor.history),
              (0...seq).contains(cursor.after ?? 0),
              cursor.before.map({ $0 > 1 && $0 <= (cursor.after ?? 0) }) ?? true
        else { throw JournalProblem.storage }
        return cursor
    }

    func savePosition(_ db: JournalSQL, _ cursor: JournalCursor) throws {
        let text = String(decoding: try JSONEncoder().encode(cursor), as: UTF8.self)
        try db.run("INSERT OR REPLACE INTO settings VALUES ('sync',?)", [.s(text)])
    }

    func position(for hub: String, bind: Bool = false) throws -> JournalCursor {
        let db = try database()
        if bind {
            try db.transaction {
                try Task.checkCancellation()
                if try position(db) == nil { try savePosition(db, JournalCursor(hub: hub)) }
            }
        }
        guard let cursor = try position(db), cursor.hub == hub else { throw JournalProblem.disconnected }
        return cursor
    }

    // Scope the revision writes, outbox removal and receipt changes to a
    // single compare-and-set. A slower session must refetch its next bounds.
    func advance(_ old: JournalCursor, _ next: JournalCursor,
                 received: [JournalRecord] = [], sent: [JournalRecord] = []) throws -> Bool {
        let db = try database()
        return try db.transaction {
            guard try position(db) == old else { return false }
            // Newest-first pages may temporarily leave a child without
            // its parents. Check the whole graph once when backfill closes.
            // Subsequent forward pages must preserve this in arrival order.
            let complete = old.after != nil && old.before == nil
            for record in received {
                try Task.checkCancellation()
                try append(db, record, local: false, requireParents: complete)
            }
            if !complete && next.after != nil && next.before == nil {
                guard try db.one("""
                    SELECT 1 FROM links l WHERE NOT EXISTS
                      (SELECT 1 FROM revisions r WHERE r.id=l.parent) LIMIT 1
                    """) == nil else { throw JournalProblem.invalid }
            }
            for record in sent {
                try db.run("DELETE FROM pending WHERE clock=? AND id=?", [.i(record.clock), .s(record.id)])
            }
            try Task.checkCancellation()
            try savePosition(db, next)
            return true
        }
    }

    func outbox(skipping held: Set<String>) throws -> [JournalRecord] {
        let ids = try database().read("SELECT id FROM pending ORDER BY clock,id LIMIT ?", [.i(Int64(64 + held.count))]) {
            JournalSQL.string($0)
        }
        return try ids.lazy.filter { !held.contains($0) }.prefix(64).map {
            guard let record = try event($0) else { throw JournalProblem.storage }
            return record
        }
    }

    func missing(previewsOnly: Bool, skipping deferred: Set<String>) throws -> [JournalFile] {
        let sql = "SELECT ref FROM needed " + (previewsOnly ? "WHERE priority=0 " : "") + "ORDER BY priority,digest LIMIT ?"
        let files = try database().read(sql, [.i(Int64(3 + deferred.count))]) {
            try JSONDecoder().decode(JournalFile.self, from: JournalSQL.bytes($0))
        }
        return Array(files.lazy.filter { !deferred.contains($0.digest) }.prefix(3))
    }

    func receive(_ file: JournalFile, _ bytes: Data) throws {
        let db = try database()
        try db.transaction {
            try Task.checkCancellation()
            try put(db, file, bytes)
            try Task.checkCancellation()
        }
    }
}

// URLSession.data(for:) buffers the entire response before returning. Apply
// bounds as packets arrive, including on chunked and compressed responses.
private final class JournalTransfer: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    struct Reply: Sendable {
        let status: Int
        let length: String?
        let data: Data

        func decode<T: Decodable>(_ type: T.Type) throws -> T {
            guard let value = try? JSONDecoder().decode(type, from: data) else { throw JournalSyncError.invalid }
            return value
        }
    }

    private let limit: Int
    private let overflow: Error
    private let result = AsyncThrowingStream<Reply, Error>.makeStream()
    // Only the serial delegate queue mutates the body.
    private var data = Data()

    init(limit: Int, attachment: Bool) {
        self.limit = limit
        self.overflow = attachment ? JournalProblem.corrupt : JournalSyncError.invalid
    }

    func send(_ request: URLRequest, in session: URLSession) async throws -> Reply {
        let task = session.dataTask(with: request)
        task.delegate = self
        task.resume()
        return try await withTaskCancellationHandler {
            do {
                for try await value in result.stream {
                    try Task.checkCancellation()
                    return value
                }
                throw CancellationError()
            } catch {
                try Task.checkCancellation()
                throw error
            }
        } onCancel: { task.cancel() }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask,
                    didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        if let http = response as? HTTPURLResponse, http.statusCode != 200 {
            // Never buffer error pages. An auth failure for a small object
            // must still stop the pass instead of looking like bad media.
            result.continuation.yield(Reply(status: http.statusCode, length: nil, data: Data()))
            result.continuation.finish()
            completionHandler(.cancel)
        } else if dataTask.originalRequest?.httpMethod != "HEAD", response.expectedContentLength > limit {
            result.continuation.finish(throwing: overflow)
            completionHandler(.cancel)
        } else {
            completionHandler(.allow)
        }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive bytes: Data) {
        guard bytes.count <= limit - data.count else {
            result.continuation.finish(throwing: overflow)
            dataTask.cancel()
            return
        }
        data.append(bytes)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard error == nil, let response = task.response as? HTTPURLResponse else {
            result.continuation.finish(throwing: JournalSyncError.offline)
            return
        }
        result.continuation.yield(Reply(status: response.statusCode,
                                        length: response.value(forHTTPHeaderField: "Content-Length"), data: data))
        result.continuation.finish()
    }
}

// One short-lived pass per explicit sync. Sequential, bounded media transfers
// share a connection. No cookies, credentials, HTTP cache or background jobs.
private actor JournalExchange {
    private struct Hello: Decodable { let id: String; let version: Int }
    private struct Confirmation: Decodable { let ok: Bool; let history: String? }
    private let journal: JournalLocal
    private let base: URLRequest
    private let session: URLSession
    private var hub: String?
    private var supportsReplies = false
    private var repliesBlocked = false
    private var uploaded = Set<String>()
    private var deferred = Set<String>()
    private var held = Set<String>()

    init(_ journal: JournalLocal, _ pairing: JournalPairing) throws {
        self.journal = journal
        base = try pairing.endpoint()
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.urlCredentialStorage = nil
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = 90
        config.timeoutIntervalForResource = 90
        session = URLSession(configuration: config)
    }

    deinit { session.invalidateAndCancel() }

    private func current() async throws -> JournalCursor {
        guard let hub else { throw JournalProblem.disconnected }
        return try await journal.position(for: hub)
    }

    private func request(_ path: String, _ method: String = "GET", _ body: Data? = nil,
                         limit: Int = 1024) async throws -> JournalTransfer.Reply {
        var request = base
        guard let address = base.url?.absoluteString, let url = URL(string: address + path)
        else { throw JournalSyncError.address }
        request.url = url
        request.httpMethod = method
        if !path.isEmpty {
            let cursor = try await current()
            request.setValue(cursor.hub, forHTTPHeaderField: "X-Damai-Hub")
            request.setValue(cursor.history, forHTTPHeaderField: "X-Damai-History")
        }
        if let body {
            request.httpBody = body
            let type = method == "PUT" ? "application/octet-stream" : "application/json"
            request.setValue(type, forHTTPHeaderField: "Content-Type")
        }
        try Task.checkCancellation()
        let object = path.hasPrefix("/objects/")
        let transfer = JournalTransfer(limit: limit, attachment: object && method == "GET")
        let response = try await transfer.send(request, in: session)
        switch response.status {
        case 200: return response
        case 404 where method == "HEAD": return response
        case 412: throw JournalSyncError.history
        case 422 where object, 404 where object && method == "GET": throw JournalProblem.corrupt
        default: throw JournalSyncError.refused(response.status)
        }
    }

    func connect() async throws -> String {
        let hello = try await request("").decode(Hello.self)
        if hello.version == 1 { throw JournalSyncError.incompatible }
        guard hello.version == 2 || hello.version == 3, let id = UUID(uuidString: hello.id),
              id.uuidString.lowercased() == hello.id.lowercased() else { throw JournalSyncError.invalid }
        supportsReplies = hello.version == 3
        hub = try await journal.position(for: hello.id, bind: true).hub
        return hello.id
    }

    private func pull(_ cursor: JournalCursor, older: Bool = false,
                      progress: @Sendable () async -> Void) async throws -> Bool {
        let edge = older ? cursor.before : cursor.after
        let direction = older ? "before" : "after"
        let path = "/changes?limit=\(JournalWindow.limit)" + (edge.map { "&\(direction)=\($0)" } ?? "")
        let page = try await request(path, limit: JournalWindow.limit * 256 * 1024 + 1024).decode(JournalWindow.self)
        let next = try page.advancing(cursor, older: older)
        if !supportsReplies && page.events.contains(where: { $0.v != 1 }) {
            // Report malformed events or changed history before suggesting an upgrade.
            for record in page.events { try record.validate() }
            throw JournalSyncError.incompatible
        }
        if next == cursor { return false }
        guard try await journal.advance(cursor, next, received: page.events) else { return true }
        await progress()
        return !older && cursor.after != nil && page.more
    }

    private func ensure(_ file: JournalFile) async throws {
        let path = "/objects/" + file.digest
        let head = try await request(path, "HEAD")
        if head.status == 404 {
            let data = try await journal.bytes(file)
            let reply = try await request(path, "PUT", data).decode(Confirmation.self)
            guard reply.ok else { throw JournalSyncError.invalid }
        } else {
            guard let length = head.length, Int(length) != nil else { throw JournalSyncError.invalid }
            guard length == String(file.size) else { throw JournalProblem.corrupt }
            // A verified hub copy is sufficient to commit the revision.
            // The local copy may have been damaged since an earlier PUT.
            // Queue that repair without holding back the valid remote edit.
            _ = try await journal.localCopy(file)
        }
        uploaded.insert(file.digest)
    }

    private func push() async throws -> Bool {
        guard !repliesBlocked else { return false }
        let records = try await journal.outbox(skipping: held)
        guard !records.isEmpty else { return false }
        // Hold the entire batch before any attachment requests. A v2 hub can
        // still serve older entries and files while replies wait for an upgrade.
        if !supportsReplies && records.contains(where: { $0.v != 1 }) {
            repliesBlocked = true
            return false
        }
        var batch = [JournalRecord]()
        var payload = Data(#"{"events":["#.utf8)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        var budget = 2
        // Outbox order puts parents first. Keep a damaged branch pending
        // while still sending independent edits, even past a full batch.
        queue: for record in records {
            let files = record.body.files
            if record.parents.contains(where: held.contains) || files.contains(where: { deferred.contains($0.digest) }) {
                held.insert(record.id)
                continue
            }
            let encoded = try encoder.encode(record)
            if payload.count + encoded.count + 3 > 4 * 1024 * 1024 {
                guard !batch.isEmpty else { throw JournalProblem.tooLarge }
                break
            }
            // Commit a ready prefix before starting another album. A later
            // restart can check individual successful PUTs with verified HEAD.
            if !batch.isEmpty && files.contains(where: { !uploaded.contains($0.digest) }) { break }
            for file in files where !uploaded.contains(file.digest) {
                guard budget > 0 else { return true }
                budget -= 1
                do {
                    try await ensure(file)
                } catch JournalProblem.corrupt, JournalProblem.missing {
                    deferred.insert(file.digest)
                    held.insert(record.id)
                    continue queue
                }
            }
            if !batch.isEmpty { payload.append(contentsOf: ",".utf8) }
            payload.append(encoded)
            batch.append(record)
        }
        if !batch.isEmpty {
            payload.append(contentsOf: "]}".utf8)
            let cursor = try await current()
            let reply = try await request("/events", "POST", payload).decode(Confirmation.self)
            guard reply.ok, let history = reply.history else { throw JournalSyncError.invalid }
            let next = try cursor.accepting(history, minimum: 1)
            _ = try await journal.advance(cursor, next, sent: batch)
        }
        return true
    }

    private func download(previewsOnly: Bool) async throws -> Bool {
        let files = try await journal.missing(previewsOnly: previewsOnly, skipping: deferred)
        for file in files {
            do {
                let bytes = try await request("/objects/" + file.digest, limit: file.size).data
                try await journal.receive(file, bytes)
                uploaded.insert(file.digest)
            } catch JournalProblem.corrupt {
                deferred.insert(file.digest)
            }
        }
        return !files.isEmpty
    }

    func run(_ progress: @Sendable () async -> Void) async throws {
        _ = try await connect()
        var check = true
        while true {
            try Task.checkCancellation()
            let cursor = try await current()
            let initial = cursor.after == nil
            let more = check ? try await pull(cursor, progress: progress) : false
            let sent = try await push()
            let position = try await current()
            let older = position.before != nil
            if older { _ = try await pull(position, older: true, progress: progress) }
            let busy = initial || more || sent || older
            let fetched = try await download(previewsOnly: busy)
            if sent || fetched { await progress() }
            if busy { check = true }
            else if fetched { check = false }
            else if !check { check = true } // One final forward check after draining originals.
            else if !deferred.isEmpty { throw JournalProblem.corrupt }
            else if repliesBlocked { throw JournalSyncError.incompatible }
            else { return }
        }
    }
}

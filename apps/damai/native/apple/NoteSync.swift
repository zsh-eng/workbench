#if os(iOS) || NATIVE_NOTES_TEST
import Foundation

private let maxSequence: Int64 = 9_007_199_254_740_991
private let maxAsset = 128 * 1024 * 1024
private let maxPost = 32 * 1024 * 1024

enum NoteSyncError: LocalizedError, Equatable {
    case address, token, identity, response, rejected(Int), attachment, incompatible, blocked, offline
    var errorDescription: String? {
        switch self {
        case .address: return "Use the HTTPS origin of your Notes hub, without a path."
        case .token: return "Check your Notes pairing key."
        case .identity: return "This vault belongs to another Notes hub. Check the address or create a new vault."
        case .response: return "Invalid response from the Notes hub."
        case .rejected(403): return "Check the pairing key and the hub’s allowed origins."
        case .rejected(409): return "Check the hub identity and history. If you restored an older backup, rescan the vault."
        case .rejected(let status): return "The Notes hub refused the request (HTTP \(status))."
        case .attachment: return "Incomplete or damaged attachment. Try again."
        case .incompatible: return "The note and its history disagree. No further changes were applied."
        case .blocked: return "Some files exceed the hub limits or need local repair. Their changes remain pending."
        case .offline: return "Couldn’t reach the Notes hub. Try again when connected."
        }
    }
}

struct NotePair: Sendable {
    static let origin = "https://notes.damai.invalid"
    let address: String
    fileprivate let key: String

    init(address: String, token: String) throws {
        let raw = address.trimmingCharacters(in: .whitespacesAndNewlines)
        let key = token.trimmingCharacters(in: .whitespacesAndNewlines)
        guard raw.range(of: #"^https?://(?:[a-zA-Z0-9.-]+|\[[0-9a-fA-F:]+\])(?::[0-9]{1,5})?/?\z"#,
                        options: .regularExpression) != nil,
              let parts = URLComponents(string: raw), let host = parts.host, !host.isEmpty,
              parts.scheme == "https" || host == "127.0.0.1" || host == "[::1]" || host == "::1",
              (1...65535).contains(parts.port ?? 443), parts.url != nil else { throw NoteSyncError.address }
        guard key.range(of: #"^[a-zA-Z0-9_-]{32,256}\z"#, options: .regularExpression) != nil
        else { throw NoteSyncError.token }
        self.address = raw.hasSuffix("/") ? String(raw.dropLast()) : raw
        self.key = key
    }

    func identify() async throws -> String {
        try await NoteHub(self).identify()
    }
}

// The hub has full access to this vault. Restrict requests to the exact
// paired origin and reject unbounded data even on a chunked response.
private final class NoteResponse: NSObject, URLSessionDownloadDelegate, Sendable {
    let limit: Int
    init(limit: Int) { self.limit = limit }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytes: Int64,
                    totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        if totalBytesWritten > limit || totalBytesExpectedToWrite > limit { downloadTask.cancel() }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {}
}

private final class NoteHub: Sendable {
    private struct Identity: Decodable { let id: String; let label: String }
    private struct Confirmation: Decodable { let ok: Bool }
    private let pair: NotePair
    private let session: URLSession

    init(_ pair: NotePair) {
        self.pair = pair
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForResource = 90
        session = URLSession(configuration: config)
    }
    deinit { session.invalidateAndCancel() }

    func request(_ path: String, hub: String?, method: String = "GET", body: Data? = nil,
                 limit: Int = 4096) async throws -> Data {
        guard let url = URL(string: pair.address + "/api/" + path), hub != nil || path == "hub"
        else { throw NoteSyncError.address }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.httpBody = body
        request.httpShouldHandleCookies = false
        request.setValue("1", forHTTPHeaderField: "X-Damai")
        request.setValue(NotePair.origin, forHTTPHeaderField: "Origin")
        request.setValue("Bearer " + pair.key, forHTTPHeaderField: "Authorization")
        if let hub { request.setValue(hub, forHTTPHeaderField: "X-Damai-Hub") }
        if body != nil {
            request.setValue(method == "PUT" ? "application/octet-stream" : "application/json",
                             forHTTPHeaderField: "Content-Type")
        }
        try Task.checkCancellation()
        let file: URL, response: URLResponse
        do {
            (file, response) = try await session.download(for: request, delegate: NoteResponse(limit: limit))
        } catch {
            try Task.checkCancellation()
            throw NoteSyncError.offline
        }
        defer { try? FileManager.default.removeItem(at: file) }
        try Task.checkCancellation()
        guard let http = response as? HTTPURLResponse, http.url == url else { throw NoteSyncError.response }
        guard http.statusCode == 200 else { throw NoteSyncError.rejected(http.statusCode) }
        guard let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize, size <= limit else {
            throw NoteSyncError.response
        }
        return try Data(contentsOf: file, options: .mappedIfSafe)
    }

    func identify() async throws -> String {
        let data = try await request("hub", hub: nil)
        guard let hello = try? JSONDecoder().decode(Identity.self, from: data),
              UUID(uuidString: hello.id) != nil else { throw NoteSyncError.response }
        return hello.id
    }

    func send(_ path: String, hub: String, method: String, body: Data) async throws {
        let data = try await request(path, hub: hub, method: method, body: body)
        guard (try? JSONDecoder().decode(Confirmation.self, from: data))?.ok == true
        else { throw NoteSyncError.response }
    }
}

extension NativeNote {
    // Match vault/records.ts. JS compares actor IDs as UTF-16 code units.
    private static func newer(_ incoming: Stamp, _ old: Stamp) -> Bool {
        incoming.n > old.n || (incoming.n == old.n && old.actor.utf16.lexicographicallyPrecedes(incoming.actor.utf16))
    }

    func validatedForSync() throws {
        guard UUID(uuidString: id) != nil,
              (-maxSequence...maxSequence).contains(updatedAt), (-maxSequence...maxSequence).contains(createdAt),
              [editedAt, nameAt, trashAt].allSatisfy({ (0...maxSequence).contains($0.n) && (1...128).contains($0.actor.utf16.count) }),
              path.firstMatch(of: #/^[A-Za-z]:/#) == nil, !path.contains("\\"),
              !path.unicodeScalars.contains(where: { $0.properties.generalCategory == .control }),
              !path.hasSuffix(" "), path.components(separatedBy: "/").allSatisfy({
                  let trimmed = $0.trimmingCharacters(in: .whitespacesAndNewlines)
                  return !trimmed.isEmpty && !$0.hasPrefix(".") && !trimmed.hasSuffix(".")
              }) else { throw NoteSyncError.response }
        if let asset {
            guard kind == "asset", !path.isNotePath, text.isEmpty, snapshot == nil, encoding == nil,
                  asset.digest.range(of: #"^[a-f0-9]{64}\z"#, options: .regularExpression) != nil,
                  (0...maxAsset).contains(asset.size), asset.type.utf16.count <= 150
            else { throw NoteSyncError.attachment }
        } else {
            guard kind == "note", path.isNotePath, !text.utf8.contains(13),
                  snapshot != nil || editedAt.n <= 1 else { throw NoteSyncError.incompatible }
            if let encoding {
                guard ["lf", "crlf", "cr"].contains(encoding.eol),
                      encoding.endings?.utf8.allSatisfy({ (48...50).contains($0) }) != false
                else { throw NoteSyncError.incompatible }
            }
            if let snapshot {
                do { try NoteHistory.verify(id: id, text: text, snapshot: snapshot) }
                catch { throw NoteSyncError.incompatible }
            }
        }
    }

    func merging(verified other: NativeNote) throws -> NativeNote {
        guard id == other.id, kind == other.kind, createdAt == other.createdAt,
              asset?.digest == other.asset?.digest, asset?.size == other.asset?.size else {
            throw NoteSyncError.incompatible
        }
        var copy = self
        if let remote = other.snapshot, remote != snapshot {
            if let snapshot {
                (copy.text, copy.snapshot) = try NoteHistory.merge(id: id, text: text, snapshot: snapshot,
                                                                  verifiedRemote: remote)
            } else {
                copy.text = other.text
                copy.snapshot = remote
            }
        } else if snapshot == nil && !text.utf8.elementsEqual(other.text.utf8) {
            throw NoteSyncError.incompatible
        }
        if Self.newer(other.nameAt, nameAt) { copy.path = other.path; copy.nameAt = other.nameAt }
        if Self.newer(other.trashAt, trashAt) { copy.deleted = other.deleted; copy.trashAt = other.trashAt }
        if Self.newer(other.editedAt, editedAt) { copy.editedAt = other.editedAt }
        copy.updatedAt = max(updatedAt, other.updatedAt)
        return copy
    }

    func sameRevision(as other: NativeNote) -> Bool {
        id == other.id && editedAt == other.editedAt && nameAt == other.nameAt && trashAt == other.trashAt
            && snapshot == other.snapshot && updatedAt == other.updatedAt && deleted == other.deleted
            && path.utf8.elementsEqual(other.path.utf8) && text.utf8.elementsEqual(other.text.utf8)
    }
}

struct NoteSyncStatus: Sendable {
    let address: String?
    let hub: String?
    let pending: Int
}

private struct NoteBinding: Codable {
    let address, hub: String
    let generation: UUID
    var cursor: Int64
}

private struct NotePage: Decodable {
    let items: [NativeNote]
    let cursor: Int64
    let more: Bool

    func validate(after: Int64) throws {
        guard items.count <= 100, Set(items.map(\.id)).count == items.count,
              (after...maxSequence).contains(cursor),
              items.isEmpty ? (!more && cursor == after) : (cursor - after >= Int64(items.count))
        else { throw NoteSyncError.response }
        for item in items { try item.validatedForSync() }
    }
}

extension NativeVault {
    private var bindingURL: URL { profile.appending(path: "notes-sync.json") }

    private func noteBinding() throws -> NoteBinding? {
        guard fm.fileExists(atPath: bindingURL.path) else { return nil }
        let position = try JSONDecoder().decode(NoteBinding.self, from: Data(contentsOf: bindingURL))
        guard (0...maxSequence).contains(position.cursor), UUID(uuidString: position.hub) != nil else {
            throw NoteSyncError.identity
        }
        return position
    }

    private func save(_ binding: NoteBinding) throws {
        try JSONEncoder().encode(binding).write(to: bindingURL,
            options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    private func needsObject(_ asset: NativeNote.Asset) throws -> Bool {
        do { _ = try bytes(asset); return false }
        catch let error as CocoaError where error.code == .fileReadNoSuchFile { return true }
        catch is Problem { return true } // checksum or length mismatch
        // In particular, a locked phone must not redownload a protected file.
    }

    func syncStatus(profile id: String) throws -> NoteSyncStatus {
        let library = self.library
        guard id != "sample", library.manifest.active == id else { throw NoteSyncError.identity }
        let binding = try noteBinding()
        let pending = library.notes.lazy.filter { binding == nil || $0.syncedGeneration != binding?.generation }.count
        return NoteSyncStatus(address: binding?.address, hub: binding?.hub, pending: pending)
    }

    func syncNotes(profile id: String, pair: NotePair, expecting hub: String, rescan: Bool = false,
                   progress: @Sendable (Int, Int) async -> Void = { _, _ in }) async throws {
        try beginSync(profile: id)
        defer { endSync() }
        let existing = try noteBinding()
        if let existing, existing.hub != hub || existing.address != pair.address { throw NoteSyncError.identity }
        let client = NoteHub(pair)
        guard try await client.identify() == hub else { throw NoteSyncError.identity }
        try Task.checkCancellation()
        var binding = existing ?? NoteBinding(address: pair.address, hub: hub, generation: UUID(), cursor: 0)
        if rescan { binding = NoteBinding(address: pair.address, hub: hub, generation: UUID(), cursor: 0) }
        if existing == nil || rescan { try save(binding) }

        var received = 0, sent = 0, blocked = false
        repeat {
            // The server acknowledges a POST without a cursor. Always finish
            // by pulling again from the previously *committed* position.
            while true {
                let data = try await client.request("changes?after=\(binding.cursor)", hub: hub, limit: maxPost + 4096)
                let page = try JSONDecoder().decode(NotePage.self, from: data)
                try page.validate(after: binding.cursor)
                if page.items.isEmpty { break }
                for row in page.items {
                    try Task.checkCancellation()
                    if let asset = row.asset, try needsObject(asset) {
                        let data = try await client.request("blob/" + asset.digest, hub: hub, limit: asset.size)
                        guard data.count == asset.size, digest(data) == asset.digest else { throw NoteSyncError.attachment }
                        let url = profile.appending(path: "objects/" + asset.digest)
                        #if os(iOS)
                        try data.write(to: url, options: [.atomic, .completeFileProtection])
                        #else
                        try data.write(to: url, options: .atomic)
                        #endif
                    }
                    // Never accept a receipt from the network. A pending
                    // local branch stays pending even if its edits lose LWW.
                    let local = syncRecord(row.id)
                    var next = try local?.merging(verified: row) ?? row
                    next.syncedGeneration = local == nil ? binding.generation : local?.syncedGeneration
                    if local?.sameRevision(as: next) != true { try publishSynced(next) }
                }
                // Every file is atomic. On interruption the old cursor
                // replays an already committed prefix idempotently.
                binding.cursor = page.cursor
                try save(binding)
                received += page.items.count
                await progress(received, sent)
                if !page.more { break }
            }

            let pending = library.notes.filter { $0.syncedGeneration != binding.generation }
            if pending.isEmpty || blocked { break }
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.withoutEscapingSlashes]
            var offset = 0
            while offset < pending.count {
                var batch = [NativeNote]()
                var body = Data(#"{"items":["#.utf8)
                while offset < pending.count && batch.count < 96 {
                    try Task.checkCancellation()
                    var row = pending[offset]
                    row.syncedGeneration = nil
                    let encoded = try encoder.encode(row)
                    if body.count + encoded.count + 3 > 4 * 1024 * 1024 && !batch.isEmpty { break }
                    offset += 1
                    guard body.count + encoded.count + 3 <= maxPost,
                          (try? row.validatedForSync()) != nil else { blocked = true; continue }
                    if let asset = row.asset {
                        guard let data = try? bytes(asset) else { blocked = true; continue }
                        try await client.send("blob/" + asset.digest, hub: hub, method: "PUT", body: data)
                    }
                    if !batch.isEmpty { body.append(44) }
                    body.append(encoded)
                    batch.append(row)
                }
                guard !batch.isEmpty else { continue }
                body.append(contentsOf: "]}".utf8)
                try await client.send("changes", hub: hub, method: "POST", body: body)
                for var row in batch where syncRecord(row.id)?.sameRevision(as: row) == true {
                    row.syncedGeneration = binding.generation
                    try publishSynced(row)
                }
                sent += batch.count
                await progress(received, sent)
            }
        } while true
        if blocked { throw NoteSyncError.blocked }
    }
}
#endif

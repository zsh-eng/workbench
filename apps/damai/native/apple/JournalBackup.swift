import Darwin
import Foundation
import SQLite3

struct JournalBackupInfo: Equatable, Sendable {
    let savedAt: Int64
    let entries: Int
    let revisions: Int
    let files: Int
    let digest: String
}

private enum BackupError: LocalizedError {
    case empty, partial, damaged, full, occupied, changed, open, write

    var errorDescription: String? {
        switch self {
        case .empty: return "Send an entry before creating a backup. Drafts stay on this device."
        case .partial: return "This device is missing history or attachments. Finish syncing before making a backup."
        case .damaged: return "This Journal backup is incomplete or damaged. Choose another copy."
        case .full: return "This journal is too large for this backup format."
        case .occupied: return "Choose an empty Journal that has never been paired. Even unsent drafts prevent a restore."
        case .changed: return "The backup changed after you chose it. Choose it again to review the contents."
        case .open: return "Couldn’t read this backup. Choose a local copy of the file."
        case .write: return "Couldn’t create a backup. Check available space and try again."
        }
    }
}

// Files imports are private copies. Give both directions a single owner,
// independent of file names and of any one window. A hard kill skips deinit,
// so reclaim only our own abandoned staging directories on the next launch.
struct JournalStaging: Sendable {
    static let live = JournalStaging(
        temporary: FileManager.default.temporaryDirectory,
        inbox: FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first?.appending(path: "Inbox")
    )

    private let root: URL
    private let temporary: URL
    private let inbox: URL?

    init(temporary: URL, inbox: URL? = nil) {
        let manager = FileManager.default
        self.temporary = temporary.resolvingSymlinksInPath()
        self.inbox = inbox?.resolvingSymlinksInPath()
        self.root = self.temporary.appending(path: "Damai-Journal-Transfers", directoryHint: .isDirectory)
        if let old = try? manager.contentsOfDirectory(at: root, includingPropertiesForKeys: nil),
           Self.type(root) == .typeDirectory {
            for dir in old where UUID(uuidString: dir.lastPathComponent) != nil && Self.type(dir) == .typeDirectory {
                try? manager.removeItem(at: dir)
            }
        }
    }

    private static func type(_ url: URL) -> FileAttributeType? {
        (try? FileManager.default.attributesOfItem(atPath: url.path)[.type]) as? FileAttributeType
    }

    private func directory() throws -> URL {
        let manager = FileManager.default
        let permissions: [FileAttributeKey: Any] = [.posixPermissions: 0o700]
        if Self.type(root) == nil {
            do { try manager.createDirectory(at: root, withIntermediateDirectories: false, attributes: permissions) }
            catch { if Self.type(root) != .typeDirectory { throw error } }
        }
        guard Self.type(root) == .typeDirectory else { throw BackupError.write }
        let folder = root.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        try manager.createDirectory(at: folder, withIntermediateDirectories: false, attributes: permissions)
        return folder
    }

    func exporting() throws -> JournalStagedBackup {
        let day = Date.now.formatted(Date.ISO8601FormatStyle(timeZone: .current).year().month().day())
        return JournalStagedBackup(try directory().appending(path: "Journal \(day).tar"))
    }

    func importingCopy(_ url: URL) throws -> JournalStagedBackup {
        let file = url.resolvingSymlinksInPath()
        guard url.isFileURL, url.host?.isEmpty != false, Self.type(url) == .typeRegular,
              !file.path.hasPrefix(root.path + "/"),
              file.path.hasPrefix(temporary.path + "/") || file.deletingLastPathComponent().path == inbox?.path
        else { throw BackupError.open }
        let manager = FileManager.default
        let transfer = JournalStagedBackup(try directory().appending(path: "Import.tar"))
        do {
            try manager.moveItem(at: file, to: transfer.url)
            #if os(iOS) && !targetEnvironment(macCatalyst) && !targetEnvironment(simulator)
            try manager.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: transfer.url.path)
            #endif
            return transfer
        } catch {
            throw BackupError.open
        }
    }
}

final class JournalStagedBackup: Sendable {
    let url: URL
    fileprivate init(_ url: URL) { self.url = url }
    deinit { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
}

// This is a single strict ustar layout, never a general-purpose extractor.
// Every member name is derived locally. No archive path reaches the filesystem.
private enum Tar {
    static let block = 512
    static let limit = 64 * 1024 * 1024
    static let end = Data(count: 2 * block)
    static let suffix = [
        "text/markdown": "md", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
        "image/avif": "avif", "image/heic": "heic", "image/heif": "heif", "image/gif": "gif",
        "audio/mp4": "m4a", "audio/mpeg": "mp3", "audio/wav": "wav", "audio/webm": "webm", "audio/ogg": "ogg"
    ]

    static func name(_ file: JournalFile) -> String {
        "files/\(file.digest).\(suffix[file.type] ?? "bin")"
    }

    static func padding(_ size: Int) -> Data { Data(count: (block - size % block) % block) }

    static func header(_ name: String, size: Int, savedAt: Int64) -> Data {
        var bytes = [UInt8](repeating: 0, count: block)
        func field(_ start: Int, _ value: String) {
            bytes.replaceSubrange(start..<(start + value.utf8.count), with: value.utf8)
        }
        field(0, name)
        field(100, "0000600")
        field(108, "0000000")
        field(116, "0000000")
        field(124, String(format: "%011llo", size))
        field(136, String(format: "%011llo", savedAt / 1000))
        field(148, "        ")
        field(156, "0")
        field(257, "ustar")
        field(263, "00")
        let sum = bytes.reduce(0) { $0 + Int($1) }
        field(148, String(format: "%06o", sum) + "\0")
        return Data(bytes)
    }

    // Resolve the system aliases, but reject symlinks in *any* user component,
    // including the parent of a new archive. Reject pipes before blocking.
    static func open<T>(_ url: URL, writing: Bool, _ use: (FileHandle) throws -> T) throws -> T {
        let failure = writing ? BackupError.write : .open
        var path = url.path
        guard url.isFileURL, url.host?.isEmpty != false, path.hasPrefix("/"), !path.utf8.contains(0),
              !path.hasSuffix("/") else { throw failure }
        if path.hasPrefix("/var/") || path.hasPrefix("/tmp/") { path = "/private" + path }
        let options = O_NOFOLLOW_ANY | O_CLOEXEC | O_NONBLOCK
        if !writing {
            let fd = Darwin.open(path, options | O_RDONLY)
            guard fd >= 0 else { throw failure }
            let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
            defer { try? handle.close() }
            var status = stat()
            guard fstat(fd, &status) == 0, status.st_mode & S_IFMT == S_IFREG else { throw failure }
            return try use(handle)
        }
        let location = path as NSString
        let folder = Darwin.open(location.deletingLastPathComponent, options | O_RDONLY | O_DIRECTORY)
        guard folder >= 0 else { throw failure }
        defer { close(folder) }
        let part = UUID().uuidString + ".partial"
        let fd = openat(folder, part, options | O_CREAT | O_EXCL | O_WRONLY, 0o600)
        guard fd >= 0 else { throw failure }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        do {
            #if os(iOS) && !targetEnvironment(macCatalyst) && !targetEnvironment(simulator)
            let partial = url.deletingLastPathComponent().appending(path: part)
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: partial.path)
            #endif
            // A failed or cancelled export must never replace a prior copy.
            let result = try use(handle)
            try handle.synchronize()
            try handle.close()
            try Task.checkCancellation()
            guard renameatx_np(folder, part, folder, location.lastPathComponent, UInt32(RENAME_EXCL)) == 0
            else { throw failure }
            return result
        } catch {
            try? handle.close()
            unlinkat(folder, part, 0)
            throw error
        }
    }
}

private extension FileHandle {
    func readBackup(_ size: Int) throws -> Data {
        try Task.checkCancellation()
        guard size > 0 else { return Data() }
        guard let data = try read(upToCount: size), data.count == size else { throw BackupError.damaged }
        return data
    }

    func expect(_ data: Data) throws {
        guard try readBackup(data.count) == data else { throw BackupError.damaged }
    }

    func member(_ name: String, _ data: Data, at time: Int64) throws {
        try Task.checkCancellation()
        try write(contentsOf: Tar.header(name, size: data.count, savedAt: time))
        try write(contentsOf: data)
        try write(contentsOf: Tar.padding(data.count))
    }
}

// Codable ignores unknown fields, duplicate keys and explicit nulls for
// optionals. Each adds a key that cannot survive encoding the typed value.
// Count structural colons, never punctuation inside text. When scanning the
// events array, pass one element to JSONDecoder at a time to bound its memory.
private func scanJSON(_ data: Data, element: ((Data, Int) throws -> Void)? = nil) throws -> Int {
    var quoted = false, escaped = false, fields = 0, previous: UInt8 = 0
    var depth = 0, start = data.startIndex
    try data.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
        for i in bytes.indices {
            if i % (256 * 1024) == 0 { try Task.checkCancellation() }
            let byte = bytes[i]
            if escaped { escaped = false }
            else if byte == UInt8(ascii: "\"") { quoted.toggle(); previous = byte }
            else if quoted { escaped = byte == UInt8(ascii: "\\") }
            else if byte != 32 && byte != 9 && byte != 10 && byte != 13 {
                switch byte {
                case UInt8(ascii: ":"): fields += 1
                case UInt8(ascii: "["), UInt8(ascii: "{"): depth += 1
                case UInt8(ascii: "]"), UInt8(ascii: "}"):
                    guard depth > 0, previous != UInt8(ascii: ",") else { throw BackupError.damaged }
                    depth -= 1
                case UInt8(ascii: ",") where depth == 0:
                    guard let element else { throw BackupError.damaged }
                    let end = data.startIndex + i
                    try element(data[start..<end], fields)
                    fields = 0
                    start = end + 1
                default: break
                }
                previous = byte
            }
        }
    }
    guard !quoted, depth == 0 else { throw BackupError.damaged }
    try element?(data[start...], fields)
    return fields
}

private struct BackupManifest {
    private struct Envelope: Decodable {
        let version: Int
        let savedAt: Int64
        let events: [JournalRecord]
    }

    let info: JournalBackupInfo
    let events: [JournalRecord]
    let files: [JournalFile]
    private let markdown: Set<String>

    init(_ bytes: Data, digest: String) throws {
        // The sole top-level array is mandatory. Validate the envelope with
        // an empty array, then validate each event and its exact parent set.
        let decoder = JSONDecoder()
        guard !bytes.starts(with: [0xef, 0xbb, 0xbf]), !bytes.contains(0),
              let open = bytes.firstIndex(of: UInt8(ascii: "[")), let close = bytes.lastIndex(of: UInt8(ascii: "]")), open < close
        else { throw BackupError.damaged }
        let envelope = bytes[...open] + bytes[close...]
        guard try scanJSON(envelope) == 3,
              let header = try? decoder.decode(Envelope.self, from: envelope),
              header.version == 1, (0...8_589_934_591_999).contains(header.savedAt) else { throw BackupError.damaged }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        var roots = 0, records = [JournalRecord]()
        var byID = [String: Int](), objects = [String: JournalFile](), documents = Set<String>()
        _ = try scanJSON(bytes[(open + 1)..<close]) { data, fields in
            try Task.checkCancellation()
            guard records.count < 100_000, !data.starts(with: [0xef, 0xbb, 0xbf]),
                  let event = try? decoder.decode(JournalRecord.self, from: data),
                  byID[event.id] == nil else { throw BackupError.damaged }
            try event.validate()
            let encoded = try encoder.encode(event)
            guard encoded.count <= 256 * 1024, try scanJSON(encoded) == fields else { throw BackupError.damaged }
            if let prev = records.last {
                guard (prev.clock, prev.id) < (event.clock, event.id) else { throw BackupError.damaged }
            }
            let parents = event.parents.compactMap { byID[$0].map { records[$0] } }
            guard parents.count == event.parents.count else { throw BackupError.damaged }
            try event.verify(parents)
            byID[event.id] = records.count
            records.append(event)
            if event.parents.isEmpty { roots += 1 }
            for file in event.body.files {
                guard file.type.utf8.allSatisfy({ (33...126).contains($0) }) else { throw BackupError.damaged }
                if file.type == "text/markdown" { documents.insert(file.digest) }
                if let known = objects[file.digest] {
                    guard known.size == file.size else { throw BackupError.damaged }
                } else {
                    guard objects.count < 100_000 else { throw BackupError.full }
                    objects[file.digest] = file
                }
            }
        }
        events = records
        markdown = documents
        files = objects.values.sorted { $0.digest < $1.digest }
        info = JournalBackupInfo(savedAt: header.savedAt, entries: roots, revisions: events.count,
                                 files: files.count, digest: digest)
    }

    // Compute the search work once, after confirmation and before taking
    // the write lock. Archive order by clock and ID alone cannot break ties.
    func searchPlan() throws -> (winners: Set<Int>, shared: Set<String>) {
        var heads = [String: Int]()
        for (index, event) in events.enumerated() {
            try Task.checkCancellation()
            if let prior = heads[event.message], !event.wins(over: events[prior]) { continue }
            heads[event.message] = index
        }
        var seen = Set<String>(), shared = Set<String>()
        for index in heads.values where events[index].body.kind == .document {
            if let digest = events[index].body.file?.digest, !seen.insert(digest).inserted { shared.insert(digest) }
        }
        return (Set(heads.values), shared)
    }

    private var checksum: Data { Data((info.digest + "\n").utf8) }

    private func valid(_ file: JournalFile, _ bytes: Data) -> Bool {
        bytes.count == file.size && JournalFile.hash(bytes) == file.digest &&
            (!markdown.contains(file.digest) || String(decoding: bytes, as: UTF8.self).utf8.elementsEqual(bytes))
    }

    func write(_ handle: FileHandle, manifest: Data, db: JournalSQL) throws {
        try handle.member("journal.json", manifest, at: info.savedAt)
        try handle.member("journal.sha256", checksum, at: info.savedAt)
        // Read the snapshot directly. A normal cache miss may enqueue a
        // repair, which a backup must never do.
        for file in files {
            try autoreleasepool {
                try Task.checkCancellation()
                guard let data = try db.data("SELECT content FROM objects WHERE digest=? AND length(content)=?",
                                             [.s(file.digest), .i(Int64(file.size))]), valid(file, data)
                else { throw BackupError.partial }
                try handle.member(Tar.name(file), data, at: info.savedAt)
            }
        }
        try handle.write(contentsOf: Tar.end)
    }

    static func read(_ handle: FileHandle) throws -> Self {
        let header = try handle.readBackup(Tar.block)
        guard let size = Int(String(decoding: header[124..<135], as: UTF8.self), radix: 8),
              let seconds = Int64(String(decoding: header[136..<147], as: UTF8.self), radix: 8),
              (1...Tar.limit).contains(size), (0...8_589_934_591).contains(seconds),
              header == Tar.header("journal.json", size: size, savedAt: seconds * 1000)
        else { throw BackupError.damaged }
        let bytes = try handle.readBackup(size)
        try handle.expect(Tar.padding(size))
        try handle.expect(Tar.header("journal.sha256", size: 65, savedAt: seconds * 1000))
        let digest = JournalFile.hash(bytes)
        try handle.expect(Data((digest + "\n").utf8))
        try handle.expect(Tar.padding(65))
        let archive = try Self(bytes, digest: digest)
        guard archive.info.savedAt / 1000 == seconds else { throw BackupError.damaged }
        return archive
    }

    func readFiles(_ handle: FileHandle, use: (JournalFile, Data) throws -> Void) throws {
        for file in files {
            try autoreleasepool {
                try handle.expect(Tar.header(Tar.name(file), size: file.size, savedAt: info.savedAt))
                let data = try handle.readBackup(file.size)
                guard valid(file, data) else { throw BackupError.damaged }
                try handle.expect(Tar.padding(file.size))
                try use(file, data)
            }
        }
        try handle.expect(Tar.end)
        guard try handle.read(upToCount: 1)?.isEmpty != false else { throw BackupError.damaged }
        try Task.checkCancellation()
    }
}

extension JournalLocal {
    func backup(to url: URL) throws -> JournalBackupInfo {
        guard !sampleOnly else { throw JournalSyncError.localOnly }
        try Task.checkCancellation()
        let db = try database()
        // One consistent WAL snapshot. Other windows can continue to write.
        try db.run("BEGIN")
        defer { try? db.run("ROLLBACK") }
        guard try !syncCounts().backfilling else { throw BackupError.partial }
        let time = JournalRecord.millis(.now)
        var manifest = Data("{\"version\":1,\"savedAt\":\(time),\"events\":[".utf8)
        var count = 0
        // Sort only the small index fields. Fetch one payload at a time.
        _ = try db.read("SELECT id,message,clock,edited FROM revisions ORDER BY clock,id LIMIT 100001") { row in
            try Task.checkCancellation()
            let id = JournalSQL.string(row)
            guard let payload = try db.data("SELECT payload FROM revisions WHERE id=? AND length(payload)<=262144", [.s(id)]),
                  let record = try? JSONDecoder().decode(JournalRecord.self, from: payload),
                  record.id == id, record.message == JournalSQL.string(row, 1),
                  record.clock == sqlite3_column_int64(row, 2), record.editedAt == sqlite3_column_int64(row, 3)
            else { throw BackupError.partial }
            guard count < 100_000, manifest.count + payload.count + 3 <= Tar.limit else { throw BackupError.full }
            if count > 0 { manifest.append(UInt8(ascii: ",")) }
            manifest.append(payload)
            count += 1
        }
        guard count > 0 else { throw BackupError.empty }
        manifest.append(contentsOf: "]}".utf8)
        let archive: BackupManifest
        do { archive = try BackupManifest(manifest, digest: JournalFile.hash(manifest)) }
        catch is CancellationError { throw CancellationError() }
        catch BackupError.full { throw BackupError.full }
        catch { throw BackupError.partial }
        // A lost concurrent tip need not leave a dangling parent reference.
        guard try db.one("SELECT count(*) FROM heads") == String(archive.info.entries),
              try db.one("SELECT sum(n) FROM heads") == String(count) else { throw BackupError.partial }
        do {
            try Tar.open(url, writing: true) { handle in
                try archive.write(handle, manifest: manifest, db: db)
            }
        } catch let error as BackupError { throw error }
        catch is CancellationError { throw CancellationError() }
        catch { throw BackupError.write }
        return archive.info
    }

    private func requireEmpty(_ db: JournalSQL) throws {
        guard let author = try db.one("SELECT value FROM settings WHERE key='author'"),
              UUID(uuidString: author) != nil else { throw JournalProblem.storage }
        guard try db.one("SELECT 1 FROM settings WHERE key IS NOT 'author' LIMIT 1") == nil else { throw BackupError.occupied }
        for table in ["heads", "drafts", "revisions", "pending", "staged", "needed", "refs", "links", "objects", "search"] {
            guard try db.one("SELECT 1 FROM \(table) LIMIT 1") == nil else { throw BackupError.occupied }
        }
    }

    // Staged directly in the app's temporary container, never in the app
    // bundle, a shared vault, or an exported personal Journal. Restore
    // commits the sample marker and every object in the same transaction.
    static var stagedSample: URL { FileManager.default.temporaryDirectory.appending(path: "JournalSample.tar") }
    static var sampleAvailable: Bool {
        let fm = FileManager.default
        return fm.fileExists(atPath: stagedSample.path) ||
            fm.fileExists(atPath: sample.home.appending(path: "entries.sqlite").path)
    }

    func openSample(from url: URL = JournalLocal.stagedSample) throws {
        guard sampleOnly else { throw BackupError.occupied }
        let db = try database()
        if try db.one("SELECT value FROM settings WHERE key='sample'") == nil {
            let info = try inspectBackup(at: url)
            try restoreBackup(at: url, expected: info)
        }
        // Leave unrelated staged files alone, including a different sample
        // that arrived after this database was initialized.
        if url == Self.stagedSample, FileManager.default.fileExists(atPath: url.path),
           let digest = try db.one("SELECT value FROM settings WHERE key='sample'"),
           let verified = try? Tar.open(url, writing: false, { try BackupManifest.read($0).info.digest }),
           digest == verified {
            try? FileManager.default.removeItem(at: url)
        }
    }

    func inspectBackup(at url: URL) throws -> JournalBackupInfo {
        try importBackup(at: url, expected: nil)
    }

    func restoreBackup(at url: URL, expected: JournalBackupInfo) throws {
        _ = try importBackup(at: url, expected: expected)
    }

    private func importBackup(at url: URL, expected: JournalBackupInfo?) throws -> JournalBackupInfo {
        try Task.checkCancellation()
        let db = try database()
        try requireEmpty(db)
        do {
            return try Tar.open(url, writing: false) { handle in
                let archive = try BackupManifest.read(handle)
                guard let expected else {
                    try archive.readFiles(handle) { _, _ in }
                    try requireEmpty(db)
                    return archive.info
                }
                guard archive.info == expected else { throw BackupError.changed }
                let plan = try archive.searchPlan()
                // The file or the destination may have changed while the
                // confirmation was visible. Recheck both before committing.
                try db.transaction {
                    try requireEmpty(db)
                    // One normalized body per distinct document. A title
                    // change or a hundred copies add only their own metadata.
                    try archive.readFiles(handle) { file, bytes in
                        try put(db, file, bytes)
                        if plan.shared.contains(file.digest) {
                            try indexSharedDocument(db, digest: file.digest, bytes: bytes)
                        }
                    }
                    for (index, event) in archive.events.enumerated() {
                        try Task.checkCancellation()
                        try autoreleasepool {
                            guard try append(db, event, local: true, indexWinner: plan.winners.contains(index))
                            else { throw BackupError.damaged }
                        }
                    }
                    if sampleOnly { try db.run("INSERT INTO settings VALUES('sample',?)", [.s(archive.info.digest)]) }
                    try Task.checkCancellation()
                }
                return archive.info
            }
        } catch let error as BackupError { throw error }
        catch is CancellationError { throw CancellationError() }
        catch JournalProblem.storage { throw JournalProblem.storage }
        catch { throw BackupError.damaged }
    }
}

import Foundation
import UniformTypeIdentifiers
#if os(macOS)
import Darwin
#endif

enum TransferError: LocalizedError {
    case invalid, backupDestination, backupChanged
    var errorDescription: String? {
        switch self {
        case .invalid: return "The file transfer could not continue. Choose your files again."
        case .backupDestination: return "Choose a visible .tar file outside Damai’s private storage."
        case .backupChanged: return "The selected file changed. Choose where to save the backup again."
        }
    }
}

/// Owned by a serial queue. User-granted URLs are released when the iterator
/// finishes, including early return and cancellation from the web importer.
final class Documents: @unchecked Sendable {
    private static let excluded = Set(["node_modules", "__pycache__"])
    private static let chunk = 192 * 1024
    private static let keys: Set<URLResourceKey> = [
        .isRegularFileKey, .isDirectoryKey, .isSymbolicLinkKey, .isHiddenKey, .contentModificationDateKey, .fileSizeKey,
    ]
    private var scopes: [URL] = []
    private var pending: [(url: URL, path: String)] = []
    private var reading: (handle: FileHandle, path: String, type: String, modified: Double, expected: Int?, limit: Int)?
    private var received = 0
    struct Export: Sendable {
        let url: URL
        let journalBackup: Bool
    }
    private var output: (file: Export, handle: FileHandle)?

    private func endImport() {
        try? reading?.handle.close()
        reading = nil
        pending.removeAll()
        for url in scopes { url.stopAccessingSecurityScopedResource() }
        scopes.removeAll()
    }

    func reset() {
        endImport()
        if let output {
            try? output.handle.close()
            try? FileManager.default.removeItem(at: output.file.url.deletingLastPathComponent())
            self.output = nil
        }
    }

    deinit { reset() }

    #if os(macOS)
    private static let restrictedFolders: [URL] = [
        .libraryDirectory, .temporaryDirectory, Bundle.main.bundleURL,
    ]
    private static func backupLocation(_ url: URL, _ privateFolders: [URL]) -> Bool {
        let name = url.lastPathComponent
        guard url.isFileURL, !name.hasPrefix("."), !name.contains("\\"), !name.contains("\0"),
              url.pathExtension.lowercased() == "tar" else { return false }
        // A new file has no inode to resolve. Check its containing folder,
        // including a shortcut into the app's own storage.
        let path = url.deletingLastPathComponent().resolvingSymlinksInPath().path + "/"
        return !privateFolders.contains { path.hasPrefix($0.resolvingSymlinksInPath().path + "/") }
    }
    static func isJournalBackup(_ urls: [URL], privateFolders: [URL] = restrictedFolders) -> Bool {
        guard urls.count == 1, let url = urls.first, backupLocation(url, privateFolders),
              let info = try? url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .isAliasFileKey, .fileSizeKey]),
              info.isRegularFile == true, info.isSymbolicLink != true, info.isAliasFile != true,
              let size = info.fileSize, size > 0 else { return false }
        return true
    }

    // Capture the confirmation before queuing a potentially large copy.
    // lstat reads the current directory entry without following a final link.
    enum BackupVersion: Equatable, Sendable {
        case absent
        case file(device: dev_t, inode: ino_t, size: off_t, seconds: time_t, nanos: Int)

        init(_ url: URL) throws {
            var info = stat()
            guard lstat(url.path, &info) == 0 else {
                guard errno == ENOENT else { throw TransferError.backupDestination }
                self = .absent
                return
            }
            guard info.st_mode & S_IFMT == S_IFREG else { throw TransferError.backupDestination }
            self = .file(device: info.st_dev, inode: info.st_ino, size: info.st_size,
                         seconds: info.st_mtimespec.tv_sec, nanos: info.st_mtimespec.tv_nsec)
        }
    }

    // Copy on disk to the destination volume before replacing anything.
    // A failed copy (including running out of space) leaves the original intact.
    static func publish(_ file: Export, to destination: URL, approved: BackupVersion? = nil,
                        privateFolders: [URL] = restrictedFolders) throws {
        let manager = FileManager.default
        let original: BackupVersion?
        if file.journalBackup {
            guard let approved, backupLocation(destination, privateFolders) else { throw TransferError.backupDestination }
            original = approved
        } else { original = nil }
        let replacing = original.map { $0 != .absent } ?? manager.fileExists(atPath: destination.path)
        let directory = try manager.url(for: .itemReplacementDirectory, in: .userDomainMask,
                                        appropriateFor: destination, create: true)
        defer { try? manager.removeItem(at: directory) }
        let copy = directory.appendingPathComponent(file.url.lastPathComponent)
        guard let expected = try file.url.resourceValues(forKeys: [.fileSizeKey]).fileSize else { throw TransferError.invalid }
        try manager.copyItem(at: file.url, to: copy)
        guard try copy.resourceValues(forKeys: [.fileSizeKey]).fileSize == expected else { throw TransferError.invalid }
        let target = file.journalBackup ? URL(fileURLWithPath: destination.path, isDirectory: false) : destination
        if let original {
            // Set mode on the private copy, never on a user-selected path.
            try manager.setAttributes([.posixPermissions: 0o600], ofItemAtPath: copy.path)
            if replacing, try target.resourceValues(forKeys: [.isAliasFileKey]).isAliasFile == true {
                throw TransferError.backupDestination
            }
            guard backupLocation(target, privateFolders), try BackupVersion(target) == original else {
                throw TransferError.backupChanged
            }
        } else if replacing {
            let info = try destination.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
            guard info.isRegularFile == true, info.isSymbolicLink != true else { throw TransferError.invalid }
        }
        if replacing {
            _ = try manager.replaceItemAt(target, withItemAt: copy,
                                          options: file.journalBackup ? .usingNewMetadataOnly : [])
        } else {
            try manager.moveItem(at: copy, to: target)
        }
    }
    #endif

    func select(_ urls: [URL]) throws {
        reset()
        guard urls.allSatisfy(\.isFileURL) else { throw TransferError.invalid }
        for url in urls.reversed() {
            let granted = url.startAccessingSecurityScopedResource()
            #if os(iOS)
            // The iOS picker opens external items in place. An NSOpenPanel
            // selection on Mac may already be accessible to the process.
            guard granted else { endImport(); throw CocoaError(.fileReadNoPermission) }
            #endif
            if granted { scopes.append(url) }
            pending.append((url, url.lastPathComponent))
        }
    }

    private func coordinated<T>(_ url: URL, options: NSFileCoordinator.ReadingOptions = [],
                                _ access: (URL) throws -> T) throws -> T {
        var error: NSError?
        var result: Result<T, Error>?
        NSFileCoordinator().coordinate(readingItemAt: url, options: options, error: &error) { location in
            result = Result { try access(location) }
        }
        if let error { throw error }
        guard let result else { throw TransferError.invalid }
        return try result.get()
    }

    private func advance() throws -> [String: Any]? {
        while let (url, path) = pending.popLast() {
            let name = url.lastPathComponent
            guard !name.hasPrefix(".") else { continue }
            // Check type and size before asking a provider for file contents.
            let values = try coordinated(url, options: .immediatelyAvailableMetadataOnly) {
                try $0.resourceValues(forKeys: Self.keys)
            }
            guard values.isSymbolicLink != true, values.isHidden != true else { continue }
            if values.isDirectory == true {
                if Self.excluded.contains(name) { continue }
                let items = try coordinated(url) {
                    try FileManager.default.contentsOfDirectory(
                        at: $0, includingPropertiesForKeys: [], options: [.skipsHiddenFiles]
                    )
                }
                for item in items.sorted(by: { $0.lastPathComponent > $1.lastPathComponent }) {
                    pending.append((item, path + "/" + item.lastPathComponent))
                }
            } else if values.isRegularFile == true {
                let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? ""
                let modified = (values.contentModificationDate?.timeIntervalSince1970 ?? 0) * 1000
                let text = ["md", "markdown", "txt"].contains(url.pathExtension.lowercased())
                let limit = (text ? 8 : 128) * 1024 * 1024
                if let size = values.fileSize, size > limit {
                    return ["path": path, "type": mime, "modified": modified, "size": size,
                            "error": "File exceeds the import limit."]
                }
                // .forUploading makes a local snapshot and unlinks it on
                // return. Open it here so later packets see the same bytes
                // without holding a provider lock while waiting for JS.
                let handle = try coordinated(url, options: .forUploading) { snapshot in
                    let file = try snapshot.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
                    guard file.isRegularFile == true, file.isSymbolicLink != true else { throw TransferError.invalid }
                    return try FileHandle(forReadingFrom: snapshot)
                }
                received = 0
                reading = (handle, path, mime, modified, values.fileSize, limit)
                return nil
            }
        }
        return nil
    }

    func read() throws -> [String: Any] {
        do {
            let parts = try readParts()
            let done = reading == nil && pending.isEmpty
            if done { endImport() }
            return ["parts": parts, "done": done]
        } catch {
            endImport()
            throw error
        }
    }

    private func readParts() throws -> [[String: Any]] {
        var parts: [[String: Any]] = []
        var remaining = Self.chunk
        while parts.count < 128 && remaining > 0 {
            if reading == nil, let issue = try advance() {
                parts.append(issue)
                continue
            }
            guard let current = reading else { break }
            let data = try current.handle.read(upToCount: remaining) ?? Data()
            received += data.count
            if received > current.limit || (data.isEmpty && current.expected.map({ $0 != received }) == true) {
                try current.handle.close()
                reading = nil
                parts.append(["path": current.path, "type": current.type, "modified": current.modified,
                              "size": received, "error": "The file changed during import. Try again."])
                continue
            }
            // A short read is not a reliable EOF on a provider-backed file.
            // An empty terminator also handles zero-byte files exactly.
            let more = !data.isEmpty
            parts.append(["path": current.path, "modified": current.modified, "type": current.type,
                          "more": more, "data": data.base64EncodedString()])
            remaining -= data.count
            if !more {
                try current.handle.close()
                reading = nil
            }
        }
        return parts
    }

    func begin(_ name: String, journalBackup: Bool = false) throws {
        guard !name.isEmpty, !name.hasPrefix("."), !name.contains("/"), !name.contains("\\"),
              !name.contains(":"), !name.contains("\0") else { throw TransferError.invalid }
        reset()
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: false,
                                                attributes: [.posixPermissions: 0o700])
        do {
            let file = dir.appendingPathComponent(name)
            try Data().write(to: file, options: .withoutOverwriting)
            if journalBackup {
                try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
            }
            output = (Export(url: file, journalBackup: journalBackup), try FileHandle(forWritingTo: file))
        } catch {
            try? FileManager.default.removeItem(at: dir)
            throw error
        }
    }

    func write(_ encoded: String) throws {
        guard let output, let data = Data(base64Encoded: encoded), data.count <= Self.chunk else {
            throw TransferError.invalid
        }
        try output.handle.write(contentsOf: data)
    }

    func finish(expected: Int) throws -> Export {
        guard let output else { throw TransferError.invalid }
        try output.handle.close()
        guard !output.file.journalBackup || expected > 0,
              try output.file.url.resourceValues(forKeys: [.fileSizeKey]).fileSize == expected else { throw TransferError.invalid }
        return output.file
    }
}

#if os(iOS) || NATIVE_NOTES_TEST
import Foundation
import UniformTypeIdentifiers
import Darwin

// Match the web importer: drop the selected directory itself, preserve
// nested paths, and never replace a file or create a file/folder collision.
struct ImportedPaths {
    var files = Set<String>()
    var folders = Set<String>()

    func available(_ path: String) -> Bool {
        let key = path.lowercased()
        if files.contains(key) || folders.contains(key) { return false }
        return !key.indices.contains { key[$0] == "/" && files.contains(String(key[..<$0])) }
    }

    mutating func reserve(_ path: String) {
        let key = path.lowercased()
        files.insert(key)
        for i in key.indices where key[i] == "/" { folders.insert(String(key[..<i])) }
    }
}

private enum PickedFile {
    enum Skip: Error { case invalid }
    static let keys: Set<URLResourceKey> = [
        .isDirectoryKey, .isRegularFileKey, .isSymbolicLinkKey, .isAliasFileKey, .isHiddenKey,
        .fileSizeKey, .contentModificationDateKey
    ]

    static func coordinated<T>(_ url: URL, options: NSFileCoordinator.ReadingOptions = [],
                               read: (URL) throws -> T) throws -> T {
        var issue: NSError?
        var result: Result<T, Error>?
        NSFileCoordinator().coordinate(readingItemAt: url, options: options, error: &issue) { file in
            result = Result { try read(file) }
        }
        if let issue { throw issue }
        guard let result else { throw Skip.invalid }
        return try result.get()
    }

    static func visible(_ url: URL) throws -> URLResourceValues {
        let name = url.lastPathComponent
        guard !name.hasPrefix("."), !name.hasSuffix("."), !name.hasSuffix(" "), !name.contains("\\"),
              !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              name.rangeOfCharacter(from: .controlCharacters) == nil else { throw Skip.invalid }
        let info = try url.resourceValues(forKeys: keys)
        guard info.isSymbolicLink != true, info.isHidden != true, info.isAliasFile != true else { throw Skip.invalid }
        return info
    }

    // An exported Journal can have been renamed or unpacked into the
    // selected directory. Keep its private manifests and objects together.
    static func journal(_ name: String) -> Bool {
        let lowered = name.lowercased()
        return ["journal.json", "journal.sha256", "entries.sqlite", "journal.sqlite"].contains(lowered)
            || lowered.hasPrefix("entries.sqlite-") || lowered.hasPrefix("journal.sqlite-")
            || (lowered.hasPrefix("journal ") && lowered.hasSuffix(".tar"))
    }

    static func bytes(_ url: URL, limit: Int, expected: Int?) throws -> Data {
        guard (try visible(url)).isRegularFile == true else { throw Skip.invalid }
        let descriptor = open(url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard descriptor >= 0 else { throw Skip.invalid }
        let handle = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
        defer { try? handle.close() }
        var info = stat()
        guard fstat(descriptor, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
              (0...Int64(limit)).contains(info.st_size), expected == nil || expected == Int(info.st_size) else {
            throw Skip.invalid
        }
        var data = Data()
        data.reserveCapacity(Int(info.st_size))
        while let chunk = try handle.read(upToCount: min(1024 * 1024, limit - data.count + 1)), !chunk.isEmpty {
            try Task.checkCancellation()
            guard data.count + chunk.count <= limit else { throw Skip.invalid }
            data.append(chunk)
        }
        guard data.count == Int(info.st_size), !data.starts(with: "journal.json\0".utf8) else { throw Skip.invalid }
        return data
    }

    // Capture the first newline convention plus one digit per break only
    // when mixed. The unchanged file can be reconstructed byte for byte.
    static func decode(_ data: Data) throws -> (String, NativeNote.Encoding?) {
        let bom = data.starts(with: [0xef, 0xbb, 0xbf])
        let body = data.dropFirst(bom ? 3 : 0)
        guard !body.contains(0), let text = String(data: body, encoding: .utf8) else { throw Skip.invalid }
        var endings = [UInt8]()
        var lastCR = false
        for byte in body {
            if byte == 13 { endings.append(50) }
            if byte == 10 {
                if lastCR { endings[endings.count - 1] = 49 }
                else { endings.append(48) }
            }
            lastCR = byte == 13
        }
        let first = endings.first ?? 48
        let mixed = endings.contains { $0 != first }
        guard bom || first != 48 || mixed else { return (text, nil) }
        return (text, NativeNote.Encoding(bom: bom, eol: first == 49 ? "crlf" : first == 50 ? "cr" : "lf",
                                         endings: mixed ? String(decoding: endings, as: UTF8.self) : nil))
    }
}

extension NativeVault {
    func ingest(_ urls: [URL]) throws -> (Library, Int) {
        let (library, paths) = try importReport(urls)
        return (library, paths.count)
    }

    func importReport(_ urls: [URL]) throws -> (Library, [String]) {
        var skipped = [String]()
        for url in urls {
            guard url.isFileURL else { skipped.append(url.lastPathComponent); continue }
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            #if os(iOS)
            guard scoped else { skipped.append(url.lastPathComponent); continue }
            #endif
            var pending: [(URL, String)] = [(url, "")]
            while let (item, relative) = pending.popLast() {
                try Task.checkCancellation()
                let path = relative.isEmpty ? item.lastPathComponent : relative
                let content: Data
                let time: Int64?
                do {
                    guard path.utf8.count <= 1024, !PickedFile.journal(item.lastPathComponent),
                          path.firstMatch(of: #/^[A-Za-z]:/#) == nil else { throw PickedFile.Skip.invalid }
                    let info = try PickedFile.coordinated(item, options: .immediatelyAvailableMetadataOnly) {
                        try PickedFile.visible($0)
                    }
                    if info.isDirectory == true {
                        guard !["node_modules", "__pycache__"].contains(item.lastPathComponent) else {
                            throw PickedFile.Skip.invalid
                        }
                        let children = try PickedFile.coordinated(item) { folder in
                            guard (try PickedFile.visible(folder)).isDirectory == true else { throw PickedFile.Skip.invalid }
                            return try fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
                        }
                        if children.contains(where: { $0.lastPathComponent.lowercased() == "journal.sha256" }) {
                            throw PickedFile.Skip.invalid
                        }
                        let prefix = relative.isEmpty ? "" : relative + "/"
                        for child in children.sorted(by: { $0.lastPathComponent > $1.lastPathComponent }) {
                            pending.append((child, prefix + child.lastPathComponent))
                        }
                        continue
                    }
                    let limit = (path.isNotePath ? 8 : 128) * 1024 * 1024
                    guard info.isRegularFile == true, paths.available(path), (info.fileSize ?? 0) <= limit else {
                        throw PickedFile.Skip.invalid
                    }
                    content = try PickedFile.coordinated(item) { file in
                        try PickedFile.bytes(file, limit: limit, expected: info.fileSize)
                    }
                    time = info.contentModificationDate.map { Int64(($0.timeIntervalSince1970 * 1000).rounded()) }
                } catch is CancellationError { throw CancellationError() }
                catch { skipped.append(path); continue }

                // Input problems skip a file. Failures writing the vault must
                // reach the UI instead of reporting a successful import.
                if path.isNotePath {
                    guard let (text, encoding) = try? PickedFile.decode(content) else { skipped.append(path); continue }
                    _ = try create(path: path, text: text, at: time, encoding: encoding)
                } else {
                    let hash = digest(content)
                    let type = UTType(filenameExtension: item.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
                    let asset = NativeNote.Asset(digest: hash, type: type, size: content.count)
                    let object = profile.appending(path: "objects/" + hash)
                    if fm.fileExists(atPath: object.path) {
                        _ = try bytes(asset)
                    } else {
                        let staging = profile.appending(path: UUID().uuidString)
                        defer { try? fm.removeItem(at: staging) }
                        #if os(iOS)
                        try content.write(to: staging, options: [.withoutOverwriting, .completeFileProtection])
                        #else
                        try content.write(to: staging, options: .withoutOverwriting)
                        #endif
                        try fm.moveItem(at: staging, to: object)
                    }
                    _ = try create(path: path, at: time, asset: asset)
                }
            }
        }
        return (library, skipped)
    }

    // The picker copies this snapshot. Its owner removes the containing
    // directory after completion, including when the picker is cancelled.
    func export(_ note: NativeNote) throws -> URL {
        let name = (note.path as NSString).lastPathComponent
        guard !name.isEmpty, !name.hasPrefix("."), !name.contains("\\"), !name.contains("/"),
              name.rangeOfCharacter(from: .controlCharacters) == nil else { throw Problem("Invalid file name.") }
        let directory = fm.temporaryDirectory.appending(path: UUID().uuidString)
        let file = directory.appending(component: name)
        try fm.createDirectory(at: directory, withIntermediateDirectories: false,
                               attributes: [.posixPermissions: 0o700])
        do {
            let data = try note.asset.map { try bytes($0) } ?? note.exported
            #if os(iOS)
            try data.write(to: file, options: [.withoutOverwriting, .completeFileProtection])
            #else
            try data.write(to: file, options: .withoutOverwriting)
            #endif
            let modified = Date(timeIntervalSince1970: Double(note.updatedAt) / 1000)
            try fm.setAttributes([.modificationDate: modified], ofItemAtPath: file.path)
            return file
        } catch {
            try? fm.removeItem(at: directory)
            throw error
        }
    }
}
#endif

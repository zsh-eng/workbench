#if os(iOS) || NATIVE_NOTES_TEST
import Foundation
import CryptoKit
import UniformTypeIdentifiers

/// Mirrors vault/types.ts. Keep the exact source and the Loro bytes together
/// so a crash can never leave a new projection paired with an older clock.
struct NativeNote: Codable, Sendable {
    struct Stamp: Codable, Sendable, Equatable {
        let n: Int64
        let actor: String

        // Match the desktop's exact actor identity even for canonically
        // equivalent strings. Swift String equality normalizes them.
        static func == (left: Self, right: Self) -> Bool {
            left.n == right.n && left.actor.utf8.elementsEqual(right.actor.utf8)
        }
    }
    struct Asset: Codable, Sendable { let digest: String; let type: String; let size: Int }
    struct Encoding: Codable, Sendable { let bom: Bool; let eol: String; let endings: String? }
    let id: String
    var path: String
    let kind: String
    var text: String
    let createdAt: Int64
    var updatedAt: Int64
    var nameAt, trashAt, editedAt: Stamp
    var deleted: Bool
    var snapshot: String?
    var encoding: Encoding?
    var asset: Asset?
    // Local-only receipt. A nil or older generation is the durable outbox.
    // Persist alongside the edit so a crash cannot commit a change without it.
    var syncedGeneration: UUID?

    var title: String { (path as NSString).lastPathComponent.removingNoteSuffix }
    var folder: String { (path as NSString).deletingLastPathComponent }
    // The toolbar edits the same extension-free title that the reader
    // shows. Preserve the original suffix, including its case, on disk.
    func renamedPath(_ input: String) throws -> String {
        let name = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, !name.contains("/"), !name.contains("\\"),
              !name.hasPrefix("."), !name.hasSuffix(".") else {
            throw NativeVault.Problem("Enter a filename. Use Move to change folders.")
        }
        let prefix = folder.isEmpty ? "" : folder + "/"
        if asset != nil { return prefix + name }
        let suffix = "." + (path as NSString).pathExtension
        let stem = name.lowercased().hasSuffix(suffix.lowercased()) && name != title
            ? String(name.dropLast(suffix.count)) : name
        return prefix + stem + suffix
    }

    var exported: Data {
        let endings = snapshot == nil ? Array((encoding?.endings ?? "").utf8) : []
        let style: UInt8 = encoding?.eol == "crlf" ? 49 : encoding?.eol == "cr" ? 50 : 48
        var body = encoding?.bom == true ? Data([0xef, 0xbb, 0xbf]) : Data()
        if style == 48 && endings.isEmpty {
            body.append(contentsOf: text.utf8)
            return body
        }
        var i = 0
        for byte in text.utf8 {
            guard byte == 10 else { body.append(byte); continue }
            let code = i < endings.count ? endings[i] : style
            if code != 48 { body.append(13) }
            if code != 50 { body.append(10) }
            i += 1
        }
        return body
    }
}

extension String {
    var isNotePath: Bool { ["md", "markdown", "txt"].contains((self as NSString).pathExtension.lowercased()) }
    var removingNoteSuffix: String { isNotePath ? (self as NSString).deletingPathExtension : self }
    var normalizedLines: String { replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n") }
}

actor NativeVault {
    struct Profile: Codable, Sendable { let id, name, directory: String }
    struct Manifest: Codable, Sendable { var active: String; var profiles: [Profile] }
    struct Library: Sendable { let manifest: Manifest; let notes: [NativeNote] }
    struct Problem: LocalizedError {
        let message: String
        init(_ message: String) { self.message = message }
        var errorDescription: String? { message }
    }
    private struct Recovery: Decodable { let id, text: String; let at: Int64 }
    let fm = FileManager.default
    private let home: URL
    private var syncing = false
    private let writer = UUID().uuidString.lowercased()
    var profile: URL
    private(set) var paths = ImportedPaths()
    private var entries = [String: NativeNote]()
    private var manifest = Manifest(active: "", profiles: [])
    private var clock: Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
    var library: Library { Library(manifest: manifest, notes: Array(entries.values)) }

    init(home: URL = URL.applicationSupportDirectory.appending(path: "NativeNotes")) {
        self.home = home
        profile = home
    }

    private func write<T: Encodable>(_ value: T, to url: URL) throws {
        try JSONEncoder().encode(value).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
    private func read<T: Decodable>(_ url: URL) throws -> T {
        try JSONDecoder().decode(T.self, from: Data(contentsOf: url))
    }
    private func files(_ directory: URL) throws -> [URL] {
        guard fm.fileExists(atPath: directory.path) else { return [] }
        return try fm.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil).filter { $0.pathExtension == "json" }
    }
    func digest(_ bytes: Data) -> String {
        SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
    }
    private func record(_ id: String) -> URL {
        profile.appending(path: "records/\(digest(Data(id.utf8))).json")
    }
    private func put(_ note: NativeNote) throws -> NativeNote {
        try write(note, to: record(note.id))
        let prior = entries.updateValue(note, forKey: note.id)
        if prior == nil {
            if !note.deleted { paths.reserve(note.path) }
        } else if prior?.path != note.path || prior?.deleted != note.deleted {
            refreshPaths()
        }
        return note
    }

    /// Read just the last document from the active, committed profile.
    /// Never inspect a migration stage or change the store's write target.
    func openingPage(recent: @Sendable (String) -> String?) -> (profile: String, note: NativeNote)? {
        guard let saved: Manifest = try? read(home.appending(path: "manifest.json")),
              let selected = saved.profiles.first(where: { $0.id == saved.active }),
              let number = Int(selected.directory), number >= 0, String(number) == selected.directory,
              let id = recent(saved.active) else { return nil }
        let url = home.appending(path: selected.directory + "/records/" + digest(Data(id.utf8)) + ".json")
        guard let note: NativeNote = try? read(url), note.id == id, !note.deleted, note.asset == nil,
              !note.text.contains("![") else { return nil }
        return (saved.active, note)
    }

    func start(extract: @Sendable (URL) async throws -> Bool) async throws -> Library {
        guard !syncing else { throw Problem("Finish syncing before reopening the vault.") }
        if !fm.fileExists(atPath: home.path) {
            let stage = home.deletingLastPathComponent().appending(path: "Staging-\(UUID())")
            try fm.createDirectory(at: stage, withIntermediateDirectories: true)
            defer { try? fm.removeItem(at: stage) }
            let legacy = try await extract(stage)
            if legacy {
                manifest = try read(stage.appending(path: "manifest.json"))
            } else {
                let demo = Bundle.main.url(forResource: "Fieldwork", withExtension: "json") != nil
                let id = demo ? "sample" : UUID().uuidString.lowercased()
                manifest = Manifest(active: id, profiles: [Profile(id: id, name: demo ? "Fieldwork" : "My vault", directory: "0")])
            }
            guard manifest.profiles.contains(where: { $0.id == manifest.active }) else { throw Problem("Missing active vault.") }
            for p in manifest.profiles {
                guard Int(p.directory).map({ String($0) == p.directory && $0 >= 0 }) == true else { throw Problem("Invalid vault directory.") }
                profile = stage.appending(path: p.directory)
                entries.removeAll()
                paths = ImportedPaths()
                for name in ["records", "objects"] {
                    try fm.createDirectory(at: profile.appending(path: name), withIntermediateDirectories: true)
                }
                if legacy { try migrate() } else if p.id == "sample" { try examples() }
            }
            try write(manifest, to: stage.appending(path: "manifest.json"))
            try fm.moveItem(at: stage, to: home)
        }
        manifest = try read(home.appending(path: "manifest.json"))
        return try select(manifest.active)
    }

    private func migrate() throws {
        for url in try files(profile.appending(path: "entries")) {
            let note: NativeNote = try read(url)
            guard entries[note.id] == nil, !note.id.isEmpty, (note.kind == "asset") == (note.asset != nil) else {
                throw Problem("Invalid or duplicate entry. The original vault is intact.")
            }
            if let asset = note.asset, asset.digest.count == 64, asset.digest.allSatisfy(\.isHexDigit),
               fm.fileExists(atPath: profile.appending(path: "objects/" + asset.digest).path) {
                _ = try bytes(asset)
            }
            _ = try put(note)
            let check: NativeNote = try read(record(note.id))
            guard check.text.utf8.elementsEqual(note.text.utf8), check.snapshot == note.snapshot else {
                throw Problem("Couldn't verify the copied note.")
            }
        }
        // Never overwrite a committed entry with a crash draft from another tab.
        var seen = Set<String>()
        for name in ["drafts", "departures"] {
            for url in try files(profile.appending(path: name)) {
                let draft: Recovery = try read(url)
                let base = entries[draft.id]
                if base?.text.utf8.elementsEqual(draft.text.utf8) == true { continue }
                guard seen.insert(draft.id + ":" + digest(Data(draft.text.utf8))).inserted else { continue }
                _ = try create(path: unique("Recovered/\(base?.title ?? "Draft").md"), text: draft.text, at: draft.at)
            }
        }
    }

    func select(_ id: String) throws -> Library {
        guard !syncing else { throw Problem("Finish syncing before switching vaults.") }
        guard let p = manifest.profiles.first(where: { $0.id == id }), let n = Int(p.directory), String(n) == p.directory, n >= 0 else {
            throw Problem("Vault unavailable.")
        }
        let next = home.appending(path: p.directory)
        let records = next.appending(path: "records")
        var fresh = [String: NativeNote]()
        for file in try fm.contentsOfDirectory(at: records, includingPropertiesForKeys: nil) where file.pathExtension == "json" {
            let note: NativeNote = try read(file)
            fresh[note.id] = note
        }
        var chosen = manifest
        chosen.active = id
        if id != manifest.active { try write(chosen, to: home.appending(path: "manifest.json")) }
        manifest = chosen
        profile = next
        entries = fresh
        refreshPaths()
        return library
    }

    func bytes(_ asset: NativeNote.Asset) throws -> Data {
        guard asset.digest.count == 64, asset.digest.allSatisfy(\.isHexDigit) else { throw Problem("Invalid attachment.") }
        let data = try Data(contentsOf: profile.appending(path: "objects/\(asset.digest)"), options: .mappedIfSafe)
        guard data.count == asset.size, digest(data) == asset.digest else { throw Problem("Damaged attachment.") }
        return data
    }

    private func refreshPaths() {
        paths = ImportedPaths()
        for note in entries.values where !note.deleted { paths.reserve(note.path) }
    }
    private func free(_ path: String, except: String? = nil) -> Bool {
        if except == nil { return paths.available(path) }
        var reserved = ImportedPaths()
        for entry in entries.values where !entry.deleted && entry.id != except { reserved.reserve(entry.path) }
        return reserved.available(path)
    }
    private func unique(_ path: String) -> String {
        // Flatten a recovery name if the directory is itself occupied.
        let path = entries.values.contains { !$0.deleted && $0.path.lowercased() == "recovered" }
            ? "Recovered " + (path as NSString).lastPathComponent : path
        var name = path, i = 1
        while !free(name) {
            i += 1
            name = (path as NSString).deletingPathExtension + " \(i)." + (path as NSString).pathExtension
        }
        return name
    }
    private func validate(_ path: String, except: String? = nil) throws {
        guard path.utf8.count <= 1024, path.firstMatch(of: #/^[A-Za-z]:/#) == nil,
              !path.lowercased().split(separator: "/").dropLast().contains(where: { ["node_modules", "__pycache__"].contains($0) }), path.rangeOfCharacter(from: .controlCharacters) == nil, !path.contains("\\"),
              path.components(separatedBy: "/").allSatisfy({ !$0.trimmingCharacters(in: .whitespaces).isEmpty &&
                  !$0.hasPrefix(".") && !$0.hasSuffix(".") && !$0.hasSuffix(" ") }) else { throw Problem("Choose a visible file name.") }
        guard free(path, except: except) else { throw Problem("That name is already in use.") }
    }
    func create(path: String, text: String = "", at: Int64? = nil, asset: NativeNote.Asset? = nil,
                encoding: NativeNote.Encoding? = nil) throws -> NativeNote {
        let path = asset == nil && !path.isNotePath ? path + ".md" : path
        try validate(path)
        let stamp = NativeNote.Stamp(n: 1, actor: writer)
        let time = at ?? clock
        return try put(NativeNote(id: UUID().uuidString.lowercased(), path: path, kind: asset == nil ? "note" : "asset",
                                  text: text.normalizedLines, createdAt: time, updatedAt: time, nameAt: stamp, trashAt: stamp,
                                  editedAt: stamp, deleted: false, encoding: encoding, asset: asset))
    }
    func update(_ base: NativeNote, text: String? = nil, path: String? = nil, deleted: Bool? = nil,
                at: Int64? = nil) throws -> NativeNote {
        guard var note = entries[base.id], note.editedAt == base.editedAt,
              note.snapshot == base.snapshot, note.nameAt == base.nameAt, note.trashAt == base.trashAt else {
            throw Problem("This note has changed. Keep your draft open.")
        }
        let now = at ?? clock
        let counter = max(note.editedAt.n, note.nameAt.n, note.trashAt.n)
        guard counter < 9_007_199_254_740_991 else { throw Problem("Invalid edit clock.") }
        let next = NativeNote.Stamp(n: counter + 1, actor: writer)
        if let text, !note.text.utf8.elementsEqual(text.utf8), note.asset == nil {
            let after = text.normalizedLines
            note.snapshot = try NoteHistory.edit(id: note.id, before: note.text, snapshot: note.snapshot, after: after, at: now)
            note.text = after
            note.editedAt = next
        }
        if let path {
            let name = note.asset == nil && !path.isNotePath ? path + ".md" : path
            try validate(name, except: note.id)
            guard name.isNotePath == (note.asset == nil) else { throw Problem("Keep the original file type.") }
            note.path = name
            note.nameAt = next
        }
        if let deleted {
            if !deleted { try validate(note.path, except: note.id) }
            note.deleted = deleted
            note.trashAt = next
        }
        note.updatedAt = max(now, note.updatedAt)
        note.syncedGeneration = nil
        return try put(note)
    }

    func renameVault(_ name: String, id: String) throws -> Manifest {
        let clean = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !syncing, id == manifest.active, id != "sample",
              let index = manifest.profiles.firstIndex(where: { $0.id == id }),
              !clean.isEmpty, !manifest.profiles.contains(where: {
                  $0.id != id && $0.name.localizedCaseInsensitiveCompare(clean) == .orderedSame
              }) else { throw Problem("Choose a different vault name.") }
        var next = manifest
        next.profiles[index] = Profile(id: id, name: clean, directory: next.profiles[index].directory)
        try write(next, to: home.appending(path: "manifest.json"))
        manifest = next
        return next
    }

    func newVault(_ name: String) throws -> Library {
        guard !syncing else { throw Problem("Finish syncing before switching vaults.") }
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, !manifest.profiles.contains(where: { $0.name.localizedCaseInsensitiveCompare(name) == .orderedSame }) else {
            throw Problem("Choose a different vault name.")
        }
        var n = manifest.profiles.count
        while fm.fileExists(atPath: home.appending(path: String(n)).path) { n += 1 }
        let id = UUID().uuidString.lowercased()
        let next = home.appending(path: String(n))
        for part in ["objects", "records"] {
            try fm.createDirectory(at: next.appending(path: part), withIntermediateDirectories: true)
        }
        var chosen = manifest
        chosen.profiles.append(Profile(id: id, name: name, directory: String(n)))
        chosen.active = id
        try write(chosen, to: home.appending(path: "manifest.json"))
        manifest = chosen
        profile = next
        entries.removeAll()
        paths = ImportedPaths()
        return library
    }

    // Only one session may publish a cursor. Local saves can still run between
    // network awaits. The session re-reads the latest record before merging.
    func beginSync(profile id: String) throws {
        guard !syncing, id == manifest.active, !id.isEmpty, id != "sample" else {
            throw Problem("Choose a personal vault and finish any previous sync first.")
        }
        syncing = true
    }

    func endSync() { syncing = false }
    func syncRecord(_ id: String) -> NativeNote? { entries[id] }

    func publishSynced(_ note: NativeNote) throws {
        guard syncing else { throw Problem("Sync ended.") }
        _ = try put(note)
    }

    private func examples() throws {
        #if os(iOS)
        struct Collection: Decodable {
            struct Page: Decodable { let path, text: String }
            let notes: [Page]
            let soundings: String
            let interval: Int64
        }
        guard let url = Bundle.main.url(forResource: "Fieldwork", withExtension: "json") else { throw Problem("Missing sample collection.") }
        let sample: Collection = try read(url)
        let now = clock
        for (i, page) in sample.notes.enumerated() {
            _ = try create(path: page.path, text: page.text, at: now - Int64(i) * sample.interval)
        }
        let data = Data(sample.soundings.utf8)
        let asset = NativeNote.Asset(digest: digest(data), type: "image/svg+xml", size: data.count)
        try data.write(to: profile.appending(path: "objects/\(asset.digest)"), options: .atomic)
        _ = try create(path: "Media/Soundings.svg", at: now - 200_000, asset: asset)
        #endif
    }
}
#endif

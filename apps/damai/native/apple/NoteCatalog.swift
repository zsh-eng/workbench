#if os(iOS) || NATIVE_NOTES_TEST
import CryptoKit
import Foundation

/// Reuse the expensive Markdown parse across launches. The cache knows
/// neither paths nor resolved destinations. Always resolve against the
/// current vault, including renames and newly ambiguous aliases.
struct NoteCatalog: Sendable {
    // Bump when the grammar or the meaning of cached fields changes.
    private static let version = 1
    private let file: URL

    init(directory: URL) {
        file = directory.appending(path: "outline.cache")
    }

    private struct Cache: Codable {
        let version: Int
        let records: [String: Record]
    }

    fileprivate struct Record: Codable {
        let digest: Data
        let headings: [NoteFacts.Heading]
        let links: [NoteFacts.Link]
        let aliases, tags: [String]
        let words: Int

        init(_ facts: NoteFacts) {
            digest = Self.fingerprint(facts.source)
            headings = facts.headings
            links = facts.links
            aliases = facts.aliases
            tags = facts.tags
            words = facts.words
        }

        static func fingerprint(_ text: String) -> Data {
            Data(SHA256.hash(data: Data(text.utf8)))
        }
    }

    // A checksum covers the ranges and link targets as well as their keys.
    // Keep the canonical source string, never a second copy from disk.
    private func read() -> [String: Record] {
        let length = SHA256.Digest.byteCount
        guard let data = try? Data(contentsOf: file), data.count > length else { return [:] }
        let payload = data.dropFirst(length)
        guard data.prefix(length).elementsEqual(SHA256.hash(data: payload)),
              let cache = try? JSONDecoder().decode(Cache.self, from: payload),
              cache.version == Self.version else { return [:] }
        return cache.records
    }

    private func write(_ records: [String: Record]) throws {
        let data = try JSONEncoder().encode(Cache(version: Self.version, records: records))
        var sealed = Data(SHA256.hash(data: data))
        sealed.append(data)
        try Task.checkCancellation()
        try sealed.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        var url = file
        var flags = URLResourceValues()
        flags.isExcludedFromBackup = true
        try url.setResourceValues(flags)
    }

    /// No cache I/O on the save path. On opening a vault, reconcile any
    /// intervening edits or deletes once, even after an interrupted write.
    func build(entries: [NativeNote]) async -> NoteIndex {
        let work = Task.detached(priority: .utility) {
            var cached = read()
            var hits = [String: NoteFacts]()
            for note in entries where !note.deleted && note.asset == nil {
                if Task.isCancelled { return NoteIndex(entries: []) }
                guard let record = cached[note.id],
                      Record.fingerprint(note.text) == record.digest else { continue }
                hits[note.id] = NoteFacts(source: note.text, cached: record)
            }
            let index = NoteIndex(entries: entries, warm: hits)
            let dirty = hits.count != index.content.count || hits.count != cached.count
            guard !Task.isCancelled, dirty else { return index }
            cached = cached.filter { hits[$0.key] != nil }
            for (id, facts) in index.content where hits[id] == nil {
                if Task.isCancelled { return index }
                cached[id] = Record(facts)
            }
            // Missing storage, a corrupt cache or a concurrent replacement
            // can only cause a later reparse. None can change a note record.
            try? write(cached)
            return index
        }
        return await withTaskCancellationHandler {
            await work.value
        } onCancel: {
            work.cancel()
        }
    }
}

private extension NoteFacts {
    init(source: String, cached: NoteCatalog.Record) {
        self.source = source
        headings = cached.headings
        links = cached.links
        aliases = cached.aliases
        tags = cached.tags
        words = cached.words
    }
}
#endif

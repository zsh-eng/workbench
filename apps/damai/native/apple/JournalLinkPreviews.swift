import Foundation
import ImageIO
import LinkPresentation
import UniformTypeIdentifiers

extension JournalPreviewChoice {
    func selected(in candidates: [URL]) -> URL? {
        guard self != .hidden else { return nil }
        return candidates.first { Self.show($0) == self }
    }
}

extension JournalEntry {
    var previewURL: URL? {
        guard body.kind == .text, let preview, preview != .hidden else { return nil }
        return preview.selected(in: JournalLinkPreviews.candidates(in: body.text))
    }
}

struct JournalLinkPreview: Equatable, Sendable {
    let url: URL
    let title: String
    let thumbnail: Data?
}

// One instance per open Journal. Scrolling, imports and sync may call cached()
// only. fetch() is for a deliberate user action after showing the destination.
actor JournalLinkPreviews {
    typealias Loader = @Sendable (URL) async -> JournalLinkPreview?
    private let directory: URL
    private let load: Loader
    private var active: (url: URL, id: UUID, task: Task<JournalLinkPreview?, Never>)?

    init(store: JournalLocal, loader: Loader? = nil) {
        directory = store.home.appending(path: "Web Previews", directoryHint: .isDirectory)
        if let loader { load = loader } else { load = { url in await Self.request(url) } }
    }

    // This is a conservative URL filter. LinkPresentation cannot attest to DNS,
    // intercept redirects or restrict which subresources a publisher selects.
    private static let restricted = [
        "localhost", "local", "localdomain", "localnet", "lan", "internal", "intranet", "home", "corp", "arpa", "onion",
        "test", "example", "invalid", "nip.io", "sslip.io", "xip.io", "localtest.me", "lvh.me",
        "ts.net", "icloud.com", "dropbox.com", "dropboxusercontent.com", "box.com",
        "1drv.ms", "onedrive.com", "onedrive.live.com", "sharepoint.com", "office.com", "office365.com",
        "drive.google.com", "googleusercontent.com", "docs.google.com", "forms.gle", "photos.google.com", "photos.app.goo.gl",
        "mail.google.com", "calendar.google.com", "accounts.google.com", "meet.google.com",
        "figma.com", "notion.so", "notion.site", "slack.com", "discord.gg", "zoom.us",
        "storage.googleapis.com", "storage.cloud.google.com", "amazonaws.com", "blob.core.windows.net",
        "bit.ly", "tinyurl.com", "t.co", "goo.gl", "aka.ms", "lnkd.in", "is.gd", "tiny.cc", "we.tl",
        "localhost.direct", "local.gd"
    ]
    private static let sensitive: Set<Substring> = [
        "account", "admin", "api", "intranet", "internal", "localhost", "local", "auth", "callback", "confirm", "d", "doc", "document", "documents",
        "download", "edit", "file", "files", "folder", "folders", "invite", "join", "login", "login-link",
        "oauth", "oauth2", "open", "password", "private", "recover", "redirect", "reset", "s", "session",
        "share", "shared", "signin", "sign-in", "token", "unsubscribe", "verify", "sso", "vpn",
        "attachment", "attachments", "reset-password", "password-reset", "magic-link", "webmail", "vault"
    ]

    static func eligible(_ url: URL) -> Bool {
        guard url.baseURL == nil, url.absoluteString.utf8.count <= 2048,
              url.scheme?.lowercased() == "https", url.user == nil, url.password == nil,
              url.port == nil, url.query == nil, url.fragment == nil,
              let host = url.host?.lowercased(), host.utf8.count <= 253,
              !url.absoluteString.contains("%"),
              !restricted.contains(where: { host == $0 || host.hasSuffix("." + $0) })
        else { return false }
        let labels = host.split(separator: ".", omittingEmptySubsequences: false)
        guard labels.count > 1, let suffix = labels.last, suffix.count >= 2,
              suffix.utf8.allSatisfy({ (97...122).contains($0) }),
              labels.allSatisfy({ label in
                  (1...63).contains(label.utf8.count) && !sensitive.contains(label) &&
                  !label.hasPrefix("-") && !label.hasSuffix("-") &&
                  !label.hasPrefix("xn--") && label.utf8.allSatisfy {
                      (97...122).contains($0) || (48...57).contains($0) || $0 == 45
                  }
              }) else { return false }
        let path = url.path(percentEncoded: true).lowercased()
        guard !path.contains("//"), path.range(of: #"[^a-z0-9_~./-]|[a-z0-9]{24,}"#, options: .regularExpression) == nil,
              path.range(of: #"\.(pdf|docx?|xlsx?|pptx?|pages|key|zip|epub)(/|$)"#, options: .regularExpression) == nil
        else { return false }
        return path.split(separator: "/").allSatisfy {
            $0.utf8.count <= 96 && !$0.hasPrefix(".") && !sensitive.contains($0) && UUID(uuidString: String($0)) == nil
        }
    }

    // Scan a bounded prefix. Never turn a truncated token into a new request.
    static func candidates(in text: String) -> [URL] {
        let bytes = text.utf8.prefix(32_769)
        var input = String(decoding: bytes, as: UTF8.self)
        if bytes.count > 32_768 {
            guard let end = input.lastIndex(where: \.isWhitespace) else { return [] }
            input.removeSubrange(end...)
        }
        guard input.range(of: "https://", options: .caseInsensitive) != nil else { return [] }
        let trim = CharacterSet(charactersIn: "<>()[]{}\"“”‘’,.!:;")
        var result = [URL]()
        var fence: String?
        for line in input.split(whereSeparator: \.isNewline) {
            let content = line.drop(while: { $0.isWhitespace || $0 == ">" })
            if let marker = fence {
                if content.hasPrefix(marker), content.allSatisfy({ $0 == marker.first || $0.isWhitespace }) { fence = nil }
                continue
            }
            if content.hasPrefix("```") || content.hasPrefix("~~~") {
                fence = String(content.prefix(while: { $0 == content.first }))
                continue
            }
            if line.hasPrefix("    ") || line.hasPrefix("\t") { continue }
            var prose = line.contains("`") ? String(line).replacingOccurrences(
                of: #"`+[^`]*`+|`.*$"#, with: " ", options: .regularExpression
            ) : String(line)
            // Drop the whole image, including a multi-word alt label. Splitting
            // first could make the last word look like an ordinary link.
            if prose.contains("![") {
                prose = prose.replacingOccurrences(of: #"!\[[^\]]*\]\([^)]*\)"#, with: " ", options: .regularExpression)
            }
            for word in prose.split(whereSeparator: \.isWhitespace) {
                var raw = word
                if let link = word.range(of: "](") {
                    guard !word.contains("![") else { continue }
                    raw = word[link.upperBound...]
                }
                let token = String(raw).trimmingCharacters(in: trim)
                guard token.utf8.count <= 2048, token.prefix(8).lowercased() == "https://",
                      let url = URL(string: token, encodingInvalidCharacters: false), eligible(url),
                      !result.contains(url) else { continue }
                result.append(url)
                if result.count == 4 { return result }
            }
        }
        return result
    }

    func scan(_ text: String) -> [URL] { Self.candidates(in: text) }

    func fetch(_ url: URL) async -> JournalLinkPreview? {
        guard !Task.isCancelled, Self.eligible(url) else { return nil }
        active?.task.cancel()
        active = nil
        // A title is useful offline, but an absent or damaged image may be
        // temporary. Only a new, explicitly approved fetch can retry it.
        if let hit = cached(url), hit.thumbnail != nil { return hit }
        let id = UUID()
        let task = Task<JournalLinkPreview?, Never> { [load] in
            guard !Task.isCancelled else { return nil }
            return await load(url)
        }
        active = (url, id, task)
        let value = await withTaskCancellationHandler { await task.value } onCancel: { task.cancel() }
        guard active?.id == id else { return nil }
        active = nil
        guard !Task.isCancelled, !task.isCancelled else { return nil }
        // Re-read the fallback after awaiting the provider. A forgotten
        // preview must not reappear just because the device is offline.
        guard let value, value.url == url else { return cached(url) }
        let title = Self.title(value.title)
        guard !title.isEmpty else { return cached(url) }
        let card = JournalLinkPreview(url: url, title: title, thumbnail: value.thumbnail.flatMap(Self.validJPEG))
        try? save(card)
        return card
    }

    func forget(_ url: URL) {
        if active?.url == url {
            active?.task.cancel()
            active = nil
        }
        guard Self.eligible(url), hasDirectory else { return }
        let file = path(url)
        if (try? file.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true {
            try? FileManager.default.removeItem(at: file)
        }
    }

    private static func title(_ source: String) -> String {
        let clean = source.unicodeScalars.prefix(180).map { scalar in
            scalar.properties.isBidiControl || CharacterSet.controlCharacters.contains(scalar) ? " " : String(scalar)
        }.joined()
        return clean.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    // The cache lives inside the current store, outside its DB and backup.
    // Keep only title + thumbnail, never the URL, raw LP object or source image.
    private struct Saved: Codable {
        let title: String
        let thumbnail: Data?
    }
    private static let limit = 96 * 1024
    private var hasDirectory: Bool {
        guard let values = try? directory.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
        else { return false }
        return values.isDirectory == true && values.isSymbolicLink == false
    }

    private func path(_ url: URL) -> URL {
        directory.appending(path: JournalPreviewChoice.show(url).key + ".preview")
    }

    func cached(_ url: URL) -> JournalLinkPreview? {
        guard !Task.isCancelled, Self.eligible(url), hasDirectory,
              let data = try? JournalAttachment.read(path(url), limit: Self.limit),
              let saved = try? PropertyListDecoder().decode(Saved.self, from: data),
              !saved.title.isEmpty, saved.title == Self.title(saved.title)
        else { return nil }
        return JournalLinkPreview(url: url, title: saved.title, thumbnail: saved.thumbnail.flatMap(Self.validJPEG))
    }

    private func save(_ card: JournalLinkPreview) throws {
        let fm = FileManager.default
        let data = try PropertyListEncoder().encode(Saved(title: card.title, thumbnail: card.thumbnail))
        guard data.count <= Self.limit else { return }
        try fm.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        guard hasDirectory else { return }
        #if os(iOS)
        var root = directory
        var flags = URLResourceValues()
        flags.isExcludedFromBackup = true
        try root.setResourceValues(flags)
        let options: Data.WritingOptions = [.atomic, .completeFileProtection]
        #else
        let options: Data.WritingOptions = [.atomic]
        #endif
        let file = path(card.url)
        // Never evict a working offline preview to make room for a write
        // that might fail or be cancelled.
        try Task.checkCancellation()
        try data.write(to: file, options: options)
        let contents = try fm.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.contentModificationDateKey, .isRegularFileKey])
            .filter { $0.pathExtension == "preview" && $0.lastPathComponent != file.lastPathComponent }
        if contents.count >= 64 {
            let dates = try contents.compactMap { item -> (URL, Date)? in
                let info = try item.resourceValues(forKeys: [.contentModificationDateKey, .isRegularFileKey])
                return info.isRegularFile == true ? (item, info.contentModificationDate ?? .distantPast) : nil
            }
            for (old, _) in dates.sorted(by: { $0.1 < $1.1 }).prefix(max(0, dates.count - 63)) {
                try fm.removeItem(at: old)
            }
        }
    }

    private static func request(_ url: URL) async -> JournalLinkPreview? {
        guard !Task.isCancelled else { return nil }
        let provider = LPMetadataProvider()
        provider.timeout = 7
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 7)
        request.httpShouldHandleCookies = false
        request.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        let (replies, send) = AsyncStream<(String, AsyncStream<Data>?)>.makeStream()
        provider.startFetchingMetadata(for: request) { metadata, error in
            defer { send.finish() }
            guard error == nil, let metadata else { return }
            let target = metadata.url ?? url
            guard Self.eligible(target), target.host?.lowercased() == url.host?.lowercased() else { return }
            // Start acquiring the image while LP's temporary URLs are valid.
            send.yield((Self.title(metadata.title ?? ""), Self.images(metadata.imageProvider)))
        }
        defer { provider.cancel() }
        for await (title, images) in replies {
            var thumbnail: Data?
            if let images {
                for await bytes in images { thumbnail = bytes; break }
            }
            guard !Task.isCancelled, !title.isEmpty || thumbnail != nil else { return nil }
            return JournalLinkPreview(url: url, title: title.isEmpty ? (url.host ?? "") : title, thumbnail: thumbnail)
        }
        return nil
    }

    private static func images(_ provider: NSItemProvider?) -> AsyncStream<Data>? {
        guard let provider, let type = provider.registeredTypeIdentifiers.first(where: {
            UTType($0)?.conforms(to: .image) == true
        }) else { return nil }
        return AsyncStream { send in
            let progress = provider.loadFileRepresentation(forTypeIdentifier: type) { file, error in
                defer { send.finish() }
                guard error == nil, let file, file.isFileURL, (file.host ?? "").isEmpty,
                      let data = try? JournalAttachment.read(file, limit: 6 * 1024 * 1024),
                      let thumbnail = Self.thumbnail(data) else { return }
                send.yield(thumbnail)
            }
            let deadline = Task {
                do { try await Task.sleep(for: .seconds(2)); send.finish() } catch {}
            }
            send.onTermination = { _ in
                deadline.cancel()
                progress.cancel()
            }
        }
    }

    // Never decode the original at natural size or copy its metadata to disk.
    static func thumbnail(_ data: Data) -> Data? {
        guard data.count <= 6 * 1024 * 1024, let source = raster(data, cached: false) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 384,
            kCGImageSourceShouldCacheImmediately: true
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              let jpeg = try? JournalAttachment.jpeg(image, quality: 0.76), jpeg.count <= 84 * 1024
        else { return nil }
        return jpeg
    }

    private static func validJPEG(_ data: Data) -> Data? {
        guard data.count <= 84 * 1024, raster(data, cached: true) != nil else { return nil }
        return data
    }

    private static func raster(_ data: Data, cached: Bool) -> CGImageSource? {
        let options = [kCGImageSourceShouldCache: false] as CFDictionary
        let maxEdge = cached ? 384 : 8192
        let types = cached ? ["image/jpeg"] : ["image/jpeg", "image/png", "image/webp", "image/heic", "image/avif", "image/gif"]
        guard let source = CGImageSourceCreateWithData(data as CFData, options),
              let id = CGImageSourceGetType(source), let mime = UTType(id as String)?.preferredMIMEType,
              types.contains(mime),
              let info = CGImageSourceCopyPropertiesAtIndex(source, 0, options) as? [CFString: Any],
              let width = info[kCGImagePropertyPixelWidth] as? Int, (1...maxEdge).contains(width),
              let height = info[kCGImagePropertyPixelHeight] as? Int, (1...maxEdge).contains(height),
              width * height <= 16_000_000 else { return nil }
        return source
    }
}

#if os(iOS)
import UIKit

// A user can press Send before the provider finishes. The same request
// follows the chosen URL from the composer to any still-visible card.
@MainActor
final class JournalPreviewSession {
    static let disclosure = "Only preview public links. Loading contacts this site and may follow redirects or load media from other sites."
    let service: JournalLinkPreviews
    private let cards = NSHashTable<JournalPreviewCard>.weakObjects()
    private var pending: Task<Void, Never>?
    private var loading = [URL]()
    private var draftURL: URL?
    private weak var draftWriter: JournalWriter?

    init(store: JournalLocal) { service = JournalLinkPreviews(store: store) }

    deinit { pending?.cancel() }

    func observe(_ card: JournalPreviewCard, url: URL) -> Task<Void, Never>? {
        cards.add(card)
        card.resolve(url, preview: nil, loading: true)
        guard !loading.contains(url) else { return nil }
        return Task { [weak card, service] in
            let value = await service.cached(url)
            guard !Task.isCancelled else { return }
            card?.resolve(url, preview: value, loading: false)
        }
    }

    func request(_ url: URL, owner: JournalWriter? = nil) {
        guard JournalLinkPreviews.eligible(url) else { return }
        if owner != nil, draftURL != url { abandonDraft() }
        // Sending hands off a request. Choosing a second link in the next
        // draft must not cancel the message the user just sent.
        guard !loading.contains(url) else {
            if owner == nil && draftURL == url { draftURL = nil }
            return
        }
        // One provider at a time. Keep the current request and the three
        // most recent choices if a burst outpaces the provider.
        if loading.count == 4 { cancel(loading[1]) }
        if let owner {
            draftURL = url
            draftWriter = owner
        }
        loading.append(url)
        for card in cards.allObjects { card.resolve(url, preview: nil, loading: true) }
        startNext()
    }

    private func startNext() {
        guard pending == nil, let url = loading.first else { return }
        // The text may have changed before the debounce for the next scan.
        if draftURL == url {
            guard let draft = draftWriter?.draft, draft.body.kind == .text, draft.preview == .show(url),
                  JournalLinkPreviews.candidates(in: draft.body.text).contains(url) else {
                cancel(url)
                return
            }
        }
        pending = Task { [weak self, service] in
            let value = await service.fetch(url)
            guard !Task.isCancelled, let self, loading.first == url else { return }
            pending = nil
            loading.removeFirst()
            if draftURL == url { draftURL = nil }
            for card in cards.allObjects { card.resolve(url, preview: value, loading: false) }
            startNext()
        }
    }

    func submitDraft(_ draft: JournalDraft) {
        guard let url = draftURL, draft.body.kind == .text, draft.preview == .show(url),
              JournalLinkPreviews.candidates(in: draft.body.text).contains(url) else { return }
        draftURL = nil
    }

    func abandonDraft(unless urls: [URL] = []) {
        if let draftURL, !urls.contains(draftURL) { cancel(draftURL) }
    }

    func cancel(_ url: URL? = nil) {
        let retiring = loading.filter { url == nil || $0 == url }
        guard let first = retiring.first else { return }
        if first == loading.first {
            pending?.cancel()
            pending = nil
        }
        if url == nil || draftURL == url { draftURL = nil }
        loading.removeAll { url == nil || $0 == url }
        for item in retiring {
            for card in cards.allObjects { card.resolve(item, preview: nil, loading: false) }
        }
        startNext()
    }
}
#endif

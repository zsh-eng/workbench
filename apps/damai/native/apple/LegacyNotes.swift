#if os(iOS) || DAMAI_LEGACY_TEST
import WebKit
import CryptoKit

/// A one-way bridge from the previous Notes workspace. WebKit supplies the
/// original storage partition, but never loads the app or runs its migrations,
/// recovery writes, service worker, or hub client. The native store owns the
/// staging directory and marks migration complete only after its own commit.
@MainActor
final class LegacyNotes: NSObject, WKNavigationDelegate {
    private static let origin = URL(string: "http://127.0.0.1:48638/")!
    private let world = WKContentWorld.world(name: "damai.legacy.read")
    private let web: WKWebView
    private var load: CheckedContinuation<Void, Error>?

    static func extract(to directory: URL) async throws -> Bool {
        let store = WKWebsiteDataStore.default()
        let types = [WKWebsiteDataTypeIndexedDBDatabases, WKWebsiteDataTypeLocalStorage]
        let records = await store.dataRecords(ofTypes: Set(types))
        guard records.contains(where: { $0.displayName == origin.host }) else { return false }
        return try await LegacyNotes(store: store).read(to: directory)
    }

    init(store: WKWebsiteDataStore) {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = store
        web = WKWebView(frame: .zero, configuration: config)
        super.init()
        web.navigationDelegate = self
    }

    private func finishLoading(_ result: Result<Void, Error>) {
        load?.resume(with: result)
        load = nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        finishLoading(.success(()))
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        finishLoading(.failure(error))
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        finishLoading(.failure(error))
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        finishLoading(.failure(CocoaError(.fileReadUnknown)))
    }

    func read(to directory: URL) async throws -> Bool {
        try await withCheckedThrowingContinuation { continuation in
            load = continuation
            let html = #"<meta http-equiv="Content-Security-Policy" content="default-src 'none'">"#
            web.loadHTMLString(html, baseURL: Self.origin)
        }
        let hasVault = try await web.callAsyncJavaScript(Self.begin, arguments: [
            "expected": String(Self.origin.absoluteString.dropLast())
        ], in: nil, contentWorld: world)
        guard let present = hasVault as? Bool else { throw CocoaError(.fileReadCorruptFile) }
        guard present else { return false }
        let output = LegacyOutput(directory: directory)
        while true {
            try Task.checkCancellation()
            let result = try await web.callAsyncJavaScript("return await globalThis.readBatch()",
                                                          arguments: [:], in: nil, contentWorld: world)
            guard let rows = result as? [[String]] else { throw CocoaError(.fileReadCorruptFile) }
            if rows.isEmpty { break }
            try await output.write(rows)
        }
        guard await output.finished else { throw CocoaError(.fileReadCorruptFile) }
        return true
    }

    // Enumerate rather than opening guessed names, which would create stores.
    // No content is interpolated into JavaScript. Each call returns one batch
    // of JSON or one bounded piece of binary data, with native backpressure.
    private static let begin = #"""
    if (location.origin !== expected) throw Error("Wrong Notes origin")
    const storage = Object.create(null)
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i)
        if (key?.startsWith("damai.")) storage[key] = localStorage.getItem(key)
    }
    const prefix = "damai.v1."
    const names = new Set((await indexedDB.databases()).map(info => info.name)
        .filter(name => name?.startsWith(prefix)).map(name => name.slice(prefix.length)))
    const departures = "damai.departure.1."
    const keys = Object.keys(storage).filter(key => key.startsWith(departures))
    if (!names.size && !keys.length) return false

    let labels = []
    try { labels = JSON.parse(storage[prefix + "profiles"]) } catch {}
    const vaults = new Map()
    if (Array.isArray(labels)) for (const item of labels) {
        if (typeof item?.id === "string" && typeof item.name === "string") vaults.set(item.id, item.name)
    }
    for (const id of names) {
        if (!vaults.has(id)) vaults.set(id, id === "sample" ? "Fieldwork" : "Recovered vault")
    }
    for (const key of keys) {
        const id = decodeURIComponent(key.slice(departures.length, key.lastIndexOf(".")))
        if (!vaults.has(id)) vaults.set(id, "Recovered vault")
    }
    const profiles = Array.from(vaults, ([id, name], i) => ({id, name, directory: String(i)}))
    const current = storage[prefix + "current"]
    const active = vaults.has(current) ? current : profiles[0].id
    const request = req => new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
    })

    async function* records() {
        yield ["localStorage.json", JSON.stringify(storage)]
        for (const {id, directory} of profiles) {
            const base = directory + "/"
            let n = 0
            for (const key of keys) if (key.startsWith(departures + encodeURIComponent(id) + ".")) {
                yield [base + "departures/" + n++ + ".json", storage[key]]
            }
            if (!names.has(id)) continue
            const open = indexedDB.open(prefix + id)
            open.onupgradeneeded = () => open.transaction.abort()
            const db = await request(open)
            try {
                if (!db.objectStoreNames.contains("entries")) throw Error("Missing Notes entries")
                for (const store of db.objectStoreNames) {
                    const table = () => db.transaction(store, "readonly").objectStore(store)
                    const ids = await request(table().getAllKeys())
                    for (let i = 0; i < ids.length; i++) {
                        const key = ids[i]
                        const value = await request(table().get(key))
                        if (value === undefined) throw Error("Missing Notes record")
                        const filename = "/" + i + ".json"
                        switch (store) {
                        case "entries": {
                            const {entry, ...info} = value
                            yield [base + "entries" + filename, JSON.stringify(entry)]
                            yield [base + "rows" + filename, JSON.stringify({key, value: info})]
                            break
                        }
                        case "objects": {
                            // The old Blob support probe can survive a crash.
                            if (key.startsWith("probe-")) break
                            if (!/^[a-f0-9]{64}$/.test(key)) throw Error("Invalid Notes digest")
                            const size = value instanceof Blob ? value.size : value.byteLength
                            if (!Number.isSafeInteger(size)) throw Error("Invalid Notes object")
                            const path = base + "objects/" + key
                            const chunk = 384 * 1024
                            for (let start = 0; start < size || start === 0; start += chunk) {
                                const part = value.slice(start, start + chunk)
                                const bytes = new Uint8Array(part instanceof Blob ? await part.arrayBuffer() : part)
                                let binary = ""
                                for (let j = 0; j < bytes.length; j += 8192)
                                    binary += String.fromCharCode(...bytes.subarray(j, j + 8192))
                                yield [path, btoa(binary), start + bytes.length === size ? "end" : "more"]
                            }
                            break
                        }
                        case "drafts":
                        case "history":
                            yield [base + store + filename, JSON.stringify(value)]
                            break
                        case "pending":
                        case "meta":
                            yield [base + store + filename, JSON.stringify({key, value})]
                            break
                        default: throw Error("Unknown Notes store")
                        }
                    }
                }
            } finally { db.close() }
        }
        yield ["manifest.json", JSON.stringify({active, profiles})]
    }

    const reader = records()
    globalThis.readBatch = async () => {
        const rows = []
        let size = 0
        while (rows.length < 96 && size < 512 * 1024) {
            const {value, done} = await reader.next()
            if (done) break
            rows.push(value)
            size += value[1].length
            if (value.length === 3) break
        }
        return rows
    }
    return true
    """#
}

private actor LegacyOutput {
    private let directory: URL
    private var parents = Set<URL>()
    private var writing: (String, FileHandle)?
    private var hash = SHA256()
    private(set) var finished = false

    init(directory: URL) { self.directory = directory }

    func write(_ batch: [[String]]) throws {
        for row in batch {
            try Task.checkCancellation()
            guard !finished, row.count == 2 || row.count == 3 else { throw CocoaError(.fileReadCorruptFile) }
            let path = row[0]
            let url = directory.appendingPathComponent(path)
            let parent = url.deletingLastPathComponent()
            // Only fixed store names, decimal counters and validated hex
            // digests may reach the filesystem, never entry IDs or paths.
            let binary = row.count == 3
            let valid = binary
                ? path.wholeMatch(of: #/[0-9]+/objects/[a-f0-9]{64}/#) != nil
                : path.wholeMatch(of: #/[0-9]+/(entries|rows|departures|drafts|history|pending|meta)/[0-9]+\.json/#) != nil
                    || path == "localStorage.json" || path == "manifest.json"
            guard valid else { throw CocoaError(.fileReadCorruptFile) }
            if parents.insert(parent).inserted {
                try FileManager.default.createDirectory(at: parent, withIntermediateDirectories: true)
            }
            if !binary {
                guard writing == nil else { throw CocoaError(.fileReadCorruptFile) }
                try Data(row[1].utf8).write(to: url, options: [.withoutOverwriting, .completeFileProtection])
                finished = path == "manifest.json"
                continue
            }
            if writing == nil {
                try Data().write(to: url, options: [.withoutOverwriting, .completeFileProtection])
                writing = (path, try FileHandle(forWritingTo: url))
            }
            guard let (name, handle) = writing, path == name, let bytes = Data(base64Encoded: row[1]) else {
                throw CocoaError(.fileReadCorruptFile)
            }
            hash.update(data: bytes)
            try handle.write(contentsOf: bytes)
            if row[2] == "end" {
                try handle.close()
                writing = nil
                let digest = hash.finalize().map { String(format: "%02x", $0) }.joined()
                guard digest == url.lastPathComponent else { throw CocoaError(.fileReadCorruptFile) }
                hash = SHA256()
            }
        }
    }
}
#endif

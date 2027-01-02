import Foundation
import Network

/// WKWebView needs a web origin for module workers and durable IndexedDB.
/// The listener only serves the app's immutable build. No user paths or bridge
/// operations are exposed to HTTP, including to other processes on localhost.
final class BundledSite {
    #if DAMAI_TEST
    static let port: UInt16 = 48639
    #elseif os(iOS)
    static let port: UInt16 = 48638
    #else
    static let port: UInt16 = 48637
    #endif
    static let host = "127.0.0.1"
    static let address = "\(host):\(port)"
    static let origin = URL(string: "http://\(address)/")!
    private static func policy(routes: String) -> String {
        [
            "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'",
            "worker-src 'self' blob:", "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data: blob:", "media-src 'self' data: blob:",
            "font-src 'self' data:", "connect-src 'self' blob: data: \(routes)", "manifest-src 'self'",
            "form-action 'none'", "base-uri 'none'", "frame-ancestors 'none'",
        ].joined(separator: "; ")
    }

    private let policy: String

    static func isMainPage(_ url: URL?) -> Bool {
        guard let url, url.scheme == "http", url.host == host, url.port == Int(port),
              url.user == nil, url.password == nil else { return false }
        return url.path == "/" || url.path == "/index.html"
    }

    private let files: [String: URL]
    private let listener: NWListener
    private let queue = DispatchQueue(label: "damai.web")
    private static let types = [
        "html": "text/html; charset=utf-8", "js": "text/javascript", "mjs": "text/javascript",
        "css": "text/css", "json": "application/json", "wasm": "application/wasm",
        "webmanifest": "application/manifest+json", "woff2": "font/woff2",
        "woff": "font/woff", "ttf": "font/ttf", "svg": "image/svg+xml",
        "png": "image/png", "webp": "image/webp", "jpg": "image/jpeg",
        "ico": "image/x-icon", "gif": "image/gif", "avif": "image/avif",
    ]

    init(root: URL) throws {
        var assets: [String: URL] = [:]
        let keys: Set<URLResourceKey> = [.isRegularFileKey, .isSymbolicLinkKey]
        let items = FileManager.default.enumerator(at: root, includingPropertiesForKeys: Array(keys),
                                                   options: [.skipsHiddenFiles])
        while let file = items?.nextObject() as? URL {
            let values = try file.resourceValues(forKeys: keys)
            guard values.isRegularFile == true, values.isSymbolicLink != true else { continue }
            assets[String(file.path.dropFirst(root.path.count))] = file
        }
        guard let index = assets["/index.html"], assets["/damai-native.js"] != nil else {
            throw CocoaError(.fileNoSuchFile)
        }
        assets["/"] = index
        files = assets
        let routes = try String(contentsOf: root.appendingPathComponent("damai-connect.txt"), encoding: .utf8)
        policy = Self.policy(routes: routes.split(separator: "\n").joined(separator: " "))
        let settings = NWParameters.tcp
        settings.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .init(rawValue: Self.port)!)
        listener = try NWListener(using: settings)
    }

    func start(ready: @escaping () -> Void, fail: @escaping (String) -> Void) {
        listener.stateUpdateHandler = { state in
            switch state {
            case .ready: DispatchQueue.main.async(execute: ready)
            case .failed(let error): DispatchQueue.main.async { fail(error.localizedDescription) }
            default: break
            }
        }
        listener.newConnectionHandler = { [weak self] connection in
            guard let self else { connection.cancel(); return }
            connection.start(queue: queue)
            queue.asyncAfter(deadline: .now() + 15) { [weak connection] in connection?.cancel() }
            receive(connection, previous: Data())
        }
        listener.start(queue: queue)
    }

    deinit { listener.cancel() }

    private func receive(_ connection: NWConnection, previous: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 16384) { [weak self] data, _, ended, error in
            guard let self, let data, error == nil else { connection.cancel(); return }
            var bytes = previous
            bytes.append(data)
            guard bytes.count <= 16384 else { connection.cancel(); return }
            guard bytes.range(of: Data("\r\n\r\n".utf8)) != nil else {
                if ended { connection.cancel() } else { receive(connection, previous: bytes) }
                return
            }
            let reply = response(to: String(decoding: bytes, as: UTF8.self))
            connection.send(content: reply, completion: .contentProcessed { _ in connection.cancel() })
        }
    }

    func response(to header: String) -> Data {
        let lines = header.components(separatedBy: "\r\n")
        let request = lines[0].split(separator: " ")
        let hosts = lines.dropFirst().prefix(while: { !$0.isEmpty }).filter { $0.lowercased().hasPrefix("host:") }
        guard request.count == 3, request[0] == "GET" || request[0] == "HEAD",
              hosts.count == 1, hosts.first?.lowercased() == "host: \(Self.address)",
              let encoded = request[1].split(separator: "?", maxSplits: 1).first,
              let path = String(encoded).removingPercentEncoding, let file = files[path],
              let body = try? Data(contentsOf: file, options: .mappedIfSafe) else {
            return Data("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n".utf8)
        }
        let mime = Self.types[file.pathExtension.lowercased()] ?? "application/octet-stream"
        let headers = [
            "HTTP/1.1 200 OK", "Content-Type: \(mime)", "Content-Length: \(body.count)",
            "Content-Security-Policy: \(policy)", "X-Content-Type-Options: nosniff",
            "Referrer-Policy: no-referrer", "Cross-Origin-Resource-Policy: same-origin",
            "X-DNS-Prefetch-Control: off",
            "Cache-Control: no-store", "Connection: close", "", "",
        ]
        var result = Data(headers.joined(separator: "\r\n").utf8)
        if request[0] == "GET" { result.append(body) }
        return result
    }
}

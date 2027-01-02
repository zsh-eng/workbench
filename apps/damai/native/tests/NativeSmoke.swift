import AppKit
import WebKit

// The smoke executable links the real server, document reader, WKWebView
// configuration and bridge. These stand in only for the modal system panels.
@MainActor
extension Browser {
    func pick(folder: Bool, _ done: @escaping ([URL]) -> Void) {
        let url = NativeSmoke.folder
        done(folder ? [url] : [url.appendingPathComponent("nested/test.md")])
    }

    func save(_ file: Documents.Export, _ done: @escaping @MainActor (Any?, String?) -> Void) {
        let data = try? Data(contentsOf: file.url)
        let expected = file.journalBackup ? "Journal.tar" : "native-export.zip"
        done(file.url.lastPathComponent == expected && data == NativeSmoke.sample, nil)
    }
}

@main
@MainActor
final class NativeSmoke: NSObject, NSApplicationDelegate {
    static let folder = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
    static let sample = Data(repeating: 0x73, count: 3 * 1024 * 1024 + 19)
    private let browser = Browser()
    private var window: NSWindow!

    static func main() {
        let app = NSApplication.shared
        let delegate = NativeSmoke()
        app.setActivationPolicy(.accessory)
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }

    private func check(_ condition: Bool, _ message: String) {
        if !condition { fail(message) }
    }

    private func fail(_ message: String) {
        print("FAIL", message)
        exit(1)
    }

    private func testCoordinatedReads() throws {
        let reader = Documents()
        let file = Self.folder.deletingLastPathComponent().appendingPathComponent("changing.md")
        let original = Data(repeating: 0x61, count: 2 * 192 * 1024 + 17)
        try original.write(to: file)
        try reader.select([file])
        var received = Data()
        var batches = 0
        while true {
            let packet = try reader.read()
            guard let parts = packet["parts"] as? [[String: Any]] else { return fail("missing import batch") }
            for part in parts {
                guard let encoded = part["data"] as? String, let data = Data(base64Encoded: encoded)
                else { return fail("invalid snapshot bytes") }
                received.append(data)
            }
            batches += 1
            if batches == 1 {
                // Change a byte in a later batch without replacing the file or
                // changing its size. An open handle to the original would mix versions.
                let writer = try FileHandle(forWritingTo: file)
                try writer.seek(toOffset: UInt64(original.count - 1))
                try writer.write(contentsOf: Data([0x62]))
                try writer.close()
            }
            if packet["done"] as? Bool == true { break }
            check(!parts.isEmpty && batches < 10, "stalled snapshot")
        }
        check(batches >= 3 && received == original, "mixed source versions across import batches")

        func checkEmpty(_ message: String) throws {
            let packet = try reader.read()
            check(packet["done"] as? Bool == true && (packet["parts"] as? [[String: Any]])?.isEmpty == true, message)
        }
        try checkEmpty("completed import retained its snapshot")
        try reader.select([file, file])
        let first = try reader.read()
        check(first["done"] as? Bool == false, "expected an unfinished read")
        reader.reset()
        try checkEmpty("cancellation retained pending files or a snapshot")
        try reader.select([Self.folder.appendingPathComponent("missing.md"), file])
        do {
            _ = try reader.read()
            fail("missing file was accepted")
        } catch {
            try checkEmpty("failed import retained pending files")
        }
    }

    private func testChangedBackup(_ staged: Documents.Export, in root: URL) throws {
        let manager = FileManager.default
        let url = root.appendingPathComponent("changed.tar")
        func preserved(_ approved: Documents.BackupVersion, _ bytes: Data) throws {
            do {
                try Documents.publish(staged, to: url, approved: approved, privateFolders: [Self.folder])
                fail("changed backup was overwritten")
            } catch TransferError.backupChanged {}
            check(try Data(contentsOf: url) == bytes, "changed backup was damaged")
        }
        let missing = try Documents.BackupVersion(url)
        try Data([1]).write(to: url)
        try preserved(missing, Data([1]))

        // A distinct file with the same length and timestamp must be caught
        // by identity, even when Foundation has cached the original URL.
        let date = Date(timeIntervalSince1970: 1_600_000_000)
        try manager.setAttributes([.modificationDate: date], ofItemAtPath: url.path)
        let first = try Documents.BackupVersion(url)
        try Data([2]).write(to: url, options: .atomic)
        try manager.setAttributes([.modificationDate: date], ofItemAtPath: url.path)
        try preserved(first, Data([2]))

        let second = try Documents.BackupVersion(url)
        let handle = try FileHandle(forWritingTo: url)
        try handle.write(contentsOf: Data([3]))
        try handle.close()
        try manager.setAttributes([.modificationDate: date.addingTimeInterval(10)], ofItemAtPath: url.path)
        try preserved(second, Data([3]))
    }

    private func testJournalSelection() throws {
        let manager = FileManager.default
        let root = Self.folder.deletingLastPathComponent().appendingPathComponent(UUID().uuidString, isDirectory: true)
        try manager.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? manager.removeItem(at: root) }
        let archive = root.appendingPathComponent("Journal.TAR")
        let alias = root.appendingPathComponent("link.tar")
        let directory = root.appendingPathComponent("folder.tar")
        try Data().write(to: archive, options: .withoutOverwriting)
        try manager.createDirectory(at: directory, withIntermediateDirectories: false)
        try manager.createSymbolicLink(at: alias, withDestinationURL: archive)
        func accepted(_ urls: [URL]) -> Bool {
            Documents.isJournalBackup(urls, privateFolders: [Self.folder])
        }
        check(!accepted([URL(fileURLWithPath: archive.path)]), "empty backup")
        let handle = try FileHandle(forWritingTo: archive)
        try handle.truncate(atOffset: 2_147_483_649) // Sparse. Never read the payload.
        try handle.close()
        check(accepted([archive]), "large Journal backup")
        check(!accepted([archive, archive]) && !accepted([directory]) && !accepted([alias]), "unsafe backup")
        check(!Documents.isJournalBackup([archive], privateFolders: [root]), "private backup")

        let writer = Documents()
        defer { writer.reset() }
        try writer.begin("Journal.tar")
        try writer.write("YQ==")
        do {
            _ = try writer.finish(expected: 2_147_483_649)
            fail("truncated Journal backup accepted")
        } catch TransferError.invalid {}
        let destination = root.appendingPathComponent("saved.tar")
        func mode(_ url: URL) throws -> Int {
            let values = try manager.attributesOfItem(atPath: url.path)
            return (values[.posixPermissions] as? NSNumber)?.intValue ?? -1
        }
        let directoryMode = try mode(root)
        for byte: UInt8 in [0x61, 0x62] {
            if byte == 0x62 {
                try manager.setAttributes([.posixPermissions: 0o644], ofItemAtPath: destination.path)
            }
            try writer.begin("Journal.tar", journalBackup: true)
            let data = Data([byte])
            try writer.write(data.base64EncodedString())
            let staged = try writer.finish(expected: data.count)
            check(try mode(staged.url) == 0o600, "Journal staging permissions")
            let approved = try Documents.BackupVersion(destination)
            try Documents.publish(staged, to: destination, approved: approved, privateFolders: [Self.folder])
            let result = try Data(contentsOf: destination)
            check(result == data, "Journal backup replacement")
            check(try mode(destination) == 0o600, "Journal backup permissions")
            check(accepted([destination]), "saved backup rejected by picker")
            if byte == 0x61 { try testChangedBackup(staged, in: root) }
            for url in [alias, root.appendingPathComponent(".hidden.tar"), root.appendingPathComponent("other.zip"),
                        Self.folder.appendingPathComponent("private.tar")] {
                do {
                    let version = try Documents.BackupVersion(url)
                    try Documents.publish(staged, to: url, approved: version, privateFolders: [Self.folder])
                    fail("unrestorable destination accepted")
                } catch {}
            }
        }
        check(try mode(root) == directoryMode, "destination directory permissions changed")
        check(try manager.destinationOfSymbolicLink(atPath: alias.path) == archive.path, "backup replaced a link")
        do {
            let missing = Documents.Export(url: root.appendingPathComponent("missing.tar"), journalBackup: true)
            let approved = try Documents.BackupVersion(destination)
            try Documents.publish(missing, to: destination, approved: approved, privateFolders: [Self.folder])
            fail("missing backup accepted")
        } catch {
            let intact = try Data(contentsOf: destination)
            check(intact == Data([0x62]), "failed copy replaced existing backup")
        }
        try writer.begin("ordinary.tar")
        let ordinary = try writer.finish(expected: 0)
        try Documents.publish(ordinary, to: root.appendingPathComponent("ordinary.bin"), privateFolders: [root])
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let file = Self.folder.appendingPathComponent("nested/test.md")
        do {
            let manager = FileManager.default
            try manager.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try testCoordinatedReads()
            try testJournalSelection()
            try Self.sample.write(to: file)
            let oversize = Self.folder.appendingPathComponent("oversize.md")
            try Data().write(to: oversize)
            let large = try FileHandle(forWritingTo: oversize)
            try large.truncate(atOffset: 8 * 1024 * 1024 + 1)
            try large.close()
            try Data().write(to: Self.folder.appendingPathComponent("empty.md"))
            for i in 0..<140 {
                try Data("Note \(i)".utf8).write(to: Self.folder.appendingPathComponent("small-\(i).md"))
            }
            for name in ["build", "dist", "target", "vendor"] {
                let directory = Self.folder.appendingPathComponent(name, isDirectory: true)
                try manager.createDirectory(at: directory, withIntermediateDirectories: true)
                try Data("Ideas for \(name)".utf8).write(to: directory.appendingPathComponent("Ideas.md"))
            }
            for skip in [".obsidian", "node_modules", "__pycache__"] {
                let directory = Self.folder.appendingPathComponent(skip, isDirectory: true)
                try manager.createDirectory(at: directory, withIntermediateDirectories: true)
                try Data("excluded".utf8).write(to: directory.appendingPathComponent("skip.md"))
            }
            let symlink = Self.folder.appendingPathComponent("alias.md")
            if !manager.fileExists(atPath: symlink.path) {
                try manager.createSymbolicLink(at: symlink, withDestinationURL: file)
            }

            let server = try BundledSite(root: Bundle.main.resourceURL!.appendingPathComponent("Web"))
            func request(_ path: String, _ host: String = BundledSite.address) -> String {
                let header = "GET \(path) HTTP/1.1\r\nHost: \(host)\r\n\r\n"
                let response = server.response(to: header)
                let end = response.range(of: Data("\r\n\r\n".utf8))?.lowerBound ?? response.endIndex
                return String(decoding: response[..<end], as: UTF8.self)
            }
            check(request("/").contains("200 OK"), "bundle missing")
            check(request("/").contains("frame-ancestors 'none'"), "CSP absent")
            check(request("/").contains("X-DNS-Prefetch-Control: off"), "DNS prefetch enabled")
            let routeFile = Bundle.main.resourceURL!.appendingPathComponent("Web/damai-connect.txt")
            let routes = try String(contentsOf: routeFile, encoding: .utf8).split(separator: "\n").joined(separator: " ")
            check(request("/").contains("connect-src 'self' blob: data: \(routes);"), "wrong sync routes")
            check(request("/", "untrusted.invalid").contains("404"), "foreign host")
            check(request("/%2e%2e/Info.plist").contains("404"), "directory traversal")
            check(request("/unknown.js").contains("404"), "unlisted path")
            check(!BundledSite.isMainPage(URL(string: "https://untrusted.invalid/")), "foreign navigation")
        } catch { fail(error.localizedDescription) }

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 796),
                          styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = browser.web
        browser.onFailure = { [weak self] message in self?.fail(message) }
        // The workspace publishes its shortcuts after mounting the command
        // handlers. A finished page load alone does not guarantee that.
        browser.onBindings = { [weak self] bindings in
            guard let self, !bindings.isEmpty else { return }
            check(bindings.contains { $0.id == "view.commands" && $0.chord == "Mod+p" }, "missing Commands key")
            check(bindings.contains { $0.id == "vault.import" && $0.shift && $0.key == "o" }, "shifted key")
            check(bindings.contains { $0.id == "view.outline" && $0.option && $0.key == "o" }, "option key")
            check(bindings.filter { $0.chord == "Mod+b" }.map(\.id) == ["view.sidebar"], "primary sidebar key")
            check(bindings.filter { $0.chord == "Mod+Shift+b" }.map(\.id) == ["view.inspector"], "secondary sidebar key")
            browser.onBindings = nil
            testPage()
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 40) { self.fail("Timed out loading the WKWebView") }
        browser.start()
    }

    private func testPage() {
        let script = #"""
        const check = (condition, name) => { if (!condition) throw Error(name); };
        check(window.isSecureContext, "insecure origin");
        check(navigator.clipboard, "clipboard API unavailable");
        check(window.damaiNative?.platform === "macos", "bootstrap did not run");
        const native = window.damaiNative;
        const worker = new Worker("/test-module.js", {type:"module"});
        const workerReply = await new Promise((ok, fail) => {
          worker.onmessage = ({data}) => ok(data);
          worker.onerror = event => fail(Error("Worker failed: " + event.message));
          worker.postMessage("test");
        });
        worker.terminate();
        check(workerReply === "wasm", "WebAssembly worker: " + workerReply);
        const database = await new Promise((ok, fail) => {
          const request = indexedDB.open("damai-smoke-" + run, 1);
          request.onupgradeneeded = () => request.result.createObjectStore("roundtrip");
          request.onsuccess = () => ok(request.result);
          request.onerror = () => fail(request.error);
        });
        const previous = await new Promise((ok, fail) => {
          const tx = database.transaction("roundtrip", "readwrite");
          const store = tx.objectStore("roundtrip");
          const read = store.get("first");
          store.put("persisted", "first");
          tx.oncomplete = () => ok(read.result);
          tx.onabort = () => fail(tx.error);
        });
        database.close();
        check(again ? previous === "persisted" : !previous, "IndexedDB round trip");
        if (again) indexedDB.deleteDatabase("damai-smoke-" + run);
        const received = [];
        let batches = 0;
        for await (const group of native.pickFolderBatches()) {
          check(group.length <= 128, "batch length");
          received.push(...group);
          batches++;
        }
        check(received.length === 147 && batches >= 2, "iterator, ignored files or symlinks");
        for (const name of ["build", "dist", "target", "vendor"]) {
          const path = "Synthetic/" + name + "/Ideas.md";
          const note = received.find(f => f.webkitRelativePath === path);
          check(note && await note.text() === "Ideas for " + name, path);
        }
        const tooLarge = received.find(f => f.name === "oversize.md");
        check(tooLarge?.size === 8388609, "oversize file metadata");
        let rejected = false;
        try { await tooLarge.arrayBuffer(); } catch { rejected = true; }
        check(rejected, "oversize file read");
        check(received.some(f => f.size === 0 && f.name === "empty.md"), "empty file");
        const file = received.find(f => f.webkitRelativePath === "Synthetic/nested/test.md");
        check(file?.size === 3145747 && file.name === "test.md", "input bytes or path");
        check(await native.saveBlob(file, "native-export.zip"), "native export bytes");
        check(await native.saveJournalBackup(file, "Journal.tar"), "native Journal export bytes");
        let refused = false;
        try { await native.saveBlob(file, "../outside.md"); } catch { refused = true; }
        check(refused, "unsafe filename accepted");
        for await (const _ of native.pickFolderBatches()) break;
        const [single] = await native.pickFiles();
        check(single.size === file.size && !single.webkitRelativePath, "recovery after early close");
        window.addEventListener("damai:command", e => window.receivedCommand = e.detail.id, { once:true });
        window.addEventListener("keydown", e => window.receivedKey = e.metaKey && e.key, { capture:true, once:true });
        return { bytes:file.size, files:received.length, batches, worker:workerReply, again };
        """#
        let args: [String: Any] = ["run": CommandLine.arguments[2], "again": CommandLine.arguments[3] == "2"]
        browser.web.callAsyncJavaScript(script, arguments: args, in: nil, in: .page) { result in
            switch result {
            case .failure(let error): self.fail(String(describing: error as NSError))
            case .success(let payload):
                print("Native round trip", payload)
                self.browser.command("check.command")
                self.browser.shortcut("Mod+p")
                self.browser.web.evaluateJavaScript("[window.receivedCommand, window.receivedKey]") { value, _ in
                    self.check(value as? [String] == ["check.command", "k"], "menu or keyboard command")
                    self.browser.web.takeSnapshot(with: nil) { image, error in
                        guard let data = image?.tiffRepresentation,
                              let png = NSBitmapImageRep(data: data)?.representation(using: .png, properties: [:])
                        else { self.fail(error?.localizedDescription ?? "snapshot"); return }
                        let output = Self.folder.deletingLastPathComponent().appendingPathComponent("native.png")
                        do { try png.write(to: output) } catch { self.fail(error.localizedDescription) }
                        print("PASS", output.path)
                        exit(0)
                    }
                }
            }
        }
    }
}

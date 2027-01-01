#if os(iOS)
import UIKit
import SafariServices
#else
import WebKit
import AppKit
import UniformTypeIdentifiers
#endif

#if os(iOS)
/// Let the medium link sheet push the workspace back a little. UIKit owns
/// the large sheet's depth, the presentation itself and all Safari controls.
@MainActor
private final class WebPreview: SFSafariViewController, UISheetPresentationControllerDelegate {
    private weak var workspace: UIView?
    private var restoreSurface: (() -> Void)?
    private var dismissing = false

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        guard isBeingPresented, let root = presentingViewController?.viewIfLoaded,
              CATransform3DIsIdentity(root.layer.sublayerTransform) else { return }
        workspace = root
        dismissing = false
        NotificationCenter.default.addObserver(self, selector: #selector(motionChanged(_:)),
            name: UIAccessibility.reduceMotionStatusDidChangeNotification, object: nil)
        follow(transitionCoordinator, opening: true)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        // Also recover a cancelled drag if UIKit declined to queue our animation.
        if dismissing {
            dismissing = false
            updateDepth()
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        guard isBeingDismissed else { return } // Safari may present another screen.
        dismissing = true
        follow(transitionCoordinator)
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if dismissing || presentingViewController == nil { releaseWorkspace() }
    }

    override func viewWillTransition(to size: CGSize, with coordinator: UIViewControllerTransitionCoordinator) {
        super.viewWillTransition(to: size, with: coordinator)
        if !dismissing { follow(coordinator) }
    }

    func sheetPresentationControllerDidChangeSelectedDetentIdentifier(_ sheet: UISheetPresentationController) {
        guard !dismissing, !UIAccessibility.isReduceMotionEnabled else { return }
        if let coordinator = transitionCoordinator {
            follow(coordinator)
        } else {
            UIView.animate(withDuration: 0.18, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction, .curveEaseOut]) {
                self.updateDepth(transitioning: true)
            } completion: { [weak self] finished in
                if finished { self?.updateDepth() }
            }
        }
    }

    private func follow(_ coordinator: UIViewControllerTransitionCoordinator?, opening: Bool = false) {
        guard let workspace else { return }
        let leaving = dismissing
        // The workspace is outside the sheet's transition container. Let
        // UIKit scrub its animation with the gesture, including reversals.
        if let coordinator, coordinator.animateAlongsideTransition(in: workspace, animation: { [weak self] _ in
            self?.updateDepth(transitioning: true)
        }, completion: { [weak self] context in
            guard let self, leaving == self.dismissing else { return }
            if opening && context.isCancelled { self.releaseWorkspace(); return }
            if leaving && context.isCancelled { self.dismissing = false }
            self.updateDepth()
        }) { return }
        updateDepth()
    }

    @objc private func motionChanged(_ notification: Notification) {
        workspace?.layer.removeAnimation(forKey: "sublayerTransform")
        UIView.performWithoutAnimation { self.updateDepth() }
    }

    private func updateDepth(transitioning: Bool = false) {
        guard let workspace else { return }
        let inset = !dismissing && !UIAccessibility.isReduceMotionEnabled &&
            sheetPresentationController?.selectedDetentIdentifier == .medium &&
            workspace.traitCollection.horizontalSizeClass == .compact &&
            workspace.traitCollection.verticalSizeClass == .regular
        // Keep the navigation controller's transform and the Notes sidebar's
        // independently translated page intact. No layout or scroll changes.
        // The navigation surface is normally clipped by the physical screen.
        // Keep its top corners concentric when it recedes inside the bezel.
        if inset, restoreSurface == nil, let stack = presentingViewController as? UINavigationController,
           let page = stack.topViewController?.viewIfLoaded, page.isDescendant(of: workspace),
           page.layer.cornerRadius == 0 {
            let clipped = page.clipsToBounds
            let curve = page.layer.cornerCurve
            page.clipsToBounds = true
            page.layer.cornerCurve = .continuous
            if #available(iOS 26.0, *) {
                let corners = page.cornerConfiguration
                page.cornerConfiguration = .corners(radius: .containerConcentric(minimum: 32))
                restoreSurface = { [weak page] in
                    page?.cornerConfiguration = corners
                    page?.layer.cornerCurve = curve
                    page?.clipsToBounds = clipped
                }
            } else {
                page.layer.cornerRadius = 36
                restoreSurface = { [weak page] in
                    page?.layer.cornerRadius = 0
                    page?.layer.cornerCurve = curve
                    page?.clipsToBounds = clipped
                }
            }
        }
        // Keep the mask through expansion and interactive dismissal, including
        // reversals. At full size the page owns its original clipping again.
        if !inset, !transitioning, !dismissing {
            restoreSurface?()
            restoreSurface = nil
        }
        workspace.layer.sublayerTransform = inset ? CATransform3DMakeScale(0.972, 0.972, 1) : CATransform3DIdentity
    }

    private func releaseWorkspace() {
        NotificationCenter.default.removeObserver(self,
            name: UIAccessibility.reduceMotionStatusDidChangeNotification, object: nil)
        workspace?.layer.sublayerTransform = CATransform3DIdentity
        restoreSurface?()
        restoreSurface = nil
        workspace = nil
    }
}
@MainActor
enum Browser {
    static func webURL(_ text: String) -> URL? {
        guard text.utf8.count <= 8192,
              let url = URL(string: text, encodingInvalidCharacters: false),
              let scheme = url.scheme?.lowercased(), ["https", "http"].contains(scheme),
              url.host?.isEmpty == false, url.user == nil, url.password == nil else { return nil }
        return url
    }

    static func preview(_ url: URL) -> SFSafariViewController {
        // Keep the Safari controls in the expanded arrangement throughout
        // this scrollable preview. Safari owns the page menu and Reader.
        let configuration = SFSafariViewController.Configuration()
        configuration.barCollapsingEnabled = false
        let sheet = WebPreview(url: url, configuration: configuration)
        sheet.dismissButtonStyle = .close
        sheet.modalPresentationStyle = .pageSheet
        if let presentation = sheet.sheetPresentationController {
            presentation.delegate = sheet
            presentation.detents = [.medium(), .large()]
            presentation.selectedDetentIdentifier = .medium
            presentation.prefersGrabberVisible = true
            presentation.preferredCornerRadius = 34
            // Let a link scroll in place. The grabber expands the preview.
            presentation.prefersScrollingExpandsWhenScrolledToEdge = false
            presentation.prefersEdgeAttachedInCompactHeight = true
        }
        return sheet
    }

}
#else
struct Shortcut {
    let title: String
    let id: String
    let chord: String
    let key: String
    var shift: Bool { chord.contains("+Shift+") }
    var option: Bool { chord.contains("+Alt+") }

    init?(_ values: [String: String]) {
        guard let title = values["title"], let id = values["id"], let chord = values["chord"],
              let key = chord.last, let ascii = key.asciiValue, (33...126).contains(ascii),
              ["Mod+", "Mod+Shift+", "Mod+Alt+", "Mod+Alt+Shift+"].contains(String(chord.dropLast()))
        else { return nil }
        self.title = title
        self.id = id
        self.chord = chord
        self.key = String(key)
    }
}

@MainActor
final class Browser: NSObject, WKNavigationDelegate, WKUIDelegate {
    let web: WKWebView
    private let bridge = DocumentBridge()
    private var site: BundledSite?
    var onFailure: ((String) -> Void)?
    var onReady: (() -> Void)?
    var onBindings: (([Shortcut]) -> Void)?

    #if os(iOS)
    var onReset: (() -> Void)?
    weak var host: UIViewController?
    // A retained Notes stack can still process messages after changing tabs.
    // Keep storage callbacks alive, but cancel requests for invisible presenters.
    var activeHost: UIViewController? {
        guard let host, host.viewIfLoaded?.window != nil else { return nil }
        if let tabs = host.tabBarController, tabs.selectedViewController !== host.navigationController { return nil }
        return host
    }
    var pickerResult: (([URL]) -> Void)?
    #endif

    static func webURL(_ text: String) -> URL? {
        guard text.utf8.count <= 8192,
              let url = URL(string: text, encodingInvalidCharacters: false),
              let scheme = url.scheme?.lowercased(), ["https", "http"].contains(scheme),
              url.host?.isEmpty == false, url.user == nil, url.password == nil else { return nil }
        return url
    }

    override init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        #if os(iOS)
        // Keep manual pinch zoom. WebKit uses the authored scale separately
        // for automatic reveal when a small editable receives focus.
        config.ignoresViewportScaleLimits = true
        #endif
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "damai")
        web = WKWebView(frame: .zero, configuration: config)
        super.init()
        bridge.browser = self
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = false
        #if os(iOS)
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.keyboardDismissMode = .interactive
        web.scrollView.bounces = false
        web.isOpaque = false
        web.backgroundColor = .clear
        #endif
    }

    func start() {
        do {
            guard let root = Bundle.main.resourceURL?.appendingPathComponent("Web", isDirectory: true) else {
                throw CocoaError(.fileNoSuchFile)
            }
            site = try BundledSite(root: root)
            site?.start(ready: { [weak self] in
                self?.web.load(URLRequest(url: BundledSite.origin, cachePolicy: .reloadIgnoringLocalCacheData))
            }, fail: { [weak self] message in
                self?.onFailure?("Couldn’t open Damai’s local workspace. \(message)")
            })
        } catch {
            onFailure?("Couldn’t load the packaged app. \(error.localizedDescription)")
        }
    }

    func command(_ id: String, target: String? = nil) {
        guard BundledSite.isMainPage(web.url) else { return }
        web.callAsyncJavaScript(
            "window.dispatchEvent(new CustomEvent('damai:command', {detail}));",
            arguments: ["detail": target.map { ["id": id, "target": $0] } ?? ["id": id]], in: nil, in: .page, completionHandler: nil
        )
    }

    func shortcut(_ chord: String) {
        guard BundledSite.isMainPage(web.url) else { return }
        web.callAsyncJavaScript(
            "window.dispatchEvent(new CustomEvent('damai:shortcut', {detail: chord}));",
            arguments: ["chord": chord], in: nil, in: .page, completionHandler: nil
        )
    }

    func accepts(_ message: WKScriptMessage) -> Bool {
        message.webView === web && accepts(message.frameInfo)
    }

    private func accepts(_ frame: WKFrameInfo) -> Bool {
        let origin = frame.securityOrigin
        return frame.isMainFrame && origin.protocol == "http"
            && origin.host == BundledSite.host && origin.port == Int(BundledSite.port)
            && BundledSite.isMainPage(web.url)
    }

    #if os(macOS)
    // Reserve the single-file panel for Restore. Vault imports and
    // photos keep using the bounded document bridge.
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor ([URL]?) -> Void) {
        guard webView === web, accepts(frame), !parameters.allowsDirectories, !parameters.allowsMultipleSelection,
              let window = web.window, window.isKeyWindow, window.attachedSheet == nil,
              let tar = UTType(filenameExtension: "tar") else { completionHandler(nil); return }
        let panel = NSOpenPanel()
        panel.title = "Open Journal Backup"
        panel.allowedContentTypes = [tar]
        panel.resolvesAliases = false
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.beginSheetModal(for: window) { [weak self] response in
            guard response == .OK, self?.accepts(frame) == true else { completionHandler(nil); return }
            guard Documents.isJournalBackup(panel.urls) else {
                completionHandler(nil)
                let alert = NSAlert()
                alert.messageText = "Choose one nonempty .tar backup outside Damai’s private storage."
                alert.beginSheetModal(for: window, completionHandler: nil)
                return
            }
            completionHandler(panel.urls)
        }
    }
    #endif

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        // No other page or subframe can obtain the bridge or the vault's cookies/storage.
        let allowed = action.targetFrame?.isMainFrame == true && BundledSite.isMainPage(action.request.url)
        decisionHandler(allowed ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        onBindings?([])
        #if os(iOS)
        onReset?()
        #endif
        bridge.reset()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { onReady?() }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                 withError error: Error) {
        self.webView(webView, didFail: navigation, withError: error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { onFailure?(error.localizedDescription) }
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        dialog(message, cancel: false) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        dialog(message, cancel: true) { completionHandler($0 != nil) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (String?) -> Void) {
        dialog(prompt, cancel: true, initial: defaultText ?? "", completion: completionHandler)
    }

    private func dialog(_ message: String, cancel: Bool, initial: String? = nil,
                        completion: @escaping (String?) -> Void) {
        guard BundledSite.isMainPage(web.url) else { completion(nil); return }
        #if os(iOS)
        guard let host = activeHost, host.presentedViewController == nil else { completion(nil); return }
        let alert = UIAlertController(title: "Damai", message: message, preferredStyle: .alert)
        if let initial { alert.addTextField { $0.text = initial } }
        if cancel { alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completion(nil) }) }
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak alert] _ in
            completion(alert?.textFields?.first?.text ?? "")
        })
        host.present(alert, animated: true)
        #else
        guard let window = web.window, window.attachedSheet == nil else { completion(nil); return }
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        if cancel { alert.addButton(withTitle: "Cancel") }
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 24))
        if let initial {
            field.stringValue = initial
            alert.accessoryView = field
            alert.window.initialFirstResponder = field
        }
        alert.beginSheetModal(for: window) { result in
            completion(result == .alertFirstButtonReturn ? field.stringValue : nil)
        }
        #endif
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        onBindings?([])
        #if os(iOS)
        onReset?()
        #endif
        bridge.reset()
        webView.reload()
    }
}

@MainActor
private final class DocumentBridge: NSObject, WKScriptMessageHandlerWithReply {
    typealias Reply = @MainActor (Any?, String?) -> Void
    weak var browser: Browser?
    private let io = DispatchQueue(label: "damai.documents", qos: .userInitiated)
    private let documents = Documents()
    private var generation = 0
    #if os(iOS)
    private let selection = UISelectionFeedbackGenerator()
    private let detent = UIImpactFeedbackGenerator(style: .light)
    private let notification = UINotificationFeedbackGenerator()
    #endif

    func reset() {
        generation += 1
        io.async { [documents] in documents.reset() }
    }

    private func background(_ reply: @escaping Reply, _ operation: @escaping (Documents) throws -> Any) {
        io.async { [documents] in
            do {
                let result = try operation(documents)
                DispatchQueue.main.async { reply(result, nil) }
            } catch {
                DispatchQueue.main.async { reply(nil, error.localizedDescription) }
            }
        }
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping Reply) {
        guard let browser, browser.accepts(message),
              let body = message.body as? [String: Any], let op = body["op"] as? String else {
            reply(nil, "This page cannot access Damai files.")
            return
        }

        let current = generation
        switch op {
        case "web":
            // Keep every external document out of the privileged workspace.
            guard let text = body["url"] as? String, let url = Browser.webURL(text) else {
                reply(false, nil)
                return
            }
            #if os(iOS)
            guard let host = browser.activeHost, host.presentedViewController == nil,
                  browser.web.window?.windowScene?.activationState == .foregroundActive else {
                reply(false, nil)
                return
            }
            browser.web.endEditing(true)
            let present = {
                guard browser.activeHost === host, host.presentedViewController == nil else { reply(false, nil); return }
                let sheet = Browser.preview(url)
                host.present(sheet, animated: !UIAccessibility.isReduceMotionEnabled)
                reply(true, nil)
            }
            if url.scheme == "https", url.host == "maps.apple.com", url.port == nil {
                UIApplication.shared.open(url, options: [.universalLinksOnly: true]) { opened in
                    if opened { reply(true, nil) } else { present() }
                }
            } else { present() }
            #else
            reply(NSWorkspace.shared.open(url), nil)
            #endif
        #if os(iOS)
        case "haptic":
            guard browser.web.window?.windowScene?.activationState == .foregroundActive else {
                reply(false, nil)
                return
            }
            switch body["kind"] as? String {
            case "prepare":
                selection.prepare()
                detent.prepare()
            case "tick":
                selection.selectionChanged()
                selection.prepare()
            case "snap":
                detent.impactOccurred(intensity: 0.72)
            case "success":
                notification.notificationOccurred(.success)
            default:
                reply(false, nil)
                return
            }
            reply(true, nil)
        #endif
        case "bindings":
            guard let rows = body["bindings"] as? [[String: String]] else {
                reply(nil, "Invalid keyboard shortcuts.")
                return
            }
            browser.onBindings?(rows.compactMap(Shortcut.init))
            reply(true, nil)
        case "pick":
            browser.pick(folder: body["folder"] as? Bool == true) { [weak self] urls in
                guard let self, current == generation, !urls.isEmpty else { reply(false, nil); return }
                background(reply) { try $0.select(urls); return true }
            }
        case "read":
            background(reply) { try $0.read() }
        case "begin":
            let filename = body["filename"] as? String ?? ""
            let journalBackup = body["journalBackup"] as? Bool == true
            background(reply) { try $0.begin(filename, journalBackup: journalBackup); return true }
        case "write":
            let encoded = body["data"] as? String ?? ""
            background(reply) { try $0.write(encoded); return true }
        case "save":
            guard let size = body["size"] as? Int, size >= 0 else { reply(nil, "Invalid export size."); return }
            background({ [weak self] result, error in
                guard let self, current == generation, let file = result as? Documents.Export else {
                    reply(nil, error ?? "Export interrupted.")
                    return
                }
                #if os(macOS)
                browser.save(file, reply)
                #else
                browser.save(file.url, reply)
                #endif
            }) { try $0.finish(expected: size) }
        case "reset":
            reset()
            reply(true, nil)
        default:
            reply(nil, "Unknown file operation.")
        }
    }
}
#endif

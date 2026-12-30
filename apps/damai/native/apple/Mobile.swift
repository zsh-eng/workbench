#if os(iOS)
import UIKit
import WebKit
import UniformTypeIdentifiers

@MainActor
extension Browser: UIDocumentPickerDelegate {
    private func present(_ picker: UIDocumentPickerViewController, done: @escaping ([URL]) -> Void) {
        guard let host, host.presentedViewController == nil, pickerResult == nil else { done([]); return }
        pickerResult = done
        picker.delegate = self
        host.present(picker, animated: true)
    }

    func pick(folder: Bool, _ done: @escaping ([URL]) -> Void) {
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: folder ? [.folder] : [.data], asCopy: false)
        picker.allowsMultipleSelection = !folder
        present(picker, done: done)
    }

    func save(_ file: URL, _ done: @escaping @MainActor (Any?, String?) -> Void) {
        present(UIDocumentPickerViewController(forExporting: [file], asCopy: true)) { urls in
            done(!urls.isEmpty, nil)
        }
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        let done = pickerResult
        pickerResult = nil
        done?(urls)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        documentPicker(controller, didPickDocumentsAt: [])
    }
}

/// The bars overlay the editor. Showing a sheet or switching to focus mode must
/// not change the web view's safe area or reflow a selection in the document.
@MainActor
private final class WorkspaceBars: NSObject, WKScriptMessageHandlerWithReply {
    private weak var browser: Browser?
    private let navigation = UINavigationBar()
    private let item = UINavigationItem()
    private let tools = UIToolbar()
    private let back = UIBarButtonItem()
    private let forward = UIBarButtonItem()
    private var editing = false
    private var insets = UIEdgeInsets.zero

    init(_ browser: Browser, in view: UIView) {
        self.browser = browser
        super.init()
        let web = browser.web
        web.configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "damaiChrome")
        for bar in [navigation, tools] as [UIView] {
            bar.isHidden = true
            bar.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(bar)
            NSLayoutConstraint.activate([
                bar.leadingAnchor.constraint(equalTo: web.leadingAnchor),
                bar.trailingAnchor.constraint(equalTo: web.trailingAnchor),
            ])
        }
        navigation.topAnchor.constraint(equalTo: web.topAnchor).isActive = true
        tools.bottomAnchor.constraint(equalTo: web.bottomAnchor).isActive = true

        back.primaryAction = action("history.back", "Back", "chevron.backward")
        forward.primaryAction = action("history.forward", "Forward", "chevron.forward")
        back.isEnabled = false
        forward.isEnabled = false
        item.leftBarButtonItems = [button("view.sidebar", "Show files", "sidebar.left")]
        item.rightBarButtonItems = [
            button("view.more", "Pane actions", "ellipsis"),
            button("view.inspector", "Note details", "info.circle"),
        ]
        navigation.items = [item]
        tools.items = readingItems
    }

    private func action(_ id: String, _ title: String, _ symbol: String) -> UIAction {
        UIAction(title: title, image: UIImage(systemName: symbol)) { [weak browser] _ in
            browser?.command(id)
        }
    }

    private func button(_ id: String, _ title: String, _ symbol: String) -> UIBarButtonItem {
        let button = UIBarButtonItem(primaryAction: action(id, title, symbol))
        button.accessibilityIdentifier = id
        button.accessibilityLabel = title
        return button
    }

    private lazy var readingItems = [
        back, forward, UIBarButtonItem.flexibleSpace(),
        button("view.quickOpen", "Quick open", "magnifyingglass"),
        button("view.tabs", "Open tabs", "square.on.square"),
        UIBarButtonItem.flexibleSpace(),
        button("note.new", "New note", "square.and.pencil"),
    ]

    private lazy var writingItems: [UIBarButtonItem] = {
        let done = UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak browser] _ in
            guard let web = browser?.web, BundledSite.isMainPage(web.url) else { return }
            web.endEditing(true)
            web.evaluateJavaScript("document.activeElement?.blur()")
        })
        done.accessibilityHint = "Dismisses the keyboard"
        if #available(iOS 26, *) { done.style = .prominent }
        return [
            button("note.attach", "Add attachment", "paperclip"),
            button("editor.find", "Find in note", "doc.text.magnifyingglass"),
            button("editor.live", "Toggle Markdown source", "chevron.left.forwardslash.chevron.right"),
            .flexibleSpace(), done,
        ]
    }()

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping @MainActor (Any?, String?) -> Void) {
        guard let browser, browser.accepts(message),
              let state = message.body as? [String: Any],
              let visible = state["visible"] as? Bool, let dark = state["dark"] as? Bool,
              let title = state["title"] as? String, let canGoBack = state["back"] as? Bool,
              let focused = state["editing"] as? Bool, let keyboard = state["keyboard"] as? Bool else {
            reply(nil, "Invalid workspace bar state.")
            return
        }
        // Apply the chosen theme locally so the web app can still observe
        // changes to the system appearance when that preference is restored.
        for bar in [navigation, tools] as [UIView] {
            bar.overrideUserInterfaceStyle = dark ? .dark : .light
            bar.isHidden = !visible
        }
        item.title = title
        back.isEnabled = canGoBack
        forward.isEnabled = state["forward"] as? Bool == true
        if editing != (focused || keyboard) {
            editing = focused || keyboard
            tools.setItems(editing ? writingItems : readingItems, animated: visible && !UIAccessibility.isReduceMotionEnabled)
        }
        updateInsets()
        reply(true, nil)
    }

    func updateInsets(force: Bool = false) {
        guard let web = browser?.web, BundledSite.isMainPage(web.url) else { return }
        let top = navigation.bounds.height, bottom = tools.bounds.height
        guard top > 0, bottom > 0, force || top != insets.top || bottom != insets.bottom else { return }
        insets = UIEdgeInsets(top: top, left: 0, bottom: bottom, right: 0)
        web.callAsyncJavaScript("""
            const root = document.documentElement.style;
            root.setProperty('--native-top', topHeight + 'px');
            root.setProperty('--native-bottom', bottomHeight + 'px');
            """, arguments: ["topHeight": top, "bottomHeight": bottom], in: nil, in: .page, completionHandler: nil)
    }
}

private final class WorkspaceController: UIViewController {
    let browser = Browser()
    private var shortcuts: [UIKeyCommand] = []
    private var bars: WorkspaceBars?
    private var colorObserver: NSKeyValueObservation?
    private var status: UIStatusBarStyle = .default
    override var preferredStatusBarStyle: UIStatusBarStyle { status }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        let web = browser.web
        browser.host = self
        colorObserver = web.observe(\.themeColor, options: [.new]) { [weak self] web, _ in
            guard let self, let color = web.themeColor else { return }
            view.backgroundColor = color
            var white: CGFloat = 0
            if color.getWhite(&white, alpha: nil) {
                status = white < 0.5 ? .lightContent : .darkContent
                setNeedsStatusBarAppearanceUpdate()
            }
        }
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: safe.topAnchor),
            web.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            web.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
        ])
        bars = WorkspaceBars(browser, in: view)
        browser.onBindings = { [weak self] in self?.updateShortcuts($0) }
        browser.onReady = { [weak self] in self?.bars?.updateInsets(force: true) }
        browser.onFailure = { [weak self] message in
            let alert = UIAlertController(title: "Damai couldn’t open", message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "OK", style: .default))
            self?.present(alert, animated: true)
        }
        browser.start()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        bars?.updateInsets()
    }

    private func updateShortcuts(_ bindings: [Shortcut]) {
        for key in shortcuts { removeKeyCommand(key) }
        shortcuts = bindings.map { item in
            var modifiers: UIKeyModifierFlags = .command
            if item.shift { modifiers.insert(.shift) }
            if item.option { modifiers.insert(.alternate) }
            let key = UIKeyCommand(title: item.title, action: #selector(handleCommand(_:)),
                                   input: item.key, modifierFlags: modifiers, propertyList: item.chord)
            key.wantsPriorityOverSystemBehavior = true
            addKeyCommand(key)
            return key
        }
    }

    @objc private func handleCommand(_ sender: UIKeyCommand) {
        if let chord = sender.propertyList as? String { browser.shortcut(chord) }
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene)
        window.rootViewController = WorkspaceController()
        self.window = window
        window.makeKeyAndVisible()
    }
}

@main
final class MobileApp: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Workspace", sessionRole: session.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}
#endif

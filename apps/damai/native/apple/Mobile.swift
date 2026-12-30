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
    private let more = UIBarButtonItem(image: UIImage(systemName: "ellipsis"), menu: nil)
    private var menuFile: String?
    private var menuRows: [[[String: String]]] = []
    private var showing: Bool?
    private var journal = false
    var workspaceChanged: ((Bool) -> Void)?
    var openJournal: (() -> Void)?
    private var editing = false
    private var insets = UIEdgeInsets.zero

    init(_ browser: Browser, in view: UIView) {
        self.browser = browser
        super.init()
        let web = browser.web
        web.configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "damaiChrome")
        web.configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "damaiJournal")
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

        back.accessibilityIdentifier = "history.back"
        forward.accessibilityIdentifier = "history.forward"
        more.accessibilityIdentifier = "view.more"
        more.accessibilityLabel = "Pane actions"
        back.primaryAction = action("history.back", "Back", "chevron.backward")
        forward.primaryAction = action("history.forward", "Forward", "chevron.forward")
        back.isEnabled = false
        forward.isEnabled = false
        item.leftBarButtonItems = [button("view.sidebar", "Show files", "sidebar.left")]
        item.rightBarButtonItems = [
            more,
            button("view.inspector", "Note details", "info.circle"),
        ]
        navigation.items = [item]
        notesTab.isSelected = true
        tools.items = readingItems
    }

    private func action(_ id: String, _ title: String, _ symbol: String) -> UIAction {
        UIAction(title: title, image: UIImage(systemName: symbol)) { [weak self] _ in
            if id == "journal.open", let open = self?.openJournal { open(); return }
            self?.browser?.command(id)
        }
    }

    private func button(_ id: String, _ title: String, _ symbol: String) -> UIBarButtonItem {
        let button = UIBarButtonItem(primaryAction: action(id, title, symbol))
        button.accessibilityIdentifier = id
        button.accessibilityLabel = title
        return button
    }

    // Let UIKit anchor the menu, track a press-and-drag and animate back
    // into the ellipsis. Never rebuild a visible menu for a scroll event.
    private func configureMenu(file: String, groups: [[[String: String]]]) {
        guard file != menuFile || groups != menuRows else { return }
        menuFile = file
        menuRows = groups
        let icons = [
            "editor.native": "pencil.line", "editor.find": "doc.text.magnifyingglass", "note.history": "clock.arrow.circlepath",
            "editor.read": "book", "note.pin": "pin", "note.rename": "pencil",
            "note.attach": "paperclip", "note.link": "link", "note.export": "square.and.arrow.up",
            "view.tabs": "square.on.square", "view.commands": "command", "pane.close": "xmark", "note.trash": "trash",
            "note.new": "square.and.pencil", "vault.import": "folder.badge.plus", "view.settings": "gearshape",
        ]
        let submenus = groups.compactMap { rows -> UIMenu? in
            let actions = rows.compactMap { row -> UIAction? in
                guard let id = row["id"], let title = row["title"], let icon = icons[id] else { return nil }
                let label = id == "note.export" ? "Save to Files" : title
                let symbol = id == "note.pin" && title == "Unpin" ? "pin.slash" : icon
                return UIAction(title: label, image: UIImage(systemName: symbol),
                                attributes: id == "note.trash" ? .destructive : []) { [weak browser] _ in
                    browser?.command(id, target: file)
                }
            }
            return actions.isEmpty ? nil : UIMenu(options: .displayInline, children: actions)
        }
        more.menu = UIMenu(children: submenus)
    }

    private func presentBars(_ visible: Bool, inJournal: Bool) {
        guard showing != visible || journal != inJournal else { return }
        let animate = showing != nil && !UIAccessibility.isReduceMotionEnabled
        showing = visible
        if journal != inJournal {
            journal = inJournal
            workspaceChanged?(journal)
        }
        // The bottom workspace switcher stays anchored while the note
        // navigation bar gives way to the timeline's own header.
        for (bar, shown) in [(navigation as UIView, visible && !journal), (tools as UIView, visible)] {
            bar.isHidden = false
            bar.isUserInteractionEnabled = shown
            bar.accessibilityElementsHidden = !shown
            UIView.animate(withDuration: animate ? (shown ? 0.18 : 0.10) : 0, delay: 0,
                           options: [.beginFromCurrentState, .allowUserInteraction, .curveEaseOut]) {
                bar.alpha = shown ? 1 : 0
            } completion: { _ in
                if !bar.isUserInteractionEnabled { bar.isHidden = true }
            }
        }
    }

    private lazy var notesTab = button("journal.notes", "Notes", "note.text")
    private lazy var journalTab = button("journal.open", "Journal", "bubble.left")
    private lazy var readingItems: [UIBarButtonItem] = [
        back, forward, .flexibleSpace(), notesTab, journalTab, .flexibleSpace(),
        button("view.tabs", "Open tabs", "square.on.square"),
        button("note.new", "New note", "square.and.pencil"),
    ]
    private lazy var journalItems: [UIBarButtonItem] = [
        .flexibleSpace(), notesTab, journalTab, .flexibleSpace(),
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
        if message.name == "damaiJournal" {
            guard let browser, browser.accepts(message), let openJournal else { reply(nil, "Journal is unavailable."); return }
            openJournal()
            reply(true, nil)
            return
        }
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
        }
        configureMenu(file: state["file"] as? String ?? "",
                      groups: state["actions"] as? [[[String: String]]] ?? [])
        let nextJournal = state["journal"] as? Bool == true
        let switched = journal != nextJournal
        presentBars(visible, inJournal: nextJournal)
        item.title = title
        back.isEnabled = canGoBack
        forward.isEnabled = state["forward"] as? Bool == true
        let writing = !journal && (focused || keyboard)
        if switched || editing != writing {
            editing = writing
            notesTab.isSelected = !journal
            journalTab.isSelected = journal
            notesTab.accessibilityTraits = journal ? [.button] : [.button, .selected]
            journalTab.accessibilityTraits = journal ? [.button, .selected] : [.button]
            let next = journal ? journalItems : (editing ? writingItems : readingItems)
            tools.setItems(next, animated: visible && !UIAccessibility.isReduceMotionEnabled)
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
    private let page = UIView()
    private var sidebar: SidebarBridge?
    private var pan: NotePan?
    private var palette: PaletteBridge?
    private var history: HistoryBridge?
    private var writing: WritingBridge?
    private var capture: JournalCapture?
    private var colorObserver: NSKeyValueObservation?
    private var status: UIStatusBarStyle = .default
    override var preferredStatusBarStyle: UIStatusBarStyle { status }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        page.frame = view.bounds
        page.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        page.backgroundColor = .systemBackground
        page.layer.cornerCurve = .continuous
        view.addSubview(page)
        let web = browser.web
        browser.host = self
        colorObserver = web.observe(\.themeColor, options: [.new]) { [weak self] web, _ in
            guard let self, let color = web.themeColor else { return }
            self.page.backgroundColor = color
            var white: CGFloat = 0
            if color.getWhite(&white, alpha: nil) {
                status = white < 0.5 ? .lightContent : .darkContent
                setNeedsStatusBarAppearanceUpdate()
            }
        }
        web.translatesAutoresizingMaskIntoConstraints = false
        page.addSubview(web)
        let safe = view.safeAreaLayoutGuide
        let typing = web.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor)
        let resting = web.bottomAnchor.constraint(equalTo: safe.bottomAnchor)
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: safe.topAnchor),
            web.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            typing,
        ])
        bars = WorkspaceBars(browser, in: page)
        bars?.openJournal = { [weak self] in self?.openJournal() }
        let files = SidebarBridge(browser, in: view, page: page)
        sidebar = files
        pan = NotePan(browser, sidebar: files)
        bars?.workspaceChanged = { [weak self] journal in
            self?.pan?.allowNotes(!journal)
            if journal { self?.sidebar?.reset() }
        }
        history = HistoryBridge(browser)
        palette = PaletteBridge(browser)
        writing = WritingBridge(browser)
        capture = JournalCapture(browser)
        // A sheet owns its keyboard. Keep the underlying note at rest while
        // changing input modes, expanding, or dragging the sheet away.
        let adjustPage: (Bool) -> Void = { presenting in
            if presenting {
                typing.isActive = false
                resting.isActive = true
            } else {
                resting.isActive = false
                typing.isActive = true
            }
        }
        palette?.onPresentation = adjustPage
        writing?.onPresentation = adjustPage
        browser.onBindings = { [weak self] in self?.updateShortcuts($0) }
        browser.onReset = { [weak self] in
            self?.capture?.reset()
            self?.sidebar?.reset()
            self?.history?.clear(animated: false)
        }
        browser.onReady = { [weak self] in
            self?.bars?.updateInsets(force: true)
        }
        browser.onFailure = { [weak self] message in
            let alert = UIAlertController(title: "Damai couldn’t open", message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "OK", style: .default))
            self?.present(alert, animated: true)
        }
        browser.start()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        navigationController?.setNavigationBarHidden(true, animated: animated)
        navigationController?.interactivePopGestureRecognizer?.isEnabled = false
        browser.web.scrollView.scrollsToTop = true
    }

    private var chat: JournalView?
    private func openJournal() {
        guard let nav = navigationController, nav.topViewController === self, presentedViewController == nil else { return }
        browser.web.endEditing(true)
        browser.web.scrollView.scrollsToTop = false
        sidebar?.reset()
        if chat == nil {
            #if targetEnvironment(simulator)
            if ProcessInfo.processInfo.arguments.contains("-JournalDemo") {
                chat = JournalView(store: JournalLocal(home: URL.temporaryDirectory.appending(path: UUID().uuidString)), demo: true)
            }
            #endif
            if chat == nil { chat = JournalView(store: .personal) }
        }
        if let chat { nav.pushViewController(chat, animated: JournalChrome.moving) }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        bars?.updateInsets()
        sidebar?.layout()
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
        let navigation = UINavigationController(rootViewController: WorkspaceController())
        navigation.setNavigationBarHidden(true, animated: false)
        navigation.navigationBar.tintColor = .label
        window.rootViewController = navigation
        self.window = window
        window.makeKeyAndVisible()
        DispatchQueue.global(qos: .utility).async { _ = JournalStaging.live }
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

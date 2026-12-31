#if os(iOS)
import UIKit
import WebKit
import UniformTypeIdentifiers

@MainActor
extension Browser: UIDocumentPickerDelegate {
    private func present(_ picker: UIDocumentPickerViewController, done: @escaping ([URL]) -> Void) {
        guard let host = activeHost, host.presentedViewController == nil, pickerResult == nil else { done([]); return }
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
        item.leftBarButtonItems = [button("view.sidebar", "Show files", "sidebar.left"), back, forward]
        item.rightBarButtonItems = [
            more,
            button("note.new", "New note", "square.and.pencil"),
        ]
        navigation.items = [item]
        tools.items = writingItems
    }

    private func action(_ id: String, _ title: String, _ symbol: String) -> UIAction {
        UIAction(title: title, image: UIImage(systemName: symbol)) { [weak self] _ in
            guard let browser = self?.browser, browser.activeHost != nil else { return }
            browser.command(id)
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
            "view.inspector": "info.circle", "view.tabs": "square.on.square", "view.commands": "command", "pane.close": "xmark", "note.trash": "trash",
            "note.new": "square.and.pencil", "vault.import": "folder.badge.plus", "view.settings": "gearshape",
        ]
        var menus = groups
        if file.isEmpty {
            menus.insert([["id": "view.tabs", "title": "Open tabs"]], at: 0)
        } else if let first = menus.indices.first {
            menus[first].insert(["id": "view.inspector", "title": "Note details"], at: 0)
        }
        let submenus = menus.compactMap { rows -> UIMenu? in
            let actions = rows.compactMap { row -> UIAction? in
                guard let id = row["id"], id != "note.new", let title = row["title"], let icon = icons[id] else { return nil }
                let label = id == "note.export" ? "Save to Files" : title
                let symbol = id == "note.pin" && title == "Unpin" ? "pin.slash" : icon
                return UIAction(title: label, image: UIImage(systemName: symbol),
                                attributes: id == "note.trash" ? .destructive : []) { [weak browser] _ in
                    guard let browser, browser.activeHost != nil else { return }
                    browser.command(id, target: file)
                }
            }
            return actions.isEmpty ? nil : UIMenu(options: .displayInline, children: actions)
        }
        more.menu = UIMenu(children: submenus)
    }

    private func presentBars(_ visible: Bool, writing: Bool) {
        guard showing != visible || editing != writing else { return }
        let animate = showing != nil && !UIAccessibility.isReduceMotionEnabled
        showing = visible
        editing = writing
        for (bar, shown) in [(navigation as UIView, visible), (tools as UIView, visible && writing)] {
            guard bar.isHidden || bar.isUserInteractionEnabled != shown else { continue }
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
        presentBars(visible, writing: focused || keyboard)
        item.title = title
        back.isEnabled = canGoBack
        forward.isEnabled = state["forward"] as? Bool == true
        updateInsets()
        reply(true, nil)
    }

    func openTabs() {
        // Re-selecting Notes must respect the same in-progress sheets and
        // stale target guard as choosing Open Tabs from the pane menu.
        guard showing == true, let file = menuFile else { return }
        browser?.command("view.tabs", target: file)
    }

    func updateInsets(force: Bool = false) {
        guard let web = browser?.web, BundledSite.isMainPage(web.url) else { return }
        let top = navigation.bounds.height, bottom = editing ? tools.bounds.height : 0
        guard top > 0, (!editing || bottom > 0), force || top != insets.top || bottom != insets.bottom else { return }
        insets = UIEdgeInsets(top: top, left: 0, bottom: bottom, right: 0)
        web.callAsyncJavaScript("""
            const root = document.documentElement.style;
            root.setProperty('--native-top', topHeight + 'px');
            root.setProperty('--native-bottom', bottomHeight + 'px');
            """, arguments: ["topHeight": top, "bottomHeight": bottom], in: nil, in: .page, completionHandler: nil)
    }
}

private final class WorkspaceController: UIViewController {
    var openJournal: (() -> Void)?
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
        bars?.openJournal = { [weak self] in self?.openJournal?() }
        let files = SidebarBridge(browser, in: view, page: page)
        sidebar = files
        pan = NotePan(browser, sidebar: files)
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
            guard let self, browser.activeHost != nil else { return }
            let alert = UIAlertController(title: "Damai couldn’t open", message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "OK", style: .default))
            self.present(alert, animated: true)
        }
        browser.start()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        navigationController?.setNavigationBarHidden(true, animated: animated)
        navigationController?.interactivePopGestureRecognizer?.isEnabled = false
        pan?.allowNotes(true)
        browser.web.scrollView.scrollsToTop = true
    }

    func prepareForJournal() -> Bool {
        guard browser.activeHost != nil, presentedViewController == nil else { return false }
        browser.web.endEditing(true)
        pan?.allowNotes(false)
        browser.web.scrollView.scrollsToTop = false
        return true
    }

    func openTabs() {
        guard browser.activeHost != nil, presentedViewController == nil else { return }
        bars?.openTabs()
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

// A shared 24-point canvas keeps the outline and selected silhouettes
// registered. The paper's spine and the three dots punch through to the
// system selection material in light, dark and high-contrast appearances.
@MainActor
private enum WorkspaceMark {
    case notes, journal

    func image(selected: Bool, size: CGFloat = 24) -> UIImage {
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: size, height: size))
        return renderer.image { context in
            let ink = context.cgContext
            ink.scaleBy(x: size / 24, y: size / 24)
            ink.setStrokeColor(UIColor.black.cgColor)
            ink.setFillColor(UIColor.black.cgColor)
            ink.setLineWidth(1.65)
            ink.setLineJoin(.round)
            ink.setLineCap(.round)
            switch self {
            case .notes:
                // A bound notebook with a short title line.
                let cover = CGRect(x: 3.65, y: 2.5, width: 16.7, height: 19)
                ink.addPath(UIBezierPath(roundedRect: cover, cornerRadius: 4.1).cgPath)
                ink.drawPath(using: selected ? .fillStroke : .stroke)
                if selected { ink.setBlendMode(.clear) }
                ink.setLineWidth(1.5)
                ink.move(to: CGPoint(x: 8.1, y: 3))
                ink.addLine(to: CGPoint(x: 8.1, y: 21))
                ink.move(to: CGPoint(x: 11.5, y: 8.1))
                ink.addLine(to: CGPoint(x: 16.55, y: 8.1))
                ink.strokePath()
            case .journal:
                // The tail runs into the rim as one unbroken curve.
                ink.move(to: CGPoint(x: 12.1, y: 3))
                ink.addCurve(to: CGPoint(x: 22, y: 11.45),
                             control1: CGPoint(x: 17.95, y: 3), control2: CGPoint(x: 22, y: 6.55))
                ink.addCurve(to: CGPoint(x: 12.1, y: 20),
                             control1: CGPoint(x: 22, y: 16.45), control2: CGPoint(x: 17.95, y: 20))
                ink.addCurve(to: CGPoint(x: 8.5, y: 19.47),
                             control1: CGPoint(x: 10.75, y: 20), control2: CGPoint(x: 9.58, y: 19.82))
                ink.addCurve(to: CGPoint(x: 3.35, y: 20.94),
                             control1: CGPoint(x: 6.7, y: 20.7), control2: CGPoint(x: 4.95, y: 21.06))
                ink.addCurve(to: CGPoint(x: 4.25, y: 16.94),
                             control1: CGPoint(x: 4.19, y: 19.54), control2: CGPoint(x: 4.49, y: 18.34))
                ink.addCurve(to: CGPoint(x: 2, y: 11.45),
                             control1: CGPoint(x: 2.88, y: 15.47), control2: CGPoint(x: 2, y: 13.66))
                ink.addCurve(to: CGPoint(x: 12.1, y: 3),
                             control1: CGPoint(x: 2, y: 6.61), control2: CGPoint(x: 6.18, y: 3))
                ink.closePath()
                ink.drawPath(using: selected ? .fillStroke : .stroke)
                if selected { ink.setBlendMode(.clear) }
                for x: CGFloat in [7.8, 12, 16.2] {
                    ink.fillEllipse(in: CGRect(x: x - 1.1, y: 10.5, width: 2.2, height: 2.2))
                }
            }
        }.withRenderingMode(.alwaysTemplate)
    }
}

/// Each destination owns one navigation stack for the lifetime of the scene.
/// Never use a navigation push to switch workspaces or reload the Notes web view.
@MainActor
private final class WorkspaceTabs: UITabBarController, UITabBarControllerDelegate {
    private let notes = WorkspaceController()
    private lazy var files = UINavigationController(rootViewController: notes)
    private let journal = UINavigationController()
    private var personal: JournalView?
    private var sample: JournalView?
    private static let preferPersonal = "Journal.preferPersonalOverSample"

    override func viewDidLoad() {
        super.viewDidLoad()
        delegate = self
        for stack in [files, journal] {
            stack.setNavigationBarHidden(true, animated: false)
            stack.navigationBar.tintColor = .label
        }
        files.tabBarItem = destination("Notes", id: "journal.notes", mark: .notes)
        journal.tabBarItem = destination("Journal", id: "journal.open", mark: .journal)
        notes.openJournal = { [weak self] in
            guard let self, selectedViewController === files, prepareJournal() else { return }
            selectedViewController = journal
        }
        if #available(iOS 26, *) { tabBarMinimizeBehavior = .never }
        tabBar.tintColor = .label
        tabBar.unselectedItemTintColor = .secondaryLabel
        setViewControllers([files, journal], animated: false)
    }

    private func destination(_ title: String, id: String, mark: WorkspaceMark) -> UITabBarItem {
        let item = UITabBarItem(title: "", image: mark.image(selected: false),
                                selectedImage: mark.image(selected: true))
        item.largeContentSizeImage = mark.image(selected: false, size: 60)
        item.accessibilityIdentifier = id
        item.accessibilityLabel = title
        return item
    }

    private func prepareJournal() -> Bool {
        guard presentedViewController == nil, notes.prepareForJournal() else { return false }
        // Keep photo, audio and wallpaper work out of a Notes-only launch.
        if journal.viewControllers.isEmpty {
            #if targetEnvironment(simulator)
            if ProcessInfo.processInfo.arguments.contains("-JournalDemo") {
                let store = JournalLocal(home: URL.temporaryDirectory.appending(path: UUID().uuidString))
                journal.setViewControllers([JournalView(store: store, demo: true)], animated: false)
                return true
            }
            #endif
            if JournalLocal.sampleAvailable {
                selectSample(!UserDefaults.standard.bool(forKey: Self.preferPersonal))
            } else {
                journal.setViewControllers([JournalView(store: .personal)], animated: false)
            }
        }
        return true
    }

    // There is still only one Journal tab. A privately staged test library
    // gets its own store, drafts, history and scroll anchor. No vault reads.
    private func selectSample(_ useSample: Bool) {
        let next: JournalView
        if useSample {
            next = sample ?? JournalView(store: .sample)
            sample = next
        } else {
            next = personal ?? JournalView(store: .personal)
            personal = next
        }
        next.switchJournal = { [weak self, weak next] in
            guard let self, let next, selectedViewController === journal, journal.topViewController === next else { return }
            let change = { [weak self, weak next] in
                guard let self, let next, selectedViewController === journal, journal.topViewController === next else { return }
                UserDefaults.standard.set(useSample, forKey: Self.preferPersonal)
                selectSample(!useSample)
            }
            if next.canLeave(forNotes: false, change) { change() }
        }
        journal.setViewControllers([next], animated: false)
    }

    func tabBarController(_ tabBarController: UITabBarController, shouldSelect target: UIViewController) -> Bool {
        guard presentedViewController == nil else { return false }
        if target === selectedViewController {
            if target === files { notes.openTabs() }
            return false
        }
        if target === journal { return prepareJournal() }
        guard target === files, let timeline = journal.topViewController as? JournalView else { return false }
        return timeline.canLeave { [weak self, weak timeline] in
            guard let self, let timeline, selectedViewController === journal,
                  journal.topViewController === timeline else { return }
            selectedViewController = files
        }
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene)
        window.rootViewController = WorkspaceTabs()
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

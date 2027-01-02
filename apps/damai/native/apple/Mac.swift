#if os(macOS)
import AppKit
import WebKit
import UniformTypeIdentifiers

@MainActor
extension Browser {
    func pick(folder: Bool, _ done: @escaping ([URL]) -> Void) {
        guard let window = web.window, window.attachedSheet == nil else { done([]); return }
        let panel = NSOpenPanel()
        panel.canChooseDirectories = folder
        panel.canChooseFiles = !folder
        panel.resolvesAliases = false
        panel.allowsMultipleSelection = !folder
        panel.prompt = folder ? "Import Folder" : "Open"
        panel.beginSheetModal(for: window) { response in
            done(response == .OK ? panel.urls : [])
        }
    }

    func save(_ file: Documents.Export, _ done: @escaping @MainActor (Any?, String?) -> Void) {
        guard let window = web.window, window.attachedSheet == nil else { done(false, nil); return }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = file.url.lastPathComponent
        if file.journalBackup {
            guard let tar = UTType(filenameExtension: "tar") else {
                done(nil, TransferError.backupDestination.localizedDescription)
                return
            }
            panel.allowedContentTypes = [tar]
            panel.allowsOtherFileTypes = false
            panel.isExtensionHidden = false
        }
        panel.beginSheetModal(for: window) { response in
            guard response == .OK, let destination = panel.url else { done(false, nil); return }
            let approved: Documents.BackupVersion?
            do {
                approved = file.journalBackup ? try Documents.BackupVersion(destination) : nil
            } catch {
                done(nil, error.localizedDescription)
                return
            }
            DispatchQueue.global(qos: .userInitiated).async {
                do {
                    // Replacement happens only after the native save sheet confirms it.
                    try Documents.publish(file, to: destination, approved: approved)
                    DispatchQueue.main.async { done(true, nil) }
                } catch {
                    DispatchQueue.main.async { done(nil, error.localizedDescription) }
                }
            }
        }
    }
}

@main
@MainActor
final class MacApp: NSObject, NSApplicationDelegate {
    private let browser = Browser()
    private var commandItems: [String: NSMenuItem] = [:]
    private var window: NSWindow!
    private var titleObserver: NSKeyValueObservation?
    private var systemAppearanceObserver: NSKeyValueObservation?
    private var colorObserver: NSKeyValueObservation?

    static func main() {
        let app = NSApplication.shared
        let delegate = MacApp()
        app.setActivationPolicy(.regular)
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1240, height: 800),
            styleMask: [.titled, .resizable, .closable, .miniaturizable], backing: .buffered, defer: false
        )
        window.title = "Damai"
        window.titlebarAppearsTransparent = true
        window.toolbarStyle = .unifiedCompact
        window.minSize = NSSize(width: 440, height: 380)
        window.isReleasedWhenClosed = false
        window.contentView = browser.web
        // Keep the web page's prefers-color-scheme tied to the system even
        // when the user explicitly changes the native title bar's appearance.
        systemAppearanceObserver = NSApp.observe(\.effectiveAppearance, options: [.initial, .new]) { [weak self] _, _ in
            Task { @MainActor [weak self] in self?.browser.web.appearance = NSApp.effectiveAppearance }
        }
        titleObserver = browser.web.observe(\.title, options: [.new]) { [weak self] web, _ in
            guard let title = web.title, !title.isEmpty else { return }
            Task { @MainActor [weak self] in self?.window.title = title }
        }
        colorObserver = browser.web.observe(\.themeColor, options: [.new]) { [weak self] web, _ in
            guard let color = web.themeColor?.usingColorSpace(.sRGB) else { return }
            Task { @MainActor [weak self] in
                guard let window = self?.window else { return }
                window.backgroundColor = color
                let dark = color.brightnessComponent < 0.5
                let systemDark = NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
                window.appearance = dark == systemDark ? nil : NSAppearance(named: dark ? .darkAqua : .aqua)
            }
        }
        window.center()
        window.setFrameAutosaveName("DamaiWorkspace")
        NSApp.mainMenu = menuBar()
        browser.onBindings = { [weak self] in self?.updateShortcuts($0) }
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(browser.web)
        NSApp.activate(ignoringOtherApps: true)
        browser.onFailure = { [weak self] message in
            guard let window = self?.window else { return }
            let alert = NSAlert()
            alert.messageText = "Damai couldn’t open"
            alert.informativeText = message
            alert.beginSheetModal(for: window)
        }
        browser.start()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { window.makeKeyAndOrderFront(nil) }
        return true
    }

    private func updateShortcuts(_ bindings: [Shortcut]) {
        for (id, item) in commandItems {
            let binding = bindings.first { $0.id == id }
            var modifiers: NSEvent.ModifierFlags = .command
            if binding?.shift == true { modifiers.insert(.shift) }
            if binding?.option == true { modifiers.insert(.option) }
            item.keyEquivalent = binding?.key ?? ""
            item.keyEquivalentModifierMask = modifiers
            item.representedObject = binding?.chord
        }
    }

    @objc private func dispatchCommand(_ sender: NSMenuItem) {
        guard let id = sender.identifier?.rawValue else { return }
        if !window.isVisible { window.makeKeyAndOrderFront(nil) }
        if let event = NSApp.currentEvent, event.type == .keyDown, event.modifierFlags.contains(.command),
           let chord = sender.representedObject as? String {
            // The menu bridge replays only the chord, without key repeat.
            if event.isARepeat && (id == "view.sidebar" || id == "view.inspector") { return }
            browser.shortcut(chord)
        } else {
            // Explicit menu selections still work when their key was removed.
            browser.command(id)
        }
    }

    @objc private func zoom(_ sender: NSMenuItem) {
        let current = browser.web.pageZoom
        browser.web.pageZoom = sender.tag == 0 ? 1 : min(3, max(0.5, current + CGFloat(sender.tag) * 0.1))
    }

    private func menuBar() -> NSMenu {
        let main = NSMenu()
        typealias Command = (title: String, id: String)
        func menu(_ title: String, commands: [Command] = []) -> NSMenu {
            let item = main.addItem(withTitle: title, action: nil, keyEquivalent: "")
            let menu = NSMenu(title: title)
            item.submenu = menu
            for shortcut in commands { add(shortcut, to: menu) }
            return menu
        }
        func add(_ shortcut: Command, to menu: NSMenu) {
            let item = menu.addItem(withTitle: shortcut.title, action: #selector(dispatchCommand(_:)),
                                    keyEquivalent: "")
            item.target = self
            item.identifier = NSUserInterfaceItemIdentifier(shortcut.id)
            commandItems[shortcut.id] = item
        }

        let app = menu("Damai")
        app.addItem(withTitle: "About Damai", action: #selector(NSApp.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        add(("Settings…", "view.settings"), to: app)
        app.addItem(.separator())
        app.addItem(withTitle: "Hide Damai", action: #selector(NSApp.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "Quit Damai", action: #selector(NSApp.terminate(_:)), keyEquivalent: "q")
        _ = menu("File", commands: [
            ("New Note", "note.new"), ("Open File…", "file.open"), ("Import Folder…", "vault.import"),
            ("Export Vault…", "vault.export"), ("Save", "editor.save"), ("Close Tab", "pane.close"),
        ])
        let edit = menu("Edit")
        for (title, selector, key) in [
            ("Undo", "undo:", "z"), ("Redo", "redo:", "Z"), ("Cut", "cut:", "x"),
            ("Copy", "copy:", "c"), ("Paste", "paste:", "v"), ("Select All", "selectAll:", "a"),
        ] {
            edit.addItem(withTitle: title, action: NSSelectorFromString(selector), keyEquivalent: key)
        }
        let view = menu("View", commands: [
            ("Quick Open", "view.quickOpen"), ("Commands", "view.commands"), ("Search Vault", "view.search"),
            ("Toggle Primary Sidebar", "view.sidebar"), ("Toggle Secondary Sidebar", "view.inspector"),
            ("Split Right", "pane.right"), ("Split Down", "pane.down"), ("Close Pane", "pane.remove"),
        ])
        view.addItem(.separator())
        for (title, key, step) in [("Actual Size", "0", 0), ("Zoom In", "=", 1), ("Zoom Out", "-", -1)] {
            let item = view.addItem(withTitle: title, action: #selector(zoom(_:)), keyEquivalent: key)
            item.target = self
            item.tag = step
        }
        view.addItem(.separator())
        let fullScreen = view.addItem(withTitle: "Enter Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fullScreen.keyEquivalentModifierMask = [.control, .command]
        _ = menu("Go", commands: [("Back", "history.back"), ("Forward", "history.forward")])
        let windows = menu("Window")
        windows.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windows.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "W")
        NSApp.windowsMenu = windows
        return main
    }
}
#endif

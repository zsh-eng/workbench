#if os(iOS)
import UIKit
import ImageIO
import UniformTypeIdentifiers

@MainActor
final class NativeWorkspace: UIViewController, UIDocumentPickerDelegate {
    var openJournal: (() -> Void)?
    private let store = NativeVault()
    private var manifest: NativeVault.Manifest?
    private var notes = [String: NativeNote]()
    private var current: String?
    private var active: NativeNote? { current.flatMap { notes[$0] } }
    private var recent = [String](), past = [String](), future = [String]()
    private var offsets = [String: CGFloat]()
    private var selection = [String: NSRange]()
    private var expanded = Set<String>()
    private var index: NoteIndex?
    private var lookup = NoteLookup()
    // nil requires comparing all records. Otherwise this is the union of
    // text edits since the last published graph, including cancelled jobs.
    private var pendingEdits: [String: NativeNote]?
    private var buildingBaseline = false
    private var rows = [(LibraryList.Row, String)]()
    private var info: (DetailsPanel.Model, [NSRange], [String], [String])?
    private var section = "outline"
    private enum Drawer { case files, info }
    private var showing: Drawer?
    private let page = UIView()
    private let paper = UIView()
    private let bar = UINavigationBar()
    private let item = UINavigationItem()
    private lazy var backButton = button("chevron.left", "Back") { $0.travel(back: true) }
    private lazy var forwardButton = button("chevron.right", "Forward") { $0.travel(back: false) }
    private lazy var detailsButton = button("sidebar.right", "Note details") { $0.drawer(.info) }
    private lazy var moreButton = UIBarButtonItem(image: UIImage(systemName: "ellipsis"), menu: menu())
    private let status = UILabel()
    private lazy var files = SidebarBridge(in: view, page: page)
    private lazy var details = DetailsPanel(in: view, page: page)
    private lazy var motion = NoteMotion(in: paper) { [weak self] _, _ in self?.search() }
    private var editor: WritingSurface?
    private var timeline: NoteTimeline?
    private var pictures = [NoteTypography.Illustration]()
    private var exportURL: URL?
    private var saving: Task<Bool, Never>?
    private var delay: Task<Void, Never>?
    private var indexing: Task<Void, Never>?
    private var dirty = false
    private var busy = false
    private var pendingSelection: Task<Void, Never>?
    private var loaded = false
    private var dark: Bool { traitCollection.userInterfaceStyle == .dark }
    private var prefsKey: String { "NativeNotes.recent." + (manifest?.active ?? "") }

    override var keyCommands: [UIKeyCommand]? {
        guard loaded, timeline == nil, !busy, presentedViewController == nil else { return [] }
        let bindings: [(String, String, Bool)] = [
            ("Files", "b", false), ("Note details", "b", true), ("New note", "n", false),
            ("Quick Open", "p", false), ("Search", "f", true), ("Import files", "o", false),
            ("Import folder", "o", true), ("Export", "e", true), ("Settings", ",", false)
        ]
        return bindings.map { title, key, shift in
            let command = UIKeyCommand(title: title, action: #selector(shortcut), input: key,
                                       modifierFlags: shift ? [.command, .shift] : .command)
            command.wantsPriorityOverSystemBehavior = key == "b"
            return command
        }
    }

    @objc private func shortcut(_ command: UIKeyCommand) {
        guard !busy, timeline == nil, presentedViewController == nil else { return }
        let shift = command.modifierFlags.contains(.shift)
        switch command.input {
        case "b":
            let side: Drawer = shift ? .info : .files
            if !shift || current != nil { drawer(showing == side ? nil : side) }
        case "p", "f": search()
        case "n": rename(nil)
        case "o": pick(folder: shift)
        case "e": if let active { export(active) }
        case ",": settings()
        default: break
        }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        overrideUserInterfaceStyle = NoteTools.theme
        view.backgroundColor = .systemBackground
        page.backgroundColor = .systemBackground
        view.tintColor = .label
        view.addSubview(page)
        page.addSubview(paper)
        page.addSubview(bar)
        let style = UINavigationBarAppearance()
        style.configureWithTransparentBackground()
        style.titleTextAttributes = [.font: UIFont.systemFont(ofSize: 15, weight: .medium), .foregroundColor: UIColor.secondaryLabel]
        bar.standardAppearance = style
        bar.scrollEdgeAppearance = style
        bar.compactAppearance = style
        bar.setItems([item], animated: false)
        status.textColor = .secondaryLabel
        status.textAlignment = .center
        status.numberOfLines = 0
        status.font = .preferredFont(forTextStyle: .body)
        paper.addSubview(status)
        paper.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            paper.leadingAnchor.constraint(equalTo: page.safeAreaLayoutGuide.leadingAnchor),
            paper.trailingAnchor.constraint(equalTo: page.safeAreaLayoutGuide.trailingAnchor),
            paper.topAnchor.constraint(equalTo: bar.bottomAnchor, constant: 6),
            paper.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor)
        ])
        files.onAction = { [weak self] in self?.libraryAction($0, $1) }
        details.onAction = { [weak self] in self?.inspect($0, $1) }
        motion.sidebar = files
        motion.details = details
        motion.context = { [weak self] in
            guard let self, loaded, !busy, timeline == nil, presentedViewController == nil else { return nil }
            return (current ?? "empty", editor?.textView, dark)
        }
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (host: NativeWorkspace, _: UITraitCollection) in host.displayDrawers() }
        NotificationCenter.default.addObserver(self, selector: #selector(background),
                                               name: UIApplication.willResignActiveNotification, object: nil)
        boot()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        if page.bounds.size != view.bounds.size {
            page.bounds = view.bounds
            page.center = CGPoint(x: view.bounds.midX, y: view.bounds.midY)
        }
        bar.frame = CGRect(x: 0, y: view.safeAreaInsets.top, width: view.bounds.width, height: 48)
        status.frame = paper.bounds.insetBy(dx: 32, dy: 12)
        editor?.frame = paper.bounds
        files.layout()
        details.layout()
    }

    private func boot() {
        let journal = button("journal", "Journal") { $0.openJournal?() }
        item.rightBarButtonItems = [journal]
        status.text = nil
        let loading = Task { [weak self] in
            do { try await Task.sleep(for: .milliseconds(400)) } catch { return }
            guard !Task.isCancelled, self?.loaded == false else { return }
            self?.status.text = "Opening notes…"
        }
        Task {
            defer { loading.cancel() }
            do {
                // Paint a warm text page before scanning the rest of the vault.
                // Images require resolution against the complete path index.
                let opening = await store.openingPage { id in
                    UserDefaults.standard.stringArray(forKey: "NativeNotes.recent." + id)?.first
                }
                if let opening {
                    status.isHidden = true
                    mount(opening.note)
                    editor?.isUserInteractionEnabled = false
                }
                let library = try await store.start { try await LegacyNotes.extract(to: $0) }
                try await load(library, opening: opening)
                status.text = current == nil ? "Open Files to create or import a note." : nil
            } catch {
                editor?.removeFromSuperview()
                editor = nil
                status.isHidden = false
                status.text = "Couldn’t open Notes\n\(error.localizedDescription)"
                item.rightBarButtonItems = [journal, button("arrow.clockwise", "Retry") { $0.boot() }]
            }
        }
    }

    private func load(_ library: NativeVault.Library, opening: (profile: String, note: NativeNote)? = nil) async throws {
        indexing?.cancel()
        lookup = NoteLookup()
        pendingEdits = nil
        notes = Dictionary(uniqueKeysWithValues: library.notes.map { ($0.id, $0) })
        manifest = library.manifest
        past.removeAll()
        future.removeAll()
        offsets.removeAll()
        selection.removeAll()
        expanded.removeAll()
        recent = (UserDefaults.standard.stringArray(forKey: prefsKey) ?? []).filter { notes[$0]?.deleted == false }
        let first = recent.first ?? library.notes.filter { !$0.deleted && $0.asset == nil }.max { $0.updatedAt < $1.updatedAt }?.id
        let entries = library.notes
        // The first page and its images only need paths. Build the graph
        // and the text search index after the editor is interactive.
        index = await Task.detached { NoteIndex.navigation(entries: entries) }.value
        if let opening, opening.profile == manifest?.active, first == opening.note.id,
           let note = notes[opening.note.id], note.text.utf8.elementsEqual(opening.note.text.utf8),
           let editor {
            current = note.id
            rememberOpen(note)
            editor.isUserInteractionEnabled = true
            refresh()
        } else {
            try await show(first, remember: false)
        }
        loaded = true
        displayDrawers()
        rebuild(fromDisk: true)
    }

    private func rebuild(edited: NativeNote? = nil, fromDisk: Bool = false) {
        if let edited {
            pendingEdits?[edited.id] = edited
            lookup.warm(changed: [edited])
            // A continuous typing session must not starve the first parse.
            if buildingBaseline { return }
        } else {
            pendingEdits = fromDisk ? [:] : nil
            lookup.warm(entries: notes)
        }
        indexing?.cancel()
        buildingBaseline = fromDisk
        let entries = notes
        let previous = index
        let changes = pendingEdits.map { Array($0.values) }
        let store = store
        indexing = Task { [weak self] in
            var next: NoteIndex
            if fromDisk {
                let catalog = NoteCatalog(directory: await store.profile)
                next = await catalog.build(entries: Array(entries.values))
                // Catch up edits against this baseline before publishing it.
                while !Task.isCancelled, let workspace = self, let delta = workspace.pendingEdits, !delta.isEmpty {
                    workspace.pendingEdits = [:]
                    next = await NoteIndex.build(snapshot: workspace.notes, previous: next, changed: Array(delta.values))
                }
            } else {
                next = await NoteIndex.build(snapshot: entries, previous: previous, changed: changes)
            }
            guard !Task.isCancelled, let self else { return }
            index = next
            pendingEdits = [:]
            indexing = nil
            buildingBaseline = false
            if !fromDisk && changes != nil {
                // A text checkpoint leaves the file tree and toolbar intact.
                info = active.flatMap { next.details($0) }
                details.display(file: current ?? "empty", model: info?.0, detail: section, open: showing == .info,
                                blocked: current == nil, dark: dark)
            } else { refresh() }
        }
    }

    private func button(_ icon: String, _ label: String, _ action: @escaping (NativeWorkspace) -> Void) -> UIBarButtonItem {
        let image = icon == "journal" ? journalSymbol() : UIImage(systemName: icon, withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .regular))
        let button = UIBarButtonItem(image: image, primaryAction: UIAction { [weak self] _ in
            if let self, !busy { action(self) }
        })
        button.accessibilityLabel = label
        button.accessibilityIdentifier = "notes." + icon
        return button
    }

    private func refresh() {
        rows = index?.rows(expanded: expanded) ?? []
        info = active.flatMap { index?.details($0) }
        // Keep the system glass and button hit targets mounted as the
        // note changes, including the follow-up refresh from indexing.
        if item.rightBarButtonItems?.first !== detailsButton {
            moreButton.accessibilityLabel = "More"
            item.leftBarButtonItems = [button("sidebar.left", "Files") { $0.drawer(.files) }, backButton, forwardButton]
            item.rightBarButtonItems = [detailsButton, moreButton, button("journal", "Journal") { $0.openJournal?() }]
            item.backButtonDisplayMode = .minimal
        }
        backButton.isEnabled = !past.isEmpty
        forwardButton.isEnabled = !future.isEmpty
        detailsButton.isEnabled = current != nil
        moreButton.menu = menu()
        item.title = active?.title ?? "Notes"
        displayDrawers()
    }

    private func drawer(_ value: Drawer?) {
        // A tap on the dimmed page or a swipe can withdraw a selection
        // while its image dimensions are still being read.
        if let pendingSelection {
            pendingSelection.cancel()
            self.pendingSelection = nil
            busy = false
            editor?.isUserInteractionEnabled = true
        }
        if value != nil {
            timeline?.dismiss()
            editor?.textView.resignFirstResponder()
        }
        showing = value
        displayDrawers()
    }

    private func displayDrawers() {
        let title = manifest?.profiles.first { $0.id == manifest?.active }?.name ?? "Notes"
        let file = current ?? "empty"
        files.display(file: file, title: title, rows: rows.map(\.0), selected: rows.firstIndex { $0.0.expanded == nil && $0.1 == current },
                      open: showing == .files, blocked: !loaded, dark: dark)
        details.display(file: file, model: info?.0, detail: section, open: showing == .info,
                        blocked: current == nil, dark: dark)
    }

    private func libraryAction(_ op: String, _ row: Int?) {
        switch op {
        case "open": drawer(.files)
        case "close": drawer(nil)
        case "select", "actions":
            guard let row, rows.indices.contains(row) else { return }
            let (model, value) = rows[row]
            if model.expanded != nil {
                if !expanded.insert(value).inserted { expanded.remove(value) }
                rows = index?.rows(expanded: expanded) ?? []
                displayDrawers()
            } else if op == "actions", let note = notes[value] {
                choose(note)
            } else if !busy || pendingSelection != nil {
                files.select(row)
                open(value)
            }
        case "note.new": rename(nil)
        case "vault.import": pick(folder: true)
        case "view.quickOpen": search()
        case "vault": vaults()
        default: break
        }
    }

    private func inspect(_ op: String, _ row: Int?) {
        switch op {
        case "open": drawer(.info)
        case "close": drawer(nil)
        case "outline", "links", "properties": section = op
        case "history": history()
        default:
            guard let row, let info, let active else { return }
            if op == "heading", info.1.indices.contains(row) {
                drawer(nil)
                reveal(info.1[row])
            } else if op == "backlink", info.2.indices.contains(row) { open(info.2[row]) }
            else if op == "outgoing", info.3.indices.contains(row) {
                if let id = index?.outgoingID(row, from: active) { open(id) }
                else { follow(info.3[row], syntax: "wiki") }
            }
        }
    }

    private func checkpoint() async -> Bool {
        delay?.cancel()
        delay = nil
        if let saving { return await saving.value }
        guard dirty else { return true }
        let task = Task { [self] in
            defer { saving = nil }
            while dirty, let active, let editor {
                dirty = false
                let text = editor.textView.textStorage.string
                if active.text.utf8.elementsEqual(text.utf8) { continue }
                do {
                    notes[active.id] = try await store.update(active, text: text)
                    rebuild(edited: notes[active.id])
                } catch {
                    dirty = true
                    report(error)
                    return false
                }
            }
            return true
        }
        saving = task
        return await task.value
    }

    private func changed() {
        dirty = true
        // One bounded interval, even for continuous typing. Never publish
        // unconfirmed marked text as a version.
        guard delay == nil else { return }
        delay = Task { [weak self] in
            do { try await Task.sleep(for: .milliseconds(300)) } catch { return }
            guard let self else { return }
            delay = nil
            guard editor?.textView.markedTextRange == nil else { changed(); return }
            _ = await checkpoint()
        }
    }

    @objc private func background() {
        editor?.finishComposition()
        guard dirty || saving != nil else { return }
        let token = UIApplication.shared.beginBackgroundTask(withName: "Save note")
        Task {
            _ = await checkpoint()
            if token != .invalid { UIApplication.shared.endBackgroundTask(token) }
        }
    }

    func prepareForJournal() async -> Bool {
        guard !busy, timeline == nil else { return false }
        busy = true
        defer { busy = false }
        view.endEditing(true)
        editor?.finishComposition()
        return await checkpoint()
    }

    // Seal the old editor before changing profiles, history or selection.
    // A failed write leaves the old text and undo stack on screen.
    private func performSaved(selecting: Bool = false, _ work: @escaping () async throws -> Void) {
        guard !busy || (selecting && pendingSelection != nil) else { return }
        // Only a pending read may be superseded. Save, import, and vault
        // operations still run to completion before navigation can start.
        pendingSelection?.cancel()
        busy = true
        view.endEditing(true)
        editor?.finishComposition()
        editor?.isUserInteractionEnabled = false
        let task = Task {
            defer {
                if !Task.isCancelled {
                    pendingSelection = nil
                    busy = false
                    editor?.isUserInteractionEnabled = true
                    if selecting && showing != nil { displayDrawers() }
                }
            }
            guard !Task.isCancelled, await checkpoint(), !Task.isCancelled else { return }
            do { try await work() } catch { if !Task.isCancelled { report(error) } }
        }
        if selecting { pendingSelection = task }
    }

    private func travel(back: Bool) {
        guard let target = back ? past.last : future.last else { return }
        performSaved { [self] in
            let previous = current
            try await show(target, remember: false)
            if back { _ = past.popLast(); if let previous { future.append(previous) } }
            else { _ = future.popLast(); if let previous { past.append(previous) } }
            refresh()
        }
    }

    private func open(_ id: String, range: NSRange? = nil) {
        guard !busy || pendingSelection != nil else { return }
        if id == current {
            drawer(nil)
            if let range { reveal(range) }
            return
        }
        performSaved(selecting: true) { [self] in try await show(id, range: range, closeDrawer: true) }
    }

    private func show(_ id: String?, remember: Bool = true, range: NSRange? = nil, closeDrawer: Bool = false) async throws {
        let next = id.flatMap { notes[$0] }
        if id != nil && next?.deleted != false { return }
        if let next, let asset = next.asset {
            let data = try await store.bytes(asset)
            try Task.checkCancellation()
            if closeDrawer {
                showing = nil
                displayDrawers()
            }
            NoteMedia.present(from: self, name: next.title, data: data)
            return
        }
        // Keep the current editor, file identity and drawer intact until
        // we can swap the entire page in one main-thread turn.
        var artwork = [NoteTypography.Illustration]()
        if let next { artwork = await illustrations(next) }
        try Task.checkCancellation()
        if closeDrawer { showing = nil }
        if let current, let editor {
            offsets[current] = editor.textView.contentOffset.y
            selection[current] = editor.textView.selectedRange
            if remember && id != current && notes[current]?.deleted == false {
                past.append(current)
                future.removeAll()
            }
        }
        current = id
        editor?.removeFromSuperview()
        editor = nil
        pictures = artwork
        status.isHidden = next != nil
        status.text = next == nil ? "Open Files to create or import a note." : nil
        if let note = next {
            rememberOpen(note)
            mount(note)
            if let range { reveal(range) }
        }
        refresh()
    }

    private func rememberOpen(_ note: NativeNote) {
        recent.removeAll { $0 == note.id }
        recent.insert(note.id, at: 0)
        recent = Array(recent.prefix(60))
        UserDefaults.standard.set(recent, forKey: prefsKey)
        var path = ""
        for folder in note.folder.split(separator: "/") {
            path = path.isEmpty ? String(folder) : path + "/" + folder
            expanded.insert(path)
        }
    }

    private func mount(_ note: NativeNote) {
        let writing = WritingSurface(text: note.text, selection: selection[note.id] ?? NSRange(), font: "sans",
                                     size: NoteTools.fontSize, lineHeight: NoteTools.lineHeight,
                                     live: NoteTools.live, illustrations: pictures)
        editor = writing
        writing.textView.isFindInteractionEnabled = true
        writing.textView.accessibilityIdentifier = "notes.text"
        writing.frame = paper.bounds
        writing.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        paper.addSubview(writing)
        writing.layoutIfNeeded()
        writing.textView.contentOffset.y = offsets[note.id] ?? 0
        writing.onEdit = { [weak self] in self?.changed() }
        writing.onLink = { [weak self] target, syntax, _ in self?.follow(target, syntax: syntax) }
        writing.onImage = { [weak self] image, original in
            guard let self else { return }
            guard let asset = original.asset else {
                NoteMedia.present(from: self, name: "Image", image: image)
                return
            }
            let owner = current
            Task {
                let bytes = try? await self.store.bytes(asset)
                guard self.current == owner, self.view.window != nil, self.timeline == nil else { return }
                NoteMedia.present(from: self, name: original.title, image: image, original: bytes)
            }
        }
    }

    private func illustrations(_ note: NativeNote) async -> [NoteTypography.Illustration] {
        guard note.text.contains("!["), let index else { return [] }
        var pictures = [NoteTypography.Illustration]()
        let snapshot = notes
        let requests = await Task.detached(priority: .userInitiated) {
            let source = note.text as NSString
            let regex = try! NSRegularExpression(pattern: #"^!\[\[([^\]|\n]+)(?:\|[^\]\n]*)?\]\]|^!\[[^\]\n]*\]\(([^)\n]+)\)"#,
                                                 options: .anchorsMatchLines)
            var requests = [(Int, String, NativeNote)]()
            regex.enumerateMatches(in: note.text, range: NSRange(location: 0, length: source.length)) { match, _, stop in
                guard let match else { return }
                let wiki = match.range(at: 1).location != NSNotFound
                let target = source.substring(with: match.range(at: wiki ? 1 : 2))
                guard let id = index.resolve(target, from: note, syntax: wiki ? "wiki" : "markdown"),
                      let file = snapshot[id], let asset = file.asset, asset.type.hasPrefix("image/") else { return }
                requests.append((match.range.location, source.substring(with: match.range), file))
                if requests.count == 40 { stop.pointee = true }
            }
            return requests
        }.value
        var byID = [String: NoteArtwork]()
        for (start, source, file) in requests {
            guard !Task.isCancelled else { return [] }
            if byID[file.id] == nil { byID[file.id] = await NoteArtwork.prepare(file, store: store) }
            guard let art = byID[file.id] else { continue }
            pictures.append(.init(start: start, source: source, size: art.size, image: art))
        }
        return pictures
    }

    private func reveal(_ range: NSRange) {
        guard let text = editor?.textView, NSMaxRange(range) <= text.textStorage.length else { return }
        editor?.revealDiagramSource(range)
        text.scrollRangeToVisible(range)
        guard range.length > 0, let from = text.position(from: text.beginningOfDocument, offset: range.location),
              let to = text.position(from: from, offset: range.length), let target = text.textRange(from: from, to: to) else { return }
        let frames = editor?.tableHighlight(range).map { [$0] } ?? text.selectionRects(for: target).map(\.rect)
        for frame in frames where frame.width > 0 {
            let highlight = UIView(frame: frame)
            highlight.isUserInteractionEnabled = false
            highlight.backgroundColor = text.tintColor.withAlphaComponent(0.16)
            highlight.layer.cornerRadius = 3
            text.addSubview(highlight)
            UIView.animate(withDuration: UIAccessibility.isReduceMotionEnabled ? 0 : 0.26, delay: 0.7,
                           animations: { highlight.alpha = 0 }, completion: { _ in highlight.removeFromSuperview() })
        }
    }

    private func follow(_ target: String, syntax: String) {
        if let url = Browser.webURL(target) { drawer(nil); present(Browser.preview(url), animated: true) }
        else if let active, let id = index?.resolve(target, from: active, syntax: syntax) { open(id) }
        else if let indexing {
            // An alias may still be resolving on the first open.
            let owner = current
            let vault = manifest?.active
            Task { [weak self] in
                await indexing.value
                guard let self, current == owner, manifest?.active == vault, !busy,
                      timeline == nil, presentedViewController == nil else { return }
                follow(target, syntax: syntax)
            }
        } else { report(NativeVault.Problem("Couldn’t find that link in this vault.")) }
    }

    private func history() {
        performSaved { [self] in
            guard let active, timeline == nil else { return }
            let panel = NoteTimeline(note: active, illustrations: pictures, sample: manifest?.active == "sample",
                                     initialY: editor?.textView.contentOffset.y ?? 0) { [weak self] in
                self?.timeline?.removeFromSuperview()
                self?.timeline = nil
                self?.paper.accessibilityElementsHidden = false
                self?.bar.accessibilityElementsHidden = false
            }
            panel.frame = page.bounds
            panel.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            paper.accessibilityElementsHidden = true
            bar.accessibilityElementsHidden = true
            timeline = panel
            // Ride the moving page in from Details. Covering the root
            // instead would make the drawer vanish on the first frame.
            page.addSubview(panel)
            drawer(nil)
        }
    }

    private func action(_ title: String, _ icon: String, _ run: @escaping (NativeWorkspace) -> Void) -> UIAction {
        UIAction(title: title, image: UIImage(systemName: icon)) { [weak self] _ in
            if let self, !busy { run(self) }
        }
    }

    private func menu() -> UIMenu {
        var actions = [action("New note", "square.and.pencil") { $0.rename(nil) },
                       action("Quick Open", "magnifyingglass") { $0.search() }]
        if active != nil {
            actions += [action("Find in note", "text.magnifyingglass") {
                $0.editor?.textView.findInteraction?.presentFindNavigator(showingReplace: false)
            }, action("Version history", "clock.arrow.circlepath") { $0.history() },
            action("Rename", "pencil") { $0.rename($0.active) },
            action("Export", "square.and.arrow.up") { if let note = $0.active { $0.export(note) } }]
        }
        if let manifest, manifest.active != "sample" {
            actions.append(action("Sync Notes…", "arrow.triangle.2.circlepath") { $0.syncNotes() })
        }
        return UIMenu(children: [UIMenu(options: .displayInline, children: actions),
            UIMenu(title: "Import", image: UIImage(systemName: "square.and.arrow.down"), children: [
                action("Files", "doc") { $0.pick(folder: false) }, action("Folder", "folder") { $0.pick(folder: true) }
            ]), action("Trash", "trash") { $0.trash() },
            action("Settings", "gearshape") { $0.settings() }])
    }

    private func syncNotes() {
        drawer(nil)
        performSaved { [self] in
            guard let manifest, let profile = manifest.profiles.first(where: { $0.id == manifest.active }),
                  profile.id != "sample" else { return }
            let panel = NoteSyncPanel(store: store, profile: profile) { [weak self] in
                guard let self else { return }
                // Reconcile partial transfers too. The modal sheet excludes
                // edits until this callback finishes, even on cancellation.
                let library = await self.store.library
                guard library.manifest.active == profile.id else { throw NoteSyncError.identity }
                self.indexing?.cancel()
                let before = self.active
                self.notes = Dictionary(uniqueKeysWithValues: library.notes.map { ($0.id, $0) })
                let usable: (String) -> Bool = { [self] in self.notes[$0]?.deleted == false && self.notes[$0]?.asset == nil }
                self.past = self.past.filter(usable)
                self.future = self.future.filter(usable)
                self.recent = self.recent.filter(usable)
                self.index = await Task.detached { NoteIndex.navigation(entries: library.notes) }.value
                let target = self.current.flatMap { usable($0) ? $0 : nil } ?? self.recent.first ??
                    library.notes.first(where: { usable($0.id) })?.id
                if let before, before.id == target, let after = self.active,
                   before.text.utf8.elementsEqual(after.text.utf8), !after.text.contains("![") {
                    // Keep undo history and the exact viewport on an unchanged note.
                    self.refresh()
                } else {
                    try await self.show(target, remember: false)
                }
                self.rebuild(fromDisk: true)
            }
            self.present(UINavigationController(rootViewController: panel), animated: true)
        }
    }

    private func search() {
        drawer(nil)
        performSaved { [self] in
            let searched = notes
            let profile = manifest?.active
            present(NoteTools.search(entries: searched, recent: recent, lookup: lookup) { [weak self] id, range in
                guard let self, manifest?.active == profile, let note = notes[id], !note.deleted,
                      let old = searched[id], old.path.utf8.elementsEqual(note.path.utf8),
                      range == nil || old.text.utf8.elementsEqual(note.text.utf8) else { return }
                self.open(id, range: range)
            }, animated: true)
        }
    }

    private func settings() {
        performSaved { [self] in
            present(NoteTools.settings { [weak self] in
                guard let self else { return }
                overrideUserInterfaceStyle = NoteTools.theme
                presentedViewController?.overrideUserInterfaceStyle = NoteTools.theme
                guard let note = active, let editor else { return }
                offsets[note.id] = editor.textView.contentOffset.y
                selection[note.id] = editor.textView.selectedRange
                editor.removeFromSuperview()
                mount(note)
            }, animated: true)
        }
    }

    private func report(_ error: Error) {
        let alert = UIAlertController(title: "Notes", message: error.localizedDescription, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        (presentedViewController ?? self).present(alert, animated: true)
    }

    private func sheet(_ title: String) -> UIAlertController {
        let alert = UIAlertController(title: title, message: nil, preferredStyle: .actionSheet)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        alert.popoverPresentationController?.sourceView = bar
        alert.popoverPresentationController?.sourceRect = bar.bounds
        return alert
    }

    private func vaults() {
        let alert = sheet("Vaults on this device")
        for profile in manifest?.profiles ?? [] {
            let entry = UIAlertAction(title: profile.name, style: .default) { [weak self] _ in
                guard let self else { return }
                drawer(nil)
                performSaved { [self] in
                    let fresh = try await self.store.select(profile.id)
                    self.current = nil
                    try await self.load(fresh)
                }
            }
            entry.isEnabled = profile.id != manifest?.active
            alert.addAction(entry)
        }
        alert.addAction(UIAlertAction(title: "New vault", style: .default) { [weak self] _ in self?.newVault() })
        alert.addAction(UIAlertAction(title: "Settings", style: .default) { [weak self] _ in self?.settings() })
        present(alert, animated: true)
    }

    private func newVault(importFolder: Bool? = nil) {
        let alert = UIAlertController(title: "New vault", message: "Saved on this device", preferredStyle: .alert)
        alert.addTextField { $0.placeholder = "Name" }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        alert.addAction(UIAlertAction(title: "Create", style: .default) { [weak self, weak alert] _ in
            guard let self, let name = alert?.textFields?.first?.text else { return }
            drawer(nil)
            performSaved { [self] in
                let fresh = try await self.store.newVault(name)
                self.current = nil
                try await self.load(fresh)
                if let importFolder { self.pick(folder: importFolder) }
                else { self.drawer(.files) }
            }
        })
        present(alert, animated: true)
    }

    private func choose(_ note: NativeNote) {
        let alert = sheet(note.title)
        alert.addAction(UIAlertAction(title: "Rename", style: .default) { [weak self] _ in self?.rename(note) })
        alert.addAction(UIAlertAction(title: "Export", style: .default) { [weak self] _ in self?.export(note) })
        alert.addAction(UIAlertAction(title: "Move to Trash", style: .destructive) { [weak self] _ in self?.toggleTrash(note) })
        present(alert, animated: true)
    }

    private func trash() {
        let removed = notes.values.filter(\.deleted).sorted { $0.updatedAt > $1.updatedAt }
        let alert = sheet(removed.isEmpty ? "Trash is empty" : "Restore from Trash")
        for note in removed {
            alert.addAction(UIAlertAction(title: note.path, style: .default) { [weak self] _ in self?.toggleTrash(note) })
        }
        present(alert, animated: true)
    }

    private func toggleTrash(_ note: NativeNote) {
        drawer(nil)
        performSaved { [self] in
            guard let latest = notes[note.id] else { return }
            let changed = try await store.update(latest, deleted: !latest.deleted)
            notes[note.id] = changed
            if changed.deleted {
                recent.removeAll { $0 == note.id }
                past.removeAll { $0 == note.id }
                future.removeAll { $0 == note.id }
                if note.id == current { try await show(recent.first, remember: false) }
            }
            rebuild()
        }
    }

    private func rename(_ note: NativeNote?) {
        let alert = UIAlertController(title: note == nil ? "New note" : "Rename", message: note == nil ? nil : "Links to the old path won’t be updated.", preferredStyle: .alert)
        alert.addTextField { field in
            field.text = note?.path
            field.placeholder = "Name or folder/name"
            field.returnKeyType = .done
            field.clearButtonMode = .whileEditing
        }
        let ok = UIAlertAction(title: note == nil ? "Create" : "Save", style: .default) { [weak self, weak alert] _ in
            guard let self, let path = alert?.textFields?.first?.text?.trimmingCharacters(in: .whitespacesAndNewlines),
                  !path.isEmpty else { return }
            drawer(nil)
            performSaved { [self] in
                let result: NativeNote
                if let note, let latest = self.notes[note.id] { result = try await self.store.update(latest, path: path) }
                else { result = try await self.store.create(path: path) }
                self.notes[result.id] = result
                self.rebuild()
                if note == nil {
                    try await self.show(result.id)
                    self.editor?.isUserInteractionEnabled = true
                    self.editor?.textView.becomeFirstResponder()
                }
            }
        }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        alert.addAction(ok)
        alert.preferredAction = ok
        present(alert, animated: true)
    }

    private func pick(folder: Bool) {
        drawer(nil)
        if manifest?.active == "sample" {
            let alert = UIAlertController(title: "Import into a new vault?",
                                          message: "Keep your own files separate from Fieldwork.", preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
            alert.addAction(UIAlertAction(title: "Create vault", style: .default) { [weak self] _ in
                self?.newVault(importFolder: folder)
            })
            present(alert, animated: true)
            return
        }
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: folder ? [.folder] : [.data], asCopy: false)
        picker.allowsMultipleSelection = !folder
        picker.delegate = self
        present(picker, animated: true)
    }

    private func export(_ note: NativeNote) {
        performSaved { [self] in
            guard let latest = notes[note.id] else { return }
            let url = try await store.export(latest)
            exportURL = url
            let picker = UIDocumentPickerViewController(forExporting: [url], asCopy: true)
            picker.delegate = self
            present(picker, animated: true)
        }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        documentPicker(controller, didPickDocumentsAt: [])
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        if let exportURL {
            try? FileManager.default.removeItem(at: exportURL.deletingLastPathComponent())
            self.exportURL = nil
            return
        }
        guard !urls.isEmpty else { return }
        performSaved { [self] in
            let previous = Set(notes.keys)
            let (library, skipped) = try await store.ingest(urls)
            notes = Dictionary(uniqueKeysWithValues: library.notes.map { ($0.id, $0) })
            indexing?.cancel()
            index = await Task.detached { NoteIndex.navigation(entries: library.notes) }.value
            rebuild(fromDisk: true)
            if let first = library.notes.filter({ !previous.contains($0.id) && $0.asset == nil }).min(by: { $0.path < $1.path }) {
                try await show(first.id)
            } else { refresh() }
            if skipped > 0 { report(NativeVault.Problem("Skipped \(skipped) existing or unsupported files.")) }
        }
    }
}
#endif

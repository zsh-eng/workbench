#if os(iOS)
import UIKit
import ImageIO
import UniformTypeIdentifiers

@MainActor
final class NativeWorkspace: UIViewController, UIDocumentPickerDelegate, UITextFieldDelegate {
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
    private final class TitleButton: UIButton {
        override var intrinsicContentSize: CGSize {
            let size = super.intrinsicContentSize
            return CGSize(width: max(44, size.width), height: 44)
        }
    }
    private var compactBar = false
    private let noteTitle = TitleButton(type: .custom)
    private let titleInput = UITextField()
    private let titleHint = UILabel()
    private let finishTitle = UIButton(type: .custom)
    private var renaming: NativeNote?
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
        if renaming != nil {
            guard titleInput.markedTextRange == nil else { return [] }
            let cancel = UIKeyCommand(input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(cancelRename))
            cancel.wantsPriorityOverSystemBehavior = true
            return [cancel]
        }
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
        guard !busy, renaming == nil, timeline == nil, presentedViewController == nil else { return }
        let shift = command.modifierFlags.contains(.shift)
        switch command.input {
        case "b":
            let side: Drawer = shift ? .info : .files
            if !shift || current != nil { drawer(showing == side ? nil : side) }
        case "p", "f": search()
        case "n": newNote()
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
        configureTitle()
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
        files.list.vaultCommands = { [weak self] in self?.vaultCommands() ?? [] }
        files.list.rowCommands = { [weak self] row in self?.rowCommands(row) }
        files.onAction = { [weak self] in self?.libraryAction($0, $1) }
        details.onAction = { [weak self] in self?.inspect($0, $1) }
        motion.sidebar = files
        motion.details = details
        motion.context = { [weak self] in
            guard let self, loaded, !busy, renaming == nil, timeline == nil, presentedViewController == nil else { return nil }
            return (current ?? "empty", editor?.textView, dark)
        }
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (host: NativeWorkspace, _: UITraitCollection) in host.displayDrawers() }
        NotificationCenter.default.addObserver(self, selector: #selector(background),
                                               name: UIApplication.willResignActiveNotification, object: nil)
        boot()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        navigationController?.setNavigationBarHidden(true, animated: animated)
        navigationController?.interactivePopGestureRecognizer?.delegate = nil
        if #available(iOS 26, *) { navigationController?.interactiveContentPopGestureRecognizer?.delegate = nil }
    }

    private func push(_ screen: UIViewController) {
        drawer(nil)
        guard let nav = navigationController else { return }
        navigationItem.backButtonDisplayMode = .minimal
        screen.overrideUserInterfaceStyle = NoteTools.theme
        nav.setNavigationBarHidden(false, animated: JournalChrome.moving)
        nav.pushViewController(screen, animated: JournalChrome.moving)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        if page.bounds.size != view.bounds.size {
            page.bounds = view.bounds
            page.center = CGPoint(x: view.bounds.midX, y: view.bounds.midY)
        }
        bar.frame = CGRect(x: 0, y: view.safeAreaInsets.top, width: view.bounds.width, height: 48)
        let compact = bar.bounds.width < 500
        if compactBar != compact {
            compactBar = compact
            if loaded { refresh() }
        }
        finishTitle.frame = paper.frame
        titleHint.frame = CGRect(x: paper.frame.minX, y: paper.frame.minY, width: paper.bounds.width,
                                 height: max(36, ceil(titleHint.font.lineHeight * 2) + 8))
        status.frame = paper.bounds.insetBy(dx: 32, dy: 12)
        editor?.frame = paper.bounds
        notice.layout(in: view.bounds, above: view.keyboardLayoutGuide.layoutFrame)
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
        guard renaming == nil else { return }
        // Keep the system glass and button hit targets mounted as the
        // note changes, including the follow-up refresh from indexing.
        if item.rightBarButtonItems?.first !== detailsButton || item.leftBarButtonItems?.count != (compactBar ? 2 : 3) {
            moreButton.accessibilityLabel = "More"
            let library = button("sidebar.left", "Files") { $0.drawer(.files) }
            let journal = button("journal", "Journal") { $0.openJournal?() }
            // Keep space for a tappable title on narrow phones. History
            // stays available in More when six controls would crowd it out.
            item.leftBarButtonItems = compactBar ? [library, journal] : [library, backButton, forwardButton]
            item.rightBarButtonItems = compactBar ? [detailsButton, moreButton] : [detailsButton, moreButton, journal]
            item.backButtonDisplayMode = .minimal
        }
        backButton.isEnabled = !past.isEmpty
        forwardButton.isEnabled = !future.isEmpty
        detailsButton.isEnabled = current != nil
        moreButton.menu = menu()
        item.title = active == nil ? "Notes" : nil
        noteTitle.setTitle(active?.title, for: .normal)
        noteTitle.frame.size = noteTitle.intrinsicContentSize
        noteTitle.accessibilityLabel = active?.title
        item.titleView = active == nil ? nil : noteTitle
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
        case "select":
            guard let row, rows.indices.contains(row) else { return }
            let (model, value) = rows[row]
            if model.expanded != nil {
                if !expanded.insert(value).inserted { expanded.remove(value) }
                rows = index?.rows(expanded: expanded) ?? []
                displayDrawers()
            } else if !busy || pendingSelection != nil {
                files.select(row)
                open(value)
            }
        case "note.new": newNote()
        case "vault.import": pick(folder: true)
        case "view.quickOpen": search()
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
                    showNativeIssue(error.localizedDescription) { [weak self] in
                        Task { _ = await self?.checkpoint() }
                    }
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
        guard !busy, renaming == nil, timeline == nil else { return false }
        busy = true
        defer { busy = false }
        view.endEditing(true)
        editor?.finishComposition()
        return await checkpoint()
    }

    // Seal the old editor before changing profiles, history or selection.
    // A failed write leaves the old text and undo stack on screen.
    private func performSaved(selecting: Bool = false, _ work: @escaping () async throws -> Void) {
        guard renaming == nil, !busy || (selecting && pendingSelection != nil) else { return }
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
            panel.restore = { [weak self, weak panel] text in
                guard let self, timeline === panel, current == active.id, !dirty else { return }
                performSaved { [self] in
                    let restored = try await self.store.update(active, text: text)
                    self.notes[active.id] = restored
                    self.rebuild(edited: restored)
                    panel?.dismiss()
                    try await self.show(active.id, remember: false)
                }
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
        var actions = [action("New note", "square.and.pencil") { $0.newNote() },
                       action("Quick Open", "magnifyingglass") { $0.search() }]
        if active != nil {
            actions += [action("Find in note", "text.magnifyingglass") {
                $0.editor?.textView.findInteraction?.presentFindNavigator(showingReplace: false)
            }, action("Version history", "clock.arrow.circlepath") { $0.history() },
            action("Rename", "pencil") { $0.rename($0.active) },
            action("Move", "folder") { if let note = $0.active { $0.move(note) } },
            action("Export", "square.and.arrow.up") { if let note = $0.active { $0.export(note) } }]
        }
        if compactBar {
            if !past.isEmpty { actions.append(action("Back", "chevron.left") { $0.travel(back: true) }) }
            if !future.isEmpty { actions.append(action("Forward", "chevron.right") { $0.travel(back: false) }) }
        }
        if UserDefaults.standard.object(forKey: reportKey) != nil {
            actions.append(action("Last import report", "list.bullet") { $0.showReport() })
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
            // A full-screen transaction deliberately retains modal exclusion
            // until partial transfers have reconciled with the live editor.
            let guardPage = UINavigationController(rootViewController: panel)
            guardPage.modalPresentationStyle = .fullScreen
            present(guardPage, animated: JournalChrome.moving)
        }
    }

    private var lastSearch: (String?, String, Int)?
    private func search() {
        drawer(nil)
        performSaved { [self] in
            let searched = notes
            let profile = manifest?.active
            let finder = NoteFinder(entries: searched, recent: recent, lookup: lookup) { [weak self] id, range in
                guard let self, manifest?.active == profile, let note = notes[id], !note.deleted,
                      let old = searched[id], old.path.utf8.elementsEqual(note.path.utf8),
                      range == nil || old.text.utf8.elementsEqual(note.text.utf8) else { return }
                self.open(id, range: range)
            }
            if let lastSearch, lastSearch.0 == profile {
                finder.initialQuery = lastSearch.1
                finder.initialMode = lastSearch.2
            }
            finder.saveQuery = { [weak self] in self?.lastSearch = (profile, $0, $1) }
            finder.commands = [
                action("New note", "square.and.pencil") { $0.newNote() },
                action("Files", "sidebar.left") { $0.drawer(.files) },
                action("Trash", "trash") { $0.trash() },
                action("Settings", "gearshape") { $0.settings() },
                action("Import files", "doc") { $0.pick(folder: false) },
                action("Import folder", "folder") { $0.pick(folder: true) }
            ]
            if active != nil {
                finder.commands += [
                    action("Version history", "clock.arrow.circlepath") { $0.history() },
                    action("Note details", "sidebar.right") { $0.drawer(.info) },
                    action("Rename", "pencil") { $0.rename($0.active) },
                    action("Move", "folder") { if let note = $0.active { $0.move(note) } }
                ]
            }
            push(finder)
        }
    }

    private func settings() {
        performSaved { [self] in
            guard let manifest, let profile = manifest.profiles.first(where: { $0.id == manifest.active }) else { return }
            var options = [
                action("Editor and appearance", "textformat") { $0.appearance() },
                action("New vault", "plus") { $0.newVault() }
            ]
            if manifest.active != "sample" {
                options.append(action("Rename vault", "pencil") { $0.newVault(renaming: true) })
                options.append(action("Sync Notes", "arrow.triangle.2.circlepath") { $0.syncNotes() })
            }
            let page = NoteListPage("Settings", actions: options)
            page.navigationItem.prompt = profile.name + " · On this device"
            push(page)
        }
    }

    private func appearance() {
        push(NoteTools.settings { [weak self] in
            guard let self else { return }
            overrideUserInterfaceStyle = NoteTools.theme
            navigationController?.topViewController?.overrideUserInterfaceStyle = NoteTools.theme
            guard let note = active, let editor else { return }
            offsets[note.id] = editor.textView.contentOffset.y
            selection[note.id] = editor.textView.selectedRange
            editor.removeFromSuperview()
            mount(note)
        })
    }

    private func report(_ error: Error) {
        (presentedViewController ?? self).showNativeIssue(error.localizedDescription)
    }

    private func vaultCommands() -> [UIMenuElement] {
        guard let manifest, !busy else { return [] }
        var choices: [UIMenuElement] = manifest.profiles.map { profile in
            let choice = action(profile.name, "books.vertical") { workspace in
                workspace.drawer(nil)
                workspace.performSaved {
                    let fresh = try await workspace.store.select(profile.id)
                    workspace.current = nil
                    try await workspace.load(fresh)
                }
            }
            if profile.id == manifest.active { choice.state = .on; choice.attributes = .disabled }
            return choice
        }
        if choices.count > 9 {
            let all = choices.compactMap { $0 as? UIAction }
            choices = [action("Switch vault", "books.vertical") { workspace in
                workspace.push(NoteListPage("Vaults", actions: all, searchable: true))
            }]
        }
        choices += [
            action("New vault", "plus") { $0.newVault() },
            action("Settings", "gearshape") { $0.settings() }
        ]
        return choices
    }

    private func rowCommands(_ index: Int) -> UIMenu? {
        guard !busy, rows.indices.contains(index) else { return nil }
        let (row, id) = rows[index]
        if row.expanded != nil {
            return UIMenu(children: [action("New note here", "square.and.pencil") { $0.newNote(folder: id) }])
        }
        guard let note = notes[id] else { return nil }
        let remove = action("Move to Trash", "trash") { $0.toggleTrash(note) }
        remove.attributes = .destructive
        return UIMenu(children: [
            action("Rename", "pencil") { $0.rename(note) },
            action("Move", "folder") { $0.move(note) },
            action("Export", "square.and.arrow.up") { $0.export(note) }, remove
        ])
    }

    private func newVault(importFolder: Bool? = nil, renaming: Bool = false) {
        guard let manifest, let profile = manifest.profiles.first(where: { $0.id == manifest.active }) else { return }
        performSaved { [self] in
            let page = NoteNamePage(renaming ? "Rename vault" : (importFolder == nil ? "New vault" : "Import destination"),
                name: renaming ? profile.name : "", placeholder: "Vault name",
                detail: importFolder == nil ? "Saved on this device" : "Create a personal vault on this device. Fieldwork stays separate.")
            page.commit = { [weak self, weak page] name, _ in
                guard let self, let page else { return }
                if renaming {
                    self.manifest = try await store.renameVault(name, id: profile.id)
                    refresh()
                } else {
                    let fresh = try await store.newVault(name)
                    current = nil
                    try await load(fresh)
                }
                page.navigationController?.popToViewController(self, animated: false)
                if let importFolder { pick(folder: importFolder) }
                else { drawer(.files) }
            }
            push(page)
        }
    }

    private func trash() {
        let removed = notes.values.filter(\.deleted).sorted { $0.updatedAt > $1.updatedAt }
        let restore = removed.map { note in
            action(note.path, "arrow.uturn.backward") { owner in owner.toggleTrash(note) }
        }
        push(NoteListPage("Restore from Trash", actions: restore, searchable: removed.count > 9))
    }

    private func toggleTrash(_ note: NativeNote) {
        drawer(nil)
        performSaved { [self] in
            guard let latest = notes[note.id], latest.deleted == note.deleted else { return }
            let changed = try await store.update(latest, deleted: !latest.deleted)
            notes[note.id] = changed
            if changed.deleted {
                notify("Moved to Trash · Undo") { [weak self] in self?.toggleTrash(changed) }

                recent.removeAll { $0 == note.id }
                past.removeAll { $0 == note.id }
                future.removeAll { $0 == note.id }
                if note.id == current { try await show(recent.first, remember: false) }
            }
            rebuild()
        }
    }

    private var reportKey: String { "NativeNotes.import." + (manifest?.active ?? "") }
    private var importSkips: [String] {
        get { UserDefaults.standard.stringArray(forKey: reportKey) ?? [] }
        set {
            if newValue.isEmpty { UserDefaults.standard.removeObject(forKey: reportKey) }
            else { UserDefaults.standard.set(newValue, forKey: reportKey) }
        }
    }
    private func showReport() {
        let actions = importSkips.map { path in
            let copy = action(path, "doc.on.doc") { _ in UIPasteboard.general.string = path }
            copy.subtitle = "Copy path"
            return copy
        }
        let page = NoteListPage("Skipped files", actions: actions, searchable: actions.count > 9)
        page.navigationItem.prompt = "Check names, permissions and file formats before retrying."
        push(page)
    }
    private let notice = JournalNotice()

    private func notify(_ title: String, action: @escaping () -> Void = {}) {
        if notice.button.superview == nil { view.addSubview(notice.button) }
        notice.show(title, image: "checkmark", action: action)
        view.setNeedsLayout()
    }

    private func newNote(folder: String = "") {
        performSaved { [self] in
            let prefix = folder.isEmpty ? "" : folder + "/"
            let occupied = Set(notes.values.filter { !$0.deleted }.map { $0.path.lowercased() })
            var provisional = "Untitled", index = 1
            while occupied.contains((prefix + provisional + ".md").lowercased()) {
                index += 1
                provisional = "Untitled \(index)"
            }
            let page = NoteNamePage("New note", name: "", placeholder: provisional,
                                    detail: folder.isEmpty ? "Vault root" : folder, writing: true)
            var saved: NativeNote?
            page.commit = { [weak self] title, body in
                guard let self, let body else { return }
                if saved == nil && title.isEmpty && body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return }
                let path = prefix + (title.isEmpty ? provisional : title)
                let result: NativeNote
                if let old = saved {
                    let normalized = path.isNotePath ? path : path + ".md"
                    result = try await store.update(old, text: body, path: old.path == normalized ? nil : path)
                } else {
                    result = try await store.create(path: path, text: body)
                }
                saved = result
                notes[result.id] = result
                rebuild()
            }
            page.finished = { [weak self] in
                if let saved { self?.open(saved.id) }
            }
            push(page)
        }
    }

    private func configureTitle() {
        let font = UIFontMetrics(forTextStyle: .subheadline).scaledFont(for: .systemFont(ofSize: 15, weight: .medium),
                                                                       maximumPointSize: 22)
        noteTitle.focusEffect = nil
        noteTitle.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        noteTitle.isAccessibilityElement = true
        noteTitle.titleLabel?.font = font
        noteTitle.titleLabel?.lineBreakMode = .byTruncatingTail
        noteTitle.setTitleColor(.secondaryLabel, for: .normal)
        noteTitle.setTitleColor(.label, for: .highlighted)
        noteTitle.accessibilityIdentifier = "notes.title"
        noteTitle.accessibilityHint = "Rename note"
        noteTitle.addAction(UIAction { [weak self] _ in self?.rename(self?.active) }, for: .touchUpInside)

        titleInput.font = font
        titleInput.textAlignment = .center
        titleInput.borderStyle = .none
        titleInput.focusEffect = nil
        titleInput.autocorrectionType = .no
        titleInput.autocapitalizationType = .none
        titleInput.spellCheckingType = .no
        titleInput.smartDashesType = .no
        titleInput.smartQuotesType = .no
        titleInput.returnKeyType = .done
        titleInput.accessibilityLabel = "Note title"
        titleInput.accessibilityIdentifier = "notes.rename"
        titleInput.delegate = self
        titleInput.addAction(UIAction { [weak self] _ in self?.nameHint() }, for: .editingChanged)

        titleHint.font = .preferredFont(forTextStyle: .footnote)
        titleHint.adjustsFontForContentSizeCategory = true
        titleHint.numberOfLines = 2
        titleHint.textAlignment = .center
        titleHint.backgroundColor = .systemBackground
        titleHint.isHidden = true
        titleHint.accessibilityIdentifier = "notes.renameHint"
        page.addSubview(titleHint)
        finishTitle.isHidden = true
        finishTitle.isAccessibilityElement = false
        finishTitle.addAction(UIAction { [weak self] _ in self?.saveTitle() }, for: .touchUpInside)
        page.addSubview(finishTitle)
    }

    private func nameHint(_ problem: String? = nil) {
        titleHint.text = problem ?? "Links to the old path won’t be updated."
        titleHint.textColor = problem == nil ? .secondaryLabel : .systemRed
        if let problem { UIAccessibility.post(notification: .announcement, argument: problem) }
    }

    private func rename(_ note: NativeNote?) {
        guard let note else { return }
        performSaved { [self] in
            guard let latest = notes[note.id], !latest.deleted else { return }
            if latest.asset != nil {
                // Attachments have no writing page or editable note title.
                let page = NoteNamePage("Rename", name: (latest.path as NSString).lastPathComponent,
                                        placeholder: "Filename", detail: "Links to the old path won’t be updated.")
                page.commit = { [weak self] name, _ in
                    guard let self else { return }
                    notes[latest.id] = try await store.update(latest, path: latest.renamedPath(name))
                    rebuild()
                }
                push(page)
                return
            }
            if current != latest.id { try await show(latest.id, closeDrawer: true) }
            drawer(nil)
            renaming = latest
            titleInput.text = latest.title
            // Expand into the space vacated by the navigation controls.
            titleInput.frame = CGRect(x: 0, y: 0, width: max(80, bar.bounds.width - 144), height: 44)
            item.leftBarButtonItems = [UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { [weak self] _ in
                self?.cancelRename()
            })]
            item.rightBarButtonItems = [UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak self] _ in
                self?.saveTitle()
            })]
            item.titleView = titleInput
            paper.accessibilityElementsHidden = true
            finishTitle.isHidden = false
            titleHint.isHidden = false
            nameHint()
            bar.layoutIfNeeded()
            titleInput.becomeFirstResponder()
            titleInput.selectAll(nil)
        }
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        saveTitle()
        return false
    }

    @objc private func cancelRename() {
        guard !busy, renaming != nil else { return }
        renaming = nil
        titleInput.resignFirstResponder()
        titleInput.text = nil
        paper.accessibilityElementsHidden = false
        finishTitle.isHidden = true
        titleHint.isHidden = true
        refresh()
        UIAccessibility.post(notification: .layoutChanged, argument: noteTitle)
    }

    private func saveTitle() {
        guard !busy, let note = renaming, titleInput.markedTextRange == nil else { return }
        let path: String
        do { path = try note.renamedPath(titleInput.text ?? "") }
        catch { nameHint(error.localizedDescription); return }
        guard !path.utf8.elementsEqual(note.path.utf8) else { cancelRename(); return }
        busy = true
        titleInput.isEnabled = false
        Task { [self] in
            do {
                // Keep the same editor, selection and undo stack. The store
                // verifies the exact revision observed at rename start.
                notes[note.id] = try await store.update(note, path: path)
                busy = false
                titleInput.isEnabled = true
                cancelRename()
                rebuild()
            } catch {
                busy = false
                titleInput.isEnabled = true
                titleInput.becomeFirstResponder()
                nameHint(error.localizedDescription)
            }
        }
    }

    private func move(_ note: NativeNote) {
        performSaved { [self] in
            guard let latest = notes[note.id], !latest.deleted else { return }
            let picker = NoteFinder(moving: latest, entries: notes, lookup: lookup) { [weak self] folder in
                guard let self else { throw CancellationError() }
                let path = (folder.isEmpty ? "" : folder + "/") + (latest.path as NSString).lastPathComponent
                notes[latest.id] = try await store.update(latest, path: path)
                if current == latest.id, let moved = notes[latest.id] { rememberOpen(moved) }
                rebuild()
            }
            push(picker)
        }
    }

    private func pick(folder: Bool) {
        drawer(nil)
        if manifest?.active == "sample" {
            newVault(importFolder: folder)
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
            let (library, skipped) = try await store.importReport(urls)
            importSkips = skipped
            notes = Dictionary(uniqueKeysWithValues: library.notes.map { ($0.id, $0) })
            indexing?.cancel()
            index = await Task.detached { NoteIndex.navigation(entries: library.notes) }.value
            rebuild(fromDisk: true)
            if let first = library.notes.filter({ !previous.contains($0.id) && $0.asset == nil }).min(by: { $0.path < $1.path }) {
                try await show(first.id)
            } else { refresh() }
            if skipped.isEmpty { notify("Import complete") }
            else { notify("\(skipped.count) skipped · Review") { [weak self] in self?.showReport() } }
        }
    }
}
#endif

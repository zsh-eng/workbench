#if os(iOS)
import UIKit

@MainActor
final class NoteListPage: UITableViewController, UISearchResultsUpdating {
    private let choices: [UIAction]
    private var visible: [UIAction]

    init(_ title: String, actions: [UIAction], searchable: Bool = false) {
        choices = actions
        visible = actions
        super.init(style: .insetGrouped)
        self.title = title
        if searchable {
            let search = UISearchController(searchResultsController: nil)
            search.obscuresBackgroundDuringPresentation = false
            search.searchResultsUpdater = self
            navigationItem.searchController = search
            definesPresentationContext = true
        }
        if actions.isEmpty {
            var state = UIContentUnavailableConfiguration.empty()
            state.text = "Nothing here"
            contentUnavailableConfiguration = state
        }
    }
    required init?(coder: NSCoder) { fatalError() }

    func updateSearchResults(for searchController: UISearchController) {
        let query = searchController.searchBar.text ?? ""
        visible = choices.filter { query.isEmpty || $0.title.localizedCaseInsensitiveContains(query) }
        tableView.reloadData()
    }

    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { visible.count }
    override func tableView(_ tableView: UITableView, cellForRowAt path: IndexPath) -> UITableViewCell {
        let action = visible[path.row]
        let cell = tableView.dequeueReusableCell(withIdentifier: "command") ?? UITableViewCell(style: .default, reuseIdentifier: "command")
        var config = cell.defaultContentConfiguration()
        config.image = action.image
        config.text = action.title
        config.secondaryText = action.subtitle
        config.textProperties.numberOfLines = 0
        cell.contentConfiguration = config
        cell.isUserInteractionEnabled = !action.attributes.contains(.disabled)
        cell.accessoryType = action.state == .on ? .checkmark : .none
        cell.accessibilityTraits = .button
        return cell
    }
    override func tableView(_ tableView: UITableView, didSelectRowAt path: IndexPath) {
        let action = visible[path.row]
        navigationItem.searchController?.isActive = false
        navigationController?.popViewController(animated: false)
        UIControl().sendAction(action)
    }
}

// Until a meaningful title or body exists, no file or history record exists.
// Keep the same WritingSurface alive across the first create and every update.
@MainActor
final class NoteNamePage: UIViewController, UITextFieldDelegate {
    var commit: ((String, String?) async throws -> Void)?
    var finished: (() -> Void)?
    private let field = UITextField()
    private let hint = UILabel()
    private let detail: String
    private let surface: WritingSurface?
    private var dirty = false
    private var saving = false
    private var leaving = false
    private var delay: Task<Void, Never>?

    init(_ title: String, name: String, placeholder: String, detail: String, writing: Bool = false) {
        self.detail = detail
        surface = writing ? WritingSurface(text: "", selection: NSRange(), font: "sans", size: NoteTools.fontSize,
                                            lineHeight: NoteTools.lineHeight, live: NoteTools.live, illustrations: []) : nil
        super.init(nibName: nil, bundle: nil)
        self.title = title
        field.placeholder = placeholder
        field.text = name
    }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        hint.text = detail
        hint.numberOfLines = 0
        hint.font = .preferredFont(forTextStyle: .footnote)
        hint.textColor = .secondaryLabel
        field.font = .preferredFont(forTextStyle: .title2)
        field.accessibilityLabel = field.placeholder
        field.accessibilityIdentifier = "notes.name"
        field.delegate = self
        field.autocorrectionType = .no
        field.returnKeyType = surface == nil ? .done : .next
        field.addAction(UIAction { [weak self] _ in self?.changed() }, for: .editingChanged)
        let box = UIStackView(arrangedSubviews: [field, hint])
        box.axis = .vertical
        box.spacing = 6
        box.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(box)
        let guide = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            box.leadingAnchor.constraint(equalTo: guide.leadingAnchor, constant: 22),
            box.trailingAnchor.constraint(equalTo: guide.trailingAnchor, constant: -22),
            box.topAnchor.constraint(equalTo: guide.topAnchor, constant: 12),
            field.heightAnchor.constraint(greaterThanOrEqualToConstant: 44)
        ])
        if let surface {
            surface.translatesAutoresizingMaskIntoConstraints = false
            surface.textView.accessibilityIdentifier = "notes.new.body"
            surface.onEdit = { [weak self] in self?.changed() }
            view.addSubview(surface)
            NSLayoutConstraint.activate([
                surface.topAnchor.constraint(equalTo: box.bottomAnchor, constant: 8),
                surface.leadingAnchor.constraint(equalTo: guide.leadingAnchor),
                surface.trailingAnchor.constraint(equalTo: guide.trailingAnchor),
                surface.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor)
            ])
            NotificationCenter.default.addObserver(self, selector: #selector(checkpoint), name: UIApplication.willResignActiveNotification, object: nil)
            navigationItem.leftBarButtonItem = UIBarButtonItem(image: UIImage(systemName: "chevron.backward"),
                primaryAction: UIAction { [weak self] _ in self?.finish() })
            navigationItem.leftBarButtonItem?.accessibilityLabel = "Back"
        }
        navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak self] _ in self?.finish() })
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if let surface { surface.textView.becomeFirstResponder() }
        else { field.becomeFirstResponder(); field.selectAll(nil) }
    }
    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        if let surface { surface.textView.becomeFirstResponder() }
        else { finish() }
        return false
    }
    private func guardWriting(_ locked: Bool) {
        guard surface != nil else { return }
        navigationController?.interactivePopGestureRecognizer?.isEnabled = !locked
        if #available(iOS 26, *) { navigationController?.interactiveContentPopGestureRecognizer?.isEnabled = !locked }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        guardWriting(false)
    }

    private func changed() {
        guard !leaving else { return }
        dirty = true
        guardWriting(true)
        hint.textColor = .secondaryLabel
        hint.text = detail
        if surface != nil && delay == nil {
            delay = Task { [weak self] in
                do { try await Task.sleep(for: .milliseconds(350)) } catch { return }
                self?.checkpoint()
            }
        }
    }
    private func finish() {
        guard !leaving else { return }
        surface?.finishComposition()
        field.unmarkText()
        leaving = true
        if surface == nil { dirty = true }
        view.isUserInteractionEnabled = false
        navigationItem.hidesBackButton = true
        checkpoint()
    }
    @objc private func checkpoint() {
        delay?.cancel()
        delay = nil
        guard !saving, field.markedTextRange == nil, surface?.textView.markedTextRange == nil else { return }
        saving = true
        Task { [self] in
            defer { saving = false }
            do {
                while dirty {
                    guard field.markedTextRange == nil, surface?.textView.markedTextRange == nil else {
                        leaving = false
                        view.isUserInteractionEnabled = true
                        changed()
                        return
                    }
                    dirty = false
                    let name = (field.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                    if name.contains("/") || (name.isEmpty && surface == nil) {
                        throw NativeVault.Problem("Choose a name without a slash.")
                    }
                    try await commit?(name, surface?.textView.textStorage.string)
                }
                guardWriting(false)
                if leaving {
                    navigationController?.popViewController(animated: JournalChrome.moving)
                    finished?()
                }
            } catch {
                dirty = true
                leaving = false
                view.isUserInteractionEnabled = true
                navigationItem.hidesBackButton = surface != nil
                hint.textColor = .systemRed
                hint.text = error.localizedDescription + " Tap Done to retry."
                UIAccessibility.post(notification: .announcement, argument: hint.text)
            }
        }
    }
}

@MainActor
enum NoteTools {
    fileprivate static let sizeKey = "damai.notes.fontSize"
    fileprivate static let heightKey = "damai.notes.lineHeight"
    fileprivate static let themeKey = "damai.notes.theme"
    fileprivate static let liveKey = "damai.notes.live"

    static var fontSize: CGFloat {
        let value = UserDefaults.standard.double(forKey: sizeKey)
        return (12...26).contains(value) ? value : 17
    }
    static var lineHeight: CGFloat {
        let value = UserDefaults.standard.double(forKey: heightKey)
        return (1.25...2.2).contains(value) ? value : 1.5
    }
    static var theme: UIUserInterfaceStyle {
        UIUserInterfaceStyle(rawValue: UserDefaults.standard.integer(forKey: themeKey)) ?? .unspecified
    }
    static var live: Bool { UserDefaults.standard.object(forKey: liveKey) as? Bool ?? true }

    static func settings(changed: @escaping () -> Void) -> UIViewController {
        NotePreferences(changed: changed)
    }
}

@MainActor
private final class NotePreferences: UITableViewController {
    private let changed: () -> Void
    private let style = UISegmentedControl(items: ["System", "Light", "Dark"])
    private let themes: [UIUserInterfaceStyle] = [.unspecified, .light, .dark]
    private let size = UIStepper()
    private let spacing = UIStepper()
    private let preview = UISwitch()

    init(changed: @escaping () -> Void) {
        self.changed = changed
        super.init(style: .insetGrouped)
        title = "Settings"
        style.selectedSegmentIndex = themes.firstIndex(of: NoteTools.theme) ?? 0
        style.accessibilityIdentifier = "settings.appearance"
        size.minimumValue = 12
        size.maximumValue = 26
        size.value = NoteTools.fontSize
        size.accessibilityLabel = "Text size"
        spacing.minimumValue = 125
        spacing.maximumValue = 220
        spacing.stepValue = 5
        spacing.value = (NoteTools.lineHeight * 100).rounded()
        spacing.accessibilityLabel = "Line spacing"
        preview.isOn = NoteTools.live
        preview.accessibilityLabel = "Live preview"
        for control in [style, size, spacing, preview] as [UIControl] {
            control.addTarget(self, action: #selector(update(_:)), for: .valueChanged)
        }
    }

    required init?(coder: NSCoder) { fatalError("Storyboard not supported") }

    @objc private func update(_ control: UIControl) {
        let defaults = UserDefaults.standard
        if control === style {
            guard themes.indices.contains(style.selectedSegmentIndex) else { return }
            let selected = themes[style.selectedSegmentIndex]
            defaults.set(selected.rawValue, forKey: NoteTools.themeKey)
            navigationController?.overrideUserInterfaceStyle = selected
        } else if control === preview {
            defaults.set(preview.isOn, forKey: NoteTools.liveKey)
        } else {
            defaults.set(size.value, forKey: NoteTools.sizeKey)
            defaults.set(spacing.value / 100, forKey: NoteTools.heightKey)
            let path = IndexPath(row: control === size ? 0 : 1, section: 1)
            if let cell = tableView.cellForRow(at: path) { configure(cell, row: path.row) }
        }
        changed()
    }

    override func numberOfSections(in tableView: UITableView) -> Int { 2 }
    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        section == 0 ? 1 : 3
    }
    override func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        section == 0 ? "Appearance" : "Editor"
    }
    override func tableView(_ tableView: UITableView, cellForRowAt path: IndexPath) -> UITableViewCell {
        let cell = UITableViewCell()
        cell.selectionStyle = .none
        if path.section == 0 {
            style.translatesAutoresizingMaskIntoConstraints = false
            cell.contentView.addSubview(style)
            let margins = cell.contentView.layoutMarginsGuide
            NSLayoutConstraint.activate([
                style.leadingAnchor.constraint(equalTo: margins.leadingAnchor),
                style.trailingAnchor.constraint(equalTo: margins.trailingAnchor),
                style.topAnchor.constraint(equalTo: margins.topAnchor),
                style.bottomAnchor.constraint(equalTo: margins.bottomAnchor),
            ])
        } else {
            configure(cell, row: path.row)
        }
        return cell
    }

    private func configure(_ cell: UITableViewCell, row: Int) {
        var value = UIListContentConfiguration.valueCell()
        let control: UIControl
        switch row {
        case 0:
            value.text = "Text size"
            value.secondaryText = "\(Int(size.value)) pt"
            control = size
        case 1:
            value.text = "Line spacing"
            value.secondaryText = "\(Int(spacing.value))%"
            control = spacing
        default:
            value.text = "Live preview"
            control = preview
        }
        value.textProperties.numberOfLines = 0
        value.prefersSideBySideTextAndSecondaryText = !traitCollection.preferredContentSizeCategory.isAccessibilityCategory
        cell.contentConfiguration = value
        if cell.accessoryView !== control { cell.accessoryView = control }
    }
}

#endif

#if os(iOS) || NATIVE_NOTES_TEST
import Foundation

struct NoteResult: Sendable {
    let id: String
    let title: String
    let folder: String
    var titleMatch: String?
    var excerpt: JournalSnippet?
    var target: NSRange?
    var createFolder = false
}

/// Reused across presentations of one vault. Search sessions own immutable
/// source strings, so a later warm-up cannot invalidate their UTF-16 ranges.
actor NoteLookup {
    struct File: Sendable {
        let row: NoteResult
        let path, name, foldedPath: String
        let source: String?
        let updatedAt: Int64

        init(folder: String) {
            let title = folder.isEmpty ? "Vault root" : (folder as NSString).lastPathComponent
            row = NoteResult(id: folder, title: title, folder: (folder as NSString).deletingLastPathComponent)
            path = folder
            name = fold(title)
            foldedPath = fold(folder)
            source = nil
            updatedAt = 0
        }

        init(_ entry: NativeNote) {
            let title = entry.title
            row = NoteResult(id: entry.id, title: title, folder: entry.folder)
            path = entry.path
            name = fold(title)
            foldedPath = fold(path)
            source = entry.asset == nil ? entry.text : nil
            updatedAt = entry.updatedAt
        }
    }

    struct Page: Sendable {
        let rows: [NoteResult]
        let next: Int?
    }

    // Like desktop signatures.ts, a hashed trigram is a cheap rejection
    // test only. Verify every candidate against the actual folded string.
    // UTF-8 is sufficient here because both inputs have already been folded.
    private struct Body {
        let source, folded: String
        var bits = [UInt64](repeating: 0, count: 128)
        init(_ source: String) {
            self.source = source
            folded = fold(source)
            var hash = 0
            for (i, byte) in folded.utf8.enumerated() {
                hash = ((hash << 8) | Int(byte)) & 0xffffff
                if i >= 2 {
                    let slot = Self.bucket(hash)
                    bits[slot >> 6] |= 1 << (slot & 63)
                }
            }
        }
        private static func bucket(_ hash: Int) -> Int {
            ((hash &* 2_654_435_761) >> 19) & 8191
        }
        static func columns(_ term: String) -> [Int] {
            let bytes = Array(term.utf8)
            guard bytes.count > 2 else { return [] }
            let stride = max(1, (bytes.count + 9) / 12)
            return Swift.stride(from: bytes.count - 1, through: 2, by: -stride).map { i in
                bucket(Int(bytes[i-2]) << 16 | Int(bytes[i-1]) << 8 | Int(bytes[i]))
            }
        }
        func contains(_ term: String, columns: [Int]) -> Bool {
            for slot in columns where bits[slot >> 6] & (1 << (slot & 63)) == 0 { return false }
            return folded.range(of: term, options: .literal) != nil
        }
    }

    private var files = [String: File]()
    private var bodies = [String: Body]()
    private var generation = 0

    private static func fold(_ text: String) -> String {
        text.precomposedStringWithCompatibilityMapping.folding(
            options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
    }

    private func file(_ entry: NativeNote) -> File {
        if let old = files[entry.id], old.updatedAt == entry.updatedAt,
           noteBytesEqual(old.path, entry.path) {
            if let source = old.source {
                if entry.asset == nil && noteBytesEqual(source, entry.text) { return old }
            } else if entry.asset != nil { return old }
        }
        let file = File(entry)
        files[entry.id] = file
        return file
    }

    private func body(_ id: String, _ source: String) -> Body {
        if let old = bodies[id], noteBytesEqual(old.source, source) { return old }
        let body = Body(source)
        bodies[id] = body
        return body
    }

    nonisolated func warm(entries: [String: NativeNote]) {
        Task(priority: .utility) { await prepare(entries) }
    }

    nonisolated func warm(changed: [NativeNote]) {
        Task(priority: .utility) { await update(changed) }
    }

    func update(_ changed: [NativeNote]) {
        for entry in changed {
            if entry.deleted {
                files[entry.id] = nil
                bodies[entry.id] = nil
            } else if let text = file(entry).source {
                _ = body(entry.id, text)
            } else { bodies[entry.id] = nil }
        }
    }

    // Reader's worker yields between chapters. Yield between small batches
    // here so opening Quick Open never queues behind a complete vault fold.
    func prepare(_ entries: [String: NativeNote]) async {
        generation &+= 1
        let current = generation
        for id in files.keys where entries[id]?.deleted != false {
            files[id] = nil
            bodies[id] = nil
        }
        for (i, entry) in entries.values.enumerated() where !entry.deleted {
            if i % 24 == 0 {
                await Task.yield()
                if Task.isCancelled || current != generation { return }
            }
            let item = file(entry)
            if let text = item.source { _ = body(item.row.id, text) }
            else { bodies[item.row.id] = nil }
        }
    }

    func ordered(_ entries: [String: NativeNote], recent: [String]) -> [File] {
        var seen = Set<String>()
        var first = [File]()
        for id in recent {
            guard let note = entries[id], !note.deleted, seen.insert(id).inserted else { continue }
            first.append(file(note))
        }
        let rest = entries.values.filter { !$0.deleted && !seen.contains($0.id) }.sorted {
            if $0.updatedAt != $1.updatedAt { return $0.updatedAt > $1.updatedAt }
            return $0.path == $1.path ? $0.id < $1.id : $0.path < $1.path
        }
        return first + rest.map(file)
    }

    // A vault stores files, so include every ancestor of a live path.
    // Keep folder rows out of the note cache and its full-text index.
    func folders(_ entries: [String: NativeNote], excluding current: String) -> [File] {
        var paths: Set<String> = [""]
        for file in entries.values where !file.deleted {
            if Task.isCancelled { return [] }
            var parent = file.folder
            while !parent.isEmpty && paths.insert(parent).inserted {
                parent = (parent as NSString).deletingLastPathComponent
            }
        }
        paths.remove(current)
        return paths.sorted().map(File.init(folder:))
    }

    func destinations(_ query: String, in folders: [File], excluding current: String) throws -> Page {
        var rows = try results(query, text: false, in: folders).rows
        let folder = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !folder.isEmpty else { return Page(rows: rows, next: nil) }
        // Return acts on the first row. A complete path takes precedence
        // over an identical leaf in an alphabetically earlier folder.
        if let match = rows.firstIndex(where: { $0.id == folder })
            ?? rows.firstIndex(where: { $0.id.caseInsensitiveCompare(folder) == .orderedSame }) {
            if match > 0 { rows.insert(rows.remove(at: match), at: 0) }
        } else if !folder.contains("\\"),
           !folder.components(separatedBy: "/").contains(where: { $0.isEmpty || $0.hasPrefix(".") }),
           current.caseInsensitiveCompare(folder) != .orderedSame {
            rows.append(NoteResult(id: folder, title: "Create and move to “\(folder)”", folder: "", createFolder: true))
        }
        return Page(rows: rows, next: nil)
    }

    func results(_ query: String, text: Bool, in ordered: [File], start: Int = 0) throws -> Page {
        try Task.checkCancellation()
        let needle = Self.fold(query.trimmingCharacters(in: .whitespacesAndNewlines))
        if needle.isEmpty { return Page(rows: text ? [] : ordered.map(\.row), next: nil) }
        if text {
            let columns = Body.columns(needle)
            var hits = [NoteResult]()
            // Page in rank order. Broad terms need only a screenful of
            // verified snippets up front. The cursor points past the last hit.
            for i in start..<ordered.count {
                try Task.checkCancellation()
                var row = ordered[i].row
                guard let source = ordered[i].source,
                      body(row.id, source).contains(needle, columns: columns),
                      let target = JournalSnippet.messageRange(in: source, query: needle),
                      let excerpt = JournalSnippet(source, query: needle, document: true) else { continue }
                row.target = target
                row.excerpt = excerpt
                hits.append(row)
                if hits.count == 24, i + 1 < ordered.count { return Page(rows: hits, next: i + 1) }
            }
            return Page(rows: hits, next: nil)
        }

        var ranked = [[NoteResult]](repeating: [], count: 5)
        let bytes = Array(needle.utf8)
        let ascii = bytes.allSatisfy { $0 < 128 }
        for item in ordered {
            try Task.checkCancellation()
            var row = item.row
            let name = item.name
            let score: Int
            if name == needle { score = 0 }
            else if name.hasPrefix(needle) { score = 1 }
            else if name.range(of: needle, options: .literal) != nil { score = 2 }
            else if item.foldedPath.range(of: needle, options: .literal) != nil { score = 3 }
            else if ascii {
                var i = 0
                for byte in name.utf8 where byte == bytes[i] {
                    i += 1
                    if i == bytes.count { break }
                }
                guard i == bytes.count else { continue }
                score = 4
            } else {
                var remaining = name[...]
                guard needle.allSatisfy({ c in
                    guard let j = remaining.firstIndex(of: c) else { return false }
                    remaining = remaining[remaining.index(after: j)...]
                    return true
                }) else { continue }
                score = 4
            }
            if score < 3 { row.titleMatch = needle }
            ranked[score].append(row)
        }
        return Page(rows: ranked.flatMap { $0 }, next: nil)
    }
}
#endif

#if os(iOS)
@MainActor
final class NoteFinder: UIViewController, UISearchBarDelegate, UITableViewDataSource, UITableViewDelegate {
    private let lookup: NoteLookup
    private let open: ((String, NSRange?) -> Void)?
    private let moving: NativeNote?
    private let move: ((String) async throws -> Void)?
    private var committing = false
    var commands = [UIAction]()
    var initialQuery = ""
    var initialMode = 0
    var saveQuery: ((String, Int) -> Void)?
    private var matches = [UIAction]()
    private let mode = UISegmentedControl(items: ["Files", "Text", "Commands"])
    private let search = UISearchBar()
    private let table = UITableView()
    private let empty = UILabel()
    private var rows: [NoteResult] = []
    private var task: Task<Void, Never>?
    private let ordered: Task<[NoteLookup.File], Never>
    private var queuedReturn = false
    private var queuedID: String?
    private var nextPage: Int?
    private var paging: Task<Void, Never>?

    init(entries: [String: NativeNote], recent: [String], lookup: NoteLookup, open: @escaping (String, NSRange?) -> Void) {
        self.lookup = lookup
        self.ordered = Task { await lookup.ordered(entries, recent: recent) }
        self.open = open
        moving = nil
        move = nil
        super.init(nibName: nil, bundle: nil)
    }

    init(moving note: NativeNote, entries: [String: NativeNote], lookup: NoteLookup,
         move: @escaping (String) async throws -> Void) {
        self.lookup = lookup
        ordered = Task { await lookup.folders(entries, excluding: note.folder) }
        moving = note
        self.move = move
        open = nil
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError("Storyboard not supported") }
    deinit { task?.cancel(); paging?.cancel(); ordered.cancel() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        mode.selectedSegmentIndex = initialMode
        search.text = initialQuery
        mode.accessibilityIdentifier = "palette.modes"
        mode.addTarget(self, action: #selector(changeMode), for: .valueChanged)
        mode.frame.size.width = 264
        if let moving {
            title = "Move “" + moving.title + "”"
            navigationItem.prompt = "Links to the old path won’t be updated."
            search.searchTextField.smartDashesType = .no
            search.searchTextField.smartQuotesType = .no
        } else { navigationItem.titleView = mode }
        search.searchBarStyle = .minimal
        search.delegate = self
        search.autocapitalizationType = .none
        search.autocorrectionType = .no
        search.spellCheckingType = .no
        search.searchTextField.accessibilityIdentifier = "palette.query"
        search.searchTextField.returnKeyType = .go
        search.searchTextField.enablesReturnKeyAutomatically = false
        table.accessibilityIdentifier = "palette.results"
        table.keyboardDismissMode = .interactive
        table.contentInsetAdjustmentBehavior = .never
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 58
        table.separatorInset = .init(top: 0, left: 20, bottom: 0, right: 20)
        table.register(UITableViewCell.self, forCellReuseIdentifier: "result")
        table.dataSource = self
        table.delegate = self
        empty.textColor = .secondaryLabel
        empty.font = .preferredFont(forTextStyle: .subheadline)
        empty.adjustsFontForContentSizeCategory = true
        empty.textAlignment = .center
        empty.numberOfLines = 0
        for item in [table, search, empty] as [UIView] {
            item.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(item)
        }
        let safe = view.safeAreaLayoutGuide
        let keyboard = view.keyboardLayoutGuide
        NSLayoutConstraint.activate([
            table.topAnchor.constraint(equalTo: search.bottomAnchor, constant: 4),
            table.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            table.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            table.bottomAnchor.constraint(equalTo: keyboard.topAnchor),
            search.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 6),
            search.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -6),
            search.topAnchor.constraint(equalTo: safe.topAnchor, constant: 2),
            empty.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 22),
            empty.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -22),
            empty.centerYAnchor.constraint(equalTo: table.centerYAnchor),
        ])
        changeMode()
    }

    override func viewIsAppearing(_ animated: Bool) {
        super.viewIsAppearing(animated)
        search.searchTextField.becomeFirstResponder()
    }

    @objc private func changeMode() {
        search.placeholder = moving == nil
            ? ["Quick open", "Search notes", "Search commands"][mode.selectedSegmentIndex]
            : "Search or create a folder"
        search.searchTextField.accessibilityLabel = search.placeholder
        if view.window != nil { search.searchTextField.becomeFirstResponder() }
        refresh()
    }

    private func refresh() {
        task?.cancel()
        paging?.cancel()
        paging = nil
        nextPage = nil
        queuedReturn = false
        queuedID = nil
        let query = search.text ?? ""
        if mode.selectedSegmentIndex == 2 {
            task = nil
            matches = commands.filter { query.isEmpty || $0.title.localizedCaseInsensitiveContains(query) }
            rows = matches.enumerated().map { NoteResult(id: String($0.offset), title: $0.element.title, folder: "") }
            empty.text = rows.isEmpty ? "No commands" : nil
            table.reloadData()
            table.setContentOffset(.zero, animated: false)
            return
        }
        let text = mode.selectedSegmentIndex == 1
        // Keep the last completed page in place. A tap made while typing
        // follows the document's ID only if the new query still matches.
        task = Task { [weak self, lookup, ordered, moving] in
            let files = await ordered.value
            guard !Task.isCancelled else { return }
            let result: NoteLookup.Page?
            if let moving { result = try? await lookup.destinations(query, in: files, excluding: moving.folder) }
            else { result = try? await lookup.results(query, text: text, in: files) }
            guard !Task.isCancelled, let self, let page = result else { return }
            rows = page.rows
            nextPage = page.next
            task = nil
            if moving != nil {
                empty.text = rows.isEmpty ? "Enter a new folder path or choose a different folder." : nil
            } else {
                empty.text = rows.isEmpty ? (text && query.isEmpty ? "Search across notes" : "No matches") : nil
            }
            UIView.performWithoutAnimation {
                self.table.reloadData()
                self.table.setContentOffset(.zero, animated: false)
            }
            if queuedReturn { pick(0) }
            else if let queuedID, let i = rows.firstIndex(where: { $0.id == queuedID }) { pick(i) }
        }
    }

    func tableView(_ tableView: UITableView, willDisplay cell: UITableViewCell, forRowAt path: IndexPath) {
        guard path.row + 8 >= rows.count, let start = nextPage, task == nil, paging == nil else { return }
        let query = search.text ?? ""
        paging = Task { [weak self, lookup, ordered] in
            let files = await ordered.value
            guard !Task.isCancelled,
                  let page = try? await lookup.results(query, text: true, in: files, start: start),
                  !Task.isCancelled, let self else { return }
            paging = nil
            nextPage = page.next
            let first = rows.count
            rows.append(contentsOf: page.rows)
            if !page.rows.isEmpty {
                let paths = (first..<rows.count).map { IndexPath(row: $0, section: 0) }
                UIView.performWithoutAnimation { self.table.insertRows(at: paths, with: .none) }
            }
        }
    }

    func searchBar(_ searchBar: UISearchBar, textDidChange searchText: String) {
        if moving != nil { navigationItem.prompt = "Links to the old path won’t be updated." }
        refresh()
    }
    func searchBarSearchButtonClicked(_ searchBar: UISearchBar) {
        guard searchBar.searchTextField.markedTextRange == nil else { return }
        if task != nil { queuedReturn = true; queuedID = nil }
        else { pick(table.indexPathForSelectedRow?.row ?? 0) }
    }

    private func pick(_ index: Int) {
        guard !committing, task == nil, rows.indices.contains(index), !isBeingDismissed,
              navigationController?.topViewController === self,
              navigationController?.isBeingDismissed == false else { return }
        let result = rows[index]
        if let move {
            committing = true
            navigationItem.hidesBackButton = true
            view.isUserInteractionEnabled = false
            Task { [self] in
                do {
                    try await move(result.id)
                    if navigationController?.topViewController === self {
                        navigationController?.popViewController(animated: JournalChrome.moving)
                    }
                } catch {
                    committing = false
                    navigationItem.hidesBackButton = false
                    view.isUserInteractionEnabled = true
                    navigationItem.prompt = error.localizedDescription
                    UIAccessibility.post(notification: .announcement, argument: error.localizedDescription)
                }
            }
            return
        }
        saveQuery?(search.text ?? "", mode.selectedSegmentIndex)
        navigationController?.popViewController(animated: false)
        if mode.selectedSegmentIndex == 2 { UIControl().sendAction(matches[index]) }
        else { open?(result.id, result.target) }
    }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { rows.count }
    func tableView(_ tableView: UITableView, willSelectRowAt indexPath: IndexPath) -> IndexPath? {
        guard rows.indices.contains(indexPath.row) else { return nil }
        if task == nil { return indexPath }
        queuedReturn = false
        queuedID = rows[indexPath.row].id
        return nil
    }
    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) { pick(indexPath.row) }

    private func marked(_ value: String, range: NSRange?) -> NSAttributedString {
        let text = NSMutableAttributedString(string: value)
        if let range {
            text.addAttribute(.backgroundColor, value: view.tintColor.withAlphaComponent(0.16), range: range)
        }
        return text
    }

    func tableView(_ tableView: UITableView, cellForRowAt path: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "result", for: path)
        let row = rows[path.row]
        var config = UIListContentConfiguration.subtitleCell()
        // Resolve expensive compatibility ranges only for visible titles.
        let mark = row.titleMatch.flatMap { JournalSnippet.messageRange(in: row.title, query: $0) }
        if moving != nil {
            config.image = UIImage(systemName: row.createFolder ? "folder.badge.plus" : "folder")
            config.imageProperties.tintColor = .secondaryLabel
        }
        config.attributedText = marked(row.title, range: mark)
        config.textProperties.numberOfLines = 2
        if let excerpt = row.excerpt {
            config.secondaryAttributedText = marked(excerpt.text, range: excerpt.highlight)
            config.secondaryTextProperties.numberOfLines = 2
        } else if !row.folder.isEmpty {
            config.secondaryText = row.folder
            config.secondaryTextProperties.lineBreakMode = .byTruncatingMiddle
        }
        config.secondaryTextProperties.color = .secondaryLabel
        config.directionalLayoutMargins = .init(top: 9, leading: 20, bottom: 9, trailing: 18)
        cell.contentConfiguration = config
        cell.accessibilityIdentifier = "palette.row.\(path.row)"
        return cell
    }

    override var keyCommands: [UIKeyCommand]? {
        guard !committing, search.searchTextField.markedTextRange == nil else { return [] }
        return [UIKeyCommand.inputUpArrow, UIKeyCommand.inputDownArrow, UIKeyCommand.inputEscape].map {
            let command = UIKeyCommand(input: $0, modifierFlags: [], action: #selector(moveSelection(_:)))
            command.wantsPriorityOverSystemBehavior = true
            return command
        }
    }

    @objc private func moveSelection(_ key: UIKeyCommand) {
        if key.input == UIKeyCommand.inputEscape {
            navigationController?.popViewController(animated: JournalChrome.moving)
            return
        }
        guard task == nil, !rows.isEmpty else { return }
        let down = key.input == UIKeyCommand.inputDownArrow
        let index = table.indexPathForSelectedRow?.row ?? (down ? -1 : 0)
        let target = IndexPath(row: (index + (down ? 1 : -1) + rows.count) % rows.count, section: 0)
        table.selectRow(at: target, animated: false, scrollPosition: .none)
        table.scrollToRow(at: target, at: .none, animated: false)
    }
}
#endif

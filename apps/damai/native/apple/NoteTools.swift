#if os(iOS)
import UIKit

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
        sheet(NotePreferences(changed: changed), large: false)
    }

    static func search(entries: [NativeNote], recent: [String],
                       open: @escaping (String, NSRange?) -> Void) -> UIViewController {
        sheet(NoteFinder(entries: entries, recent: recent, open: open), large: true)
    }

    private static func sheet(_ content: UIViewController, large: Bool) -> UIViewController {
        let nav = UINavigationController(rootViewController: content)
        nav.modalPresentationStyle = .pageSheet
        nav.overrideUserInterfaceStyle = theme
        nav.view.tintColor = UIColor { $0.userInterfaceStyle == .dark ?
            UIColor(red: 0.51, green: 0.84, blue: 0.77, alpha: 1) :
            UIColor(red: 0.07, green: 0.41, blue: 0.37, alpha: 1) }
        if let sheet = nav.sheetPresentationController {
            sheet.detents = [.medium(), .large()]
            sheet.selectedDetentIdentifier = large ? .large : .medium
            sheet.prefersGrabberVisible = true
            sheet.prefersScrollingExpandsWhenScrolledToEdge = false
        }
        content.navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .close,
            primaryAction: UIAction { [weak nav] _ in nav?.dismiss(animated: !UIAccessibility.isReduceMotionEnabled) })
        return nav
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

private struct NoteResult: Sendable {
    let id: String
    let title: String
    let folder: String
    var mark: NSRange?
    var excerpt: JournalSnippet?
    var target: NSRange?
}

/// A snapshot is scoped to this presentation. Prepare titles off the main
/// actor, then lazily fold the bodies only when the user asks for text.
private actor NoteLookup {
    private struct Doc {
        let entry: NativeNote
        let row: NoteResult
        let name: String
        let path: String
        var body: String?
    }
    private var documents = [Doc]()
    private var entries: [NativeNote]
    private let recent: [String]

    init(_ entries: [NativeNote], recent: [String]) {
        self.entries = entries
        self.recent = recent
    }

    private func fold(_ text: String) -> String {
        text.precomposedStringWithCompatibilityMapping.folding(
            options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
    }

    private func prepare() throws {
        guard !entries.isEmpty else { return }
        var priority: [String: Int] = [:]
        for (i, id) in recent.enumerated() where priority[id] == nil { priority[id] = i }
        let ordered = entries.filter { !$0.deleted }.sorted {
            let a = priority[$0.id, default: Int.max], b = priority[$1.id, default: Int.max]
            if a != b { return a < b }
            if $0.updatedAt != $1.updatedAt { return $0.updatedAt > $1.updatedAt }
            return $0.path < $1.path
        }
        documents = try ordered.map { entry in
            try Task.checkCancellation()
            let name = (entry.path as NSString).lastPathComponent
            let title = name.lowercased().hasSuffix(".md") ? String(name.dropLast(3)) : name
            let row = NoteResult(id: entry.id, title: title, folder: (entry.path as NSString).deletingLastPathComponent)
            return Doc(entry: entry, row: row, name: fold(title), path: fold(entry.path))
        }
        entries.removeAll()
    }

    func results(_ query: String, text: Bool) throws -> [NoteResult] {
        try prepare()
        let needle = fold(query.trimmingCharacters(in: .whitespacesAndNewlines))
        if needle.isEmpty { return text ? [] : documents.map(\.row) }
        var ranked = [[NoteResult]](repeating: [], count: 5)
        for i in documents.indices {
            try Task.checkCancellation()
            var row = documents[i].row
            if text {
                let note = documents[i].entry
                guard note.asset == nil else { continue }
                if documents[i].body == nil { documents[i].body = fold(note.text) }
                guard documents[i].body?.range(of: needle, options: .literal) != nil,
                      let target = JournalSnippet.messageRange(in: note.text, query: needle),
                      let excerpt = JournalSnippet(note.text, query: needle, document: true) else { continue }
                row.target = target
                row.excerpt = excerpt
                ranked[0].append(row)
            } else {
                let name = documents[i].name
                let score: Int
                if name == needle { score = 0 }
                else if name.hasPrefix(needle) { score = 1 }
                else if name.contains(needle) { score = 2 }
                else if documents[i].path.contains(needle) { score = 3 }
                else {
                    var remaining = name[...]
                    guard needle.allSatisfy({ c in
                        guard let j = remaining.firstIndex(of: c) else { return false }
                        remaining = remaining[remaining.index(after: j)...]
                        return true
                    }) else { continue }
                    score = 4
                }
                if score < 3 { row.mark = JournalSnippet.messageRange(in: row.title, query: needle) }
                ranked[score].append(row)
            }
        }
        return ranked.flatMap { $0 }
    }
}

@MainActor
private final class NoteFinder: UIViewController, UISearchBarDelegate, UITableViewDataSource, UITableViewDelegate {
    private let lookup: NoteLookup
    private let open: (String, NSRange?) -> Void
    private let mode = UISegmentedControl(items: ["Files", "Text"])
    private let search = UISearchBar()
    private let table = UITableView()
    private let empty = UILabel()
    private var rows: [NoteResult] = []
    private var task: Task<Void, Never>?
    private var queuedReturn = false

    init(entries: [NativeNote], recent: [String], open: @escaping (String, NSRange?) -> Void) {
        self.lookup = NoteLookup(entries, recent: recent)
        self.open = open
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError("Storyboard not supported") }
    deinit { task?.cancel() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        mode.selectedSegmentIndex = 0
        mode.accessibilityIdentifier = "palette.modes"
        mode.addTarget(self, action: #selector(changeMode), for: .valueChanged)
        mode.frame.size.width = 200
        navigationItem.titleView = mode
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
        keyboard.keyboardDismissPadding = 54
        NSLayoutConstraint.activate([
            table.topAnchor.constraint(equalTo: safe.topAnchor),
            table.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            table.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            table.bottomAnchor.constraint(equalTo: search.topAnchor),
            search.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 6),
            search.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -6),
            search.bottomAnchor.constraint(equalTo: keyboard.topAnchor, constant: -2),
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
        search.placeholder = mode.selectedSegmentIndex == 0 ? "Quick open" : "Search notes"
        search.searchTextField.accessibilityLabel = search.placeholder
        if view.window != nil { search.searchTextField.becomeFirstResponder() }
        refresh()
    }

    private func refresh() {
        task?.cancel()
        queuedReturn = false
        empty.text = nil
        let query = search.text ?? ""
        let text = mode.selectedSegmentIndex == 1
        // Keep existing rows visible, but inert, until their replacements
        // arrive. Never reset the search field or its marked text.
        task = Task { [weak self, lookup] in
            guard let results = try? await lookup.results(query, text: text),
                  !Task.isCancelled, let self else { return }
            rows = results
            task = nil
            if rows.isEmpty {
                empty.text = text && query.isEmpty ? "Search across notes" : "No matches"
            }
            table.reloadData()
            table.setContentOffset(.zero, animated: false)
            if queuedReturn { pick(0) }
        }
    }

    func searchBar(_ searchBar: UISearchBar, textDidChange searchText: String) { refresh() }
    func searchBarSearchButtonClicked(_ searchBar: UISearchBar) {
        guard searchBar.searchTextField.markedTextRange == nil else { return }
        if task != nil { queuedReturn = true }
        else { pick(table.indexPathForSelectedRow?.row ?? 0) }
    }

    private func pick(_ index: Int) {
        guard task == nil, rows.indices.contains(index), !isBeingDismissed,
              navigationController?.isBeingDismissed == false else { return }
        let result = rows[index]
        dismiss(animated: !UIAccessibility.isReduceMotionEnabled) { [open] in open(result.id, result.target) }
    }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { rows.count }
    func tableView(_ tableView: UITableView, willSelectRowAt indexPath: IndexPath) -> IndexPath? {
        task == nil ? indexPath : nil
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
        config.attributedText = marked(row.title, range: row.mark)
        config.textProperties.numberOfLines = 2
        if let excerpt = row.excerpt {
            config.secondaryAttributedText = marked(excerpt.text, range: excerpt.highlight)
            config.secondaryTextProperties.numberOfLines = 2
        } else if !row.folder.isEmpty {
            config.secondaryText = row.folder
            config.secondaryTextProperties.lineBreakMode = .byTruncatingMiddle
        }
        config.secondaryTextProperties.color = .secondaryLabel
        config.directionalLayoutMargins = .init(top: 11, leading: 20, bottom: 11, trailing: 18)
        cell.contentConfiguration = config
        cell.accessibilityIdentifier = "palette.row.\(path.row)"
        return cell
    }

    override var keyCommands: [UIKeyCommand]? {
        guard search.searchTextField.markedTextRange == nil else { return [] }
        return [UIKeyCommand.inputUpArrow, UIKeyCommand.inputDownArrow, UIKeyCommand.inputEscape].map {
            let command = UIKeyCommand(input: $0, modifierFlags: [], action: #selector(moveSelection(_:)))
            command.wantsPriorityOverSystemBehavior = true
            return command
        }
    }

    @objc private func moveSelection(_ key: UIKeyCommand) {
        if key.input == UIKeyCommand.inputEscape {
            dismiss(animated: !UIAccessibility.isReduceMotionEnabled)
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

#if os(iOS)
import UIKit

// Search keeps its field above a single list. History retains the navigation
// bar and the full, unabridged text of each revision.
final class JournalSheet: UIViewController, UITableViewDataSource, UITableViewDelegate, UITextFieldDelegate {
    let store: JournalLocal
    let kind: JournalKind?
    let item: JournalEntry?
    let tableView: UITableView
    var pick: ((JournalEntry, String?) -> Void)?
    var resolve: ((JournalRecord) -> Void)?
    var close: (() -> Void)?
    private var selectedHit: IndexPath?
    private var rows: [JournalSearchHit] = []
    private var task: Task<Void, Never>?
    private var visible = [ObjectIdentifier: Task<Void, Never>]()
    private var loading = false
    private var more = false
    private var query = ""
    private var scope: JournalKind?
    private var find: JournalFindBar?
    let focusTrace = MotionTrace("Journal search focus")
    private var focused = false
    private var started = false

    init(store: JournalLocal, kind: JournalKind? = nil, item: JournalEntry? = nil) {
        self.store = store
        self.kind = kind
        self.scope = kind
        self.item = item
        tableView = UITableView(frame: .zero, style: item == nil ? .plain : .insetGrouped)
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }
    deinit {
        task?.cancel()
        visible.values.forEach { $0.cancel() }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        tableView.dataSource = self
        tableView.delegate = self
        view.addSubview(tableView)
        if item != nil {
            title = "History"
            tableView.frame = view.bounds
            tableView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            tableView.register(UITableViewCell.self, forCellReuseIdentifier: "entry")
            navigationItem.backButtonDisplayMode = .minimal
        } else {
            view.backgroundColor = .systemBackground
            let bar = JournalFindBar(kind: kind)
            find = bar
            view.addSubview(bar)
            bar.field.delegate = self
            bar.field.addAction(UIAction { [weak self] _ in self?.changed() }, for: .editingChanged)
            bar.close.addAction(UIAction { [weak self] _ in self?.close?() }, for: .touchUpInside)
            bar.filter = { [weak self] next in
                guard let self, scope != next else { return }
                scope = next
                load(reset: true)
            }
            tableView.accessibilityIdentifier = "journal.results"
            tableView.register(JournalHitCell.self, forCellReuseIdentifier: "hit")
            tableView.keyboardDismissMode = .interactive
            tableView.isPrefetchingEnabled = false
            tableView.estimatedRowHeight = 0
            tableView.contentInsetAdjustmentBehavior = .never
            tableView.separatorInset = UIEdgeInsets(top: 0, left: 18, bottom: 0, right: 18)
            tableView.rowHeight = JournalHitCell.height(traitCollection)
            tableView.translatesAutoresizingMaskIntoConstraints = false
            bar.translatesAutoresizingMaskIntoConstraints = false
            let safe = view.safeAreaLayoutGuide
            NSLayoutConstraint.activate([
                bar.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
                bar.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
                bar.topAnchor.constraint(equalTo: safe.topAnchor),
                tableView.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
                tableView.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
                tableView.topAnchor.constraint(equalTo: bar.bottomAnchor),
                tableView.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor)
            ])
            registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (sheet: JournalSheet, _) in
                sheet.tableView.rowHeight = JournalHitCell.height(sheet.traitCollection)
                sheet.tableView.reloadData()
            }
        }
        if item != nil { load(reset: true) }
    }

    private func takeFocus() {
        guard !focused, let field = find?.field, field.window != nil, !isBeingDismissed else { return }
        focused = field.isFirstResponder || field.becomeFirstResponder()
        if focused { focusTrace.end() }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        if item != nil { navigationController?.setNavigationBarHidden(false, animated: animated) }
    }

    func resume() {
        guard started else { return }
        if let selectedHit, rows.indices.contains(selectedHit.row) {
            tableView.selectRow(at: selectedHit, animated: false, scrollPosition: .none)
            UIAccessibility.post(notification: .layoutChanged, argument: tableView.cellForRow(at: selectedHit))
        }
    }

    override func viewIsAppearing(_ animated: Bool) {
        super.viewIsAppearing(animated)
        guard item == nil, !started else { return }
        started = true
        // Attach the field first. Loading recents before the sheet has
        // keyboard geometry creates cells for an entire second viewport.
        takeFocus()
        load(reset: true)
    }
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        takeFocus()
        focusTrace.end()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        focusTrace.end()
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        textField.resignFirstResponder()
        return true
    }
    private func changed() {
        let next = find?.field.text?.trimmingCharacters(in: .journalSpaces) ?? ""
        guard query != next else { return }
        query = next
        load(reset: true)
    }

    private func load(reset: Bool) {
        if reset {
            selectedHit = nil
            task?.cancel()
            visible.values.forEach { $0.cancel() }
            visible.removeAll()
            // Leave the existing layout in place during the debounce. An old
            // hit must never open, including through VoiceOver.
            tableView.allowsSelection = false
            tableView.accessibilityElementsHidden = true
            more = false
            find?.searching()
        } else if loading || !more { return }
        let start = reset ? 0 : rows.count
        let edge = reset ? nil : rows.last?.entry.event
        loading = true
        task = Task { [weak self, query, store, item, scope] in
            do {
                let next: [JournalSearchHit]
                if let item {
                    let versions = try await store.history(item.id, limit: 31, skip: start)
                    next = versions.map { JournalSearchHit(entry: JournalEntry(event: $0, count: 1, tips: [$0.id])) }
                } else {
                    // Coalesce bursts before entering the SQLite actor.
                    // Clearing the field or opening recents stays immediate.
                    if reset && !query.isEmpty {
                        try await Task.sleep(for: .milliseconds(55))
                    }
                    next = try await store.search(query, kind: scope, edge: edge, limit: 31)
                }
                guard let self, !Task.isCancelled else { return }
                if reset { rows.removeAll(keepingCapacity: true) }
                rows.append(contentsOf: next.prefix(30))
                more = next.count > 30
                loading = false
                find?.finished()
                tableView.allowsSelection = true
                tableView.accessibilityElementsHidden = false
                if reset {
                    tableView.backgroundView = rows.isEmpty ? empty() : nil
                    tableView.reloadData()
                    if item == nil { tableView.setContentOffset(.zero, animated: false) }
                } else if rows.count > start {
                    let added = (start..<rows.count).map { IndexPath(row: $0, section: 0) }
                    UIView.performWithoutAnimation { self.tableView.insertRows(at: added, with: .none) }
                }
            } catch {
                guard let self, !Task.isCancelled else { return }
                loading = false
                find?.finished()
                if reset {
                    rows.removeAll()
                    tableView.allowsSelection = true
                    tableView.accessibilityElementsHidden = false
                    var state = UIContentUnavailableConfiguration.empty()
                    state.text = item == nil ? "Search unavailable" : "History unavailable"
                    state.secondaryText = error.localizedDescription
                    tableView.backgroundView = state.makeContentView()
                    tableView.reloadData()
                }
                if !reset { journalError(error) }
            }
        }
    }

    private func empty() -> UIView {
        let name = scope.map { JournalFindBar.name($0).lowercased() } ?? "entries"
        var state = UIContentUnavailableConfiguration.empty()
        if query.isEmpty {
            state.image = UIImage(systemName: "bubble.left")
            state.text = "No \(name) yet"
            state.secondaryText = scope == nil ? "Your recent entries will appear here." : nil
        } else {
            state.image = UIImage(systemName: "magnifyingglass")
            state.text = "No matches"
            state.secondaryText = kind == nil && scope != nil
                ? "Try a different word or search all entries." : "Try a different word or a shorter phrase."
        }
        return state.makeContentView()
    }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { rows.count }
    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let hit = rows[indexPath.row]
        if let item {
            let cell = tableView.dequeueReusableCell(withIdentifier: "entry", for: indexPath)
            let row = hit.entry
            let current = item.event.id == row.event.id
            let status = item.conflict && item.tips.contains(row.event.id) ? " · Concurrent edit" : (current ? " · Current" : "")
            var content = cell.defaultContentConfiguration()
            content.text = row.event.versionLabel + status
            content.textProperties.color = current ? .tintColor : .secondaryLabel
            content.textProperties.font = .preferredFont(forTextStyle: .caption1)
            content.textProperties.numberOfLines = 0
            let text = [row.body.title, row.body.text, row.body.transcript].compactMap { $0 }
                .filter { !$0.isEmpty }.joined(separator: "\n")
            content.secondaryText = text.isEmpty ? row.body.excerpt : text
            content.secondaryTextProperties.color = .label
            content.secondaryTextProperties.font = .preferredFont(forTextStyle: .body)
            content.secondaryTextProperties.numberOfLines = 2
            cell.contentConfiguration = content
            cell.accessoryType = .disclosureIndicator
            return cell
        }
        let cell = tableView.dequeueReusableCell(withIdentifier: "hit", for: indexPath) as! JournalHitCell
        cell.show(hit)
        return cell
    }
    func tableView(_ tableView: UITableView, willDisplay cell: UITableViewCell, forRowAt indexPath: IndexPath) {
        (cell as? JournalHitCell)?.setAccessible(true)
        guard tableView.allowsSelection, rows.indices.contains(indexPath.row) else { return }
        if indexPath.row >= rows.count - 4 { load(reset: false) }
        guard let cell = cell as? JournalHitCell else { return }
        let hit = rows[indexPath.row]
        let photo = hit.preview
        guard photo != nil || (!query.isEmpty && hit.entry.body.kind == .document && hit.snippet == nil) else { return }
        let key = ObjectIdentifier(cell)
        let scrolling = tableView.isDragging || tableView.isDecelerating
        visible[key]?.cancel()
        visible[key] = Task { [weak self, weak cell, store, query] in
            if scrolling { try? await Task.sleep(for: .milliseconds(60)) }
            guard !Task.isCancelled else { return }
            var image: UIImage?
            var match: JournalSnippet?
            if let photo {
                image = try? await JournalImages.shared.image(photo, in: store, preview: true, diameter: 160)
            } else {
                match = try? await store.passage(hit.entry.event, query: query)
            }
            guard let self, !Task.isCancelled else { return }
            visible[key] = nil
            guard let cell, self.tableView.indexPath(for: cell) == indexPath,
                  rows.indices.contains(indexPath.row), rows[indexPath.row].entry.event.id == hit.entry.event.id else { return }
            if let image { cell.thumbnail(image) }
            if let match {
                rows[indexPath.row].snippet = match
                cell.show(rows[indexPath.row])
            }
        }
    }
    func tableView(_ tableView: UITableView, didEndDisplaying cell: UITableViewCell, forRowAt indexPath: IndexPath) {
        // UIKit keeps old cells for reuse, even while the empty state is visible.
        (cell as? JournalHitCell)?.setAccessible(false)
        visible.removeValue(forKey: ObjectIdentifier(cell))?.cancel()
    }
    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        guard tableView.allowsSelection, rows.indices.contains(indexPath.row),
              !isBeingDismissed, navigationController?.isBeingDismissed != true else { return }
        let hit = rows[indexPath.row]
        let row = hit.entry
        let passage: String?
        if item == nil, case .body = hit.source, !query.isEmpty, row.body.kind != .document {
            passage = query
        } else { passage = nil }
        guard let item else {
            selectedHit = indexPath
            pick?(row, passage)
            return
        }
        let concurrent = item.conflict && item.tips.contains(row.event.id)
        let page = JournalRevision(store: store, event: row.event,
            others: concurrent ? item.tips.filter { $0 != row.event.id } : [])
        page.edit = { [weak self] combine in
            if combine { self?.resolve?(row.event) }
            else { self?.pick?(row, nil) }
        }
        navigationController?.pushViewController(page, animated: JournalChrome.moving)
    }
}

extension JournalRecord {
    var versionLabel: String {
        var format = Date.FormatStyle(date: .abbreviated, time: .standard)
        let zone = TimeZone(secondsFromGMT: offset * 60) ?? .current
        format.timeZone = zone
        let origin = source?.type ?? String(actor.prefix(8))
        return editDate.formatted(format) + " " + zone.identifier + " · " + origin
    }
}

// Editing always starts from the selected immutable event. A comparison
// reads the other live parents without publishing or mutating a draft.
final class JournalRevision: UIViewController {
    private let store: JournalLocal
    private let event: JournalRecord
    private let others: [String]
    private let text = UITextView()
    private var task: Task<Void, Never>?
    var edit: ((Bool) -> Void)?
    var editTitle = "Edit from here"

    init(store: JournalLocal, event: JournalRecord, others: [String] = []) {
        self.store = store
        self.event = event
        self.others = others
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }
    deinit { task?.cancel() }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        navigationController?.setNavigationBarHidden(false, animated: animated)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        text.isEditable = false
        text.adjustsFontForContentSizeCategory = true
        text.font = .preferredFont(forTextStyle: .body)
        text.textContainerInset = .init(top: 20, left: 16, bottom: 32, right: 16)
        text.frame = view.bounds
        text.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(text)
        navigationItem.rightBarButtonItem = UIBarButtonItem(title: editTitle, primaryAction: UIAction { [weak self] _ in
            self?.edit?(false)
        })
        if !others.isEmpty {
            let menu = UIMenu(children: [
                UIAction(title: "Compare versions", image: UIImage(systemName: "rectangle.split.2x1")) {
                    [weak self] _ in self?.load(compare: true)
                },
                UIAction(title: "Combine versions", image: UIImage(systemName: "arrow.triangle.merge")) {
                    [weak self] _ in self?.edit?(true)
                }
            ])
            navigationItem.rightBarButtonItems?.append(UIBarButtonItem(image: UIImage(systemName: "ellipsis"), menu: menu))
        }
        load(compare: false)
    }

    private func load(compare: Bool) {
        task?.cancel()
        task = Task { [weak self, store, event, others] in
            do {
                var versions = [event]
                if compare {
                    for id in others {
                        try Task.checkCancellation()
                        guard let version = try await store.event(id) else { throw JournalProblem.changed }
                        versions.append(version)
                    }
                }
                var parts = [String]()
                for version in versions {
                    try Task.checkCancellation()
                    let body = version.body
                    let full = body.kind == .document ? try await store.markdown(version) : body.text
                    let description = [body.title, body.label, full, body.transcript].compactMap { $0 }
                        .filter { !$0.isEmpty }.joined(separator: "\n\n")
                    parts.append(version.versionLabel + "\n\n" + (description.isEmpty ? body.excerpt : description))
                }
                guard !Task.isCancelled else { return }
                self?.text.text = parts.joined(separator: "\n\n────────\n\n")
            } catch {
                if !Task.isCancelled { self?.text.text = error.localizedDescription }
            }
        }
    }
}

// One keyboard target for the life of the sheet. Scrolling and changing
// scope never move the field, toggle a navigation bar or present another VC.
private final class JournalFindBar: UIView {
    let field = UISearchTextField()
    let close = JournalChrome.button("xmark", "Close search", "journal.search.close", size: 17)
    var filter: ((JournalKind?) -> Void)?
    private let surface = JournalChrome.glass()
    private let icon = UIImageView(image: JournalChrome.symbol("magnifyingglass", size: 17, weight: .medium))
    private let progress = UIActivityIndicatorView(style: .medium)
    private var delay: Task<Void, Never>?
    private let strip = UIScrollView()
    private let selection = UIView()
    private let options: [JournalKind?] = [nil, .photos, .voice, .document, .place]
    private var tabs = [UIButton]()

    static func name(_ kind: JournalKind) -> String {
        switch kind {
        case .text: return "Text"
        case .photos: return "Photos"
        case .voice: return "Voice messages"
        case .document: return "Documents"
        case .place: return "Locations"
        }
    }

    init(kind: JournalKind?) {
        super.init(frame: .zero)
        addSubview(surface)
        addSubview(close)
        let mark = UIView(frame: CGRect(x: 0, y: 0, width: 31, height: 44))
        mark.isUserInteractionEnabled = false
        mark.accessibilityElementsHidden = true
        icon.tintColor = .secondaryLabel
        icon.contentMode = .center
        for part in [icon, progress] {
            part.frame = mark.bounds
            mark.addSubview(part)
        }
        surface.contentView.addSubview(field)
        field.accessibilityIdentifier = "journal.search"
        field.placeholder = kind.map { "Search " + Self.name($0).lowercased() } ?? "Search Journal"
        field.accessibilityLabel = field.placeholder
        field.borderStyle = .none
        field.backgroundColor = .clear
        field.leftView = mark
        field.leftViewMode = .always
        field.clearButtonMode = .whileEditing
        field.returnKeyType = .search
        field.autocorrectionType = .no
        field.autocapitalizationType = .none
        field.spellCheckingType = .no
        field.smartDashesType = .no
        field.smartQuotesType = .no
        field.tintColor = JournalChrome.action
        if kind == nil {
            // Only narrow the source timeline. In Documents, for example,
            // a photo hit would not be a reachable landing destination.
            addSubview(strip)
            strip.showsHorizontalScrollIndicator = false
            strip.contentInsetAdjustmentBehavior = .never
            strip.addSubview(selection)
            selection.backgroundColor = .tertiarySystemFill
            selection.isUserInteractionEnabled = false
            for (index, scope) in options.enumerated() {
                let button = UIButton(type: .custom)
                let name = scope.map(Self.name) ?? "All"
                button.accessibilityLabel = name
                button.setTitle(scope == .voice ? "Voice" : name, for: .normal)
                button.setTitleColor(JournalChrome.secondary, for: .normal)
                button.setTitleColor(.label, for: .selected)
                button.setTitleColor(.tertiaryLabel, for: .highlighted)
                button.isSelected = index == 0
                button.accessibilityIdentifier = "journal.search." + (scope?.rawValue ?? "all")
                button.isPointerInteractionEnabled = true
                button.addAction(UIAction { [weak self] _ in self?.choose(index) }, for: .touchUpInside)
                strip.addSubview(button)
                tabs.append(button)
            }
        }
        fonts()
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (bar: JournalFindBar, _) in bar.fonts() }
    }
    required init?(coder: NSCoder) { fatalError() }
    deinit { delay?.cancel() }

    func searching() {
        delay?.cancel()
        delay = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(320))
            guard let self, !Task.isCancelled else { return }
            icon.isHidden = true
            progress.startAnimating()
        }
    }
    func finished() {
        delay?.cancel()
        progress.stopAnimating()
        icon.isHidden = false
    }
    private func choose(_ index: Int) {
        guard !tabs[index].isSelected else { return }
        for (i, button) in tabs.enumerated() { button.isSelected = i == index }
        setNeedsLayout()
        layoutIfNeeded()
        strip.scrollRectToVisible(tabs[index].frame, animated: JournalChrome.moving)
        filter?(options[index])
    }
    private func fonts() {
        field.font = .preferredFont(forTextStyle: .body, compatibleWith: traitCollection)
        let font = UIFontMetrics(forTextStyle: .footnote).scaledFont(for: .systemFont(ofSize: 14, weight: .medium),
                                                                   compatibleWith: traitCollection)
        for button in tabs { button.titleLabel?.font = font }
        invalidateIntrinsicContentSize()
        setNeedsLayout()
    }
    private var fieldHeight: CGFloat { max(44, ceil(field.font?.lineHeight ?? 20) + 14) }
    private var stripHeight: CGFloat {
        guard let font = tabs.first?.titleLabel?.font else { return 0 }
        return max(44, ceil(font.lineHeight) + 20)
    }
    override var intrinsicContentSize: CGSize {
        CGSize(width: UIView.noIntrinsicMetric, height: 16 + fieldHeight + (tabs.isEmpty ? 8 : 4 + stripHeight))
    }
    override func layoutSubviews() {
        super.layoutSubviews()
        let rtl = effectiveUserInterfaceLayoutDirection == .rightToLeft
        let inset = max(16, floor((bounds.width - 704) / 2))
        let width = max(1, bounds.width - 2 * inset)
        surface.frame = CGRect(x: inset + (rtl ? 52 : 0), y: 16, width: max(1, width - 52), height: fieldHeight)
        field.frame = surface.bounds.insetBy(dx: 7, dy: 0)
        close.frame = CGRect(x: rtl ? inset : bounds.width - inset - 44, y: surface.center.y - 22, width: 44, height: 44)
        guard !tabs.isEmpty else { return }
        let priorWidth = strip.bounds.width
        strip.frame = CGRect(x: inset, y: surface.frame.maxY + 4, width: width, height: stripHeight)
        let widths = tabs.map { max(44, ceil($0.intrinsicContentSize.width) + 18) }
        let total = widths.reduce(0, +)
        let space = max(2, min(10, floor((width - total) / CGFloat(tabs.count - 1))))
        let length = max(width, total + space * CGFloat(tabs.count - 1))
        let changed = priorWidth != width || strip.contentSize.width != length
        strip.contentSize = CGSize(width: length, height: stripHeight)
        var x: CGFloat = 0
        for (button, w) in zip(tabs, widths) {
            button.frame = CGRect(x: rtl ? length - x - w : x, y: 0, width: w, height: stripHeight)
            if button.isSelected {
                selection.frame = button.frame.insetBy(dx: 0, dy: 7)
                selection.layer.cornerRadius = selection.bounds.height / 2
                if changed { strip.scrollRectToVisible(button.frame, animated: false) }
            }
            x += w + space
        }
    }
}

private final class JournalHitCell: UITableViewCell {
    private let cover = UIImageView()
    private let main = UILabel()
    private let detail = UILabel()
    private let stamp = UILabel()
    private var emphasis: (UILabel, JournalSnippet)?
    private var markedWidth: CGFloat = 0

    static func height(_ traits: UITraitCollection) -> CGFloat {
        let line = ceil(UIFont.preferredFont(forTextStyle: .callout, compatibleWith: traits).lineHeight)
        let date = ceil(UIFont.preferredFont(forTextStyle: .caption1, compatibleWith: traits).lineHeight)
        let large = traits.preferredContentSizeCategory.isAccessibilityCategory
        return max(62, 20 + 2 * line + (large ? line + date + 5 : 0))
    }

    override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
        super.init(style: style, reuseIdentifier: reuseIdentifier)
        cover.clipsToBounds = true
        cover.layer.cornerRadius = 9
        cover.layer.cornerCurve = .continuous
        cover.tintColor = JournalChrome.secondary
        cover.backgroundColor = .tertiarySystemFill
        stamp.textColor = JournalChrome.secondary
        for view in [cover, main, detail, stamp] { contentView.addSubview(view) }
        accessibilityTraits = .button
    }

    func setAccessible(_ active: Bool) {
        isAccessibilityElement = active
        accessibilityElementsHidden = !active
        accessibilityIdentifier = active ? "journal.result" : nil
    }
    required init?(coder: NSCoder) { fatalError() }

    private func date(_ event: JournalRecord) -> String {
        var local = Calendar.autoupdatingCurrent
        local.timeZone = TimeZone(secondsFromGMT: event.offset * 60) ?? .current
        let now = Date.now
        if local.isDate(event.date, inSameDayAs: now) { return JournalChrome.clock(event) }
        let thisYear = local.isDate(event.date, equalTo: now, toGranularity: .year)
        var format = thisYear ? Date.FormatStyle().month(.abbreviated).day() : Date.FormatStyle(date: .numeric, time: .omitted)
        format.timeZone = local.timeZone
        return event.date.formatted(format)
    }

    func thumbnail(_ image: UIImage) {
        cover.contentMode = .scaleAspectFill
        cover.image = image
    }
    func show(_ hit: JournalSearchHit) {
        let body = hit.entry.body
        let event = hit.entry.event
        let font = UIFont.preferredFont(forTextStyle: .callout, compatibleWith: traitCollection)
        let large = traitCollection.preferredContentSizeCategory.isAccessibilityCategory
        var title: String?
        var icon: String?
        var text = body.text
        var kind: String?
        switch body.kind {
        case .text: break
        case .document:
            title = body.title
            kind = "Document"
            icon = "doc.text"
        case .photos:
            let count = body.photos?.count ?? 1
            kind = count == 1 ? "Photo" : "\(count) photos"
            if text.isEmpty { text = kind ?? "" }
            icon = "photo"
        case .voice:
            let seconds = Int((Double(body.duration ?? 0) / 1000).rounded())
            title = String(format: "Voice message · %d:%02d", seconds / 60, seconds % 60)
            if text.isEmpty { text = hit.entry.transcript ?? "" }
            icon = "waveform"
        case .place:
            title = body.label?.isEmpty == false ? body.label : "Location"
            icon = "mappin.and.ellipse"
        }
        cover.isHidden = icon == nil
        cover.contentMode = .center
        cover.image = icon.flatMap { JournalChrome.symbol($0, size: 20) }
        let summary = text.drop(while: \.isWhitespace).prefix(150).split(whereSeparator: \.isWhitespace).joined(separator: " ")
        main.font = title == nil ? font : .systemFont(ofSize: font.pointSize, weight: .medium)
        main.textColor = .label
        main.text = title ?? summary
        detail.font = .preferredFont(forTextStyle: .subheadline, compatibleWith: traitCollection)
        detail.textColor = JournalChrome.secondary
        detail.text = title == nil ? nil : summary
        emphasis = nil
        markedWidth = 0
        if let match = hit.snippet {
            let target: UILabel
            if case .heading = hit.source { target = main }
            else { target = title == nil ? main : detail }
            target.textColor = .label
            target.text = match.text
            emphasis = (target, match)
        }
        detail.isHidden = detail.text?.isEmpty != false
        main.numberOfLines = detail.isHidden ? (large ? 3 : 2) : 1
        detail.numberOfLines = large ? 2 : 1
        stamp.font = .preferredFont(forTextStyle: .caption1, compatibleWith: traitCollection)
        stamp.text = date(event)
        accessibilityLabel = [kind == main.text ? nil : kind, main.text, detail.text,
                              JournalChrome.dateText(event), JournalChrome.clock(event)]
            .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
        setNeedsLayout()
    }

    // Preserve the actual matched characters on a narrow row or at large
    // type sizes. Only the leading context may need to give up space.
    private func highlight(in width: CGFloat, firstLine: CGFloat) {
        guard let (target, match) = emphasis else { return }
        let available = target === main ? firstLine : width
        guard markedWidth != available else { return }
        markedWidth = available
        let font: UIFont = target.font
        let marked = NSMutableAttributedString(string: match.text, attributes: [.font: font])
        marked.addAttributes([.font: UIFont.systemFont(ofSize: font.pointSize, weight: .semibold),
                              .backgroundColor: UIColor.tertiarySystemFill], range: match.highlight)
        if let range = Range(match.highlight, in: match.text) {
            let lead = match.text[..<range.lowerBound]
            let allowance = target.numberOfLines > 1 ? 1.2 : 0.65
            if (String(lead) as NSString).size(withAttributes: [.font: font]).width > allowance * available {
                marked.replaceCharacters(in: NSRange(lead.startIndex..<lead.endIndex, in: match.text), with: "…")
            }
        }
        target.attributedText = marked
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let area = contentView.bounds
        let rtl = effectiveUserInterfaceLayoutDirection == .rightToLeft
        let large = traitCollection.preferredContentSizeCategory.isAccessibilityCategory
        let inset = max(18, floor((area.width - 700) / 2))
        func box(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) -> CGRect {
            CGRect(x: rtl ? area.width - x - w : x, y: y, width: w, height: h)
        }
        let x = inset + (cover.isHidden ? 0 : 54)
        let width = max(1, area.width - x - inset)
        let date = min(width * (large ? 1 : 0.38), ceil(stamp.intrinsicContentSize.width))
        let line = ceil(main.font.lineHeight), second = ceil(detail.font.lineHeight)
        let time = ceil(stamp.font.lineHeight)
        let available = max(1, width - (large ? 0 : date + 10))
        highlight(in: width, firstLine: available)
        // UILabel rounds its line fragments to display pixels independently.
        // At some text sizes two fragments are taller than twice lineHeight.
        let needed = detail.isHidden
            ? ceil(main.sizeThatFits(CGSize(width: available, height: .greatestFiniteMagnitude)).height) : line
        let h = detail.isHidden ? min((line + 1) * CGFloat(main.numberOfLines), needed + 1) : line
        let sub = detail.isHidden ? 0 : second * CGFloat(detail.numberOfLines) + 2
        let y = floor((area.height - h - sub - (large ? time + 5 : 0)) / 2)
        cover.frame = box(inset, large ? 11 : floor((area.height - 44) / 2), 44, 44)
        main.frame = box(x, y, available, h)
        detail.frame = box(x, y + h + 2, width, max(0, sub - 2))
        stamp.frame = large ? box(x, y + h + sub + 5, date, time)
            : box(area.width - inset - date, y + floor((line - time) / 2), date, time)
    }
}
#endif

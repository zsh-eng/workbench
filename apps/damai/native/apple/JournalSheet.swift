#if os(iOS)
import UIKit

// The same native table shows version records or matching message heads.
// The timeline remains mounted behind the detent and keeps its anchor.
final class JournalSheet: UITableViewController, UISearchResultsUpdating {
    let store: JournalLocal
    let kind: JournalKind?
    let item: JournalEntry?
    var pick: ((JournalEntry) -> Void)?
    var resolve: ((JournalRecord) -> Void)?
    private var rows: [JournalSearchHit] = []
    private var task: Task<Void, Never>?
    private var passages = [ObjectIdentifier: Task<Void, Never>]()
    private var loading = false
    private var more = false
    private var query = ""
    private let find = UISearchController(searchResultsController: nil)

    init(store: JournalLocal, kind: JournalKind? = nil, item: JournalEntry? = nil) {
        self.store = store
        self.kind = kind
        self.item = item
        super.init(style: .insetGrouped)
    }
    required init?(coder: NSCoder) { fatalError() }
    deinit {
        task?.cancel()
        passages.values.forEach { $0.cancel() }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = item == nil ? "Search Journal" : "History"
        tableView.keyboardDismissMode = .interactive
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "entry")
        navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in
            self?.dismiss(animated: true)
        })
        if item == nil {
            find.searchResultsUpdater = self
            find.searchBar.autocorrectionType = .no
            find.obscuresBackgroundDuringPresentation = false
            find.hidesNavigationBarDuringPresentation = false
            find.searchBar.placeholder = "Search entries"
            find.searchBar.autocapitalizationType = .none
            navigationItem.searchController = find
            navigationItem.hidesSearchBarWhenScrolling = false
            definesPresentationContext = true
        }
        load(reset: true)
    }
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if item == nil { find.searchBar.becomeFirstResponder() }
    }
    func updateSearchResults(for searchController: UISearchController) {
        let next = searchController.searchBar.text?.trimmingCharacters(in: .journalSpaces) ?? ""
        if query == next { return }
        query = next
        load(reset: true)
    }
    private func load(reset: Bool) {
        if reset {
            task?.cancel()
            passages.values.forEach { $0.cancel() }
            passages.removeAll()
            // Keep the sheet still while typing, but never open an entry
            // from a previous query, including through VoiceOver.
            tableView.allowsSelection = false
            tableView.accessibilityElementsHidden = true
            more = false
            contentUnavailableConfiguration = nil
        } else if loading || !more { return }
        let start = reset ? 0 : rows.count
        let edge = reset ? nil : rows.last?.entry.event
        loading = true
        task = Task { [weak self, query, store, item, kind] in
            do {
                let next: [JournalSearchHit]
                if let item {
                    let versions = try await store.history(item.id, limit: 31, skip: start)
                    next = versions.map { JournalSearchHit(entry: JournalEntry(event: $0, count: 1, tips: [$0.id])) }
                } else {
                    if reset && !query.isEmpty { try await Task.sleep(for: .milliseconds(120)) }
                    next = try await store.search(query, kind: kind, edge: edge, limit: 31)
                }
                guard let self, !Task.isCancelled else { return }
                if reset { rows.removeAll(keepingCapacity: true) }
                rows.append(contentsOf: next.prefix(30))
                more = next.count > 30
                loading = false
                tableView.allowsSelection = true
                tableView.accessibilityElementsHidden = false
                if rows.isEmpty {
                    var state = UIContentUnavailableConfiguration.search()
                    state.text = query.isEmpty ? "No entries" : "No results"
                    contentUnavailableConfiguration = state
                } else { contentUnavailableConfiguration = nil }
                tableView.reloadData()
                if reset && !rows.isEmpty && !query.isEmpty {
                    tableView.scrollToRow(at: IndexPath(row: 0, section: 0), at: .top, animated: false)
                }
            } catch {
                guard let self, !Task.isCancelled else { return }
                loading = false
                if reset {
                    rows.removeAll()
                    tableView.allowsSelection = true
                    tableView.accessibilityElementsHidden = false
                    tableView.reloadData()
                }
                journalError(error)
            }
        }
    }
    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { rows.count }
    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "entry", for: indexPath)
        configure(cell, rows[indexPath.row])
        if indexPath.row >= rows.count-4 { load(reset: false) }
        return cell
    }
    private func configure(_ cell: UITableViewCell, _ hit: JournalSearchHit) {
        let row = hit.entry
        var content = cell.defaultContentConfiguration()
        let date = item == nil ? row.event.date : row.event.editDate
        let current = item?.event.id == row.event.id
        let concurrent = !current && item?.conflict == true && item?.tips.contains(row.event.id) == true
        let status = current ? " · Current" : (concurrent ? " · Concurrent edit" : "")
        content.text = date.formatted(date: .abbreviated, time: .standard) + status
        content.textProperties.color = current ? .tintColor : .secondaryLabel
        content.textProperties.font = .preferredFont(forTextStyle: .caption1)
        if concurrent { content.textProperties.numberOfLines = 0 }
        if let match = hit.snippet {
            if let title = row.body.title, !match.text.contains(title) {
                content.text = (content.text ?? "") + " · " + title
                content.textProperties.numberOfLines = 1
            }
            let text = NSMutableAttributedString(string: match.text)
            let size = UIFont.preferredFont(forTextStyle: .body).pointSize
            text.addAttributes([.font: UIFont.systemFont(ofSize: size, weight: .semibold),
                                .foregroundColor: UIColor.tintColor], range: match.highlight)
            content.secondaryAttributedText = text
        } else {
            let text = (row.body.title.map { $0 + "\n" } ?? "") + row.body.text
            content.secondaryText = text.isEmpty ? row.body.excerpt : text
        }
        content.secondaryTextProperties.color = .label
        content.secondaryTextProperties.font = .preferredFont(forTextStyle: .body)
        content.secondaryTextProperties.numberOfLines = item == nil ? 3 : 0
        cell.contentConfiguration = content
        cell.accessoryType = .disclosureIndicator
    }
    override func tableView(_ tableView: UITableView, willDisplay cell: UITableViewCell, forRowAt indexPath: IndexPath) {
        guard item == nil, !query.isEmpty, tableView.allowsSelection, rows.indices.contains(indexPath.row) else { return }
        let hit = rows[indexPath.row]
        guard hit.entry.body.kind == .document, hit.snippet == nil else { return }
        let key = ObjectIdentifier(cell)
        let scrolling = tableView.isDragging || tableView.isDecelerating
        passages[key]?.cancel()
        passages[key] = Task { [weak self, weak cell, store, query] in
            if scrolling { try? await Task.sleep(for: .milliseconds(60)) }
            guard !Task.isCancelled else { return }
            let match = try? await store.passage(hit.entry.event, query: query)
            guard let self, !Task.isCancelled else { return }
            passages[key] = nil
            guard let match, let cell, self.tableView.indexPath(for: cell) == indexPath,
                  rows.indices.contains(indexPath.row), rows[indexPath.row].entry.event.id == hit.entry.event.id else { return }
            rows[indexPath.row].snippet = match
            configure(cell, rows[indexPath.row])
        }
    }
    override func tableView(_ tableView: UITableView, didEndDisplaying cell: UITableViewCell, forRowAt indexPath: IndexPath) {
        passages.removeValue(forKey: ObjectIdentifier(cell))?.cancel()
    }
    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        guard tableView.allowsSelection, rows.indices.contains(indexPath.row) else { return }
        let row = rows[indexPath.row].entry
        let go = { [weak self] in
            guard let self else { return }
            let callback = self.pick
            self.navigationController?.dismiss(animated: true) { callback?(row) }
        }
        if let item {
            let menu = UIAlertController(title: nil, message: nil, preferredStyle: .actionSheet)
            menu.addAction(UIAlertAction(title: row.body.kind == .document ? "Read document" : "Edit from this version", style: .default) { _ in go() })
            if item.conflict && item.tips.contains(row.event.id) {
                menu.addAction(UIAlertAction(title: "Combine versions", style: .default) { [weak self] _ in
                    let callback = self?.resolve
                    self?.navigationController?.dismiss(animated: true) { callback?(row.event) }
                })
            }
            menu.addAction(UIAlertAction(title: "Cancel", style: .cancel))
            menu.popoverPresentationController?.sourceView = tableView.cellForRow(at: indexPath)
            present(menu, animated: true)
        } else {
            find.isActive = false
            go()
        }
    }
}
#endif

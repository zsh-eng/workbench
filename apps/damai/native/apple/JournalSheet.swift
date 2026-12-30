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
    private var rows: [JournalEntry] = []
    private var task: Task<Void, Never>?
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
        if reset { task?.cancel() }
        else if loading || !more { return }
        let existing = reset ? [] : rows
        loading = true
        task = Task { [weak self] in
            guard let self else { return }
            do {
                let next: [JournalEntry]
                if let item {
                    let versions = try await store.history(item.id, limit: 31, skip: existing.count)
                    next = versions.map { JournalEntry(event: $0, count: 1, tips: [$0.id]) }
                } else {
                    next = try await store.page(kind: kind, edge: existing.last?.event, limit: 31, query: query).reversed()
                }
                guard !Task.isCancelled else { return }
                rows = existing + next.prefix(30)
                more = next.count > 30
                loading = false
                if rows.isEmpty {
                    var state = UIContentUnavailableConfiguration.search()
                    state.text = query.isEmpty ? "No entries" : "No results"
                    contentUnavailableConfiguration = state
                } else { contentUnavailableConfiguration = nil }
                tableView.reloadData()
            } catch {
                guard !Task.isCancelled else { return }
                loading = false
                journalError(error)
            }
        }
    }
    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { rows.count }
    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "entry", for: indexPath)
        let row = rows[indexPath.row]
        var content = cell.defaultContentConfiguration()
        let date = item == nil ? row.event.date : row.event.editDate
        let current = item?.event.id == row.event.id
        content.text = date.formatted(date: .abbreviated, time: .standard) + (current ? " · Current" : "")
        content.textProperties.color = current ? .tintColor : .secondaryLabel
        content.textProperties.font = .preferredFont(forTextStyle: .caption1)
        let text = (row.body.title.map { $0 + "\n" } ?? "") + row.body.text
        content.secondaryText = text.isEmpty ? row.body.excerpt : text
        content.secondaryTextProperties.color = .label
        content.secondaryTextProperties.font = .preferredFont(forTextStyle: .body)
        content.secondaryTextProperties.numberOfLines = item == nil ? 3 : 0
        cell.contentConfiguration = content
        cell.accessoryType = .disclosureIndicator
        if indexPath.row >= rows.count-4 { load(reset: false) }
        return cell
    }
    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        let row = rows[indexPath.row]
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

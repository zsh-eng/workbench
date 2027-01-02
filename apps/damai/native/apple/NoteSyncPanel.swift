#if os(iOS)
import UIKit

/// A single explicit exchange. The vault remembers its hub, never the key.
/// The editor is checkpointed before this panel opens. Keep the sheet up
/// through refresh even when a failed transfer committed only part of a page.
@MainActor
final class NoteSyncPanel: UITableViewController, UITextFieldDelegate {
    private let store: NativeVault
    private let profile: NativeVault.Profile
    private let refresh: @MainActor () async throws -> Void
    private let address = UITextField()
    private let key = UITextField()
    private let summary = UITableViewCell()
    private let action = UITableViewCell()
    private var fields = [UITableViewCell]()
    private var loaded: NoteSyncStatus?
    private var task: Task<Void, Never>?
    private var refreshing = false
    private var detail: String?
    private var review: (hub: String, rescan: Bool)?

    init(store: NativeVault, profile: NativeVault.Profile, refresh: @escaping @MainActor () async throws -> Void) {
        self.store = store
        self.profile = profile
        self.refresh = refresh
        super.init(style: .insetGrouped)
        title = "Sync Notes"
    }

    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        summary.selectionStyle = .none
        address.keyboardType = .URL
        address.returnKeyType = .next
        key.isSecureTextEntry = true
        key.keyboardType = .asciiCapable
        key.returnKeyType = .go
        fields = [field(address, "Hub address"), field(key, "Pairing key")]
        update()
        Task { await reload() }
    }

    private func field(_ input: UITextField, _ hint: String) -> UITableViewCell {
        let cell = UITableViewCell()
        cell.selectionStyle = .none
        input.placeholder = hint
        input.accessibilityLabel = hint
        input.autocorrectionType = .no
        input.autocapitalizationType = .none
        input.smartQuotesType = .no
        input.smartDashesType = .no
        input.font = .preferredFont(forTextStyle: .body)
        input.adjustsFontForContentSizeCategory = true
        input.delegate = self
        input.addAction(UIAction { [weak self] _ in
            if self?.review != nil { self?.detail = nil }
            self?.review = nil
            self?.update()
        }, for: .editingChanged)
        input.translatesAutoresizingMaskIntoConstraints = false
        cell.contentView.addSubview(input)
        let guide = cell.contentView.layoutMarginsGuide
        NSLayoutConstraint.activate([
            input.leadingAnchor.constraint(equalTo: guide.leadingAnchor),
            input.trailingAnchor.constraint(equalTo: guide.trailingAnchor),
            input.topAnchor.constraint(equalTo: cell.contentView.topAnchor),
            input.bottomAnchor.constraint(equalTo: cell.contentView.bottomAnchor),
            input.heightAnchor.constraint(greaterThanOrEqualToConstant: 46)
        ])
        return cell
    }

    private func reload() async {
        do {
            loaded = try await store.syncStatus(profile: profile.id)
            if let bound = loaded?.address { address.text = bound }
        } catch {
            loaded = nil
            detail = error.localizedDescription
        }
        update()
        tableView.reloadData()
    }

    private var ready: Bool { loaded != nil && task == nil && address.hasText && key.hasText }

    private func update() {
        let running = task != nil
        navigationController?.isModalInPresentation = running
        navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: running ? .cancel : .close,
            primaryAction: UIAction { [weak self] _ in
                guard let self, !refreshing else { return }
                if let task { task.cancel() }
                else { dismiss(animated: true) }
            })
        navigationItem.rightBarButtonItem?.isEnabled = !refreshing
        // A same-ID backup can overtake an old cursor before another sync.
        // Keep deliberate full reconciliation available in the overflow menu.
        if loaded?.hub != nil {
            let rescan = UIAction(title: "Rescan vault…", image: UIImage(systemName: "arrow.clockwise"),
                                  attributes: ready ? [] : [.disabled]) { [weak self] _ in self?.start(rescan: true) }
            navigationItem.leftBarButtonItem = UIBarButtonItem(image: UIImage(systemName: "ellipsis.circle"),
                                                                menu: UIMenu(children: [rescan]))
            navigationItem.leftBarButtonItem?.accessibilityLabel = "Sync options"
        }
        address.isEnabled = !running && loaded?.address == nil
        address.textColor = address.isEnabled ? .label : .secondaryLabel
        key.isEnabled = !running
        var config = summary.defaultContentConfiguration()
        config.text = profile.name
        var lines = [String]()
        if let detail { lines.append(detail) }
        if let loaded, loaded.pending > 0 && !running { lines.append("\(loaded.pending) waiting to upload") }
        if let hub = loaded?.hub { lines.append("Hub · \(hub.prefix(8))") }
        config.secondaryText = lines.joined(separator: "\n")
        config.secondaryTextProperties.color = .secondaryLabel
        config.textToSecondaryTextVerticalPadding = 5
        summary.contentConfiguration = config
        var button = action.defaultContentConfiguration()
        button.text = running ? "Syncing…" : loaded?.hub == nil ? "Review connection…" : "Sync now"
        if let review { button.text = review.rescan ? "Confirm rescan" : "Confirm sync" }
        button.textProperties.color = ready ? .tintColor : .tertiaryLabel
        action.contentConfiguration = button
        action.selectionStyle = ready ? .default : .none
        action.accessibilityTraits = ready ? [.button] : [.button, .notEnabled]
    }

    override func numberOfSections(in tableView: UITableView) -> Int { 2 }
    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        section == 0 ? 1 : 3
    }
    override func tableView(_ tableView: UITableView, cellForRowAt path: IndexPath) -> UITableViewCell {
        if path.section == 0 { return summary }
        return path.row < 2 ? fields[path.row] : action
    }
    override func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        section == 0 ? nil : "Sync runs only when you ask. The hub can read this vault, including Trash and attachments. Journal stays separate. Your key is forgotten when you close this screen."
    }
    override func tableView(_ tableView: UITableView, didSelectRowAt path: IndexPath) {
        tableView.deselectRow(at: path, animated: true)
        guard path.section == 1 else { return }
        if path.row < 2 { _ = [address, key][path.row].becomeFirstResponder() }
        else { start(rescan: false) }
    }
    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        if textField === address { key.becomeFirstResponder() } else { start(rescan: false) }
        return false
    }

    private func start(rescan: Bool) {
        guard ready else { return }
        view.endEditing(true)
        do {
            let pair = try NotePair(address: address.text ?? "", token: key.text ?? "")
            if let review, !rescan {
                self.review = nil
                exchange(pair, review.hub, rescan: review.rescan)
                return
            }
            if let hub = loaded?.hub {
                if rescan { confirm(pair, hub, rescan: true) } else { exchange(pair, hub, rescan: false) }
                return
            }
            detail = "Checking the hub…"
            task = Task {
                do {
                    let hub = try await pair.identify()
                    try Task.checkCancellation()
                    detail = nil
                    confirm(pair, hub, rescan: false)
                } catch { detail = Task.isCancelled ? "Cancelled" : error.localizedDescription }
                task = nil
                update()
            }
        } catch { detail = error.localizedDescription }
        update()
    }

    private func confirm(_ pair: NotePair, _ hub: String, rescan: Bool) {
        let description = rescan
            ? "Merge from the beginning and upload every local file again, including Trash. Only do this if you trust the restored hub."
            : "Merge this entire vault with the hub, including history, Trash and attachments. This vault will remember this hub’s identity."
        review = (hub, rescan)
        detail = "\(pair.address)\n\(hub)\n\n\(description)"
        update()
        tableView.reloadData()
        tableView.scrollRectToVisible(summary.frame, animated: JournalChrome.moving)
        UIAccessibility.post(notification: .layoutChanged, argument: summary)
    }

    private func progress(_ received: Int, _ sent: Int) {
        detail = "\(received) received · \(sent) sent"
        update()
    }

    private func exchange(_ pair: NotePair, _ hub: String, rescan: Bool) {
        guard task == nil else { return }
        detail = "Checking for changes…"
        task = Task {
            do {
                try await store.syncNotes(profile: profile.id, pair: pair, expecting: hub, rescan: rescan) { [weak self] received, sent in
                    await self?.progress(received, sent)
                }
                detail = "Synced at " + Date().formatted(date: .omitted, time: .shortened)
            } catch {
                detail = Task.isCancelled ? "Cancelled. Sync again to continue." : error.localizedDescription
            }
            // Refresh on a fresh task so cancellation cannot leave the
            // workspace presenting stale text above an advanced store.
            refreshing = true
            update()
            do { try await Task { try await self.refresh() }.value }
            catch { detail = error.localizedDescription }
            refreshing = false
            task = nil
            await reload()
        }
        update()
    }
}
#endif

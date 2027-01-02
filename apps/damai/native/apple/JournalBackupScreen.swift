#if os(iOS)
import UIKit
import UniformTypeIdentifiers

private extension JournalLocal {
    func backupCount() throws -> Int {
        guard let n = try database().one("SELECT count(*) FROM heads").flatMap(Int.init) else {
            throw JournalProblem.storage
        }
        return n
    }
}

// Only the native picker sees the archive. No entry or pairing detail is
// returned to the Notes web view, a vault export or the agent bridge.
final class JournalBackupScreen: UITableViewController, UIDocumentPickerDelegate {
    private let link: JournalLink
    private let preview: Bool
    var running: Bool { work != nil }
    private let status = UITableViewCell()
    private let transfer = UITableViewCell()
    private let connection = UITableViewCell()
    private var count: Int?
    private var receipt: String?
    private var problem: String?
    private var checking: Task<Void, Never>?
    private var work: Task<Void, Never>?
    private var statusDelay: Task<Void, Never>?
    private var activity: String?
    private var outgoing: JournalStagedBackup?

    init(link: JournalLink, preview: Bool) {
        self.link = link
        self.preview = preview
        super.init(style: .insetGrouped)
    }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Sync & backup"
        navigationItem.backButtonDisplayMode = .minimal
        status.selectionStyle = .none
        NotificationCenter.default.addObserver(self, selector: #selector(update), name: JournalLink.stateChanged, object: link)
        NotificationCenter.default.addObserver(self, selector: #selector(recount), name: JournalLink.contentChanged, object: link)
        update()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        navigationController?.setNavigationBarHidden(false, animated: animated)
        recount()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if isMovingFromParent || navigationController == nil {
            work?.cancel()
            checking?.cancel()
            cleanup()
        }
    }

    private var restoring: Bool {
        count == 0 && link.address == nil && link.counts?.hub == nil && link.pairingTicket != nil && !preview
    }

    @objc private func recount() {
        checking?.cancel()
        checking = Task { [weak self] in
            guard let self else { return }
            do {
                let n = try await link.store.backupCount()
                await link.check()
                guard !Task.isCancelled else { return }
                count = n
                problem = nil
            } catch { if !Task.isCancelled { problem = error.localizedDescription } }
            update()
        }
    }

    @objc private func update() {
        var state = status.defaultContentConfiguration()
        state.text = preview ? "Sample Journal" : (link.address ?? "On this device")
        var details = [String]()
        if let count { details.append(count == 1 ? "1 entry" : "\(count.formatted()) entries") }
        if link.counts?.backfilling == true { details.append("Earlier entries to download") }
        if let files = link.counts?.missing, files > 0 { details.append("\(files) to download") }
        state.secondaryText = ([details.joined(separator: " · "), problem ?? link.problem ?? receipt]
            .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
        if state.secondaryText?.isEmpty != false { state.secondaryText = "\u{a0}" }
        state.secondaryTextProperties.color = .secondaryLabel
        state.textToSecondaryTextVerticalPadding = 4
        status.contentConfiguration = state

        var file = transfer.defaultContentConfiguration()
        let available = count != nil && problem == nil && (restoring || count != 0)
        file.text = activity ?? (count == nil ? "Journal backup" : restoring ? "Restore from File…" : "Back Up to File")
        file.image = UIImage(systemName: restoring ? "arrow.up.doc" : "arrow.down.doc")
        file.imageProperties.preferredSymbolConfiguration = .init(pointSize: 16, weight: .regular)
        file.imageProperties.tintColor = available ? .label : .tertiaryLabel
        file.textProperties.color = available ? .label : .tertiaryLabel
        transfer.contentConfiguration = file
        transfer.accessibilityIdentifier = restoring ? "journal.restore" : "journal.backup"
        transfer.accessibilityTraits = available && work == nil ? [.button] : [.button, .notEnabled]
        if work == nil && activity == nil { transfer.accessoryView = nil }

        var sync = connection.defaultContentConfiguration()
        sync.text = link.address == nil ? "Connect to a Hub" : "Manage Sync"
        sync.image = UIImage(systemName: "icloud")
        sync.imageProperties.preferredSymbolConfiguration = .init(pointSize: 16, weight: .regular)
        sync.imageProperties.tintColor = .label
        connection.contentConfiguration = sync
        connection.accessoryType = .disclosureIndicator
        connection.accessibilityTraits = .button
        connection.accessibilityIdentifier = "journal.connect"
    }

    override func numberOfSections(in tableView: UITableView) -> Int { 2 }
    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        section == 0 || preview ? 1 : 2
    }
    override func tableView(_ tableView: UITableView, cellForRowAt path: IndexPath) -> UITableViewCell {
        if path.section == 0 { return status }
        return path.row == 0 ? transfer : connection
    }
    override func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        guard section == 1 else { return nil }
        return "Journal backups include earlier versions and original files. Keep the unencrypted file private. Drafts stay on this device."
    }
    override func tableView(_ tableView: UITableView, didSelectRowAt path: IndexPath) {
        tableView.deselectRow(at: path, animated: true)
        guard path.section == 1, work == nil else { return }
        if path.row == 1, !preview {
            navigationController?.pushViewController(JournalPairScreen(link: link), animated: true)
        } else if restoring {
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [UTType(filenameExtension: "tar") ?? .data], asCopy: true)
            picker.delegate = self
            present(picker, animated: true)
        } else if let count, count > 0, problem == nil {
            run("Preparing Backup…") { try await $0.export() }
        }
    }

    private func run(_ title: String, _ block: @escaping @MainActor (JournalBackupScreen) async throws -> Void) {
        guard work == nil else { return }
        receipt = nil
        navigationItem.hidesBackButton = true
        navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { [weak self] _ in
            self?.work?.cancel()
        })
        statusDelay = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(200))
            guard let self, !Task.isCancelled else { return }
            let spinner = UIActivityIndicatorView(style: .medium)
            spinner.startAnimating()
            transfer.accessoryView = spinner
            activity = title
            update()
        }
        work = Task { [self] in
            defer {
                statusDelay?.cancel()
                activity = nil
                work = nil
                navigationItem.hidesBackButton = false
                navigationItem.rightBarButtonItem = nil
                update()
                recount()
            }
            do { try await block(self) }
            catch is CancellationError { cleanup() }
            catch {
                cleanup()
                if !Task.isCancelled { journalError(error) }
            }
        }
    }

    private func cleanup() {
        outgoing = nil
    }

    private func export() async throws {
        let transfer = try JournalStaging.live.exporting()
        outgoing = transfer
        let url = transfer.url
        _ = try await link.store.backup(to: url)
        try Task.checkCancellation()
        guard view.window != nil && presentedViewController == nil else { throw CancellationError() }
        let picker = UIDocumentPickerViewController(forExporting: [url], asCopy: true)
        picker.delegate = self
        present(picker, animated: true)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        cleanup()
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        if outgoing != nil {
            cleanup()
            if !urls.isEmpty { receipt = "Backup saved" }
            update()
            return
        }
        guard urls.count == 1, let url = urls.first else { return }
        let copy: JournalStagedBackup
        do { copy = try JournalStaging.live.importingCopy(url) }
        catch { journalError(error); return }
        guard restoring else { return }
        let open: () -> Void = { [weak self] in
            self?.run("Checking Backup…") { screen in
                let info = try await screen.link.store.inspectBackup(at: copy.url)
                try Task.checkCancellation()
                screen.confirm(copy, info)
            }
        }
        if let transition = controller.transitionCoordinator, transition.animate(alongsideTransition: nil, completion: { _ in
            open()
        }) { return }
        open()
    }

    private func confirm(_ copy: JournalStagedBackup, _ info: JournalBackupInfo) {
        guard view.window != nil, presentedViewController == nil else { return }
        let date = Date(timeIntervalSince1970: Double(info.savedAt)/1000)
        let summary = [info.entries == 1 ? "1 entry" : "\(info.entries.formatted()) entries",
                       info.revisions == 1 ? "1 version" : "\(info.revisions.formatted()) versions",
                       info.files == 1 ? "1 file" : "\(info.files.formatted()) files"].joined(separator: " · ")
        let review = UITableViewController(style: .insetGrouped)
        review.title = "Review backup"
        var state = UIContentUnavailableConfiguration.empty()
        state.image = UIImage(systemName: "arrow.up.doc")
        state.text = date.formatted(date: .long, time: .shortened)
        state.secondaryText = summary + "\n\nRestore into the empty Journal on this device. Notes stays separate. Entries remain local until you connect a Journal hub."
        state.button.title = "Restore Journal"
        state.buttonProperties.primaryAction = UIAction { [weak self, weak review] _ in
            guard let review, review.navigationController?.topViewController === review else { return }
            review.navigationController?.popViewController(animated: false)
            self?.run("Restoring…") { screen in
                try await screen.link.restore(copy.url, expected: info)
                screen.count = info.entries
                screen.receipt = "Restored"
                UINotificationFeedbackGenerator().notificationOccurred(.success)
            }
        }
        review.contentUnavailableConfiguration = state
        navigationController?.pushViewController(review, animated: JournalChrome.moving)
    }
}
#endif

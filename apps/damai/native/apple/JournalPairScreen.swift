#if os(iOS)
import UIKit

final class JournalPairScreen: UITableViewController, UITextFieldDelegate {
    private let link: JournalLink
    private let address = UITextField()
    private let key = UITextField()
    private let status = UITableViewCell(style: .subtitle, reuseIdentifier: nil)
    private let action = UITableViewCell()
    private var fields: [UITableViewCell] = []
    private var paired = false

    init(link: JournalLink) {
        self.link = link
        super.init(style: .insetGrouped)
    }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Journal sync"
        navigationItem.largeTitleDisplayMode = .never
        tableView.keyboardDismissMode = .interactive
        address.text = link.setupOrigin?.absoluteString
        status.selectionStyle = .none
        address.keyboardType = .URL
        address.returnKeyType = .next
        key.keyboardType = .asciiCapable
        key.isSecureTextEntry = true
        key.returnKeyType = .go
        fields = [field(address, "Hub address"), field(key, "Pairing key")]
        NotificationCenter.default.addObserver(self, selector: #selector(update), name: JournalLink.stateChanged, object: link)
        paired = link.address != nil
        update()
        Task { await link.check() }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        key.text = ""
        update()
    }

    private func field(_ input: UITextField, _ title: String) -> UITableViewCell {
        let cell = UITableViewCell()
        input.placeholder = title
        input.accessibilityLabel = title
        input.font = .preferredFont(forTextStyle: .body)
        input.adjustsFontForContentSizeCategory = true
        input.autocorrectionType = .no
        input.autocapitalizationType = .none
        input.smartQuotesType = .no
        input.smartDashesType = .no
        input.spellCheckingType = .no
        input.clearButtonMode = .whileEditing
        input.delegate = self
        input.addAction(UIAction { [weak self, weak input] _ in
            if let self, let input, input === self.address {
                self.link.setupOrigin = JournalPairing.setupOrigin(input.text ?? "")
            }
            self?.reviewing = nil
            self?.validation = nil
            self?.update()
        }, for: .editingChanged)
        input.translatesAutoresizingMaskIntoConstraints = false
        cell.contentView.addSubview(input)
        cell.selectionStyle = .none
        NSLayoutConstraint.activate([
            input.leadingAnchor.constraint(equalTo: cell.contentView.layoutMarginsGuide.leadingAnchor),
            input.trailingAnchor.constraint(equalTo: cell.contentView.layoutMarginsGuide.trailingAnchor),
            input.topAnchor.constraint(equalTo: cell.contentView.topAnchor),
            input.bottomAnchor.constraint(equalTo: cell.contentView.bottomAnchor),
            input.heightAnchor.constraint(greaterThanOrEqualToConstant: 46)
        ])
        return cell
    }

    private var reviewing: UUID?
    private var validation: String?

    private var canUse: Bool {
        if paired { return !link.running }
        return address.hasText && key.hasText && link.pairingTicket != nil
    }

    @objc private func update() {
        if link.address != nil { key.text = "" }
        let changed = paired != (link.address != nil)
        paired = link.address != nil
        var configuration = status.defaultContentConfiguration()
        var lines = [String]()
        if let endpoint = link.address {
            configuration.text = endpoint
            if link.running { lines.append("Syncing…") }
            else if let last = link.last {
                lines.append("Last synced " + last.formatted(date: .abbreviated, time: .shortened))
            }
        } else {
            configuration.text = "On this device"
            lines.append("Journal is separate from Notes and vault exports.")
        }
        if reviewing != link.pairingTicket || paired { reviewing = nil }
        if reviewing != nil {
            configuration.text = address.text
            lines.append("Connect every window to this hub and exchange all Journal entries, versions and original files, including photo metadata. Drafts stay on this device.")
        }
        if let validation { lines.append(validation) }
        if let issue = link.problem { lines.append(issue) }
        if let counts = link.counts, paired || counts.hub != nil {
            if counts.pending > 0 { lines.append("\(counts.pending) waiting to upload") }
            if counts.missing > 0 { lines.append("\(counts.missing) waiting to download") }
            if counts.backfilling { lines.append("Earlier entries still to download") }
        }
        configuration.secondaryText = lines.joined(separator: "\n")
        configuration.secondaryTextProperties.color = .secondaryLabel
        configuration.textToSecondaryTextVerticalPadding = 4
        status.contentConfiguration = configuration
        var label = action.defaultContentConfiguration()
        label.text = paired ? "Sync now" : (reviewing == nil ? "Review connection" : "Connect Journal")
        label.textProperties.color = canUse ? .tintColor : .tertiaryLabel
        action.contentConfiguration = label
        action.selectionStyle = canUse ? .default : .none
        action.accessibilityTraits = canUse ? [.button] : [.button, .notEnabled]
        if changed { tableView.reloadData() }
    }

    override func numberOfSections(in tableView: UITableView) -> Int { 2 }
    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        section == 0 ? 1 : (paired ? 2 : 3)
    }
    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        if indexPath.section == 0 { return status }
        if !paired { return indexPath.row < 2 ? fields[indexPath.row] : action }
        if indexPath.row == 0 { return action }
        let cell = UITableViewCell()
        var style = cell.defaultContentConfiguration()
        style.text = "Disconnect"
        style.textProperties.color = .systemRed
        cell.contentConfiguration = style
        cell.accessibilityTraits = .button
        return cell
    }

    override func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        guard section == 1 else { return nil }
        if paired { return "Connected until you disconnect or quit Damai. Your entries stay on this device." }
        return "Use your own Journal hub. Only connect to an address you trust. This session syncs every window on this device."
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        if textField === address { key.becomeFirstResponder() }
        else if canUse { confirm() }
        return false
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        guard indexPath.section == 1 else { return }
        if paired && indexPath.row == 1 { link.disconnect() }
        else if canUse {
            if paired { link.sync() }
            else if indexPath.row == 2 { confirm() }
        }
    }

    private func confirm() {
        guard let ticket = link.pairingTicket, !paired, presentedViewController == nil else { return }
        let pair = JournalPairing(address: (address.text ?? "").trimmingCharacters(in: .journalSpaces),
                                  token: (key.text ?? "").trimmingCharacters(in: .journalSpaces))
        do { _ = try pair.endpoint() } catch {
            validation = error.localizedDescription
            update()
            tableView.reloadData()
            return
        }
        view.endEditing(true)
        guard reviewing == ticket else {
            reviewing = ticket
            update()
            tableView.reloadData()
            tableView.scrollRectToVisible(status.frame, animated: JournalChrome.moving)
            UIAccessibility.post(notification: .layoutChanged, argument: status)
            return
        }
        reviewing = nil
        key.text = ""
        update()
        link.pair(pair, ticket: ticket)
    }
}
#endif

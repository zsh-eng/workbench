#if os(iOS)
import UIKit
import WebKit

/// Native presentation of the same ranked rows that run in the workspace.
/// A session owns one presentation, including mode changes and IME updates.
@MainActor
final class PaletteBridge: NSObject, WKScriptMessageHandlerWithReply {
    private weak var browser: Browser?
    private weak var current: PaletteController?
    var onPresentation: ((Bool) -> Void)?

    init(_ browser: Browser) {
        self.browser = browser
        super.init()
        browser.web.configuration.userContentController.addScriptMessageHandler(
            self, contentWorld: .page, name: "damaiPalette"
        )
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping @MainActor (Any?, String?) -> Void) {
        guard let browser, browser.accepts(message),
              let body = message.body as? [String: Any],
              let session = body["session"] as? String, UUID(uuidString: session) != nil else {
            reply(false, nil)
            return
        }
        if body["op"] as? String == "close" {
            if let current, current.session == session { current.cancelFromWorkspace() }
            reply(true, nil)
            return
        }
        guard body["op"] as? String == "show", let state = SearchState(body) else {
            reply(false, nil)
            return
        }
        if let current, current.session == session {
            current.update(state)
            reply(true, nil)
            return
        }
        guard let host = browser.activeHost, host.presentedViewController == nil,
              browser.web.window?.windowScene?.activationState == .foregroundActive else {
            reply(false, nil)
            return
        }
        let sheet = PaletteController(state: state, session: session) { [weak browser] detail in
            guard let browser, BundledSite.isMainPage(browser.web.url) else { return }
            browser.web.callAsyncJavaScript(
                "window.dispatchEvent(new CustomEvent('damai:palette', {detail}));",
                arguments: ["detail": detail], in: nil, in: .page, completionHandler: nil
            )
        }
        current = sheet
        sheet.onFinish = { [weak self] in self?.onPresentation?(false) }
        onPresentation?(true)
        host.present(sheet, animated: !UIAccessibility.isReduceMotionEnabled)
        reply(true, nil)
    }
}

private struct SearchState {
    let mode: String
    let query: String
    let title: String
    let prompt: String
    let waiting: Bool
    let revision: Int
    let dark: Bool
    let more: Bool
    let rows: [[String: Any]]

    init?(_ body: [String: Any]) {
        guard let mode = body["mode"] as? String, let query = body["query"] as? String,
              let title = body["title"] as? String, let prompt = body["prompt"] as? String,
              let waiting = body["waiting"] as? Bool, let revision = body["revision"] as? Int,
              let rows = body["rows"] as? [[String: Any]] else { return nil }
        self.mode = mode
        self.query = query
        self.title = title
        self.prompt = prompt
        self.waiting = waiting
        self.revision = revision
        self.dark = body["dark"] as? Bool == true
        self.more = body["more"] as? Bool == true
        self.rows = rows
    }
}

@MainActor
private final class PaletteController: UIViewController, UITableViewDataSource, UITableViewDelegate,
                                       UISearchBarDelegate, UISheetPresentationControllerDelegate {
    private static let modes = ["open", "search", "commands"]
    private let segments = UISegmentedControl(items: ["Files", "Text", "Commands"])
    private let heading = UILabel()
    private let close = UIButton(type: .close)
    private let search = UISearchBar()
    private let table = UITableView(frame: .zero, style: .plain)
    private let empty = UILabel()
    private var state: SearchState
    private var mode: String
    private var firstAppearance = true
    private var queuedReturn = false
    private var ended = false
    private var requestedMore = false
    private let send: ([String: Any]) -> Void
    let session: String
    var onFinish: (() -> Void)?

    init(state: SearchState, session: String, send: @escaping ([String: Any]) -> Void) {
        self.session = session
        self.state = state
        self.mode = state.mode
        self.send = send
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .pageSheet
        overrideUserInterfaceStyle = state.dark ? .dark : .light
        if let sheet = sheetPresentationController {
            sheet.detents = [.medium(), .large()]
            // Don't expand a medium sheet a second time to fit the keyboard.
            sheet.selectedDetentIdentifier = Self.modes.contains(mode) ? .large : .medium
            sheet.prefersGrabberVisible = true
            sheet.prefersScrollingExpandsWhenScrolledToEdge = false
            sheet.preferredCornerRadius = 32
            sheet.delegate = self
        }
    }

    required init?(coder: NSCoder) { fatalError("Storyboard not supported") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        view.tintColor = UIColor { $0.userInterfaceStyle == .dark ?
            UIColor(red: 0.51, green: 0.84, blue: 0.77, alpha: 1) :
            UIColor(red: 0.07, green: 0.41, blue: 0.37, alpha: 1) }
        let header = UIStackView(arrangedSubviews: [segments, heading, close])
        header.spacing = 12
        header.alignment = .center
        segments.addTarget(self, action: #selector(switchMode), for: .valueChanged)
        segments.accessibilityIdentifier = "palette.modes"
        segments.isHidden = !Self.modes.contains(mode)
        heading.isHidden = !segments.isHidden
        heading.font = .preferredFont(forTextStyle: .headline)
        heading.adjustsFontForContentSizeCategory = true
        heading.accessibilityTraits.insert(.header)
        close.addTarget(self, action: #selector(cancel), for: .touchUpInside)
        close.accessibilityLabel = "Close"
        close.accessibilityIdentifier = "palette.close"
        close.setContentHuggingPriority(.required, for: .horizontal)
        table.dataSource = self
        table.delegate = self
        table.backgroundColor = .clear
        table.keyboardDismissMode = .interactive
        table.accessibilityIdentifier = "palette.results"
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 58
        table.separatorInset = UIEdgeInsets(top: 0, left: 20, bottom: 0, right: 20)
        table.contentInsetAdjustmentBehavior = .never
        table.register(UITableViewCell.self, forCellReuseIdentifier: "result")
        empty.font = .preferredFont(forTextStyle: .subheadline)
        empty.adjustsFontForContentSizeCategory = true
        empty.textColor = .secondaryLabel
        empty.numberOfLines = 0
        empty.textAlignment = .center
        search.searchBarStyle = .minimal
        search.delegate = self
        search.autocapitalizationType = .none
        search.autocorrectionType = .no
        search.spellCheckingType = .no
        search.searchTextField.accessibilityIdentifier = "palette.query"
        search.searchTextField.returnKeyType = .go
        search.searchTextField.enablesReturnKeyAutomatically = false
        for item in [header, table, search, empty] as [UIView] {
            item.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(item)
        }
        let safe = view.safeAreaLayoutGuide
        let keyboard = view.keyboardLayoutGuide
        keyboard.keyboardDismissPadding = 54
        NSLayoutConstraint.activate([
            header.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 18),
            header.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -16),
            header.topAnchor.constraint(equalTo: safe.topAnchor, constant: 20),
            header.heightAnchor.constraint(greaterThanOrEqualToConstant: 36),
            table.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            table.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            table.topAnchor.constraint(equalTo: header.bottomAnchor, constant: 10),
            table.bottomAnchor.constraint(equalTo: search.topAnchor),
            search.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 6),
            search.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -6),
            search.bottomAnchor.constraint(equalTo: keyboard.topAnchor, constant: -2),
            empty.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 22),
            empty.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -22),
            empty.centerYAnchor.constraint(equalTo: table.centerYAnchor),
        ])
        search.text = state.query
        display(reset: true)
    }

    override func viewIsAppearing(_ animated: Bool) {
        super.viewIsAppearing(animated)
        if firstAppearance && Self.modes.contains(mode) {
            search.searchTextField.becomeFirstResponder()
        }
        firstAppearance = false
    }

    private var ready: Bool {
        !ended && !state.waiting && state.query == (search.text ?? "") && state.mode == mode
    }

    func update(_ next: SearchState) {
        guard !ended, next.revision > state.revision else { return }
        guard isViewLoaded else {
            state = next
            mode = next.mode
            return
        }
        // Never write an old query back into the live (possibly marked) input.
        guard mode == next.mode, (search.text ?? "") == next.query else { return }
        let reset = state.query != next.query || state.mode != next.mode || state.waiting
        // UITableView may request an offscreen row during a fling. Keep
        // the old data source until we reload it with matching results.
        if next.waiting { return }
        state = next
        requestedMore = false
        display(reset: reset)
        if queuedReturn {
            queuedReturn = false
            pick(0)
        }
    }

    private func display(reset: Bool) {
        heading.text = state.title
        search.placeholder = state.prompt
        search.searchTextField.accessibilityLabel = mode == "open" ? "Quick open" : state.title
        if let index = Self.modes.firstIndex(of: mode) { segments.selectedSegmentIndex = index }
        if state.rows.isEmpty && !state.waiting {
            switch (mode, state.query.isEmpty) {
            case ("search", true): empty.text = "Search across notes\nTry a phrase, #tag or path:folder"
            case ("pins", true): empty.text = "No pinned notes"
            case ("trash", true): empty.text = "Trash is empty"
            default: empty.text = "No matches"
            }
        } else { empty.text = nil }
        table.reloadData()
        if reset { table.setContentOffset(.zero, animated: false) }
    }

    @objc private func switchMode() {
        let index = segments.selectedSegmentIndex
        guard Self.modes.indices.contains(index) else { return }
        mode = Self.modes[index]
        changed()
        if !search.searchTextField.isFirstResponder { search.searchTextField.becomeFirstResponder() }
    }

    private func changed() {
        guard !ended else { return }
        empty.text = nil
        queuedReturn = false
        send(["session": session, "op": "query", "mode": mode, "query": search.text ?? ""])
    }
    func searchBar(_ searchBar: UISearchBar, textDidChange searchText: String) { changed() }
    func searchBarSearchButtonClicked(_ searchBar: UISearchBar) {
        guard searchBar.searchTextField.markedTextRange == nil else { return }
        if ready { pick(table.indexPathForSelectedRow?.row ?? 0) }
        else { queuedReturn = true }
    }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        state.rows.count
    }

    private func styled(_ text: String, _ marks: Any?) -> NSAttributedString {
        let value = NSMutableAttributedString(string: text)
        for span in marks as? [[String: Int]] ?? [] {
            guard let start = span["from"], let end = span["to"],
                  start >= 0, start < end, end <= value.length else { continue }
            value.addAttribute(.backgroundColor, value: view.tintColor.withAlphaComponent(0.16),
                               range: NSRange(location: start, length: end - start))
        }
        return value
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "result", for: indexPath)
        let row = state.rows[indexPath.row]
        var content = UIListContentConfiguration.subtitleCell()
        let title = NSMutableAttributedString(attributedString: styled(row["name"] as? String ?? "", row["nameMatches"]))
        if let folder = row["folder"] as? String, !folder.isEmpty {
            title.append(NSAttributedString(string: "  ·  " + folder, attributes: [
                .foregroundColor: UIColor.secondaryLabel, .font: UIFont.preferredFont(forTextStyle: .subheadline)
            ]))
        }
        content.attributedText = title
        content.textProperties.font = .preferredFont(forTextStyle: .body)
        content.textProperties.numberOfLines = 2
        let extra = row["extra"] as? String ?? ""
        if !extra.isEmpty {
            content.secondaryAttributedText = styled(extra, row["matches"])
            content.secondaryTextProperties.color = .secondaryLabel
            content.secondaryTextProperties.numberOfLines = row["isSnippet"] as? Bool == true ? 2 : 1
            content.secondaryTextProperties.lineBreakMode = row["isSnippet"] as? Bool == true ? .byTruncatingTail : .byTruncatingMiddle
        }
        content.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 11, leading: 20, bottom: 11, trailing: 18)
        cell.contentConfiguration = content
        cell.accessoryType = row["chosen"] as? Bool == true ? .checkmark : .none
        cell.accessibilityIdentifier = "palette.row.\(indexPath.row)"
        return cell
    }

    func tableView(_ tableView: UITableView, willDisplay cell: UITableViewCell, forRowAt indexPath: IndexPath) {
        if ready && state.more && !requestedMore && indexPath.row >= state.rows.count - 10 {
            requestedMore = true
            send(["session": session, "op": "more", "revision": state.revision])
        }
    }
    func tableView(_ tableView: UITableView, willSelectRowAt indexPath: IndexPath) -> IndexPath? {
        ready ? indexPath : nil
    }
    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) { pick(indexPath.row) }

    private func pick(_ index: Int) {
        guard ready, state.rows.indices.contains(index), let key = state.rows[index]["key"] as? String else { return }
        finish(["session": session, "op": "pick", "index": index, "key": key, "mode": mode,
                "revision": state.revision, "query": state.query],
               navigate: state.rows[index]["navigate"] as? Bool == true)
    }

    private func finish(_ event: [String: Any]?, navigate: Bool = false) {
        guard !ended else { return }
        ended = true
        let callback = send
        let resume = onFinish
        // Render an existing destination underneath the moving sheet. Keep
        // the keyboard guide pinned until UIKit hands back the presenter.
        // Commands, creation, and Trash can present their own controllers.
        if navigate, let event { callback(event) }
        dismiss(animated: !UIAccessibility.isReduceMotionEnabled) {
            resume?()
            if !navigate, let event { callback(event) }
        }
    }
    @objc private func cancel() { finish(["session": session, "op": "dismiss"]) }
    func cancelFromWorkspace() { finish(nil) }
    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        guard !ended else { return }
        ended = true
        onFinish?()
        send(["session": session, "op": "dismiss"])
    }

    override var keyCommands: [UIKeyCommand]? {
        let escape = UIKeyCommand(input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(cancel))
        if search.searchTextField.markedTextRange != nil { return [] }
        var keys = [escape]
        for key in [UIKeyCommand.inputUpArrow, UIKeyCommand.inputDownArrow] {
            let command = UIKeyCommand(input: key, modifierFlags: [], action: #selector(moveSelection(_:)))
            command.wantsPriorityOverSystemBehavior = true
            keys.append(command)
        }
        return keys
    }
    @objc private func moveSelection(_ key: UIKeyCommand) {
        guard ready, !state.rows.isEmpty else { return }
        let current = table.indexPathForSelectedRow?.row ?? -1
        let count = state.rows.count
        let down = key.input == UIKeyCommand.inputDownArrow
        let index = current < 0 ? (down ? 0 : count - 1) : (current + (down ? 1 : -1) + count) % count
        let path = IndexPath(row: index, section: 0)
        table.selectRow(at: path, animated: false, scrollPosition: .none)
        table.scrollToRow(at: path, at: .none, animated: false)
    }
}
#endif

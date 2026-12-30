#if os(iOS)
import UIKit
import WebKit
import SafariServices

/// A native writing session over one live Damai buffer. TextKit owns
/// composition, selection and undo. The shared buffer owns persistence.
@MainActor
final class WritingBridge: NSObject, WKScriptMessageHandlerWithReply {
    private weak var browser: Browser?
    var onPresentation: ((Bool) -> Void)?

    init(_ browser: Browser) {
        self.browser = browser
        super.init()
        browser.web.configuration.userContentController.addScriptMessageHandler(
            self, contentWorld: .page, name: "damaiWriting"
        )
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping @MainActor (Any?, String?) -> Void) {
        guard let browser, browser.accepts(message), let host = browser.host,
              host.presentedViewController == nil,
              let body = message.body as? [String: Any],
              let editor = FocusWriting(browser: browser, body: body) else {
            reply(false, nil)
            return
        }
        let navigation = UINavigationController(rootViewController: editor)
        navigation.overrideUserInterfaceStyle = editor.overrideUserInterfaceStyle
        navigation.modalPresentationStyle = .overFullScreen
        navigation.modalTransitionStyle = .crossDissolve
        navigation.isModalInPresentation = true
        editor.onClose = { [weak self] in self?.onPresentation?(false) }
        onPresentation?(true)
        browser.web.endEditing(true)
        host.present(navigation, animated: !UIAccessibility.isReduceMotionEnabled)
        reply(true, nil)
    }
}

@MainActor
final class FocusWriting: UIViewController {
    private weak var browser: Browser?
    let surface: WritingSurface
    private let edits: WritingEdits
    private let session: String
    private var live: Bool
    private var sequence = 0
    private var outgoing: [String: Any]?
    private var sending = false
    private var watchdog: Timer?
    private var attempt = 0
    private var paused = false
    private var closing = false
    private var finished = false
    private let nameLabel = UILabel()
    private var headingBottom: CGFloat?
    private var measuredWidth: CGFloat = 0
    private var selectedLink: [String: String]?
    var onClose: (() -> Void)?

    init?(browser: Browser, body: [String: Any]) {
        guard let key = body["session"] as? String, UUID(uuidString: key) != nil,
              let name = body["title"] as? String, let text = body["text"] as? String,
              let start = body["start"] as? Int, let end = body["end"] as? Int,
              start >= 0, end >= start, end <= text.utf16.count,
              let font = body["font"] as? String, ["sans", "serif", "mono"].contains(font),
              let size = body["size"] as? NSNumber, (12...26).contains(size.doubleValue),
              let leading = body["lineHeight"] as? NSNumber, (1.25...2.2).contains(leading.doubleValue),
              let live = body["live"] as? Bool, let dark = body["dark"] as? Bool else { return nil }
        self.browser = browser
        session = key
        self.live = live
        edits = WritingEdits(text)
        surface = WritingSurface(text: text, selection: NSRange(location: start, length: end - start),
                                 font: font, size: CGFloat(size.doubleValue),
                                 lineHeight: CGFloat(leading.doubleValue), live: live)
        super.init(nibName: nil, bundle: nil)
        title = name
        nameLabel.font = .preferredFont(forTextStyle: .headline)
        nameLabel.adjustsFontForContentSizeCategory = true
        nameLabel.lineBreakMode = .byTruncatingTail
        nameLabel.accessibilityTraits = .header
        nameLabel.text = name
        nameLabel.sizeToFit()
        overrideUserInterfaceStyle = dark ? .dark : .light
        surface.textView.spellCheckingType = (body["spellcheck"] as? Bool) == true ? .yes : .no
        surface.onReplacement = { [weak self] range, delta, text in
            guard let self else { return }
            self.edits.record(range, delta: delta, text: text)
            if range.location <= name.utf16.count + 16 { self.measuredWidth = 0 }
        }
        surface.onScroll = { [weak self] y in self?.revealName(at: y) }
        surface.onEdit = { [weak self] in
            self?.measureHeading()
            self?.pump()
        }
        surface.onLink = { [weak self] target, syntax, _ in
            self?.open(target, syntax: syntax)
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor { traits in
            traits.userInterfaceStyle == .dark
                ? UIColor(red: 27/255, green: 28/255, blue: 29/255, alpha: 1)
                : UIColor(red: 253/255, green: 253/255, blue: 252/255, alpha: 1)
        }
        navigationController?.navigationBar.tintColor = .label
        navigationItem.largeTitleDisplayMode = .never
        showActions()
        surface.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(surface)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            surface.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            surface.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            surface.topAnchor.constraint(equalTo: safe.topAnchor),
            surface.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
        ])
    }

    private func showActions() {
        navigationItem.titleView = nameLabel
        let done = UIBarButtonItem(barButtonSystemItem: .done, target: self, action: #selector(doneWriting))
        done.accessibilityIdentifier = "writing.done"
        done.isEnabled = !closing
        navigationItem.rightBarButtonItem = done
        let menu = UIBarButtonItem(image: UIImage(systemName: "ellipsis"), menu: actions())
        menu.accessibilityLabel = "Writing options"
        menu.isEnabled = !closing
        navigationItem.leftBarButtonItem = menu
    }

    private func actions() -> UIMenu {
        UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] build in
            guard let self else { build([]); return }
            let editor = self.surface.textView
            let undo = UIAction(title: "Undo", image: UIImage(systemName: "arrow.uturn.backward"),
                                attributes: editor.undoManager?.canUndo == true ? [] : .disabled) { [weak editor] _ in
                editor?.undoManager?.undo()
            }
            let redo = UIAction(title: "Redo", image: UIImage(systemName: "arrow.uturn.forward"),
                                attributes: editor.undoManager?.canRedo == true ? [] : .disabled) { [weak editor] _ in
                editor?.undoManager?.redo()
            }
            let toggle = UIAction(title: self.live ? "Show Markdown" : "Show live preview",
                                  image: UIImage(systemName: "chevron.left.forwardslash.chevron.right")) { [weak self] _ in
                guard let self else { return }
                self.live.toggle()
                self.surface.setLive(self.live)
                self.measuredWidth = 0
                self.measureHeading()
            }
            build([undo, redo, toggle])
        }])
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        measureHeading()
    }

    // A matching H1 already names the note. Measure its last line only
    // after a width or heading change. Scrolling changes just the opacity
    // of the existing label, with no reflow or independent animation.
    private func measureHeading() {
        let editor = surface.textView
        let width = editor.bounds.width
        guard width > 0, width != measuredWidth, editor.markedTextRange == nil, let title else { return }
        measuredWidth = width
        let source = editor.textStorage.mutableString
        let limit = min(source.length, title.utf16.count + 16)
        let text = source.substring(to: limit) as NSString
        var end = 0
        text.getLineStart(nil, end: nil, contentsEnd: &end, for: NSRange(location: 0, length: 0))
        let line = text.substring(to: end).trimmingCharacters(in: .whitespaces)
        if (line.hasPrefix("# ") || line.hasPrefix("#\t")),
           line.dropFirst().trimmingCharacters(in: .whitespaces).localizedCaseInsensitiveCompare(title) == .orderedSame,
           let position = editor.position(from: editor.beginningOfDocument, offset: end) {
            headingBottom = editor.caretRect(for: position).maxY
        } else {
            headingBottom = nil
        }
        revealName(at: editor.contentOffset.y)
    }

    private func revealName(at offset: CGFloat) {
        guard let bottom = headingBottom else { nameLabel.alpha = 1; return }
        let progress = min(1, max(0, 1 + (offset - bottom) / 16))
        if nameLabel.alpha != progress { nameLabel.alpha = progress }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !closing && !paused else { return }
        surface.textView.becomeFirstResponder()
        surface.textView.scrollRangeToVisible(surface.textView.selectedRange)
    }

    override var keyCommands: [UIKeyCommand]? {
        [UIKeyCommand(input: "\r", modifierFlags: .command, action: #selector(doneWriting))]
    }

    private func open(_ target: String, syntax: String) {
        guard !closing && !paused && presentedViewController == nil else { return }
        if let url = Browser.webURL(target) {
            surface.textView.resignFirstResponder()
            present(Browser.preview(url), animated: !UIAccessibility.isReduceMotionEnabled)
        } else if syntax == "wiki" || syntax == "markdown" {
            selectedLink = ["target": target, "syntax": syntax]
            doneWriting()
        }
    }

    @objc private func doneWriting() {
        guard !finished && !closing && !paused else { return }
        // Resigning the keyboard can accept an autocorrection. Capture it
        // before creating the terminal packet or freezing the surface.
        paused = true
        surface.textView.resignFirstResponder()
        surface.finishComposition()
        closing = true
        surface.textView.isEditable = false
        navigationItem.rightBarButtonItem?.isEnabled = false
        navigationItem.leftBarButtonItem?.isEnabled = false
        paused = false
        pump()
    }

    // While one batch waits for the IndexedDB journal, the next grows
    // locally. Never send a partially composed IME candidate or resend
    // the document on every key. Done verifies the entire UTF-16 string.
    private func pump() {
        guard !finished, !sending, !paused, surface.textView.markedTextRange == nil else { return }
        guard edits.valid else { recover(); return }
        if outgoing == nil {
            guard !edits.pending.isEmpty || closing else { return }
            let range = surface.textView.selectedRange
            guard range.location != NSNotFound else { recover(); return }
            sequence += 1
            var packet: [String: Any] = [
                "session": session, "sequence": sequence, "length": edits.length,
                "edits": edits.take().map(\.message),
                "start": edits.offset(range.location), "end": edits.offset(NSMaxRange(range)),
            ]
            if closing {
                let final = surface.textView.text ?? ""
                guard edits.agrees(with: final) else { recover(); return }
                packet["final"] = WritingEdits.canonical(final)
                packet["link"] = selectedLink
            }
            outgoing = packet
        }
        guard let browser, let outgoing, BundledSite.isMainPage(browser.web.url) else {
            recover()
            return
        }
        sending = true
        attempt += 1
        let call = attempt
        watchdog = Timer.scheduledTimer(timeInterval: 12, target: self, selector: #selector(timedOut),
                                        userInfo: nil, repeats: false)
        browser.web.callAsyncJavaScript(
            "return await window.damaiWrite?.(packet);", arguments: ["packet": outgoing],
            in: nil, in: .page
        ) { [weak self] result in
            guard let self, !self.finished && self.sending && self.attempt == call else { return }
            self.watchdog?.invalidate()
            self.watchdog = nil
            self.sending = false
            guard case .success(let response) = result, response as? String == "saved" else {
                self.recover()
                return
            }
            self.outgoing = nil
            if outgoing["final"] != nil {
                self.exitWriting()
            } else {
                self.pump()
            }
        }
    }

    // A terminated web process may never reply. Keep the same sequence
    // on retry, including if the previous reply was lost.
    @objc private func timedOut() {
        guard sending && !finished else { return }
        watchdog = nil
        sending = false
        recover()
    }

    // A reply can fail with Safari covering this editor or while iOS
    // backgrounds the scene. Keep recovery reachable in the navigation
    // bar, even if UIKit cannot present an alert at the time of failure.
    private func recover() {
        paused = true
        navigationItem.titleView = nil
        navigationItem.title = "Save paused"
        let retry = UIBarButtonItem(title: "Retry", style: .done, target: self, action: #selector(retrySave))
        retry.accessibilityIdentifier = "writing.retry"
        navigationItem.rightBarButtonItem = retry
        let copy = UIBarButtonItem(title: "Copy & Close", style: .plain, target: self, action: #selector(copyAndClose))
        copy.accessibilityHint = "Copies your text to this device before leaving Focus writing."
        navigationItem.leftBarButtonItem = copy
        UIAccessibility.post(notification: .announcement, argument: "Save paused. Retry or copy your text and close.")
    }

    @objc private func retrySave() {
        guard paused && !finished else { return }
        paused = false
        showActions()
        pump()
    }

    @objc private func copyAndClose() {
        guard paused && !finished else { return }
        surface.textView.resignFirstResponder()
        surface.finishComposition()
        UIPasteboard.general.setItems([["public.utf8-plain-text": surface.textView.text ?? ""]],
                                      options: [.localOnly: true])
        exitWriting()
    }

    private func exitWriting() {
        finished = true
        watchdog?.invalidate()
        watchdog = nil
        dismiss(animated: !UIAccessibility.isReduceMotionEnabled) { [weak browser, session, onClose] in
            onClose?()
            guard let browser, BundledSite.isMainPage(browser.web.url) else { return }
            browser.web.callAsyncJavaScript("window.damaiFinishWriting?.(session);",
                arguments: ["session": session], in: nil, in: .page, completionHandler: nil)
        }
    }
}
#endif

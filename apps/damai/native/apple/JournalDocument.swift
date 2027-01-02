#if os(iOS)
import UIKit
import UniformTypeIdentifiers

// The tab owns one writer per draft. Serialize delayed saves, retire only
// the token actually persisted by this tab and never clear another window.
@MainActor
final class JournalWriter {
    let store: JournalLocal
    var draft: JournalDraft
    var files = [String: Data]()
    var earlierDraft: Date?
    var review: (() -> Void)?
    private var token: String?
    private var queued: Task<Void, Never>?
    private var version = 0
    private(set) var failed: Error?
    var saving: Bool { queued != nil }
    var draftStatus: ((Error?) -> Void)?

    init(store: JournalLocal, initial: JournalDraft, restored: Bool = false) {
        self.store = store
        self.draft = initial
        if restored { token = initial.token }
    }

    func save(discard: Bool = false) {
        draft.token = UUID().uuidString.lowercased()
        let data = draft, media = files, previous = queued
        version += 1
        let ticket = version
        queued = Task {
            await previous?.value
            guard version == ticket else { return }
            defer { if ticket == version { queued = nil } }
            do {
                if discard {
                    try await store.discard(data.key, token: token)
                    token = nil
                } else {
                    try await store.save(data, replacing: token, files: media)
                    token = data.token
                    // Keep the original only in SQLite after a successful
                    // stage. A caption edit doesn't duplicate the media.
                    if ticket == version { files.removeAll() }
                }
                if failed != nil { draftStatus?(nil) }
                failed = nil
            } catch {
                if ticket == version {
                    failed = error
                    draftStatus?(error)
                }
            }
        }
    }

    func send(continuingWith next: JournalWriter? = nil) async throws -> JournalEntry {
        let value = draft
        let handoff = value.following?.isEmpty == false ? next : nil
        let followingToken = handoff?.draft.token
        await queued?.value
        let result = try await store.send(value, replacing: token, files: files,
                                          followingToken: followingToken,
                                          rebuildPreview: { try JournalAttachment.thumbnail($0) })
        handoff?.token = followingToken
        token = nil
        failed = nil
        files.removeAll()
        return result
    }
    func flush() async {
        while let saving = queued { await saving.value }
    }
}

final class JournalDocument: UIViewController, UITextFieldDelegate {
    private let writer: JournalWriter
    private let surface: WritingSurface
    private let name = UITextField()
    private let hint = UILabel()
    private let submit = UIBarButtonItem()
    private let readOnly: Bool
    private let original: String?
    private let originalName: String
    private let record: JournalRecord?
    private var pending: Task<Void, Never>?
    private var sending = false
    private var closing = false
    private var dirty = false
    private var live = true
    private var earlierTitle: String? {
        if original == nil { return "Original unavailable" }
        return writer.earlierDraft.map { "Draft · " + $0.formatted(date: .abbreviated, time: .shortened) }
    }
    var sent: ((JournalEntry) -> Void)?

    init(_ writer: JournalWriter, record: JournalRecord?, name: String, markdown: String?,
         readOnly: Bool = false) {
        self.writer = writer
        self.record = record
        self.readOnly = readOnly
        originalName = name
        original = markdown
        surface = WritingSurface(text: writer.draft.markdown ?? markdown ?? "", selection: NSRange(), font: "sans", size: 16,
                                 lineHeight: 1.53, live: true)
        super.init(nibName: nil, bundle: nil)
        self.name.text = writer.draft.name ?? name
    }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        let editor = surface.textView
        name.font = UIFontMetrics(forTextStyle: .title1).scaledFont(for: .systemFont(ofSize: 28, weight: .bold))
        name.adjustsFontForContentSizeCategory = true
        name.placeholder = "Title"
        name.autocapitalizationType = .sentences
        name.autocorrectionType = editor.autocorrectionType
        name.spellCheckingType = editor.spellCheckingType
        name.accessibilityLabel = "Document title"
        name.accessibilityIdentifier = "journal.titleInput"
        name.returnKeyType = .next
        name.delegate = self
        name.isEnabled = !readOnly
        name.addTarget(self, action: #selector(edited), for: .editingChanged)
        editor.accessibilityIdentifier = "journal.body"
        editor.accessibilityLabel = "Document body"
        editor.isEditable = !readOnly
        editor.keyboardDismissMode = .interactive
        hint.text = "Start writing…"
        hint.font = .systemFont(ofSize: 16)
        hint.textColor = .placeholderText
        hint.isUserInteractionEnabled = false
        editor.addSubview(name)
        editor.addSubview(hint)
        editor.textContainerInset.top = 80
        surface.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(surface)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            surface.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            surface.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            surface.topAnchor.constraint(equalTo: safe.topAnchor),
            surface.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor)
        ])
        surface.onEdit = { [weak self] in self?.edited() }
        surface.onLink = { [weak self] target, _, _ in
            guard let url = Browser.webURL(target) else { return }
            self?.present(Browser.preview(url), animated: JournalChrome.moving)
        }
        writer.draftStatus = { [weak self] error in
            guard let self, !sending else { return }
            if error != nil { dirty = true }
            // Autosave must never interrupt typing. Explain the exact
            // problem, with a choice to keep writing, when leaving.
            navigationItem.title = error == nil ? earlierTitle : "Draft not saved"
        }
        let close = UIBarButtonItem(image: UIImage(systemName: "chevron.backward"), primaryAction: UIAction { [weak self] _ in
            self?.close()
        })
        close.accessibilityIdentifier = "journal.back"
        close.accessibilityLabel = "Back to Journal"
        navigationItem.leftBarButtonItem = close
        let more = UIBarButtonItem(image: UIImage(systemName: "ellipsis"), menu: UIMenu(children: [
            UIAction(title: "Markdown source", image: UIImage(systemName: "chevron.left.forwardslash.chevron.right"),
                     attributes: .keepsMenuPresented) { [weak self] action in
                guard let self else { return }
                live.toggle()
                action.state = live ? .off : .on
                surface.setLive(live)
            },
            UIAction(title: "Share Markdown", image: UIImage(systemName: "square.and.arrow.up")) { [weak self] _ in
                self?.share()
            }
        ]))
        more.accessibilityLabel = "Document options"
        if readOnly {
            title = record?.editDate.formatted(date: .abbreviated, time: .shortened)
            navigationItem.rightBarButtonItem = more
        } else {
            navigationItem.title = earlierTitle
            if writer.review != nil {
                let review = UIButton(type: .system)
                review.setTitle("Review version", for: .normal)
                review.addAction(UIAction { [weak self] _ in
                    guard let self, !sending, !closing else { return }
                    surface.finishComposition()
                    saveIfNeeded()
                    writer.review?()
                }, for: .touchUpInside)
                navigationItem.titleView = review
            }
            let title = record == nil ? "Send" : "Save"
            submit.primaryAction = UIAction(title: title, image: UIImage(systemName: record == nil ? "arrow.up" : "checkmark")) { [weak self] _ in
                self?.commit()
            }
            submit.accessibilityIdentifier = "journal.submit"
            submit.accessibilityLabel = title
            if #available(iOS 26, *) { submit.style = .prominent }
            submit.tintColor = JournalChrome.send
            navigationItem.rightBarButtonItems = [submit, more]
        }
        refresh()
        NotificationCenter.default.addObserver(self, selector: #selector(saveIfNeeded),
                                               name: UIApplication.willResignActiveNotification, object: nil)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let editor = surface.textView
        let width = max(1, editor.bounds.width - 44)
        let h = max(40, ceil(name.font?.lineHeight ?? 0))
        let top = h + 40
        if editor.textContainerInset.top != top { editor.textContainerInset.top = top }
        name.frame = CGRect(x: 22, y: 18, width: width, height: h)
        hint.frame = CGRect(x: 22, y: top, width: width, height: 25)
    }
    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        navigationController?.setNavigationBarHidden(false, animated: animated)
    }
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if !readOnly && record == nil && name.text?.isEmpty == true { name.becomeFirstResponder() }
    }
    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        if !sending && !closing { surface.finishComposition(); saveIfNeeded() }
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        surface.textView.becomeFirstResponder()
        return false
    }
    func textField(_ textField: UITextField, shouldChangeCharactersIn range: NSRange, replacementString string: String) -> Bool {
        (textField.text?.utf16.count ?? 0) - range.length + string.utf16.count <= 256
    }

    private func refresh() {
        let empty = surface.textView.textStorage.length == 0
        hint.isHidden = !empty || readOnly
        submit.isEnabled = !sending && !closing && !empty && name.text?.trimmingCharacters(in: .journalSpaces).isEmpty == false
    }

    @objc private func edited() {
        guard !readOnly, !sending, !closing else { return }
        dirty = true
        refresh()
        pending?.cancel()
        pending = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(145))
            if !Task.isCancelled { self?.saveIfNeeded() }
        }
    }

    private func collect() -> Bool {
        writer.draft.name = name.text ?? ""
        writer.draft.markdown = surface.textView.textStorage.string
        return writer.draft.parents.count > 1 || !journalSameText(writer.draft.name, originalName)
            || !journalSameText(writer.draft.markdown, original)
    }

    @objc private func saveIfNeeded() {
        pending?.cancel()
        guard !readOnly, dirty, !sending, name.markedTextRange == nil, surface.textView.markedTextRange == nil else { return }
        dirty = false
        let changed = collect()
        writer.save(discard: !changed)
    }

    // A gesture may start before the capture of the last keystroke. Let
    // UIKit drive it normally once that keystroke has reached SQLite.
    func canSwipeBack() -> Bool {
        guard !sending && !closing else { return false }
        if readOnly { return true }
        if name.markedTextRange != nil || surface.textView.markedTextRange != nil { return false }
        surface.finishComposition()
        saveIfNeeded()
        return !dirty && !writer.saving && writer.failed == nil
    }

    private func close() {
        guard !sending && !closing else { return }
        if readOnly {
            navigationController?.popViewController(animated: true)
            return
        }
        if name.markedTextRange != nil { name.unmarkText() }
        surface.finishComposition()
        saveIfNeeded()
        guard !dirty else { return }
        closing = true
        if !writer.saving && writer.failed == nil {
            navigationController?.popViewController(animated: true)
            return
        }
        view.isUserInteractionEnabled = false
        refresh()
        Task { [self] in
            await writer.flush()
            guard let error = writer.failed else {
                if navigationController?.topViewController === self { navigationController?.popViewController(animated: true) }
                return
            }
            closing = false
            dirty = true
            view.isUserInteractionEnabled = true
            refresh()
            guard presentedViewController == nil else { return }
            let alert = UIAlertController(title: "Draft couldn’t be saved", message: error.localizedDescription, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Retry", style: .default) { [weak self] _ in self?.saveIfNeeded() })
            alert.addAction(UIAlertAction(title: "Copy text", style: .default) { [weak self] _ in
                guard let self else { return }
                UIPasteboard.general.string = [name.text ?? "", surface.textView.text ?? ""].joined(separator: "\n\n")
            })
            alert.addAction(UIAlertAction(title: "Keep writing", style: .cancel))
            alert.addAction(UIAlertAction(title: "Discard unsaved changes", style: .destructive) { [weak self] _ in
                self?.closing = true
                self?.navigationController?.popViewController(animated: true)
            })
            present(alert, animated: true)
        }
    }

    private func commit() {
        guard !sending, !closing, !readOnly, name.markedTextRange == nil else { return }
        surface.finishComposition()
        pending?.cancel()
        if !collect() {
            writer.save(discard: true)
            dirty = false
            close()
            return
        }
        guard writer.draft.markdown?.trimmingCharacters(in: .journalSpaces).isEmpty == false else {
            surface.textView.becomeFirstResponder()
            return
        }
        sending = true
        view.isUserInteractionEnabled = false
        refresh()
        Task {
            do {
                let result = try await writer.send()
                sent?(result)
                if navigationController?.topViewController === self { navigationController?.popViewController(animated: true) }
            } catch {
                sending = false
                view.isUserInteractionEnabled = true
                dirty = true
                saveIfNeeded()
                refresh()
                journalError(error)
            }
        }
    }

    // Share a real file without leaving a second copy in temporary storage.
    // Extensions request the exact UTF-8 data only after a destination is chosen.
    func markdownProvider() -> NSItemProvider {
        let source = surface.textView.textStorage.string
        let provider = NSItemProvider()
        let disallowed = CharacterSet.controlCharacters.union(CharacterSet(charactersIn: "/\\?%*:|\"<>"))
        let clean = (name.text ?? "").components(separatedBy: disallowed).joined(separator: "-")
            .trimmingCharacters(in: .journalSpaces.union(CharacterSet(charactersIn: ".")))
        var stem = ""
        for letter in clean {
            if stem.utf8.count + letter.utf8.count > 200 { break }
            stem.append(letter)
        }
        provider.suggestedName = (stem.isEmpty ? "Document" : stem) + ".md"
        let format = UTType(filenameExtension: "md", conformingTo: .plainText) ?? .plainText
        provider.registerDataRepresentation(forTypeIdentifier: format.identifier, visibility: .all) { done in
            done(Data(source.utf8), nil)
            return nil
        }
        return provider
    }

    private func share() {
        let configuration = UIActivityItemsConfiguration(itemProviders: [markdownProvider()])
        let activity = UIActivityViewController(activityItemsConfiguration: configuration)
        activity.popoverPresentationController?.barButtonItem = navigationItem.rightBarButtonItems?.last
        present(activity, animated: true)
    }
}

extension UIViewController {
    func journalError(_ error: Error) {
        guard viewIfLoaded?.window != nil, presentedViewController == nil else { return }
        showNativeIssue(error.localizedDescription)
    }

    func showNativeIssue(_ message: String, retry: (() -> Void)? = nil) {
        let host = navigationController?.view ?? view!
        host.subviews.first(where: { $0.accessibilityIdentifier == "damai.error" })?.removeFromSuperview()
        let banner = UIButton(type: .system)
        banner.accessibilityIdentifier = "damai.error"
        var style = UIButton.Configuration.filled()
        style.title = message
        style.subtitle = retry == nil ? "Dismiss" : "Retry"
        style.titleLineBreakMode = .byWordWrapping
        style.baseBackgroundColor = .secondarySystemBackground
        style.baseForegroundColor = .label
        style.image = UIImage(systemName: retry == nil ? "xmark" : "arrow.clockwise")
        style.imagePadding = 10
        banner.configuration = style
        banner.addAction(UIAction { [weak banner] _ in
            banner?.removeFromSuperview()
            retry?()
        }, for: .touchUpInside)
        banner.translatesAutoresizingMaskIntoConstraints = false
        host.addSubview(banner)
        let safe = host.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            banner.centerXAnchor.constraint(equalTo: safe.centerXAnchor),
            banner.widthAnchor.constraint(lessThanOrEqualTo: safe.widthAnchor, constant: -28),
            banner.widthAnchor.constraint(lessThanOrEqualToConstant: 490),
            banner.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
            banner.bottomAnchor.constraint(equalTo: host.keyboardLayoutGuide.topAnchor, constant: -12)
        ])
        UIAccessibility.post(notification: .announcement, argument: message)
    }
}
#endif

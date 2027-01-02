import Foundation
import CoreGraphics

// A page only adds rows at one end and evicts from the other. UIKit
// deletes in old coordinates and inserts in new coordinates. Documents
// display newest first, so their table direction is reversed.
struct JournalPageChange {
    let deleted, inserted, retained: Range<Int>
    let oldStart: Int

    init(count: Int, adding: Int, dropping: Int, atTop: Bool) {
        let kept = count - dropping
        oldStart = atTop ? 0 : dropping
        deleted = atTop ? kept..<count : 0..<dropping
        inserted = atTop ? 0..<adding : kept..<(kept + adding)
        retained = atTop ? adding..<(adding + kept) : 0..<kept
    }

    // Only the two ends of the retained range can change day headings
    // or bubble grouping. An interior layout has the same neighbors.
    func unchangedLayout(at index: Int) -> Int? {
        guard index > retained.lowerBound, index < retained.upperBound - 1 else { return nil }
        return oldStart + index - retained.lowerBound
    }
}

// Distances include content insets and may go negative during overscroll.
// A nil result also keeps any in-flight page alive.
enum JournalPageEdge {
    case top, bottom

    static func approaching(up: Bool, above: CGFloat, below: CGFloat, moreAbove: Bool, moreBelow: Bool,
                            ahead: CGFloat) -> Self? {
        guard (up ? moreAbove : moreBelow), (up ? above : below) < ahead else { return nil }
        // The spring is still outside the opposite edge, even when only
        // one end has more history and its buffer spans the whole screen.
        if (up ? below : above) <= 0.5 { return nil }
        // On short pages the two prefetch regions overlap. Rebounding
        // from one edge is not a request to fetch the distant edge.
        if moreAbove && moreBelow && (up ? above > below : below > above) { return nil }
        return up ? .top : .bottom
    }
}

// TextKit needs exact heights for the visible bubbles. Measure newest
// first and keep one boundary row above the buffer, so even a message
// taller than the screen retains its real grouping and day label.
enum JournalViewport {
    // Physical spacer only, excluded from the usable scroll range. Leave
    // enough room for repeated page loads within one uninterrupted flick.
    static let reserve: CGFloat = 65_536
    // The retained bubble can move up by at most the old window's
    // height, or down by the new one. A page of multiline messages can
    // exceed even the full reserve. In that case rebase only at rest.
    static func needsIdle(leading: CGFloat, oldHeight: CGFloat, newHeight: CGFloat) -> Bool {
        leading - newHeight < 1 || leading + oldHeight > 2 * reserve
    }

    static func origin(before: CGFloat, contentTop: CGFloat, screenY: CGFloat) -> CGFloat {
        let desired = before + screenY - contentTop
        return (1...(2 * reserve)).contains(desired) ? desired : reserve
    }

    struct Travel {
        let shift: CGFloat
        let outgoing: Range<CGFloat>
        let incoming: Range<CGFloat>
    }

    // Coordinates are relative to the stationary scroll viewport. A common
    // row owns the join. Otherwise meet at the natural ends of two bubbles,
    // allowing at most 1/4 of a screen of overhang on either side.
    static func travel(height: CGFloat, before: CGRect, after: CGRect,
                       forward: Bool, overlap: CGFloat?) -> Travel? {
        guard height > 0, !before.isEmpty, !after.isEmpty,
              before.minY < height, after.minY < height, before.maxY > 0, after.maxY > 0 else { return nil }
        if let shift = overlap, abs(shift) <= height {
            guard abs(shift) > 2 else { return nil }
            let outgoing = shift > 0 ? 0..<max(0, min(0, after.minY) + shift)
                                     : min(height, max(height, after.maxY) + shift)..<height
            return Travel(shift: shift, outgoing: outgoing, incoming: after.minY..<after.maxY)
        }
        // Both viewports can start inside the same tall message. In that
        // case the row order is unchanged, but its displacement has a sign.
        let extra = height / 4
        let towardBottom = overlap.map { $0 > 0 } ?? forward
        if towardBottom {
            let end = min(height + extra, max(height, before.maxY))
            let start = max(-extra, min(0, after.minY))
            return Travel(shift: end - start, outgoing: 0..<end, incoming: start..<after.maxY)
        }
        let start = max(-extra, min(0, before.minY))
        let end = min(height + extra, max(height, after.maxY))
        return Travel(shift: start - end, outgoing: start..<height, incoming: after.minY..<end)
    }

    // On a second touch, convert the in-flight presentation transform
    // back into real scroll position. Only continuous jumps have intermediate
    // rows available. A discontinuous page jump already owns its destination.
    static func interruptedOffset(target: CGFloat, translation: CGFloat, shift: CGFloat) -> CGFloat {
        target - min(max(shift, 0), max(min(shift, 0), translation))
    }

    static func opening<Entry, Row>(_ entries: [Entry], height: CGFloat,
                                    layout: (Entry, Entry?, Entry?) -> (Row, CGFloat)) -> [Row] {
        let target = height > 0 ? max(2600, 3 * height) : .infinity
        let oldest = max(0, entries.count - 40)
        var rows = [Row]()
        var measured: CGFloat = 0
        for i in (oldest..<entries.count).reversed() {
            let first = i == oldest || measured >= target
            let next = i + 1 < entries.count ? entries[i + 1] : nil
            let (row, size) = layout(entries[i], first ? nil : entries[i - 1], next)
            rows.append(row)
            if first { break }
            measured += size
        }
        return rows.reversed()
    }

    // Relayouts can run every frame of a rubber-band return. Near the
    // latest message even negative distances count as pinned. Only a real
    // resize needs a correction, and UIKit owns the offset during motion
    // unless the text itself reflows and the old row positions are gone.
    static func layoutOffset(previous: CGFloat, latest: CGFloat?, reflow: Bool,
                             resized: Bool, moving: Bool) -> CGFloat? {
        guard reflow || (resized && !moving) else { return nil }
        return latest ?? previous
    }

    // A short transcript can open without losing the live end of the chat.
    // If it would bury the start, leave the playback controls within reach.
    static func transcriptOffset(bubble: CGRect, wasAt y: CGFloat, latest: CGFloat?,
                                 top: CGFloat, foot: CGFloat) -> CGFloat {
        if let latest, bubble.minY - latest >= top { return latest }
        return bubble.minY - max(top, min(y, foot - bubble.height))
    }

    // Give the next page time to measure in short main-thread turns.
    // Keep enough lead for a fast flick even in landscape.
    static func ahead(_ height: CGFloat) -> CGFloat { max(2300, 2.5 * height) }
}

#if os(iOS)
import UIKit
import CoreLocation
import Photos
import MapKit
import UniformTypeIdentifiers

// Let the system shape its edge fade around the glass, including when the
// keyboard is being pulled down. Taps between the items belong to the chat.
private final class JournalHeader: UIView {
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        let hit = super.hitTest(point, with: event)
        return hit === self ? nil : hit
    }
}

// Core Animation moves the pixels, but UIKit hits the destination rows.
// Keep an interrupting touch on the table so the same finger can scroll
// without activating a control that has not reached its visible position.
final class JournalTable: UITableView {
    fileprivate var departing: UIView?

    // Section zero absorbs leading page changes without moving the
    // coordinate system that UIKit is dragging or decelerating through.
    static let spacer = IndexPath(row: 0, section: 0)
    static let messages = 1
    var visibleMessages: [IndexPath]? {
        indexPathsForVisibleRows?.filter { $0.section == Self.messages }
    }
    func message(at point: CGPoint) -> IndexPath? {
        guard let path = indexPathForRow(at: point), path.section == Self.messages else { return nil }
        return path
    }

    // Deliver a press immediately, but let a vertical pan cancel it
    // before touch-up can play a clip or open a document.
    override func touchesShouldCancel(in view: UIView) -> Bool {
        view is UIControl || super.touchesShouldCancel(in: view)
    }

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        guard let hit = super.hitTest(point, with: event) else { return nil }
        return departing == nil ? hit : self
    }
}

@MainActor
final class JournalView: UIViewController, UITableViewDelegate, UITableViewDataSource, UIGestureRecognizerDelegate {
    let store: JournalLocal
    let playback = JournalPlayback()
    private let link: JournalLink
    private var deferredRefresh = false
    let table = JournalTable(frame: .zero, style: .plain)
    let composer = JournalComposer(frame: .zero)
    let heading = JournalChrome.button(nil, "Journal", "journal.title")
    private let wallpaper = JournalWallpaper()
    private let empty = JournalEmpty(frame: .zero)
    private var hasDocumentDraft = false
    private var draftCheck: Task<Void, Never>?
    private let header = JournalHeader()
    private let pull = JournalPull()
    private let notice = JournalNotice()
    private let back = JournalChrome.button("chevron.backward", "Back to Notes", "journal.back", size: 18, weight: .medium)
    private let floatingDay = JournalDatePill(floating: true)
    private weak var mirroredDay: JournalDatePill?
    private var dayAnchor: JournalRecord?
    private var dayFade: Task<Void, Never>?
    private let write = JournalChrome.button("square.and.pencil", "New document", "journal.document", size: 16, weight: .regular)
    private let jump = JournalChrome.button("chevron.down", "Go to latest", "journal.jump", size: 15, weight: .semibold)
    private var initial = true
    private var layingOut = false
    private var width: CGFloat = 0
    private var contentHeight: CGFloat = 0
    private var leading = JournalViewport.reserve
    private var layouts = [JournalLayout]()
    // One recently evicted edge (at most 40 short messages) handles a
    // reversal. Reuse still requires the identical entry and neighbors.
    private var trimmed = [String: JournalLayout]()
    private var measurement = 0
    private var documents: JournalDocuments?
    private var expanded = Set<String>()
    private var transcripts = Set<String>()
    private var acceptsSpeech = false
    private var sentSpeech = [JournalRecord]()
    private var speechGeneration = 0
    private var speechFailures = Set<String>()
    private var recognition: Task<Void, Never>?
    private var rows = [JournalEntry]()
    private var earlier = false
    // Keep only layout work when we leave the latest page. SQLite still
    // supplies the current revisions, neighbors and filter on every jump.
    private var latestLayouts = [String: JournalLayout]()
    private var later = false {
        didSet {
            guard later && !oldValue else { return }
            latestLayouts.removeAll(keepingCapacity: true)
            for item in layouts.suffix(40) where item.row.body.text.utf8.count <= 1800
                && !expanded.contains(item.row.event.id) && !item.transcriptVisible {
                latestLayouts[item.row.id] = item
            }
        }
    }
    private var failedOlderEdge: String?
    private enum Fetch { case refresh(kind: JournalKind?), page(newer: Bool) }
    // A user's intent can change without fetching another page. Do not
    // let an older quote lookup or delayed transcript move the new focus.
    private var navigationIntent = 0 { didSet { cancelTravel() } }
    private var fetch: Fetch?
    private var fetching: Bool { fetch != nil }
    private var request = 0
    private var pendingComposer: Task<Void, Never>?
    private var writer: JournalWriter {
        willSet { webPreviews.abandonDraft() }
    }
    let webPreviews: JournalPreviewSession
    private var parked: JournalWriter?
    private var parkedSelection: NSRange?
    private var liftedMenu: JournalMessageMenu? {
        viewIfLoaded?.window?.subviews.compactMap { $0 as? JournalMessageMenu }.first
    }

    override var keyCommands: [UIKeyCommand]? {
        guard isCurrent, !composer.composing, presentedViewController == nil else { return [] }
        let keys = liftedMenu == nil ? [UIKeyCommand.inputEscape] :
            [UIKeyCommand.inputUpArrow, UIKeyCommand.inputDownArrow, "\r", UIKeyCommand.inputEscape]
        return keys.map {
            let key = UIKeyCommand(input: $0, modifierFlags: [], action: #selector(escape(_:)))
            key.wantsPriorityOverSystemBehavior = true
            return key
        }
    }

    @objc private func escape(_ command: UIKeyCommand) {
        if let menu = liftedMenu { menu.key(command.input ?? ""); return }
        if searchPage?.parent === self || calendarPage != nil { closeLookup(); return }
        if parked != nil { clearStage() }
        else if writer.draft.reply != nil { cancelReply() }
        else if composer.field.isFirstResponder { composer.field.resignFirstResponder() }
        else { backToNotes() }
    }

    private func restoreDraftSelection() {
        if let range = parkedSelection, NSMaxRange(range) <= composer.field.textStorage.length {
            composer.field.selectedRange = range
        }
        parkedSelection = nil
    }
    private var landedMessage: String?
    private var currentKind: JournalKind? {
        didSet { if oldValue != currentKind { landedMessage = nil } }
    }
    private var original = JournalBody(kind: .text, text: "")
    private var sending = false
    private var session: JournalSession?
    private var locationLookup: Task<Void, Never>?
    private var meter: Task<Void,Never>?
    private var stoppingVoice = false
    private var afterVoice: ((JournalView) -> Void)?
    private var recordingStarted = false
    var switchJournal: (() -> Void)?
    private let demo: Bool
    private var ready = false
    private var preparing = false
    private var firstPage: Result<([JournalEntry], JournalDraft?), Error>?
    private var pendingPush: (() -> Void)?
    private let opening = UIActivityIndicatorView(style: .medium)
    private var syncIssue = false
    private var lastOffset: CGFloat = 0
    private var insets = UIEdgeInsets.zero

    init(store: JournalLocal, demo: Bool = false) {
        self.store = store
        webPreviews = JournalPreviewSession(store: store)
        if store === JournalLocal.personal { link = .personal }
        else if store === JournalLocal.sample { link = .sample }
        else { link = JournalLink(store: store) }
        writer = JournalWriter(store: store, initial: JournalDraft())
        self.demo = demo
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        navigationItem.title = "Journal"
        view.tintColor = JournalChrome.action
        wallpaper.frame = view.bounds
        wallpaper.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(wallpaper)
        table.backgroundColor = .clear
        table.separatorStyle = .none
        table.accessibilityIdentifier = "journal.timeline"
        table.contentInsetAdjustmentBehavior = .never
        table.automaticallyAdjustsScrollIndicatorInsets = false
        table.showsVerticalScrollIndicator = false
        table.keyboardDismissMode = .interactive
        table.delaysContentTouches = false
        table.allowsSelection = false
        table.estimatedRowHeight = 0
        table.estimatedSectionHeaderHeight = 0
        table.estimatedSectionFooterHeight = 0
        table.sectionHeaderTopPadding = 0
        table.alwaysBounceVertical = true
        table.register(JournalCell.self, forCellReuseIdentifier: "message")
        table.register(JournalCell.self, forCellReuseIdentifier: "richMessage")
        table.register(JournalDocumentRow.self, forCellReuseIdentifier: "document")
        table.delegate = self
        table.dataSource = self
        table.isPrefetchingEnabled = false
        let tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
        tap.cancelsTouchesInView = false
        tap.delegate = self
        table.addGestureRecognizer(tap)
        opening.isUserInteractionEnabled = false
        opening.isAccessibilityElement = true
        opening.accessibilityLabel = "Opening Journal"
        for part in [table, empty, opening, jump, floatingDay, composer, notice.button, header] { view.addSubview(part) }
        for part in [back, heading, write] { header.addSubview(part) }
        floatingDay.isHidden = true
        floatingDay.alpha = 0
        floatingDay.accessibilityIdentifier = "journal.date"
        floatingDay.addAction(UIAction { [weak self] _ in self?.jumpToDate(self?.dayAnchor) }, for: .touchUpInside)
        if #available(iOS 26, *) {
            for (container, edge) in [(header as UIView, UIRectEdge.top), (composer, .bottom)] {
                let elements = UIScrollEdgeElementContainerInteraction()
                elements.scrollView = table
                elements.edge = edge
                container.addInteraction(elements)
            }
            table.topEdgeEffect.style = .soft
            table.bottomEdgeEffect.style = .soft
        }
        pull.install(in: view, header: header, table: table, enabled: { [weak self] in
            guard let self else { return false }
            return ready && session == nil && !sending && presentedViewController == nil
                && isCurrent
                && view.keyboardLayoutGuide.layoutFrame.minY >= view.bounds.height - view.safeAreaInsets.bottom - 8
        }) { [weak self] in self?.search() }
        // The pencil projects past the top-right corner of the square.
        // Balance the ink inside the glass without moving the 44 pt target.
        write.configuration?.contentInsets = .init(top: 0.8, leading: 0, bottom: 0, trailing: 1.4)
        jump.alpha = 0
        // Keep the glass within the 44-point control so its optical size
        // can be tuned without sacrificing the edges of the hit area.
        heading.configuration?.background.backgroundInsets = .init(top: 1, leading: 0, bottom: 1, trailing: 0)
        jump.configuration?.background.backgroundInsets = .init(top: 2, leading: 2, bottom: 2, trailing: 2)
        heading.showsMenuAsPrimaryAction = true
        heading.configuration?.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { old in
            var next = old
            next.font = .systemFont(ofSize: 17, weight: .semibold)
            return next
        }
        syncIssue = link.problem != nil
        configureTitle()
        back.addAction(UIAction { [weak self] _ in self?.backToNotes() }, for: .touchUpInside)
        empty.newDocument = { [weak self] in self?.openDocument() }
        write.addAction(UIAction { [weak self] _ in self?.openDocument() }, for: .touchUpInside)
        jump.addAction(UIAction { [weak self] _ in self?.pressJump() }, for: .touchDown)
        jump.addAction(UIAction { [weak self] _ in self?.discardDeparture() }, for: [.touchCancel, .touchUpOutside])
        jump.addAction(UIAction { [weak self] _ in self?.latest() }, for: .touchUpInside)

        composer.host = self
        composer.activeWriter = { [weak self] in self?.writer }
        composer.labelChanged = { [weak self] name in
            guard let self, !sending, writer.draft.body.kind == .place, !journalSameText(name, writer.draft.body.label) else { return }
            locationLookup?.cancel()
            writer.draft.setPlaceName(name)
            scheduleDraft()
        }
        composer.openTray = { [weak self] in self?.showTray() }
        composer.album.onAdd = composer.openTray
        composer.album.onChange = { [weak self] photos in self?.reviseSelection(photos) }
        composer.changed = { [weak self] text in self?.typed(text) }
        composer.picked = { [weak self] action in self?.attach(action) }
        composer.resized = { [weak self] in self?.layoutPage() }
        composer.onSend = { [weak self] in self?.submit() }
        composer.stopImport = { [weak self] in
            guard let self, session != nil else { return }
            // Retire the session before cancelling providers. Their callbacks
            // may complete synchronously or after a later picker opens.
            fail(nil)
            persist()
        }
        composer.remove = { [weak self] in self?.clearStage() }
        composer.voiceStart = { [weak self] in self?.record() }
        composer.voiceEnd = { [weak self] discard in self?.finishVoice(discard) }
        composer.busy(true)
        let guide = view.keyboardLayoutGuide
        guide.followsUndockedKeyboard = false
        // A constrained probe makes interactive keyboard frames participate
        // in UIKit layout, including emoji dictation and cancelled drags.
        let probe = UIView()
        probe.isUserInteractionEnabled = false
        probe.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(probe)
        NSLayoutConstraint.activate([
            probe.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            probe.heightAnchor.constraint(equalToConstant: 0),
            probe.widthAnchor.constraint(equalToConstant: 0),
            probe.topAnchor.constraint(equalTo: guide.topAnchor)
        ])
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (vc: JournalView, _) in
            vc.width = 0
            vc.view.setNeedsLayout()
        }
        NotificationCenter.default.addObserver(self, selector: #selector(background),
                                               name: UIApplication.didEnterBackgroundNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(active),
                                               name: UIApplication.didBecomeActiveNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(remote(_:)),
                                               name: JournalLink.contentChanged, object: link)
        NotificationCenter.default.addObserver(self, selector: #selector(connectionChanged),
                                               name: JournalLink.stateChanged, object: link)
        prepare()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        navigationController?.setNavigationBarHidden(true, animated: animated)
        navigationController?.interactivePopGestureRecognizer?.delegate = self
        navigationController?.interactivePopGestureRecognizer?.isEnabled = true
        if #available(iOS 26, *) { navigationController?.interactiveContentPopGestureRecognizer?.delegate = self }
        table.scrollsToTop = true
        if ready { checkDraft() }
        if ready && deferredRefresh { deferredRefresh = false; refresh() }
    }

    override func viewIsAppearing(_ animated: Bool) {
        super.viewIsAppearing(animated)
        installFirstPage()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        acceptsSpeech = true
        scheduleSpeech()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        discardDeparture()
        acceptsSpeech = false
        if sentSpeech.isEmpty { recognition?.cancel() }
        endScroll()
        navigationIntent &+= 1
        pull.cancel()
        table.scrollsToTop = false
        if pendingComposer != nil { persist() }
        webPreviews.cancel()
        stopAudio()
        if composer.isRecording { finishVoice(false) }
    }

    override func didReceiveMemoryWarning() {
        super.didReceiveMemoryWarning()
        discardDeparture()
        latestLayouts.removeAll()
        trimmed.removeAll()
    }

    @objc private func background() {
        discardDeparture()
        latestLayouts.removeAll()
        trimmed.removeAll()
        endScroll()
        navigationIntent &+= 1
        webPreviews.cancel()
        recognition?.cancel()
        persist()
        stopAudio()
        if composer.isRecording { finishVoice(false) }
    }
    @objc private func active() {
        speechFailures.removeAll()
        speechGeneration &+= 1
        scheduleSpeech()
        if ready, isCurrent {
            checkDraft()
            refresh()
        }
    }
    @objc private func remote(_ event: Notification) {
        guard (event.userInfo?["sender"] as? UIViewController) !== self else { return }
        // A previously missing voice attachment may have arrived.
        speechFailures.removeAll()
        speechGeneration &+= 1
        scheduleSpeech()
        guard ready, isCurrent, !sending else {
            deferredRefresh = true
            return
        }
        refresh()
    }

    @objc private func connectionChanged() {
        let issue = link.problem != nil
        if syncIssue != issue {
            syncIssue = issue
            configureTitle()
        }
    }

    // Only an explicit open starts the local read. A retained timeline
    // already owns its scroll position and draft; return to it immediately.
    func beginOpening(_ show: @escaping () -> Void) {
        if isViewLoaded { show(); return }
        pendingPush = show
        loadViewIfNeeded()
    }

    private func releasePush() {
        let show = pendingPush
        pendingPush = nil
        show?()
    }

    private func prepare() {
        guard !preparing && !ready else { return }
        preparing = true
        heading.isEnabled = false
        write.isEnabled = false
        composer.isUserInteractionEnabled = false
        // Race the local read against a short deadline. A large sample
        // import must never leave Notes waiting for the entire transaction.
        let deadline = Task { [weak self] in
            do { try await Task.sleep(for: .milliseconds(100)) } catch { return }
            self?.releasePush()
            do { try await Task.sleep(for: .milliseconds(100)) } catch { return }
            guard let self, preparing, notice.button.isHidden else { return }
            opening.startAnimating()
        }
        Task { [self] in
            do {
                if store.sampleOnly { try await store.openSample() }
                #if targetEnvironment(simulator)
                if demo { try await store.examples() }
                #endif
                let recent = try await store.page()
                let saved = try await store.draft("message:new")
                firstPage = .success((recent, saved))
            } catch { firstPage = .failure(error) }
            preparing = false
            deadline.cancel()
            opening.stopAnimating()
            releasePush()
            if view.window != nil { installFirstPage() }
        }
    }

    // UIKit has attached the destination and supplied its true width,
    // traits and safe areas. No offscreen table layout or second query.
    private func installFirstPage() {
        if let result = firstPage {
            firstPage = nil
            do {
                let (recent, saved) = try result.get()
                if var saved {
                    saved.resumeFollowing()
                    writer = JournalWriter(store: store, initial: saved, restored: true)
                }
                watchWriter()
                composer.configure(writer.draft, animated: false)
                if width == 0 { view.layoutIfNeeded() }
                let opening = JournalViewport.opening(recent, height: table.bounds.height) { item, before, after in
                    let row = JournalLayout(item, before: before, after: after, width: width, traits: traitCollection)
                    return (row, row.height)
                }
                // The first measured row is the paging cursor. A shorter
                // opening still has history even if SQLite returned < 40.
                earlier = recent.count > opening.count
                apply(Array(recent.suffix(opening.count)), pin: true, prepared: opening)
                ready = true
                scheduleSpeech()
                if switchJournal != nil { configureTitle() }
                checkDraft()
                composer.busy(false)
                composer.isUserInteractionEnabled = true
                heading.isEnabled = true
                write.isEnabled = true
                notice.dismiss()
                if deferredRefresh { deferredRefresh = false; refresh() }
            } catch {
                // The cached controller can outlive a transient open error,
                // including one that happens before it is on screen.
                if switchJournal != nil { heading.isEnabled = true; configureTitle() }
                notice.show("Can’t open Journal · Retry", image: "arrow.clockwise", persistent: true) { [weak self] in
                    self?.prepare()
                }
                notice.button.accessibilityHint = error.localizedDescription
            }
        }
    }

    private func checkDraft() {
        draftCheck?.cancel()
        draftCheck = Task { [weak self, store] in
            guard let saved = try? await store.hasDocumentDraft(), !Task.isCancelled,
                  let self, saved != hasDocumentDraft else { return }
            hasDocumentDraft = saved
            write.accessibilityLabel = saved ? "Resume document draft" : "New document"
            write.configuration?.image = JournalChrome.symbol(saved ? "doc.text" : "square.and.pencil", size: 16)
            if rows.isEmpty && indexOpen { updateEmpty() }
        }
    }

    private func updateEmpty() {
        if rows.isEmpty { empty.show(currentKind, hasDraft: hasDocumentDraft) }
        else if empty.isHidden { return }
        else { empty.isHidden = true }
        view.setNeedsLayout()
    }

    private func watchWriter() {
        writer.draftStatus = { [weak self, weak owner = writer] error in
            guard let self, owner === writer else { return }
            guard let error else { notice.dismiss(); return }
            guard notice.button.isHidden || notice.button.accessibilityHint != error.localizedDescription else { return }
            // A transient write error must not steal the keyboard.
            notice.show("Draft not saved · Retry", image: "arrow.clockwise", persistent: true) { [weak self] in
                self?.persist()
            }
            notice.button.accessibilityHint = error.localizedDescription
        }
    }

    private var isCurrent: Bool {
        guard viewIfLoaded?.window != nil, let nav = navigationController, nav.topViewController === self else { return false }
        return true
    }

    // A keystroke during a lookup schedules another save or already has
    // a new token. A retained stack can remain on top while offscreen.
    private func stillHere(_ owner: JournalWriter, _ ticket: String) -> Bool {
        writer === owner && writer.draft.token == ticket && pendingComposer == nil
            && !composer.composing && !sending && isCurrent
    }

    func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        if gestureRecognizer.view !== table, let editor = navigationController?.topViewController as? JournalDocument {
            return editor.canSwipeBack()
        }
        if let backup = navigationController?.topViewController as? JournalBackupScreen, backup.running { return false }
        if gestureRecognizer.view !== table && isCurrent {
            if searchPage?.parent === self || calendarPage != nil {
                if gestureRecognizer === navigationController?.interactivePopGestureRecognizer { closeLookup() }
                return false
            }
            if searchPage != nil || departureAnchor != nil {
                if gestureRecognizer === navigationController?.interactivePopGestureRecognizer { backToNotes() }
                return false
            }
            if pendingComposer != nil { persist() }
            guard !composer.composing, !writer.saving, writer.failed == nil,
                  !composer.isRecording, !stoppingVoice else { return false }
        }
        if #available(iOS 26, *), gestureRecognizer === navigationController?.interactiveContentPopGestureRecognizer {
            return (navigationController?.viewControllers.count ?? 0) >= 2 && !sending
        }
        if gestureRecognizer === navigationController?.interactivePopGestureRecognizer {
            return (navigationController?.viewControllers.count ?? 0) >= 2 && !sending
        }
        return true
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        guard gestureRecognizer.view === table else { return true }
        if table.departing != nil {
            interruptTravel()
            return false
        }
        var hit = touch.view
        while let view = hit {
            if view is UIControl || view is UITextView { return false }
            hit = view.superview
        }
        return true
    }

    @objc private func tapped() { composer.endEditing(true) }
    // A page sheet, Web preview or gallery can cover Stop without calling
    // viewWillDisappear. Wait for the audio actor, including late permission
    // cancellation, before allowing the first requested navigation through.
    private func waitForVoice(_ next: @escaping (JournalView) -> Void) -> Bool {
        guard composer.isRecording || stoppingVoice else { return false }
        if afterVoice == nil { afterVoice = next }
        if composer.isRecording { finishVoice(false) }
        return true
    }

    override func present(_ screen: UIViewController, animated: Bool, completion: (() -> Void)? = nil) {
        if waitForVoice({ $0.present(screen, animated: animated, completion: completion) }) { return }
        cancelTravel()
        super.present(screen, animated: animated, completion: completion)
    }

    /// A clean draft permits a synchronous UIKit selection. A pending audio or
    /// draft write resumes the original selection only if its owner is still active.
    func canLeave(forNotes: Bool = true, _ resume: @escaping () -> Void) -> Bool {
        guard isCurrent, !sending, presentedViewController == nil else { return false }
        if waitForVoice({ if $0.canLeave(forNotes: forNotes, resume) { resume() } }) { return false }
        composer.finishComposition()
        if pendingComposer != nil || writer.failed != nil { persist() }
        if !writer.saving { return true }
        let owner = writer, ticket = owner.draft.token
        Task { [self] in
            await owner.flush()
            guard stillHere(owner, ticket) else { return }
            guard let error = owner.failed else {
                resume()
                return
            }
            guard forNotes else { journalError(error); return }
            // Mobile retains Journal across pops. If storage stays
            // unavailable, let the user return without destroying this copy.
            guard presentedViewController == nil else { return }
            let alert = UIAlertController(title: "Draft couldn’t be saved",
                                          message: error.localizedDescription + " Closing the app could lose this draft.",
                                          preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Keep writing", style: .cancel))
            alert.addAction(UIAlertAction(title: "Return to Notes", style: .default) { _ in resume() })
            present(alert, animated: true)
        }
        return false
    }
    private func stopAudio() { JournalSound.stopPlayback() }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        layoutPage()
        layoutCalendar()
    }

    private var bottom: CGFloat { max(-insets.top, leading + contentHeight - table.bounds.height + insets.bottom) }
    // SQLite, sync and anchors stay chronological. Only the table's visual
    // order and its paging edges flip for the newest-first document index.
    private var indexOpen: Bool { documents != nil }
    private var newestOffset: CGFloat { indexOpen ? -insets.top : bottom }
    private var distanceToLatest: CGFloat { indexOpen ? table.contentOffset.y + insets.top : bottom - table.contentOffset.y }
    private var atLatest: Bool { !later && distanceToLatest <= 6 }
    private func oppositeIndex(_ position: Int) -> Int { indexOpen ? rows.count - 1 - position : position }
    private var restingBottom: CGFloat {
        view.bounds.height - max(10, view.safeAreaInsets.bottom - 5)
    }

    private var safeTop: CGFloat { max(6, view.safeAreaInsets.top + 2) }

    // The index has no composer. Keep the hidden input's last valid geometry
    // while using the bottom safe area for scroll limits and notices.
    private var footer: CGRect {
        guard indexOpen else { return composer.frame }
        return CGRect(x: 0, y: min(table.bounds.height, restingBottom),
                      width: view.bounds.width, height: 0)
    }

    // Day labels belong to the first visible item of a day. When a page
    // crosses midnight or splits a day the label can move to another row.
    // Preserve the content's position, independent of that leading space.
    private typealias Anchor = (id: String, y: CGFloat)
    private func contentTop(_ path: IndexPath) -> CGFloat {
        let gap = documents?.heading(at: path.row) ?? layouts[path.row].bubbleFrame.minY
        return table.rectForRow(at: path).minY + gap
    }

    private func readingAnchor() -> Anchor? {
        guard let path = table.visibleMessages?.first(where: { rows.indices.contains($0.row) }) else { return nil }
        return (rows[oppositeIndex(path.row)].id, contentTop(path) - table.contentOffset.y)
    }

    private func restore(_ anchor: Anchor) {
        guard let position = rows.firstIndex(where: { $0.id == anchor.id }) else { return }
        let path = IndexPath(row: oppositeIndex(position), section: JournalTable.messages)
        setOffset(contentTop(path) - anchor.y)
    }

    private var jumpClearance: CGFloat { 49 }

    private func layoutPage() {
        guard !layingOut, view.bounds.width > 0, view.bounds.height > 0 else { return }
        layingOut = true
        defer { layingOut = false }
        let pinned = initial || atLatest
        let offset = table.contentOffset.y
        let oldHeight = table.bounds.height
        let oldInsets = insets
        let moving = table.isTracking || table.isDragging || table.isDecelerating
        let bounds = view.bounds
        let safe = view.safeAreaInsets
        let left = max(12, safe.left + 9), right = max(12, safe.right + 9)
        let y = safeTop
        header.frame = CGRect(x: 0, y: 0, width: bounds.width, height: y + 44)
        back.frame = CGRect(x: left, y: y, width: 44, height: 44)
        write.frame = CGRect(x: bounds.width - right - 44, y: y, width: 44, height: 44)
        let titleWidth = max(110, min(bounds.width - left - right - 114, heading.intrinsicContentSize.width + 38))
        heading.frame = CGRect(x: round((bounds.width - titleWidth)/2), y: y, width: titleWidth, height: 44)

        let keyboardY = view.keyboardLayoutGuide.layoutFrame.minY
        let anchor = min(bounds.height - safe.bottom, keyboardY > 0 ? keyboardY : bounds.height)
        let typing = anchor < bounds.height - safe.bottom - 8
        let margin = max(12, floor((bounds.width - 680) / 2), safe.left + 8, safe.right + 8)
        if !indexOpen {
            let foot = typing ? anchor - 7 : restingBottom
            let height = composer.measure(width: bounds.width, inset: margin, compact: anchor < 365,
                                          room: max(44, foot - header.frame.maxY - 8))
            composer.frame = CGRect(x: 0, y: floor(foot - height), width: bounds.width, height: height)
        }
        let tableFrame = CGRect(x: safe.left, y: 0, width: bounds.width - safe.left - safe.right, height: typing ? anchor : bounds.height)
        let reflow = width != tableFrame.width
        let mark = !pinned && reflow ? readingAnchor() : nil
        if table.transform.isIdentity && table.frame != tableFrame {
            cancelTravel()
            table.frame = tableFrame
        }
        // The jump button may still be translating as the last row arrives.
        jump.bounds = CGRect(x: 0, y: 0, width: 44, height: 44)
        jump.center = CGPoint(x: bounds.width - right - 22, y: footer.minY - jumpClearance + 20)
        notice.layout(in: bounds, above: footer)
        empty.layout(between: header.frame.maxY, and: footer.minY - notice.clearance, width: bounds.width)
        opening.center = CGPoint(x: bounds.midX, y: (header.frame.maxY + footer.minY) / 2)
        if reflow {
            width = tableFrame.width
            measure(rows, invalidate: true)
            table.reloadData()
        }
        updateInsets()
        let resized = oldHeight != table.bounds.height || oldInsets != insets
        if let mark {
            table.layoutIfNeeded()
            restore(mark)
        } else if let target = JournalViewport.layoutOffset(
            previous: offset, latest: pinned ? newestOffset : nil, reflow: reflow,
            resized: resized, moving: moving
        ) {
            setOffset(target)
        }
        if reflow || resized { lastOffset = table.contentOffset.y }
        updateDay()
    }

    private func setOffset(_ y: CGFloat) {
        let target = min(bottom, max(-insets.top, y))
        if abs(target - table.contentOffset.y) > 0.1 { table.contentOffset = CGPoint(x: 0, y: target) }
    }

    private func updateInsets() {
        // In the index, Jump floats *above* the oldest entry, whose time
        // opens History. Let that entire button scroll clear of Jump.
        let controls = indexOpen ? max(jumpClearance, notice.clearance) + 5 : notice.clearance + 12
        let foot = table.bounds.height - footer.minY + controls
        let top = indexOpen ? safeTop + 49 : max(safeTop + 54, table.bounds.height - foot - contentHeight)
        let updated = UIEdgeInsets(top: top - leading, left: 0, bottom: foot, right: 0)
        if insets != updated {
            cancelTravel()
            insets = updated
            table.contentInset = updated
        }
        // A tall message can account for the entire opening window. If an
        // edit or a resize removes it, there may be no scroll left to page.
        if ready, earlier, !indexOpen, !fetching, rows.count < 40, top > safeTop + 54,
           rows.first?.event.id != failedOlderEdge {
            extend(newer: false)
        }
    }

    private func measure(_ entries: [JournalEntry], invalidate: Bool = false) {
        cancelTravel()
        measurement += 1
        trimmed.removeAll()
        if invalidate {
            discardDeparture()
            latestLayouts.removeAll()
        }
        if indexOpen {
            let list = JournalDocuments(entries, traits: traitCollection)
            documents = list
            contentHeight = list.total
            return
        }
        let cache = invalidate ? [:] : Dictionary(uniqueKeysWithValues: layouts.map { ($0.row.id, $0) })
        install(entries.indices.map { index in
            let id = entries[index].id
            return layout(entries, at: index, reusing: cache[id] ?? latestLayouts[id])
        })
    }

    private func layout(_ entries: [JournalEntry], at index: Int, reusing old: JournalLayout?) -> JournalLayout {
        let item = entries[index]
        let prior = index == 0 ? nil : entries[index-1]
        let following = index + 1 == entries.count ? nil : entries[index+1]
        let full = expanded.contains(item.event.id)
        let speech = transcripts.contains(item.event.id) && item.transcript != nil
        if let old, old.columnWidth == width, old.row == item, old.transcriptVisible == speech, (!full || old.badge == nil),
           old.previous == JournalLayout.group(prior, item),
           old.next == JournalLayout.group(item, following),
           (old.day == nil) == (prior?.event.day == item.event.day),
           old.day == nil || old.day == JournalChrome.dateText(item.event) { return old }
        return JournalLayout(item, before: prior, after: following, width: width, traits: traitCollection,
                             full: full, transcript: speech)
    }

    private func install(_ prepared: [JournalLayout]) {
        layouts = prepared
        if !later { latestLayouts.removeAll() }
        if !expanded.isEmpty { expanded.formIntersection(prepared.map { $0.row.event.id }) }
        if !transcripts.isEmpty { transcripts.formIntersection(prepared.map { $0.row.event.id }) }
        contentHeight = prepared.reduce(CGFloat.zero) { $0 + $1.height }
    }

    // TextKit measures against the same view as the bubble. Keep it on the
    // main actor, but prepare a page in short turns while there's still a
    // screen of content ahead. Never expose a partially measured table.
    private func prepareLayouts(_ entries: [JournalEntry], change: JournalPageChange, ticket: Int) async -> [JournalLayout]? {
        guard !indexOpen, width > 0 else { return nil }
        let version = measurement
        var result = [JournalLayout]()
        result.reserveCapacity(entries.count)
        var start = CACurrentMediaTime()
        for index in entries.indices {
            if let source = change.unchangedLayout(at: index) {
                result.append(layouts[source])
            } else {
                let previous = change.oldStart + index - change.retained.lowerBound
                let old = change.retained.contains(index) ? layouts[previous] : trimmed[entries[index].id]
                result.append(layout(entries, at: index, reusing: old))
            }
            if CACurrentMediaTime() - start >= 0.0015 {
                try? await Task.sleep(for: .milliseconds(4))
                // A width, type size, or expanded message change retires
                // measured heights. A newer request owns the entire window.
                guard ticket == request, version == measurement, width > 0 else { return nil }
                start = CACurrentMediaTime()
            }
        }
        return result
    }

    func toggleTranscript(_ event: JournalRecord) {
        guard isCurrent, !indexOpen, event.body.kind == .voice,
              let index = rows.firstIndex(where: { $0.event.id == event.id }),
              rows[index].transcript != nil else { return }
        if !transcripts.insert(event.id).inserted { transcripts.remove(event.id) }
        resizeEntry(index, speech: true)
    }

    func tableView(_ tableView: UITableView, willDisplay cell: UITableViewCell, forRowAt path: IndexPath) {
        guard path.section == JournalTable.messages, !indexOpen, rows.indices.contains(path.row), rows[path.row].needsSpeech else { return }
        scheduleSpeech()
    }

    // New sends have priority even when the writer immediately pops to
    // Notes. Once visible messages are handled, service one older clip at
    // a time while Journal remains in the foreground. Never scan on a flick.
    private func scheduleSpeech() {
        #if DAMAI_EMBED_TINYASR
        guard acceptsSpeech || !sentSpeech.isEmpty, recognition == nil,
              let resources = Bundle.main.resourceURL else { return }
        let models = resources.appending(path: "TinyASR")
        recognition = Task(priority: .utility) { [weak self] in
            defer {
                self?.recognition = nil
                // An interactive pop or a background transition can reverse
                // before the decoder finishes cancelling the last read.
                if Task.isCancelled || self?.sentSpeech.isEmpty == false,
                   UIApplication.shared.applicationState == .active { self?.scheduleSpeech() }
            }
            var generation = self?.speechGeneration
            var cursor: JournalRecord?
            while !Task.isCancelled {
                do { try await Task.sleep(for: .milliseconds(320)) } catch { return }
                guard let self, ready, UIApplication.shared.applicationState == .active else { return }
                if composer.isRecording || stoppingVoice { continue }
                let event: JournalRecord
                if let pending = sentSpeech.first { event = pending }
                else {
                    guard acceptsSpeech, isCurrent else { return }
                    if fetching || table.isTracking || table.isDecelerating { continue }
                    if !indexOpen, let path = table.visibleMessages?.last(where: {
                        self.rows.indices.contains($0.row) && self.rows[$0.row].needsSpeech &&
                            !self.speechFailures.contains(self.rows[$0.row].event.id)
                    }) {
                        event = rows[path.row].event
                    } else {
                        if generation != speechGeneration { cursor = nil; generation = speechGeneration }
                        let next = try? await store.nextSpeech(before: cursor, skipping: speechFailures)
                        guard !Task.isCancelled, acceptsSpeech, isCurrent else { return }
                        if composer.isRecording || table.isTracking || table.isDecelerating { continue }
                        guard generation == speechGeneration, sentSpeech.isEmpty else { continue }
                        guard let next else { return }
                        event = next
                        cursor = next
                    }
                }
                defer {
                    if !Task.isCancelled, sentSpeech.first?.id == event.id { sentSpeech.removeFirst() }
                }
                do {
                    let result = try await store.recognize(event) { audio in
                        do { return try await JournalTranscriber.shared.transcribe(audio, models: models) }
                        catch JournalTranscriber.Failure.silence { return "" }
                    }
                    try Task.checkCancellation()
                    // A page already in flight may still contain the old entry.
                    // Never cancel navigation or force a table update mid-drag.
                    while fetching || (acceptsSpeech && (table.isTracking || table.isDecelerating)) {
                        try await Task.sleep(for: .milliseconds(100))
                    }
                    guard let result, result.localSpeech != nil,
                          result.body.file == event.body.file else {
                        speechFailures.insert(event.id)
                        continue
                    }
                    guard !indexOpen, let i = rows.firstIndex(where: {
                        $0.id == event.message && $0.body.file == event.body.file && $0.needsSpeech
                    }) else { continue }
                    // The collapsed bubble has exactly the same height. Update
                    // just this row's metadata and controls, never its position.
                    rows[i].localSpeech = result.localSpeech
                    layouts[i].row.localSpeech = result.localSpeech
                    if result.transcript != nil,
                       let cell = table.cellForRow(at: IndexPath(row: i, section: JournalTable.messages)) as? JournalCell {
                        cell.display(layouts[i], store: store, host: self)
                    }
                } catch {
                    if Task.isCancelled { return }
                    speechFailures.insert(event.id)
                }
            }
        }
        #endif
    }

    private func expand(_ event: JournalRecord) {
        guard let index = layouts.firstIndex(where: { $0.row.event.id == event.id && $0.badge != nil }) else { return }
        expanded.insert(event.id)
        resizeEntry(index)
    }

    private func resizeEntry(_ index: Int, speech: Bool = false) {
        let path = IndexPath(row: index, section: JournalTable.messages)
        let previous = layouts[index]
        let start = table.contentOffset.y
        let top = table.rectForRow(at: path).minY - start
        let pinned = atLatest
        layingOut = true
        UIView.performWithoutAnimation {
            measure(rows)
            (table.cellForRow(at: path) as? JournalCell)?.display(layouts[index], store: store, host: self)
            table.beginUpdates()
            table.endUpdates()
            updateInsets()
            table.layoutIfNeeded()
            let frame = table.rectForRow(at: path)
            if speech {
                let bubble = layouts[index].bubbleFrame.offsetBy(dx: 0, dy: frame.minY)
                setOffset(JournalViewport.transcriptOffset(
                    bubble: bubble, wasAt: top + previous.bubbleFrame.minY, latest: pinned ? newestOffset : nil,
                    top: header.frame.maxY + 4, foot: footer.minY - notice.clearance - 10))
            } else {
                setOffset(frame.minY - top)
            }
        }
        layingOut = false
        lastOffset = table.contentOffset.y
        if speech && JournalChrome.moving {
            let growth = layouts[index].height - previous.height
            let delta = table.contentOffset.y - start
            for case let cell as JournalCell in table.visibleCells {
                guard let item = table.indexPath(for: cell)?.row else { continue }
                cell.animateTranscript(from: item == index ? previous : nil,
                                       shift: delta - (item > index ? growth : 0))
            }
        }
        updateJump()
    }

    private func apply(_ entries: [JournalEntry], pin: Bool, reveal: String? = nil, animate: Bool = false,
                       prepared: [JournalLayout]? = nil, page: JournalPageChange? = nil, passage: JournalPassage? = nil) {
        if width == 0 { view.layoutIfNeeded() }
        cancelTravel()
        discardDeparture()
        let old = rows
        let anchor = pin ? nil : readingAnchor()
        let before = table.contentOffset.y
        let wasStart = initial
        let index = currentKind == .document
        if index != indexOpen {
            stopAudio()
            documents = index ? JournalDocuments([], traits: traitCollection) : nil
            layouts = []
            wallpaper.isHidden = index
            composer.isHidden = index
            jump.configuration?.image = JournalChrome.symbol(index ? "chevron.up" : "chevron.down", size: 15, weight: .semibold)
            view.setNeedsLayout()
        }
        let append = !index && animate && pin && !wasStart && entries.count == old.count + 1 && entries.dropLast().elementsEqual(old)
        if let page, prepared != nil {
            trimmed.removeAll(keepingCapacity: true)
            for prior in layouts[page.deleted] where prior.row.body.kind == .text
                && prior.row.body.text.utf8.count <= 480 && prior.row.event.reply == nil {
                trimmed[prior.row.id] = prior
            }
        }
        if let prepared { install(prepared) }
        else { measure(entries) }
        rows = entries
        updateEmpty()
        layingOut = true
        initial = false
        UIView.performWithoutAnimation {
            if let page {
                func path(_ index: Int) -> IndexPath { IndexPath(row: index, section: JournalTable.messages) }
                table.beginUpdates()
                table.deleteRows(at: page.deleted.map(path), with: .none)
                table.insertRows(at: page.inserted.map(path), with: .none)
                // Changing contentOffset during a flick only lasts until its
                // next frame. Move the leading boundary by the opposite
                // amount so surviving bubbles retain their absolute Y.
                if let anchor, let position = rows.firstIndex(where: { $0.id == anchor.id }) {
                    let i = oppositeIndex(position)
                    let top = (0..<i).reduce(CGFloat.zero) { $0 + (documents?.size(at: $1) ?? layouts[$1].height) }
                    let gap = documents?.heading(at: i) ?? layouts[i].bubbleFrame.minY
                    let next = JournalViewport.origin(before: before, contentTop: top + gap, screenY: anchor.y)
                    if next != leading {
                        leading = next
                        table.reloadRows(at: [JournalTable.spacer], with: .none)
                    }
                }
                table.endUpdates()
                updateInsets()
                table.layoutIfNeeded()
                if let first = page.retained.first, let last = page.retained.last {
                    let changesTop = page.inserted.lowerBound == 0 || !page.deleted.isEmpty
                    let changesBottom = page.inserted.lowerBound != 0 || !page.deleted.isEmpty
                    if changesTop || (first == last && !index) { refreshBoundary(first) }
                    if last != first && !index && changesBottom { refreshBoundary(last) }
                }
            } else if append {
                table.insertRows(at: [IndexPath(row: rows.count-1, section: JournalTable.messages)], with: .none)
                if rows.count >= 2 {
                    let index = rows.count - 2
                    if let cell = table.cellForRow(at: IndexPath(row: index, section: JournalTable.messages)) as? JournalCell {
                        cell.display(layouts[index], store: store, host: self)
                    }
                }
            } else {
                table.reloadData()
            }
            // Every row height is known. Position the table before it
            // creates cells, so the old offset never binds a second viewport.
            updateInsets()
            if let reveal, let index = rows.firstIndex(where: { $0.id == reveal }) {
                let path = IndexPath(row: oppositeIndex(index), section: JournalTable.messages)
                let y = contentTop(path)
                let height = table.rectForRow(at: path).maxY - y
                let top = safeTop + 54
                let room = footer.minY - top
                setOffset(y - top - max(0, (room - height) / 2))
                if let passage, height > room, !indexOpen {
                    // Resolve the live cell once at its start, then center the
                    // passage within the same nonanimated layout transaction.
                    table.layoutIfNeeded()
                    if let cell = table.cellForRow(at: path) as? JournalCell,
                       let midY = cell.passageCenter(passage) {
                        setOffset(table.rectForRow(at: path).minY + midY - top - room / 2)
                    }
                }
            } else if pin { setOffset(newestOffset) }
            else if let anchor { restore(anchor) }
            table.layoutIfNeeded()
        }
        lastOffset = table.contentOffset.y
        composer.quote.retry()
        layingOut = false
        if append && JournalChrome.moving {
            let dy = table.contentOffset.y - before
            for case let cell as JournalCell in table.visibleCells {
                let newest = table.indexPath(for: cell)?.row == rows.count-1
                let scroll = CABasicAnimation(keyPath: "transform.translation.y")
                scroll.fromValue = newest ? min(92, max(32, dy)) : dy
                scroll.toValue = 0
                scroll.duration = 0.29
                scroll.timingFunction = CAMediaTimingFunction(controlPoints: 0.18, 0.81, 0.25, 1)
                scroll.isAdditive = true
                cell.layer.add(scroll, forKey: "send")
                if newest {
                    let fade = CABasicAnimation(keyPath: "opacity")
                    fade.fromValue = 0
                    fade.toValue = 1
                    fade.duration = 0.15
                    cell.layer.add(fade, forKey: "arrive")
                }
            }
        }
        updateJump()
    }

    func numberOfSections(in tableView: UITableView) -> Int { 2 }
    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        section == JournalTable.messages ? rows.count : 1
    }
    func tableView(_ tableView: UITableView, heightForRowAt indexPath: IndexPath) -> CGFloat {
        if indexPath == JournalTable.spacer { return leading }
        return documents?.size(at: indexPath.row) ?? layouts[indexPath.row].height
    }
    // Preserve the cell and its playback when a neighbor changes.
    private func refreshBoundary(_ index: Int) {
        let cell = table.cellForRow(at: IndexPath(row: index, section: JournalTable.messages))
        if let message = cell as? JournalCell {
            message.display(layouts[index], store: store, host: self)
        } else if let document = cell as? JournalDocumentRow, let documents {
            showDocument(document, at: index, in: documents)
        }
    }

    private func showDocument(_ cell: JournalDocumentRow, at index: Int, in documents: JournalDocuments) {
        let row = rows[oppositeIndex(index)]
        cell.show(row, index: index, style: documents, open: { [weak self] in self?.openDocument(row.event) },
                  commands: { [weak self, weak cell] in
            guard let self, let cell, let window = cell.window, session == nil, !stoppingVoice else { return }
            let menu = JournalMessageMenu(source: cell.contentView, host: view, actions: actions(row))
            _ = menu.open(in: window, press: nil, scale: 1)
        })
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        if indexPath == JournalTable.spacer {
            let spacer = tableView.dequeueReusableCell(withIdentifier: "spacer")
                ?? UITableViewCell(style: .default, reuseIdentifier: "spacer")
            spacer.backgroundColor = .clear
            spacer.isUserInteractionEnabled = false
            spacer.isAccessibilityElement = false
            spacer.accessibilityElementsHidden = true
            return spacer
        }
        if let documents {
            let cell = tableView.dequeueReusableCell(withIdentifier: "document", for: indexPath) as! JournalDocumentRow
            showDocument(cell, at: indexPath.row, in: documents)
            return cell
        }
        // Avoid building and discarding a UITextView every time a link
        // or a fallback script follows a plain text bubble.
        let layout = layouts[indexPath.row]
        let reuse = layout.usesTextView ? "richMessage" : "message"
        let cell = tableView.dequeueReusableCell(withIdentifier: reuse, for: indexPath) as! JournalCell
        cell.display(layout, store: store, host: self)
        cell.onExpand = { [weak self] event in self?.expand(event) }
        cell.onOpen = { [weak self] row in
            if row.body.kind == .document { self?.openDocument(row) }
            else { self?.history(layout.row) }
        }
        cell.menuHost = view
        cell.onLongPress = { [weak self] row in
            guard let self, session == nil, !stoppingVoice else { return nil }
            return actions(row)
        }
        cell.onURL = { [weak self] url in self?.present(Browser.preview(url), animated: JournalChrome.moving) }
        return cell
    }
    private func updateJump() {
        updateDay()
        let show = later || distanceToLatest > 168
        if show == (jump.alpha == 1) { return }
        jump.isUserInteractionEnabled = show
        JournalChrome.animate({
            self.jump.alpha = show ? 1 : 0
            self.jump.transform = show ? .identity : CGAffineTransform(translationX: 0, y: 10)
        }, duration: 0.2)
    }
    private let scrollTrace = MotionTrace("Journal scroll")
    private var releaseRate: (() -> Void)?

    private func endScroll() {
        releaseRate?()
        releaseRate = nil
        scrollTrace.end()
    }

    func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
        JournalMessageMenu.finishOutsideDismissal(in: scrollView.window)
        // A passive update link asks for the screen's native cadence
        // only while UIKit is already producing scrolling frames.
        if #available(iOS 18, *), releaseRate == nil,
           let hz = scrollView.window?.windowScene?.screen.maximumFramesPerSecond, hz > 60 {
            let link = UIUpdateLink(view: scrollView)
            let maximum = Float(hz)
            link.preferredFrameRateRange = CAFrameRateRange(minimum: maximum, maximum: maximum, preferred: maximum)
            link.isEnabled = true
            releaseRate = { link.isEnabled = false }
        }
        scrollTrace.begin(in: scrollView)
        navigationIntent &+= 1
        landedMessage = nil
        dayFade?.cancel()
        floatingDay.layer.removeAllAnimations()
        floatingDay.alpha = 1
        updateDay()
    }

    func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { fadeDay() }

    private func fadeDay() {
        endScroll()
        // Recenter only while stationary, well before the next gesture
        // could exhaust the reserve. This never fetches or reloads entries.
        if abs(leading - JournalViewport.reserve) > JournalViewport.reserve / 2,
           !layingOut, !table.isTracking, !table.isDecelerating, let anchor = readingAnchor() {
            layingOut = true
            UIView.performWithoutAnimation {
                leading = JournalViewport.reserve
                table.reloadRows(at: [JournalTable.spacer], with: .none)
                updateInsets()
                restore(anchor)
                table.layoutIfNeeded()
            }
            lastOffset = table.contentOffset.y
            layingOut = false
        }
        dayFade?.cancel()
        guard !UIAccessibility.isVoiceOverRunning else { return }
        dayFade = Task { [weak self] in
            do { try await Task.sleep(for: .milliseconds(1250)) } catch { return }
            guard let self, !floatingDay.isTracking, !table.isDragging, !table.isDecelerating else { return }
            UIView.animate(withDuration: JournalChrome.moving ? 0.18 : 0, delay: 0,
                           options: [.allowUserInteraction, .beginFromCurrentState]) {
                self.floatingDay.alpha = 0
            } completion: { [weak self] _ in
                self?.updateDay()
            }
        }
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        guard ready, !layingOut else { return }
        updateJump()
        let moreAbove = indexOpen ? later : earlier
        let moreBelow = indexOpen ? earlier : later
        if scrollView.isDragging && !moreAbove { pull.stretch(-scrollView.contentOffset.y - insets.top) }
        let y = scrollView.contentOffset.y
        guard y != lastOffset, !rows.isEmpty else { return }
        cancelTravel()
        let up = y < lastOffset
        lastOffset = y
        let ahead = indexOpen ? 550 : JournalViewport.ahead(scrollView.bounds.height)
        guard let edge = JournalPageEdge.approaching(up: up, above: y + insets.top, below: bottom - y,
                                                      moreAbove: moreAbove, moreBelow: moreBelow,
                                                      ahead: ahead) else { return }
        let newer = indexOpen ? edge == .top : edge == .bottom
        // A flick can reach the other edge before a page finishes. React
        // to the new direction even if the gesture ends on this frame.
        if case .page(let pending) = fetch, pending != newer { cancelPage() }
        if !fetching { extend(newer: newer) }
    }

    private func cancelPage() {
        if case .page = fetch {
            request += 1
            fetch = nil
        }
    }

    func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
        if !decelerate { fadeDay() }
        let state = scrollView.panGestureRecognizer.state
        pull.release(cancelled: state == .cancelled || state == .failed)
    }

    private func extend(newer: Bool) {
        guard let edge = (newer ? rows.last : rows.first)?.event else { return }
        fetch = .page(newer: newer)
        let ticket = request
        Task { [self] in
            defer { if ticket == request { fetch = nil } }
            do {
                let page = try await store.page(kind: currentKind, edge: edge, newer: newer)
                guard ticket == request else { return }
                let combined = newer ? rows + page.prefix(40) : page.suffix(40) + rows
                let next = Array(newer ? combined.suffix(160) : combined.prefix(160))
                let drop = combined.count - next.count
                let change = JournalPageChange(count: rows.count, adding: combined.count - rows.count,
                                               dropping: drop, atTop: newer == indexOpen)
                var prepared = await prepareLayouts(next, change: change, ticket: ticket)
                guard ticket == request else { return }
                if table.isTracking || table.isDragging || table.isDecelerating {
                    let height = prepared?.reduce(CGFloat.zero) { $0 + $1.height }
                        ?? (indexOpen ? JournalDocuments(next, traits: traitCollection).total : .infinity)
                    if JournalViewport.needsIdle(leading: leading, oldHeight: contentHeight, newHeight: height) {
                        let version = measurement
                        while table.isTracking || table.isDragging || table.isDecelerating {
                            try await Task.sleep(for: .milliseconds(32))
                            guard ticket == request else { return }
                        }
                        if measurement != version { prepared = nil }
                    }
                }
                // The user may have reversed while we measured. Installing
                // a distant page here would clamp a live overscroll as the
                // reading anchor is restored. Let the next inward drag retry.
                let above = table.contentOffset.y + insets.top
                let below = bottom - table.contentOffset.y
                if (newer == indexOpen ? below : above) < -0.5 { return }
                // A resize or a programmatic scroll may also have brought
                // the opposite edge on screen. Never evict visible rows.
                if drop > 0, table.visibleMessages?.contains(where: { path in
                    let index = oppositeIndex(path.row)
                    return newer ? index < drop : index >= rows.count - drop
                }) == true { return }
                if newer {
                    later = page.count > 40
                    if combined.count > 160 { earlier = true }
                } else {
                    failedOlderEdge = nil
                    earlier = page.count > 40
                    if combined.count > 160 { later = true }
                }
                if change.inserted.isEmpty { updateJump(); return }
                apply(next, pin: false, prepared: prepared, page: change)
            } catch {
                guard ticket == request else { return }
                // A presented error can cause another keyboard layout. Only
                // an explicit scroll or refresh should retry this cursor.
                if !newer { failedOlderEdge = edge.id }
                journalError(error)
            }
        }
    }

    private typealias JumpRow = (event: JournalRecord, y: CGFloat, frame: CGRect, cell: UITableViewCell)
    private var movingCells = [UITableViewCell]()
    private var travelMask: CALayer?
    private var continuousShift: CGFloat?

    private func interruptTravel() {
        guard let shift = continuousShift,
              let live = movingCells.first?.layer.presentation() else { cancelTravel(); return }
        let y = JournalViewport.interruptedOffset(target: table.contentOffset.y,
                                                  translation: live.transform.m42, shift: shift)
        cancelTravel()
        setOffset(y)
        updateJump()
    }

    private func cancelTravel() {
        guard let strip = table.departing else { return }
        continuousShift = nil
        table.departing = nil
        for cell in movingCells {
            cell.layer.removeAnimation(forKey: "journal.travel")
            if let travelMask, cell.layer.mask === travelMask { cell.layer.mask = nil }
        }
        travelMask = nil
        movingCells.removeAll(keepingCapacity: true)
        strip.removeFromSuperview()
    }

    func tableView(_ tableView: UITableView, didEndDisplaying cell: UITableViewCell, forRowAt indexPath: IndexPath) {
        if movingCells.contains(where: { $0 === cell }) { cancelTravel() }
    }

    private func jumpPositions() -> [JumpRow] {
        (table.visibleMessages ?? []).compactMap { path in
            guard rows.indices.contains(path.row), let cell = table.cellForRow(at: path) else { return nil }
            let frame = table.rectForRow(at: path).offsetBy(dx: 0, dy: -table.bounds.minY)
            return (rows[oppositeIndex(path.row)].event, contentTop(path) - table.bounds.minY, frame, cell)
        }
    }

    // Draw just the messages in a single pass. Asking the render server
    // for a separate snapshot per row blocks the first frame, while a
    // snapshot of the whole table would carry its glass fades along.
    private struct Departure {
        let image: UIImageView
        let bounds: CGRect
        let revisions: [String]
        let frames: [CGRect]
        let time: Double
    }
    private var departure: Departure?
    private var preparingJump: Task<Void, Never>?

    private func discardDeparture() {
        preparingJump?.cancel()
        preparingJump = nil
        departure = nil
    }

    private var canTravel: Bool {
        JournalChrome.moving && UIView.areAnimationsEnabled && isCurrent &&
            !table.isTracking && table.transform.isIdentity && !rows.isEmpty
    }

    private func outgoingRows(_ rows: [JumpRow]) -> UIImageView? {
        guard let first = rows.first, let last = rows.last else { return nil }
        let viewport = CGRect(origin: .zero, size: table.bounds.size)
        let window = viewport.insetBy(dx: 0, dy: -viewport.height / 4)
        let clip = first.frame.union(last.frame).intersection(window)
        guard !clip.isEmpty else { return nil }
        let format = UIGraphicsImageRendererFormat()
        format.scale = table.traitCollection.displayScale
        format.preferredRange = .standard
        let bitmap = UIGraphicsImageRenderer(size: clip.size, format: format).image { canvas in
            let context = canvas.cgContext
            for row in rows where row.frame.intersects(clip) {
                context.saveGState()
                context.translateBy(x: row.frame.minX - clip.minX, y: row.frame.minY - clip.minY)
                row.cell.layer.render(in: context)
                context.restoreGState()
            }
        }
        let image = UIImageView(image: bitmap)
        image.frame = clip
        return image
    }

    // Touch-down stops coasting and gives the button a turn to highlight.
    // Only touch-up commits navigation. A held or cancelled press cannot
    // keep a bitmap alive indefinitely or freeze a playing waveform.
    private func pressJump() {
        interruptScroll()
        discardDeparture()
        guard canTravel else { return }
        let intent = navigationIntent
        preparingJump = Task { [weak self] in
            guard !Task.isCancelled, let self, intent == navigationIntent, canTravel else { return }
            let old = jumpPositions()
            guard let image = outgoingRows(old) else { return }
            departure = Departure(image: image, bounds: table.bounds, revisions: old.map { $0.event.id },
                                  frames: old.map { $0.frame }, time: CACurrentMediaTime())
            do { try await Task.sleep(for: .milliseconds(250)) } catch { return }
            departure = nil
            preparingJump = nil
        }
    }

    private func markLanding(_ message: String?, passage: JournalPassage?) {
        guard let message, landedMessage == message, isCurrent, presentedViewController == nil,
              let index = rows.firstIndex(where: { $0.id == message }) else { return }
        let hit = table.cellForRow(at: IndexPath(row: oppositeIndex(index), section: JournalTable.messages))
        (hit as? JournalCell)?.indicate(passage)
        (hit as? JournalDocumentRow)?.indicate()
    }

    // Install the destination immediately, even across a change of page.
    // Keep only the outgoing strip of the old viewport. The live table
    // supplies the overlap, so a shared bubble never scrolls past twice.
    private func travel(to message: String?, passage: JournalPassage? = nil, _ move: () -> Void) {
        cancelTravel()
        if #available(iOS 17.4, *) { table.stopScrollingAndZooming() }
        else if table.isDecelerating { table.setContentOffset(table.contentOffset, animated: false) }
        let frame = table.frame
        let old = canTravel ? jumpPositions() : []
        let image: UIImageView?
        if message == nil, let saved = departure, saved.bounds == table.bounds,
           CACurrentMediaTime() - saved.time <= 0.25,
           saved.revisions == old.map({ $0.event.id }), saved.frames == old.map({ $0.frame }) {
            image = saved.image
        } else {
            image = outgoingRows(old)
        }
        discardDeparture()
        move()
        landedMessage = message
        guard let image, frame == table.frame, let start = old.first, let oldLast = old.last else {
            markLanding(message, passage: passage)
            return
        }
        let now = jumpPositions()
        guard let end = now.first, let last = now.last else { return }
        let newer = (start.event.createdAt, start.event.message) < (end.event.createdAt, end.event.message)
        let forward = newer != indexOpen
        var overlap: CGFloat?
        for item in forward ? now : Array(now.reversed()) {
            if let anchor = old.first(where: { $0.event.message == item.event.message }) {
                overlap = anchor.y - item.y
                break
            }
        }
        guard let plan = JournalViewport.travel(
            height: frame.height, before: start.frame.union(oldLast.frame),
            after: end.frame.union(last.frame), forward: forward, overlap: overlap
        ) else { markLanding(message, passage: passage); return }

        // Keep the table, status bar fade and composer fade at rest. Both
        // sets of messages move by exactly the same distance in one commit.
        let strip = UIView(frame: CGRect(x: 0, y: table.bounds.minY + plan.outgoing.lowerBound - plan.shift,
                                         width: frame.width, height: plan.outgoing.upperBound - plan.outgoing.lowerBound))
        strip.clipsToBounds = true
        strip.isUserInteractionEnabled = false
        strip.accessibilityElementsHidden = true
        image.frame.origin.y -= plan.outgoing.lowerBound
        strip.addSubview(image)
        table.insertSubview(strip, at: 0)
        table.departing = strip
        if let overlap, abs(overlap - plan.shift) < 0.5 { continuousShift = plan.shift }
        movingCells = now.map(\.cell)

        // An exceptional multi-screen message must not cross the join.
        // Only the offscreen part of the entering cell can need clipping.
        let edge = plan.shift > 0 ? end : last
        if edge.frame.minY < plan.incoming.lowerBound || edge.frame.maxY > plan.incoming.upperBound {
            guard edge.cell.layer.mask == nil else { cancelTravel(); markLanding(message, passage: passage); return }
            let mask = CALayer()
            mask.backgroundColor = UIColor.black.cgColor
            mask.frame = CGRect(x: 0, y: plan.incoming.lowerBound - edge.frame.minY,
                                width: edge.frame.width, height: plan.incoming.upperBound - plan.incoming.lowerBound)
            edge.cell.layer.mask = mask
            travelMask = mask
        }

        let slide = CABasicAnimation(keyPath: "transform.translation.y")
        slide.isAdditive = true
        slide.fromValue = plan.shift
        slide.toValue = 0
        slide.duration = 0.22 + 0.10 * Double(min(1, abs(plan.shift) / frame.height))
        // The scroll-rate request ends when the thumb stops inertia. The
        // compositor now owns this move, including its quick initial travel.
        if let screen = table.window?.windowScene?.screen, screen.maximumFramesPerSecond > 60 {
            let hz = Float(screen.maximumFramesPerSecond)
            slide.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: hz, preferred: hz)
        }
        slide.timingFunction = message == nil
            ? CAMediaTimingFunction(controlPoints: 0.16, 0.76, 0.24, 1)
            : CAMediaTimingFunction(controlPoints: 0.23, 0.72, 0.24, 1)
        CATransaction.begin()
        CATransaction.setCompletionBlock { [weak self, weak strip] in
            guard let self, let strip, table.departing === strip else { return }
            cancelTravel()
            markLanding(message, passage: passage)
        }
        strip.layer.add(slide, forKey: "journal.travel")
        for cell in movingCells { cell.layer.add(slide, forKey: "journal.travel") }
        CATransaction.commit()
    }

    private func travel(toOffset y: CGFloat, message: String? = nil) {
        travel(to: message) {
            layingOut = true
            setOffset(y)
            table.layoutIfNeeded()
            lastOffset = table.contentOffset.y
            layingOut = false
            updateJump()
        }
    }

    // Stop inertia on touch-down, even when reaching Latest requires a
    // database read. Releasing outside the button still cancels the jump.
    private func interruptScroll() {
        JournalMessageMenu.finishOutsideDismissal(in: table.window)
        pull.cancel()
        interruptTravel()
        if table.isDragging {
            table.panGestureRecognizer.isEnabled = false
            table.panGestureRecognizer.isEnabled = true
        }
        if #available(iOS 17.4, *) { table.stopScrollingAndZooming() }
        else if table.isDecelerating { table.setContentOffset(table.contentOffset, animated: false) }
        fadeDay()
    }

    private func latest() {
        interruptScroll()
        navigationIntent &+= 1
        landedMessage = nil
        cancelPage()
        if !later && !fetching {
            travel(toOffset: newestOffset)
        } else { refresh(force: true, indicate: true) }
    }

    func refresh(force: Bool = false, target: JournalRecord? = nil, indicate: Bool = false) {
        // A sync notification during a menu selection should refresh the
        // requested filter, even while the previous one is still visible.
        if target == nil, case .refresh(let kind) = fetch, kind != currentKind {
            refresh(kind: kind, force: true)
        } else {
            refresh(kind: currentKind, force: force, target: target, indicate: indicate)
        }
    }

    private func refresh(kind: JournalKind?, force: Bool, target: JournalRecord? = nil,
                         indicate: Bool = false, matching query: String? = nil, returning anchor: Anchor? = nil,
                         respondingTo quote: JournalRecord? = nil) {
        if force || target != nil { navigationIntent &+= 1 }
        let intent = navigationIntent
        let pinned = target == nil && (force || atLatest)
        let center = target ?? (pinned ? nil : table.visibleMessages?.first.flatMap { rows.indices.contains($0.row) ? rows[oppositeIndex($0.row)].event : nil })
        request += 1
        let ticket = request
        fetch = .refresh(kind: kind)
        Task { [self] in
            defer { if ticket == request { fetch = nil } }
            do {
                let previous = try await store.page(kind: kind, edge: center)
                var next = [JournalEntry]()
                if let center, let item = try await store.head(center.message) {
                    if kind == nil || item.body.kind == kind { next = [item] }
                    next += try await store.page(kind: kind, edge: center, newer: true)
                }
                guard request == ticket, (target == nil && !indicate) || navigationIntent == intent,
                      !indicate || (!table.isDragging && presentedViewController == nil) else { return }
                // Publish the title, menu selection and rows together. Until
                // this read succeeds all paging belongs to the old layout.
                if currentKind != kind {
                    currentKind = kind
                    configureTitle()
                }
                failedOlderEdge = nil
                earlier = previous.count > 40
                later = next.count > 41
                let entries = Array(previous.suffix(40)) + next.prefix(41)
                if indexOpen == (currentKind == .document) && rows == Array(entries) && target == nil {
                    if rows.isEmpty { updateEmpty() }
                    if pinned && !table.isDragging {
                        if indicate { travel(toOffset: newestOffset) }
                        else { setOffset(newestOffset) }
                    }
                    composer.quote.retry()
                    for case let cell as JournalCell in table.visibleCells { cell.retryMissingContent() }
                    updateJump()
                    return
                }
                if indicate {
                    // This is the latest revision, which can differ from the
                    // search result. Expand only that revision before sizing.
                    var passage: JournalPassage?
                    if let target, let live = entries.first(where: { $0.id == target.message }) {
                        if live.transcript != nil { transcripts.insert(live.event.id) }
                        if let query, let result = JournalPassage(live, query: query) {
                            passage = result
                            expanded.insert(result.revision)
                        }
                    }
                    travel(to: target?.message, passage: passage) {
                        apply(Array(entries), pin: pinned, reveal: target?.message, passage: passage)
                    }
                } else {
                    apply(Array(entries), pin: pinned, reveal: target?.message)
                    if let anchor { restore(anchor) }
                }
                if let quote, canReply { reply(to: quote) }
            } catch { if ticket == request { journalError(error) } }
        }
    }

    var canReply: Bool { !indexOpen && canStartReply }

    private var canStartReply: Bool {
        ready && !sending && session == nil && parked == nil && !stoppingVoice &&
            !composer.isRecording && !composer.composing && isCurrent
    }

    func reply(to event: JournalRecord) {
        guard canReply else { return }
        let target = JournalReply(message: event.message, revision: event.id)
        writer.draft.reply = target
        composer.setReply(target)
        persist()
        composer.field.becomeFirstResponder()
    }

    func cancelReply() {
        guard isCurrent, !sending, session == nil, parked == nil, !composer.isRecording,
              writer.draft.reply != nil else { return }
        writer.draft.reply = nil
        composer.setReply(nil)
        persist()
    }

    func visibleQuote(_ target: JournalReply) -> JournalRecord? {
        rows.first { $0.id == target.message && $0.event.id == target.revision }?.event
    }

    func followQuote(_ target: JournalReply) {
        guard isCurrent, session == nil, !sending, !stoppingVoice else { return }
        navigationIntent &+= 1
        let intent = navigationIntent
        Task { [weak self, store] in
            do {
                let event = try await store.quoted(target)
                guard let self, isCurrent, navigationIntent == intent, session == nil,
                      presentedViewController == nil, !sending, !table.isDragging else { return }
                guard let event else {
                    notice.show("Original unavailable on this device", image: "arrowshape.turn.up.left") {}
                    return
                }
                // Preserve the exact quote, but navigate to the message's
                // current place in the conversation, even across filters.
                if let i = rows.firstIndex(where: { $0.id == target.message }), !indexOpen {
                    cancelPage()
                    let path = IndexPath(row: i, section: JournalTable.messages)
                    let top = safeTop + 54
                    let foot = footer.minY - notice.clearance - 10
                    let frame = layouts[i].bubbleFrame.offsetBy(dx: 0, dy: table.rectForRow(at: path).minY)
                    let y = frame.minY - top - max(0, (foot - top - frame.height) / 2)
                    travel(toOffset: y, message: target.message)
                } else {
                    refresh(kind: nil, force: false, target: event, indicate: true)
                }
            } catch {
                guard let self, isCurrent, navigationIntent == intent else { return }
                journalError(error)
            }
        }
    }

    private func typed(_ text: String) {
        guard ready else { return }
        // Cancelling a marked replacement can leave exactly the last saved
        // (empty) text. It still releases the thought waiting behind it.
        if journalSameText(text, writer.draft.body.text) {
            guard parked == nil, !composer.composing, writer.draft.canResumeFollowing else { return }
        } else {
            writer.draft.body.text = text
            if text.isEmpty { writer.draft.preview = nil }
        }
        scheduleDraft()
    }

    private func scheduleDraft() {
        pendingComposer?.cancel()
        pendingComposer = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(105))
            if !Task.isCancelled { self?.persist() }
        }
    }
    private func persist() {
        pendingComposer?.cancel()
        pendingComposer = nil
        guard ready, !sending else { return }
        if composer.field.markedTextRange == nil { writer.draft.body.text = composer.field.text }
        if !composer.composing, parked == nil, writer.draft.resumeFollowing() {
            composer.configure(writer.draft)
        }
        writer.save(discard: writer.draft.body.matchesDraft(original) && writer.draft.parents.count <= 1
                    && writer.draft.following == nil && writer.draft.reply == nil && writer.draft.preview == nil)
    }

    private func clearStage() {
        guard !sending, session == nil else { return }
        locationLookup?.cancel()
        composer.finishComposition()
        guard let prior = parked else {
            if writer.draft.body.kind == .place { writer.draft.setPlaceName(nil) }
            writer.draft.body = JournalBody(kind: .text, text: composer.field.text)
            writer.files.removeAll()
            persist()
            composer.configure(writer.draft)
            return
        }
        pendingComposer?.cancel()
        pendingComposer = nil
        if writer.earlierDraft != nil { persist() }
        else { writer.save(discard: true) }
        let owner = writer, ticket = owner.draft.token
        Task { [self] in
            await owner.flush()
            guard stillHere(owner, ticket), session == nil else { return }
            if let error = owner.failed { journalError(error); return }
            writer = prior
            parked = nil
            watchWriter()
            original = JournalBody(kind: .text, text: "")
            composer.configure(writer.draft)
            restoreDraftSelection()
        }
    }

    // Reopen the durable draft immediately. Only an explicit replacement
    // consumes its token, after the chosen version is fully available.
    private func offerReplacement(_ owner: JournalWriter, event: JournalRecord, initial: JournalDraft) {
        owner.review = { [weak self, weak owner] in
            guard let self, let owner, let nav = navigationController, owner.failed == nil else { return }
            guard (writer === owner && isCurrent) || nav.topViewController is JournalDocument else { return }
            let page = JournalRevision(store: store, event: event)
            page.editTitle = "Replace draft"
            page.edit = { [weak self, weak owner, weak page] _ in
                guard let self, let owner, let page, page.navigationController?.topViewController === page else { return }
                // The preview keeps the consequence visible until Back or confirmation.
                page.navigationItem.prompt = "Replace the unsent draft? Sent versions stay in History."
                page.navigationItem.rightBarButtonItem = UIBarButtonItem(title: "Confirm replacement", primaryAction: UIAction { [weak self, weak page] _ in
                    guard let self, let page else { return }
                    page.navigationItem.rightBarButtonItem?.isEnabled = false
                    Task { [self] in
                        defer { page.navigationItem.rightBarButtonItem?.isEnabled = true }
                        do { try await self.replaceDraft(owner, event: event, initial: initial, page: page) }
                        catch { page.navigationItem.prompt = error.localizedDescription }
                    }
                })
            }
            nav.pushViewController(page, animated: JournalChrome.moving)
        }
    }

    private func replaceDraft(_ owner: JournalWriter, event: JournalRecord, initial: JournalDraft,
                              page: JournalRevision) async throws {
        await owner.flush()
        if let error = owner.failed { throw error }
        var next = initial
        if initial.markdown != nil {
            next.name = event.body.title
            next.markdown = try await store.markdown(event)
        }
        guard let nav = page.navigationController, nav.topViewController === page else { return }
        try await store.save(next, replacing: owner.draft.token)
        guard nav.topViewController === page else { return }
        nav.popToViewController(self, animated: false)
        if writer === owner, let prior = parked {
            writer = prior
            parked = nil
            original = JournalBody(kind: .text, text: "")
            watchWriter()
            composer.configure(prior.draft)
            restoreDraftSelection()
        }
        edit(event, parents: initial.parents)
    }

    private func edit(_ event: JournalRecord, parents: [String]? = nil) {
        if event.body.kind == .document { openDocument(event, parents: parents); return }
        guard !sending, session == nil else { return }
        composer.finishComposition()
        persist()
        let owner = writer, ticket = owner.draft.token
        Task { [self] in
            do {
                await owner.flush()
                guard stillHere(owner, ticket), session == nil else { return }
                if let error = owner.failed { throw error }
                let initial = JournalDraft(body: event.body, parents: parents ?? [event.id], base: event.message)
                let draft = try await store.draft(initial.key)
                let first: JournalRecord?
                if let base = draft?.parents.first { first = try await store.event(base) }
                else { first = event }
                guard stillHere(owner, ticket), session == nil, !indexOpen else { return }
                if parked == nil { parked = writer; parkedSelection = composer.field.selectedRange }
                writer = JournalWriter(store: store, initial: draft ?? initial, restored: draft != nil)
                if let draft, draft.parents != initial.parents {
                    writer.earlierDraft = first?.editDate ?? event.editDate
                    offerReplacement(writer, event: event, initial: initial)
                }
                original = first?.body ?? event.body
                watchWriter()
                composer.configure(writer.draft)
                composer.field.becomeFirstResponder()
            } catch is CancellationError { return }
            catch { journalError(error) }
        }
    }

    private func submit() {
        guard ready, !sending, session == nil else { return }
        writer.draft.body.text = composer.field.text
        guard writer.draft.body.canSend else { return }
        if parked != nil && writer.draft.body.matchesDraft(original) && writer.draft.parents.count <= 1 {
            // A preview-only change is local. Do not publish an empty edit.
            if let choice = writer.draft.preview, let message = writer.draft.base, let revision = writer.draft.parents.first {
                persist()
                let owner = writer, ticket = writer.draft.token
                savePreview(choice, message: message, revision: revision) { [weak self] in
                    guard let self, stillHere(owner, ticket) else { return }
                    webPreviews.submitDraft(owner.draft)
                    owner.draft.preview = nil
                    clearStage()
                }
            } else { clearStage() }
            return
        }
        persist()
        let submitted = writer
        if submitted.failed != nil { notice.dismiss() }
        let editing = parked != nil
        let before = original
        let followUp = submitted.draft.following ?? ""
        webPreviews.submitDraft(submitted.draft)
        writer = parked ?? JournalWriter(store: store, initial: JournalDraft(body: JournalBody(kind: .text, text: followUp)))
        original = JournalBody(kind: .text, text: "")
        parked = nil
        sending = true
        watchWriter()
        // The keyboard and its selection remain live. Only mutate the draft
        // slot again after its previous owner has committed or failed.
        composer.busy(true, allowTyping: true)
        composer.configure(writer.draft)
        if editing { restoreDraftSelection() }
        Task { [self] in
            do {
                let result = try await submitted.send(continuingWith: editing ? nil : writer)
                sending = false
                composer.busy(false)
                // The debounce may have fired while sending. During IME
                // composition the writer holds the last confirmed text.
                // Persist it now even if the candidate is later cancelled.
                let confirmed = composer.field.markedTextRange == nil ? composer.field.text ?? "" : writer.draft.body.text
                if editing || !journalSameText(confirmed, followUp) { persist() }
                sent(result, edit: editing)
                UIImpactFeedbackGenerator(style: .soft).impactOccurred(intensity: 0.55)
            } catch {
                if composer.field.markedTextRange != nil { composer.field.unmarkText() }
                let text = composer.field.text ?? ""
                if editing {
                    writer.draft.body.text = text
                    writer.save(discard: writer.draft.body.matchesDraft(original) && writer.draft.following == nil
                                && writer.draft.reply == nil)
                    parkedSelection = composer.field.selectedRange
                    parked = writer
                } else {
                    // Keep both the failed attachment/caption and the next
                    // thought. Retrying loads the latter in a new composer.
                    submitted.draft.following = text.isEmpty ? nil : text
                }
                writer = submitted
                original = before
                sending = false
                watchWriter()
                composer.busy(false)
                composer.configure(writer.draft)
                persist()
                if let issue = error as? JournalPhotoIssue { composer.album.revealIssue(at: issue.index) }
                journalError(error)
            }
        }
    }

    // Only a new message sent from this device opts this pin into loading
    // map tiles. An import, remote revision or changed coordinate must not.
    private func pinKey(for event: JournalRecord) -> String? {
        guard event.body.kind == .place, event.source == nil, !demo, !store.sampleOnly,
              let lat = event.body.latitude, let lon = event.body.longitude else { return nil }
        let pin = "\(event.message):\(lat.bitPattern):\(lon.bitPattern)"
        return "damai.pin." + JournalFile.hash(Data(pin.utf8))
    }

    func previewsPin(_ event: JournalRecord) -> Bool {
        guard let key = pinKey(for: event) else { return false }
        return UserDefaults.standard.bool(forKey: key)
    }

    private func sent(_ entry: JournalEntry, edit: Bool) {
        #if DAMAI_EMBED_TINYASR
        if entry.needsSpeech {
            sentSpeech.append(entry.event)
            scheduleSpeech()
        }
        #endif
        if !edit, let key = pinKey(for: entry.event) { UserDefaults.standard.set(true, forKey: key) }
        link.submitted(in: self)
        if edit && entry.conflict {
            notice.show("Both versions saved · Review", image: "clock.arrow.circlepath") { [weak self] in
                guard let self, presentedViewController == nil, isCurrent else { return }
                history(entry)
            }
        }
        defer { if deferredRefresh { deferredRefresh = false; refresh() } }
        request += 1
        fetch = nil
        if currentKind != nil && currentKind != entry.body.kind {
            refresh(kind: nil, force: true, target: edit ? entry.event : nil)
        } else if edit {
            if let index = rows.firstIndex(where: { $0.id == entry.id }) {
                var copy = rows
                copy[index] = entry
                apply(copy, pin: atLatest)
            } else { refresh(target: entry.event) }
        } else if later || rows.count >= 160 ||
                    (rows.last.map { ($0.event.createdAt, $0.id) > (entry.event.createdAt, entry.id) } ?? false) {
            refresh(force: true)
        } else if !rows.contains(where: { $0.id == entry.id }) {
            apply(rows + [entry], pin: true, animate: atLatest)
        }
    }

    func openDocument(_ record: JournalRecord? = nil, parents: [String]? = nil, readOnly: Bool = false) {
        if waitForVoice({ $0.openDocument(record, parents: parents, readOnly: readOnly) }) { return }
        guard ready, !sending, session == nil, isCurrent else { return }
        persist()
        Task { [self] in
            do {
                let initial = JournalDraft(parents: parents ?? (record.map { [$0.id] } ?? []), name: "", markdown: "", base: record?.message)
                let saved = readOnly ? nil : try await store.draft(initial.key)
                let base: JournalRecord?
                if let baseID = saved?.parents.first {
                    guard let event = try await store.event(baseID) else { throw JournalProblem.missing }
                    base = event
                } else { base = record }
                let text: String?
                do {
                    if let base { text = try await store.markdown(base) } else { text = "" }
                } catch {
                    // A draft contains the entire text and still knows its
                    // parent. Only the comparison with that parent is missing.
                    guard saved?.markdown != nil else { throw error }
                    text = nil
                }
                var value = initial
                value.name = base?.body.title ?? ""
                value.markdown = text
                let author = JournalWriter(store: store, initial: saved ?? value, restored: saved != nil)
                if let saved, let record, saved.parents != initial.parents {
                    author.earlierDraft = base?.editDate
                    offerReplacement(author, event: record, initial: initial)
                }
                let editor = JournalDocument(author, record: base, name: value.name ?? "", markdown: text, readOnly: readOnly)
                editor.sent = { [weak self] entry in self?.sent(entry, edit: record != nil) }
                // Capture can also start while the document bytes load.
                guard isCurrent, presentedViewController == nil,
                      session == nil, !stoppingVoice else { return }
                navigationController?.pushViewController(editor, animated: JournalChrome.moving)
            } catch is CancellationError { return }
            catch { journalError(error) }
        }
    }

    private func configureTitle() {
        let options: [(JournalKind?,String,String)] = [
            (nil,"Journal","bubble.left.and.text.bubble.right"),
            (.document,"Documents","doc.text"), (.photos,"Photos","photo"),
            (.voice,"Voice","waveform"), (.place,"Locations","mappin.and.ellipse"), (.text,"Text","text.bubble")
        ]
        let kindName = options.first { $0.0 == currentKind }?.1 ?? "Journal"
        let label = store.sampleOnly ? "Sample " + kindName : kindName
        heading.configuration?.title = label
        heading.accessibilityLabel = label
        heading.configuration?.image = JournalChrome.symbol("chevron.down", size: 9, weight: .semibold)
        heading.configuration?.imagePlacement = .trailing
        heading.configuration?.imagePadding = 6
        let items = options.map { kind, label, symbol in
            UIAction(title: label, image: UIImage(systemName: symbol), state: currentKind == kind ? .on : .off) { [weak self] _ in
                guard let self else { return }
                guard !sending, session == nil else { return }
                if kind != currentKind {
                    departureAnchor = nil
                    searchPage = nil
                    back.accessibilityLabel = "Back to Notes"
                }
                if kind == .document {
                    composer.endEditing(true)
                    persist()
                }
                refresh(kind: kind, force: true)
            }
        }
        let sync = UIAction(title: "Sync & backup", image: UIImage(systemName: syncIssue ? "exclamationmark.triangle" : "arrow.triangle.2.circlepath")) { [weak self] _ in
            guard let self else { return }
            guard ready else { return }
            pushPage(JournalBackupScreen(link: link, preview: demo || store.sampleOnly))
        }
        if syncIssue { sync.subtitle = "Needs attention" }
        heading.accessibilityHint = syncIssue ? "Journal sync needs attention" : nil
        var children: [UIMenuElement] = [
            UIMenu(options: .displayInline, children: [
                UIAction(title: "Search", image: UIImage(systemName: "magnifyingglass")) { [weak self] _ in self?.search() },
                UIAction(title: "Jump to date", image: UIImage(systemName: "calendar")) { [weak self] _ in self?.jumpToDate() }
            ]),
            UIMenu(options: .displayInline, children: items)
        ]
        if !store.sampleOnly { children.append(sync) }
        if switchJournal != nil {
            let other = store.sampleOnly ? "My Journal" : "Sample Journal"
            let change = UIAction(title: other, image: UIImage(systemName: "arrow.left.arrow.right")) { [weak self] _ in
                guard let self, !sending, session == nil else { return }
                switchJournal?()
            }
            // A failed open must leave the other library reachable.
            if !ready { children = [] }
            children.append(UIMenu(options: .displayInline, children: [change]))
        }
        heading.menu = UIMenu(children: children)
        view.setNeedsLayout()
    }

    func savedPreview(for message: String?) -> JournalPreviewChoice? {
        guard let message else { return nil }
        return rows.first { $0.id == message }?.preview
    }

    func choosePreview(_ url: URL?, owner: JournalWriter) {
        guard writer === owner, !sending, session == nil, !composer.composing, !composer.isRecording,
              !indexOpen, isCurrent, UIApplication.shared.applicationState == .active,
              owner.draft.body.kind == .text, journalSameText(owner.draft.body.text, composer.field.text)
        else { return }
        let choices = JournalLinkPreviews.candidates(in: owner.draft.body.text)
        if let url {
            // A menu may have been opened before the last committed edit.
            guard choices.contains(url) else { return }
            owner.draft.preview = .show(url)
            webPreviews.request(url, owner: owner)
        } else {
            // A sent message may still own this URL, even if the new
            // draft contains the same link. Discard only the draft's job.
            webPreviews.abandonDraft()
            owner.draft.preview = .hidden
        }
        persist()
        composer.scanLinks()
    }

    private func savePreview(_ choice: JournalPreviewChoice, message: String, revision: String,
                             done: (() -> Void)? = nil) {
        Task { [weak self, store] in
            do {
                try await store.setPreview(choice, message: message, revision: revision)
                guard let self else { return }
                done?()
                if isCurrent { refresh() } else { deferredRefresh = true }
            } catch {
                if let self, isCurrent { journalError(error) }
            }
        }
    }

    func offerPreview(for row: JournalEntry, urls: [URL]) {
        guard isCurrent, !urls.isEmpty, urls.allSatisfy(JournalLinkPreviews.candidates(in: row.body.text).contains),
              let index = rows.firstIndex(where: { $0.event.id == row.event.id }) else { return }
        let menu = UIEditMenuInteraction(delegate: self)
        previewChoice = (row, urls, menu)
        table.addInteraction(menu)
        let rect = table.rectForRow(at: IndexPath(row: index, section: JournalTable.messages)).intersection(table.bounds)
        menu.presentEditMenu(with: UIEditMenuConfiguration(identifier: nil, sourcePoint: CGPoint(x: rect.midX, y: rect.midY)))
    }

    private var previewChoice: (JournalEntry, [URL], UIEditMenuInteraction)?
    private func actions(_ row: JournalEntry) -> [JournalMessageAction] {
        var items = [JournalMessageAction]()
        if canStartReply {
            items.append(JournalMessageAction(title: "Reply", image: UIImage(systemName: "arrowshape.turn.up.left")) { [weak self] in
                guard let self, canStartReply else { return }
                if indexOpen {
                    rememberPosition()
                    back.accessibilityLabel = "Back to Documents"
                    refresh(kind: nil, force: false, target: row.event, indicate: true, respondingTo: row.event)
                } else { reply(to: row.event) }
            })
        }
        let body = row.body
        func add(_ title: String, _ symbol: String, _ perform: @escaping () -> Void) {
            items.append(JournalMessageAction(title: title, image: UIImage(systemName: symbol), run: perform))
        }
        if body.kind == .document {
            items.insert(JournalMessageAction(title: "Open", image: UIImage(systemName: "doc.text")) { [weak self] in
                self?.openDocument(row.event)
            }, at: 0)
        }
        if body.kind == .place, let lat = body.latitude, let lon = body.longitude {
            add("Open in Maps", "map") {
                let pin: MKMapItem
                if #available(iOS 26, *) {
                    pin = MKMapItem(location: CLLocation(latitude: lat, longitude: lon), address: nil)
                } else {
                    pin = MKMapItem(placemark: MKPlacemark(coordinate: .init(latitude: lat, longitude: lon)))
                }
                pin.name = body.label
                pin.openInMaps()
            }
            add("Copy coordinates", "location") { [weak self] in self?.copy("\(lat), \(lon)") }
        }
        if body.kind != .document {
            add(body.kind == .text ? "Edit" : "Edit caption", "pencil") { [weak self] in self?.edit(row.event) }
        }
        if let transcript = row.transcript {
            add("Copy transcript", "text.quote") { [weak self] in self?.copy(transcript) }
        }
        if body.kind == .document {
            add("Copy text", "doc.on.doc") { [weak self] in
                guard let self else { return }
                Task {
                    do { self.copy(try await self.store.markdown(row.event)) }
                    catch { self.journalError(error) }
                }
            }
            add("Export Markdown", "square.and.arrow.up") { [weak self] in self?.shareOriginals(row) }
        } else if !body.text.isEmpty {
            add(body.kind == .text ? "Copy text" : "Copy caption", "doc.on.doc") { [weak self] in self?.copy(body.text) }
        }
        if body.kind == .voice || body.kind == .photos {
            add((body.photos?.count ?? 1) > 1 ? "Save originals" : "Save original", "square.and.arrow.down") {
                [weak self] in self?.shareOriginals(row)
            }
        }
        if let badge = layouts.first(where: { $0.row.event.id == row.event.id })?.badge {
            add(badge, "text.append") { [weak self] in self?.expand(row.event) }
        }
        if row.body.kind == .text {
            // Reading and importing never trigger this. Only a held message
            // offers destinations, and a second deliberate choice can load one.
            let urls = JournalLinkPreviews.candidates(in: row.body.text)
            let selected = row.preview?.selected(in: urls)
            if let selected {
                items.append(JournalMessageAction(title: "Hide Preview", image: UIImage(systemName: "eye.slash")) { [weak self] in
                    self?.webPreviews.cancel(selected)
                    self?.savePreview(.hidden, message: row.id, revision: row.event.id)
                })
            }
            if !urls.isEmpty && (selected == nil || urls.count > 1) {
                items.append(JournalMessageAction(title: selected == nil ? "Show Preview" : "Change Preview",
                                                  image: UIImage(systemName: "link")) { [weak self] in
                    self?.offerPreview(for: row, urls: urls)
                })
            }
        }
        items.append(JournalMessageAction(title: "History", image: UIImage(systemName: "clock.arrow.circlepath")) { [weak self] in self?.history(row) })
        return items
    }

    private func copy(_ text: String) {
        UIPasteboard.general.string = text
        if notice.button.isHidden { notice.show("Copied", image: "checkmark", duration: 1.5) {} }
    }

    private func shareOriginals(_ row: JournalEntry) {
        let files = row.body.photos?.map(\.file) ?? row.body.file.map { [$0] } ?? []
        guard !files.isEmpty else { return }
        Task { [self] in
            do {
                let urls = try await store.exportOriginals(files, kind: row.body.kind)
                let remove = { try? FileManager.default.removeItem(at: urls[0].deletingLastPathComponent()) }
                guard isCurrent, presentedViewController == nil else { _ = remove(); return }
                let share = UIActivityViewController(activityItems: urls, applicationActivities: nil)
                share.popoverPresentationController?.sourceView = heading
                share.completionWithItemsHandler = { _, _, _, _ in _ = remove() }
                present(share, animated: JournalChrome.moving)
            } catch { journalError(error) }
        }
    }

    private func revealResult(_ record: JournalRecord, matching query: String? = nil) {
        refresh(kind: currentKind, force: false, target: record, indicate: true, matching: query)
    }

    private var searchPage: JournalSheet?
    private var calendarPage: UINavigationController?
    private let shade = UIButton(type: .custom)
    private var departureAnchor: (Anchor, JournalRecord, JournalKind?)?

    private func rememberPosition() {
        guard departureAnchor == nil, let anchor = readingAnchor(),
              let row = rows.first(where: { $0.id == anchor.id }) else { return }
        departureAnchor = (anchor, row.event, currentKind)
    }

    private func detach(_ page: UIViewController) {
        page.willMove(toParent: nil)
        page.view.removeFromSuperview()
        page.removeFromParent()
        for part in [table, header, composer] as [UIView] { part.accessibilityElementsHidden = false }
        table.scrollsToTop = true
    }

    private func closeLookup() {
        if let calendarPage {
            detach(calendarPage)
            shade.removeFromSuperview()
            self.calendarPage = nil
        } else if let searchPage, searchPage.parent === self {
            detach(searchPage)
            self.searchPage = nil
            if departureAnchor != nil { returnToPosition() }
        }
    }

    private func returnToPosition() {
        guard let (anchor, event, kind) = departureAnchor else { return }
        departureAnchor = nil
        back.accessibilityLabel = "Back to Notes"
        refresh(kind: kind, force: false, target: event, returning: anchor)
    }

    private func search() {
        guard ready && session == nil && presentedViewController == nil else { return }
        endScroll()
        if waitForVoice({ $0.search() }) { return }
        guard calendarPage == nil, searchPage?.parent == nil else { return }
        if searchPage == nil { rememberPosition() }
        let results = searchPage ?? JournalSheet(store: store, kind: currentKind)
        searchPage = results
        results.close = { [weak self] in self?.closeLookup() }
        results.pick = { [weak self, weak results] entry, query in
            guard let self, let results, results.parent === self else { return }
            detach(results)
            back.accessibilityLabel = "Back to search results"
            revealResult(entry.event, matching: query)
        }
        table.scrollsToTop = false
        for part in [table, header, composer] as [UIView] { part.accessibilityElementsHidden = true }
        results.focusTrace.begin(in: view)
        addChild(results)
        results.view.frame = view.bounds
        results.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        results.view.accessibilityViewIsModal = true
        view.addSubview(results.view)
        results.didMove(toParent: self)
        results.resume()
    }

    // A date that has crossed the top of the viewport stays reachable
    // during a flick. Stop mirroring it when the next inline pill arrives.
    private func updateDay() {
        var inline: JournalDatePill?
        defer {
            // A date crossing the sticky position should appear exactly once.
            if inline !== mirroredDay {
                mirroredDay?.alpha = 1
                mirroredDay = inline
            }
            // A page install can reuse the very same cell and reset alpha.
            if let inline, inline.alpha != 0 { inline.alpha = 0 }
        }
        let y = header.frame.maxY + 6
        let offset = table.contentOffset.y
        let line = y + offset
        guard floatingDay.alpha > 0, !indexOpen, !rows.isEmpty, !table.isHidden,
              let path = table.message(at: CGPoint(x: table.bounds.midX, y: line)),
              layouts.indices.contains(path.row), rows.indices.contains(path.row) else {
            floatingDay.isHidden = true
            return
        }
        let rect = table.rectForRow(at: path)
        if layouts[path.row].day != nil, rect.minY + 8 >= line {
            floatingDay.isHidden = true
            return
        }
        if layouts[path.row].day != nil, rect.minY + 56 >= line {
            inline = (table.cellForRow(at: path) as? JournalCell)?.day
        }
        let event = rows[path.row].event
        if dayAnchor?.day != event.day {
            dayAnchor = event
            floatingDay.caption = JournalChrome.dateText(event)
        }
        let shift = layouts.indices.contains(path.row+1) && layouts[path.row+1].day != nil
            ? min(0, rect.maxY + 8 - line - 34) : 0
        floatingDay.position(center: table.frame.midX, top: y + shift)
        floatingDay.isHidden = false
    }

    private func backToNotes() {
        if searchPage != nil { search(); return }
        if departureAnchor != nil { returnToPosition(); return }
        guard let nav = navigationController, nav.topViewController === self,
              nav.transitionCoordinator == nil else { return }
        let leave: () -> Void = { [weak self, weak nav] in
            guard let self, let nav, nav.topViewController === self, nav.transitionCoordinator == nil else { return }
            nav.popViewController(animated: JournalChrome.moving)
        }
        if canLeave(leave) { leave() }
    }

    func jumpToDate(_ stamp: JournalRecord? = nil) {
        guard ready, session == nil, presentedViewController == nil else { return }
        let middle = (header.frame.maxY + footer.minY) / 2
        // A result at the first or last scroll position may not be centered.
        // Keep its month selected until the reader starts another scroll.
        let focused = landedMessage.flatMap { message in
            table.visibleMessages?.first { path in
                guard rows.indices.contains(path.row), rows[oppositeIndex(path.row)].id == message else { return false }
                let frame = table.rectForRow(at: path).offsetBy(dx: 0, dy: -table.contentOffset.y)
                return frame.maxY > header.frame.maxY && frame.minY < footer.minY
            }
        }
        let visible = focused ?? table.message(at: CGPoint(x: table.bounds.midX, y: middle + table.contentOffset.y))
        let anchor = visible.flatMap { rows.indices.contains($0.row) ? rows[oppositeIndex($0.row)].event : nil }
        let picker = JournalCalendar(store: store, kind: currentKind, anchor: stamp ?? anchor ?? rows.last?.event)
        if waitForVoice({ $0.jumpToDate(stamp) }) { return }
        guard calendarPage == nil else { return }
        view.endEditing(true)
        picker.close = { [weak self] in self?.closeLookup() }
        picker.pick = { [weak self] record in
            guard let self else { return }
            rememberPosition()
            closeLookup()
            back.accessibilityLabel = searchPage == nil ? "Back to previous entry" : "Back to search results"
            revealResult(record)
        }
        shade.frame = view.bounds
        shade.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        shade.accessibilityLabel = "Close calendar"
        shade.removeTarget(self, action: #selector(closeCalendar), for: .touchUpInside)
        shade.addTarget(self, action: #selector(closeCalendar), for: .touchUpInside)
        view.addSubview(shade)
        let nav = UINavigationController(rootViewController: picker)
        calendarPage = nav
        addChild(nav)
        nav.view.layer.cornerRadius = 20
        nav.view.clipsToBounds = true
        nav.view.layer.borderColor = UIColor.separator.cgColor
        nav.view.layer.borderWidth = 0.5
        nav.view.accessibilityViewIsModal = true
        view.addSubview(nav.view)
        layoutCalendar()
        nav.didMove(toParent: self)
    }

    @objc private func closeCalendar() { closeLookup() }

    private func layoutCalendar() {
        guard let nav = calendarPage, let calendar = nav.topViewController as? JournalCalendar else { return }
        let area = view.safeAreaLayoutGuide.layoutFrame
        let width = min(area.width - 16, 464)
        let top = min(header.frame.maxY + 4, max(area.minY, area.maxY - calendar.preferredHeight(in: width)))
        nav.view.frame = CGRect(x: area.midX - width / 2, y: top, width: width,
                                height: min(area.maxY - top, calendar.preferredHeight(in: width)))
    }

    private func history(_ entry: JournalEntry) {
        let details = JournalSheet(store: store, item: entry)
        details.pick = { [weak self] item, _ in self?.startFromHistory(item.event, parents: [item.event.id]) }
        details.resolve = { [weak self] event in
            self?.startFromHistory(event, parents: [event.id] + entry.tips.filter { $0 != event.id })
        }
        pushPage(details)
    }

    private func startFromHistory(_ event: JournalRecord, parents: [String]) {
        guard let nav = navigationController else { return }
        nav.popToViewController(self, animated: false)
        if indexOpen && event.body.kind != .document { return }
        edit(event, parents: parents)
    }

    private func pushPage(_ screen: UIViewController) {
        if waitForVoice({ $0.pushPage(screen) }) { return }
        guard isCurrent, presentedViewController == nil else { return }
        navigationItem.backButtonDisplayMode = .minimal
        navigationController?.pushViewController(screen, animated: JournalChrome.moving)
    }

    private func fail(_ reason: String?) {
        let voice = stoppingVoice || composer.isRecording
        if let session {
            self.session = nil
            session.cancel()
            JournalSound.endCapture(session)
        }
        recordingStarted = false
        meter?.cancel()
        if voice {
            stoppingVoice = true
            if composer.isRecording { composer.recording(false) }
            composer.busy(true)
            let release = JournalSession.releasingAudio
            Task { [weak self] in
                await release?.value
                guard let self else { return }
                let next = afterVoice
                afterVoice = nil
                stoppingVoice = false
                heading.isEnabled = ready
                composer.busy(false)
                guard isCurrent, presentedViewController == nil else { return }
                if let reason { journalError(JournalCaptureError(reason)) }
                else { next?(self) }
            }
        } else {
            composer.busy(false)
            if let reason { journalError(JournalCaptureError(reason)) }
        }
    }

    private func reviseSelection(_ photos: [JournalPhoto]) {
        guard !sending, session == nil, writer.draft.body.kind == .photos, writer.draft.base == nil else { return }
        if photos.isEmpty { clearStage(); return }
        writer.draft.body.photos = photos
        let remaining = Set(writer.draft.body.files.map(\.digest))
        writer.files = writer.files.filter { remaining.contains($0.key) }
        persist()
        composer.configure(writer.draft, preservingInput: true)
    }

    private func showTray() {
        guard isCurrent, ready, !sending, session == nil, presentedViewController == nil,
              writer.draft.base == nil, !composer.isRecording else { return }
        composer.finishComposition()
        let tray = JournalPhotoTray(limit: 12 - (writer.draft.body.photos?.count ?? 0))
        tray.allowsOtherKinds = writer.draft.body.kind == .text
        // Keep the draft attached to its writer even if the sheet is interrupted.
        let pick: (JournalAction, [PHAsset]?) -> Void = { [weak self, weak owner = writer] action, assets in
            guard let self, owner === writer, isCurrent else { return }
            attach(action, assets: assets)
        }
        tray.selected = { pick(.photos, $0) }
        tray.useSystem = { pick(.photos, nil) }
        tray.camera = { pick(.camera, nil) }
        tray.location = { pick(.location, nil) }
        tray.document = { pick(.document, nil) }
        present(tray, animated: JournalChrome.moving)
    }

    private func attach(_ action: JournalAction, assets: [PHAsset]? = nil) {
        guard ready, !sending, session == nil, isCurrent else { return }
        if action == .document { openDocument(); return }
        guard writer.draft.base == nil else { return }
        composer.endEditing(true)
        let session = JournalSession(UUID(), host: self)
        if action == .location, let lat = writer.draft.body.latitude, let lng = writer.draft.body.longitude {
            session.initialPin = CLLocationCoordinate2D(latitude: lat, longitude: lng)
        }
        if action == .photos || action == .camera {
            session.photoCapacity = 12 - (writer.draft.body.photos?.count ?? 0)
            guard session.photoCapacity > 0 else { return }
        }
        self.session = session
        if let assets {
            guard !assets.isEmpty, assets.count <= session.photoCapacity else { fail(nil); return }
            session.choose(assets)
            composer.busy(true, allowTyping: true)
            stagePhoto(session, total: assets.count)
            return
        }
        composer.busy(true)
        let op = action == .location ? "location" : action == .camera ? "camera" : "photos"
        session.start(op) { [weak self, weak session] value, error in
            guard let self, let session, session === self.session else { return }
            if let pin = value as? [String: Double], let lat = pin["latitude"], let lng = pin["longitude"] {
                setPin(latitude: lat, longitude: lng, accuracy: pin["accuracy"], name: session.placeName)
                fail(nil)
            } else if let count = value as? Int, count > 0 {
                composer.busy(true, allowTyping: true)
                stagePhoto(session, total: count)
            } else { fail(error) }
        }
    }

    private func setPin(latitude: Double, longitude: Double, accuracy: Double?, name: String?) {
        locationLookup?.cancel()
        writer.draft.movePin(latitude: latitude, longitude: longitude, accuracy: accuracy,
                             name: name, caption: composer.field.text)
        persist()
        composer.configure(writer.draft)
        guard writer.draft.body.label == nil else { return }
        let pin = CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
        locationLookup = Task { [weak self, weak owner = writer] in
            guard let label = await JournalPlace.suggest(pin), !Task.isCancelled, let self,
                  owner === writer, !sending, writer.draft.body.kind == .place,
                  writer.draft.body.latitude == latitude, writer.draft.body.longitude == longitude,
                  writer.draft.body.label == nil, composer.suggestPlace(label) else { return }
            writer.draft.setPlaceName(label, suggested: true)
            scheduleDraft()
        }
    }

    // Both pickers preserve selection order. Let each photo release
    // its original before asking for the next, and keep the caption live.
    private func stagePhoto(_ session: JournalSession, total: Int, index: Int = 0, skipped: Int = 0, reason: String? = nil) {
        guard self.session === session else { return }
        if index == total {
            if skipped == 0 { fail(nil) }
            else if total == 1 { fail(reason ?? "Couldn’t load this photo.") }
            else { fail("Added \(total - skipped) of \(total) photos. " + (reason ?? "Check your selection.")) }
            return
        }
        composer.loadingPhotos(index + 1, count: total)
        session.receive("next", [:]) { [weak self, weak session] _, error in
            guard let self, let session, session === self.session else { return }
            guard let asset = session.takeAttachment() else {
                stagePhoto(session, total: total, index: index + 1, skipped: skipped + 1, reason: reason ?? error)
                return
            }
            Task { [self] in
                do {
                    let (photo, files) = try await self.store.preparePhoto(asset)
                    guard session === self.session else { return }
                    let photos = (self.writer.draft.body.photos ?? []) + [photo]
                    self.writer.draft.body = JournalBody(kind: .photos, text: self.writer.draft.body.text, photos: photos)
                    self.writer.files.merge(files) { _, new in new }
                    self.persist()
                    self.composer.configure(self.writer.draft, preservingInput: true)
                    await self.writer.flush()
                    guard session === self.session else { return }
                    if self.writer.failed != nil { self.fail(nil); return }
                    self.stagePhoto(session, total: total, index: index + 1, skipped: skipped, reason: reason)
                } catch {
                    self.stagePhoto(session, total: total, index: index + 1, skipped: skipped + 1,
                                    reason: reason ?? error.localizedDescription)
                }
            }
        }
    }

    private func record() {
        guard composer.canRecord, ready, !sending, session == nil, !stoppingVoice, parked == nil, writer.draft.body.kind == .text,
              isCurrent, presentedViewController == nil else { return }
        // A failed send may have a second thought waiting behind it. Settle
        // the cleared draft before it can reappear under the recording meter.
        if writer.draft.canResumeFollowing { persist(); return }
        let session = JournalSession(UUID(), host: self)
        guard JournalSound.beginCapture(session) else {
            journalError(JournalCaptureError("Another recording is in progress."))
            return
        }
        composer.finishComposition()
        recognition?.cancel()
        heading.isEnabled = false
        composer.recording(true)
        self.session = session
        session.onLevels = { [weak self, weak session] levels in
            guard let self, let session, session === self.session, !stoppingVoice else { return }
            composer.meter(levels)
        }
        session.onWords = { [weak self, weak session] words in
            guard let self, let session, session === self.session, !stoppingVoice else { return }
            composer.liveWords(words)
        }
        session.start("record") { [weak self, weak session] _, error in
            guard let self, let session, session === self.session else { return }
            if let error { fail(error); return }
            recordingStarted = true
            // Watch interruptions and the duration cap. Animation and meter
            // data are driven independently by display and audio clocks.
            meter = Task { [weak self, weak session] in
                while !Task.isCancelled {
                    do { try await Task.sleep(for: .milliseconds(200)) } catch { return }
                    guard let self, let session, session === self.session, !stoppingVoice else { return }
                    session.receive("level", [:]) { [weak self, weak session] level, _ in
                        guard let self, let session, self.session === session, !self.stoppingVoice else { return }
                        if !(level is Double) { self.finishVoice(false) }
                    }
                }
            }
        }
    }

    private func finishVoice(_ discard: Bool) {
        guard let session, composer.isRecording, !stoppingVoice else { return }
        meter?.cancel()
        stoppingVoice = true
        guard !discard, recordingStarted else { fail(nil); return }
        recordingStarted = false
        // Keep the meter in place until the preview can replace it in one
        // transition, even if finalizing the audio takes a few frames.
        composer.busy(true)
        session.receive("stop", [:]) { [weak self, weak session] _, error in
            guard let self, let session, session === self.session else { return }
            guard let audio = session.takeAttachment(), let summary = session.audioSummary else { fail(error); return }
            Task { [self] in
                let file = await Task.detached { JournalFile(data: audio.data, type: audio.type) }.value
                guard self.session === session else { return }
                self.writer.draft.body = JournalBody(kind: .voice, text: self.composer.field.text, file: file, duration: summary.duration, peaks: summary.peaks)
                self.writer.files = [file.digest: audio.data]
                self.persist()
                self.composer.recording(false, preview: self.writer.draft)
                self.fail(nil)
                if summary.interrupted {
                    self.notice.show("Recording interrupted · Check preview", image: "waveform") {}
                }
            }
        }
    }
}

#endif

#if os(iOS)
extension JournalView: @MainActor UIEditMenuInteractionDelegate {
    func editMenuInteraction(_ interaction: UIEditMenuInteraction, menuFor configuration: UIEditMenuConfiguration,
                             suggestedActions: [UIMenuElement]) -> UIMenu? {
        guard let (row, urls, menu) = previewChoice, menu === interaction else { return nil }
        return UIMenu(children: [UIMenu(title: JournalPreviewSession.disclosure, options: .displayInline, children: urls.map { url in
            UIAction(title: url.host ?? "", subtitle: url.path, image: UIImage(systemName: "link")) { [weak self] _ in
                guard let self, isCurrent, UIApplication.shared.applicationState == .active,
                      rows.contains(where: { $0.event.id == row.event.id }) else { return }
                savePreview(.show(url), message: row.id, revision: row.event.id) { [weak self] in
                    guard let self, isCurrent, UIApplication.shared.applicationState == .active else { return }
                    webPreviews.request(url)
                }
            }
        })])
    }

    func editMenuInteraction(_ interaction: UIEditMenuInteraction, willDismissMenuFor configuration: UIEditMenuConfiguration,
                             animator: UIEditMenuInteractionAnimating) {
        animator.addCompletion { [weak self] in
            self?.table.removeInteraction(interaction)
            if self?.previewChoice?.2 === interaction { self?.previewChoice = nil }
        }
    }
}
#endif

#if os(iOS)
private extension JournalLocal {
    func exportOriginals(_ files: [JournalFile], kind: JournalKind) throws -> [URL] {
        let directory = URL.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
        do {
            return try files.enumerated().map { index, file in
                let ext = kind == .document ? "md" : (UTType(mimeType: file.type)?.preferredFilenameExtension ?? "bin")
                let url = directory.appending(path: "Journal \(index + 1).\(ext)")
                try bytes(file).write(to: url, options: .completeFileProtection)
                return url
            }
        } catch {
            try? FileManager.default.removeItem(at: directory)
            throw error
        }
    }
}
#endif

#if os(iOS) && targetEnvironment(simulator)
import AVFoundation

// Only the simulator harness passes -JournalDemo. A throwaway database
// keeps the example timeline out of personal storage and sync.
extension JournalLocal {
    func examples() throws {
        guard try page(limit: 1).isEmpty else { return }
        let base = Date().addingTimeInterval(-1620)
        func send(_ text: String, _ offset: Double) throws {
            _ = try self.send(JournalDraft(body: JournalBody(kind: .text, text: text)),
                              replacing: nil, at: base.addingTimeInterval(offset))
        }
        // Exercise paging and far jumps with a throwaway history, including
        // several days outside the 160-row retention window.
        if ProcessInfo.processInfo.arguments.contains("-JournalHistory") {
            let entries = ["Down to the pier before sunrise.", "The water was perfectly still.",
                           "Two boats at the landing.", "Walk back along the shore.",
                           "The path is open again.", "Picked up the prints on the way home."]
            for day in (2...42).reversed() {
                for (index, text) in entries.enumerated() {
                    try send(text, Double(index * 900 - day * 86_400))
                }
            }
        }
        try send("Found the little ferry landing again.", -86400)
        try send("Next time, take the path behind the theatre.", -86310)
        try send("Walked the long way home.", 0)
        try send("Just in time for the light.", 55)
        let imageURL = URL.documentsDirectory.appending(path: "DamaiMarina.jpg")
        if FileManager.default.fileExists(atPath: imageURL.path) {
            let asset = try JournalAttachment.photo(imageURL, suggestedName: "Marina.jpg")
            let (photo, files) = try preparePhoto(asset)
            let body = JournalBody(kind: .photos, text: "The bay at dusk", photos: [photo])
            _ = try self.send(JournalDraft(body: body), replacing: nil, files: files, at: base.addingTimeInterval(98))
        }
        try send("There’s a minute when all the windows turn gold at once.", 566)
        let clipURL = URL.documentsDirectory.appending(path: "DamaiSpeech.m4a")
        let speech = try? JournalAttachment.read(clipURL, limit: 1_048_576)
        let audio = speech ?? Self.chime()
        let duration = try AVAudioPlayer(data: audio).duration
        let clip = JournalFile(data: audio, type: speech == nil ? "audio/wav" : "audio/mp4")
        let peaks = speech == nil ? Self.chimeEnvelope() : try Self.speechEnvelope(clipURL)
        let sound = JournalBody(kind: .voice, text: "", file: clip, duration: Int(duration * 1_000), peaks: peaks)
        _ = try self.send(JournalDraft(body: sound), replacing: nil, files: [clip.digest:audio], at: base.addingTimeInterval(673))
        _ = try self.send(JournalDraft(name: "Blue hour at the marina",
                                      markdown: "Notes for the next photo walk.\n\n## Bring along\n\n- The little tripod\n- A wide lens\n\nStay for the **last ferry**."),
                          replacing: nil, at: base.addingTimeInterval(1135))
        try send("Come back on Sunday, before the boats go out.", 1234)
    }

    // Use the same scale and window as microphone metering. Read the
    // harness recording off the main actor in small native PCM buffers.
    private static func speechEnvelope(_ url: URL) throws -> [UInt8] {
        let file = try AVAudioFile(forReading: url)
        let frames = AVAudioFrameCount(max(1, file.processingFormat.sampleRate * 0.045))
        guard let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: frames) else { return [] }
        var envelope = JournalEnvelope()
        while file.framePosition < file.length {
            try file.read(into: buffer, frameCount: frames)
            guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { break }
            var sum = 0.0
            for i in 0..<Int(buffer.frameLength) { sum += Double(samples[i] * samples[i]) }
            let db = 10 * log10(max(1e-10, sum / Double(buffer.frameLength)))
            envelope.add(min(1, max(0, (db + 52) / 46)))
        }
        return envelope.bars()
    }

    private static func chimeEnvelope() -> [UInt8] {
        var envelope = JournalEnvelope()
        for i in stride(from: 0, to: 32_000, by: 360) {
            let rms = (2100.0 / 32768.0) * exp(-5 * Double(i % 8000) / 8000) / sqrt(2)
            envelope.add(min(1, max(0, (20 * log10(rms) + 52) / 46)))
        }
        return envelope.bars()
    }

    private static func chime() -> Data {
        var audio = Data()
        func word<T: FixedWidthInteger>(_ n: T) { withUnsafeBytes(of: n.littleEndian) { audio.append(contentsOf: $0) } }
        let count = 32_000
        audio.append(contentsOf: "RIFF".utf8)
        word(UInt32(36 + count * 2))
        audio.append(contentsOf: "WAVEfmt ".utf8)
        word(UInt32(16)); word(UInt16(1)); word(UInt16(1)); word(UInt32(8000))
        word(UInt32(16000)); word(UInt16(2)); word(UInt16(16))
        audio.append(contentsOf: "data".utf8)
        word(UInt32(count * 2))
        for i in 0..<count {
            let t = Double(i % 8000) / 8000
            let notes: [Double] = [440, 554.36, 659.25, 880]
            word(Int16(2100 * sin(2 * .pi * notes[i/8000] * t) * exp(-5 * t)))
        }
        return audio
    }
}
#endif

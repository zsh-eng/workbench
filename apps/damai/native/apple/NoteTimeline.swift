#if os(iOS) || NATIVE_NOTES_TEST
import Foundation

// Fictional drafts never enter the note's snapshot, edits or export.
struct NoteRevision: Sendable {
    enum Source: Sendable {
        case saved(NoteHistory.Point)
        case example(String)
    }
    let at: Int64?
    let magnitude: Double
    let source: Source

    private struct Fieldwork: Decodable {
        struct Draft: Decodable { let text: String; let offset: Int64; let magnitude: Double }
        struct Page: Decodable { let path, text: String; let history: [Draft] }
        let notes: [Page]
    }

    static func load(_ note: NativeNote, sample: Bool) throws -> [NoteRevision] {
        if sample, note.kind == "note", !note.deleted, note.snapshot == nil, note.encoding == nil,
           note.editedAt.n == 1, note.nameAt.n == 1, note.trashAt.n == 1, note.createdAt == note.updatedAt,
           let url = Bundle.main.url(forResource: "Fieldwork", withExtension: "json"),
           let page = try JSONDecoder().decode(Fieldwork.self, from: Data(contentsOf: url)).notes.first(where: {
               $0.path.utf8.elementsEqual(note.path.utf8) && $0.text.utf8.elementsEqual(note.text.utf8)
           }), !page.history.isEmpty {
            return try page.history.map { draft in
                let (at, overflow) = note.createdAt.addingReportingOverflow(draft.offset)
                guard !overflow else { throw NoteHistory.Problem.invalid }
                return NoteRevision(at: at, magnitude: draft.magnitude, source: .example(draft.text))
            }
        }
        return try NoteHistory.points(id: note.id, text: note.text, snapshot: note.snapshot,
                                      createdAt: note.createdAt).map {
            NoteRevision(at: $0.at, magnitude: $0.magnitude, source: .saved($0))
        }
    }
}
#endif

#if os(iOS)
import UIKit

/// Presented over the live note. The editor, its selection, and undo stack
/// never participate in the history session.
@MainActor
final class NoteTimeline: UIView {
    private let note: NativeNote
    private let illustrations: [NoteTypography.Illustration]
    private let close: () -> Void
    private let surface: WritingSurface
    private let done = UIButton(type: .system)
    private let recover = UIButton(type: .system)
    var restore: ((String) -> Void)?
    private let status = UILabel()
    private lazy var dial = HistoryDial { [weak self] index in self?.seek(index) }
    private var job: Task<Void, Never>?
    private var reveal: Task<Void, Never>?
    private var initialY: CGFloat?
    private var settled: Int?
    private var scrolling = false
    private let editMark = CALayer()
    private var points = [NoteRevision]()
    private var scrub = NoteScrub(latest: 0)

    init(note: NativeNote, illustrations: [NoteTypography.Illustration], sample: Bool, initialY: CGFloat = 0,
         close: @escaping () -> Void) {
        self.initialY = initialY
        self.note = note
        self.illustrations = illustrations
        self.close = close
        surface = WritingSurface(text: note.text, selection: NSRange(), font: "sans", size: NoteTools.fontSize,
                                 lineHeight: NoteTools.lineHeight, live: NoteTools.live,
                                 illustrations: illustrations, reading: true)
        super.init(frame: .zero)
        accessibilityViewIsModal = true
        backgroundColor = .systemBackground
        surface.onImage = { [weak self] image, _ in
            var owner: UIResponder? = self
            while let current = owner {
                if let host = current as? UIViewController {
                    NoteMedia.present(from: host, name: "Preview", image: image)
                    return
                }
                owner = current.next
            }
        }
        dial.onDrag = { [weak self] in self?.cancelReveal() }
        dial.onSettle = { [weak self] index in
            self?.settled = index
            self?.revealIfReady()
        }
        surface.textView.panGestureRecognizer.addTarget(self, action: #selector(reading(_:)))
        dial.tintColor = surface.textView.tintColor
        dial.isHidden = true
        status.font = .preferredFont(forTextStyle: .footnote)
        status.textColor = .secondaryLabel
        status.textAlignment = .center
        status.numberOfLines = 2
        if #available(iOS 26, *) { done.configuration = .glass() }
        else { done.configuration = .gray() }
        done.configuration?.cornerStyle = .capsule
        done.configuration?.image = UIImage(systemName: "xmark",
            withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .semibold))
        done.tintColor = .label
        done.accessibilityLabel = "Close version history"
        done.accessibilityIdentifier = "history.close"
        done.addTarget(self, action: #selector(dismiss), for: .touchUpInside)
        recover.setTitle("Restore version", for: .normal)
        recover.isHidden = true
        recover.addAction(UIAction { [weak self] _ in
            guard let self, scrub.requested == scrub.showing, !recover.isHidden else { return }
            restore?(surface.textView.textStorage.string)
        }, for: .touchUpInside)
        for part in [surface, dial, status, done, recover] as [UIView] { addSubview(part) }

        job = Task { [weak self] in
            let result = await Task.detached(priority: .userInitiated) {
                try? Self.index(note, sample: sample)
            }.value
            guard let self, !Task.isCancelled else { return }
            self.job = nil
            guard let (history, stops) = result else {
                status.text = "Couldn’t open version history."
                return
            }
            guard history.count > 1 else {
                status.text = "No earlier versions on this device."
                return
            }
            points = history
            scrub = NoteScrub(latest: history.count - 1)
            dial.configure(stops: stops, index: history.count - 1)
            setNeedsLayout()
            UIAccessibility.post(notification: .layoutChanged, argument: dial)
        }
    }

    required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        let safe = safeAreaLayoutGuide.layoutFrame
        recover.frame = CGRect(x: safe.minX + 12, y: safe.minY + 5, width: 160, height: 44)
        done.frame = CGRect(x: safe.maxX - 59, y: safe.minY + 5, width: 44, height: 44)
        let h: CGFloat = traitCollection.verticalSizeClass == .compact ? 100 : 136
        dial.frame = CGRect(x: safe.minX, y: safe.maxY - h, width: safe.width, height: h)
        status.frame = CGRect(x: safe.minX + 16, y: dial.isHidden ? safe.maxY - 62 : safe.midY - 30,
                              width: max(0, safe.width - 32), height: 60)
        let foot = dial.isHidden ? status.frame.minY : dial.frame.maxY
        surface.frame = CGRect(x: safe.minX, y: done.frame.maxY + 4,
                               width: safe.width, height: max(0, foot - done.frame.maxY - 4))
        if let y = initialY, surface.bounds.height > 0 {
            initialY = nil
            surface.layoutIfNeeded()
            let text = surface.textView
            text.contentOffset.y = min(max(0, y), max(0, text.contentSize.height - text.bounds.height))
        }
    }

    // Format once off the main thread. Resolving hundreds of localized
    // timestamps on first appearance can hold up the entry transition.
    private nonisolated static func index(_ note: NativeNote, sample: Bool) throws -> ([NoteRevision], [HistoryDial.Stop]) {
        let history = try NoteRevision.load(note, sample: sample)
        var minutes = Set<Int64>()
        let precise = history.compactMap(\.at).contains { !minutes.insert($0 / 60_000).inserted }
        let stops = history.enumerated().map { i, point -> HistoryDial.Stop in
            let title: String
            var caption: String
            if let ms = point.at {
                let date = Date(timeIntervalSince1970: Double(ms) / 1_000)
                title = date.formatted(date: .omitted, time: precise ? .standard : .shortened)
                caption = date.formatted(.dateTime.weekday().month(.abbreviated).day().year())
            } else {
                title = i == history.count - 1 ? "Latest" : point.magnitude == 0 ? "Merged" : "Earlier edit"
                caption = "Time not recorded"
            }
            switch point.source {
            case .example: caption += " · Sample"
            case .saved(let saved): if saved.limited { caption += " · Recent only" }
            }
            return .init(title: title, caption: caption, magnitude: point.magnitude)
        }
        return (history, stops)
    }

    private func seek(_ index: Int) {
        if index != scrub.requested { cancelReveal(); recover.isHidden = true }
        guard points.indices.contains(index), let next = scrub.request(index) else { return }
        if case .example(let text) = points[next].source {
            if scrub.finish(next) { surface.showPreview(text, illustrations: pictures(in: text)) }
            return
        }
        guard case .saved(let point) = points[next].source, let snapshot = note.snapshot else { return }
        job = Task { [weak self] in
            let text = await Task.detached(priority: .userInitiated) {
                try? NoteHistory.preview(snapshot: snapshot, point: point)
            }.value
            guard let self, !Task.isCancelled else { return }
            job = nil
            if scrub.finish(next) {
                surface.isHidden = text == nil
                status.text = text == nil ? "This version is unavailable." : nil
                if let text {
                    surface.showPreview(text, illustrations: pictures(in: text))
                    recover.isHidden = next == points.count - 1 || text.utf8.elementsEqual(note.text.utf8)
                    revealIfReady()
                }
            } else { seek(scrub.requested) }
        }
    }

    @objc private func reading(_ pan: UIPanGestureRecognizer) {
        if pan.state == .began { cancelReveal() }
    }

    private func cancelReveal() {
        editMark.removeAllAnimations()
        editMark.removeFromSuperlayer()
        settled = nil
        reveal?.cancel()
        reveal = nil
        if scrolling {
            scrolling = false
            let view = surface.textView
            if #available(iOS 17.4, *) {
                if view.isScrollAnimating { view.stopScrollingAndZooming() }
            } else if !view.isTracking {
                view.setContentOffset(view.contentOffset, animated: false)
            }
        }
    }

    // A checkout may finish before or after the ruler comes to rest. Only
    // the latest settled and rendered pair can move this read-only viewport.
    private func revealIfReady() {
        guard let index = settled, index == scrub.showing, index == scrub.requested,
              index > 0, !surface.isHidden else { return }
        cancelReveal()
        let current = points[index].source
        let previous = points[index - 1].source
        let text = surface.textView.textStorage.string
        reveal = Task { [weak self] in
            // Absorb repeated taps and immediate reversals without chasing
            // every intermediate location through a long document.
            do { try await Task.sleep(for: .milliseconds(170)) } catch { return }
            let offset = await Task.detached(priority: .userInitiated) { () -> Int? in
                switch current {
                case .saved(let point): return try? NoteHistory.editOffset(point: point, text: text)
                case .example:
                    guard case .example(let before) = previous else { return nil }
                    return NoteHistory.editOffset(before: before, after: text)
                }
            }.value
            guard let self, !Task.isCancelled, let offset, window != nil else { return }
            let view = surface.textView
            guard !view.isTracking, !view.isDecelerating, view.selectedRange.length == 0,
                  let position = view.position(from: view.beginningOfDocument, offset: offset) else { return }
            let height = view.bounds.height - dial.bounds.height
            if let target = HistoryViewport.destination(line: view.caretRect(for: position),
                start: view.contentOffset.y, height: height, limit: view.contentSize.height - view.bounds.height) {
                // Never fly past pages of unrelated writing.
                scrolling = !UIAccessibility.isReduceMotionEnabled && abs(target - view.contentOffset.y) < height
                view.setContentOffset(CGPoint(x: view.contentOffset.x, y: target), animated: scrolling)
                // TextKit estimates positions outside the current viewport.
                // Resolve the marker against the actual lines after landing.
                if #available(iOS 17.4, *) {
                    repeat {
                        do { try await Task.sleep(for: .milliseconds(16)) } catch { return }
                    } while scrolling && view.isScrollAnimating && window != nil
                }
                guard !Task.isCancelled, window != nil, !view.isTracking, !view.isDecelerating else { return }
                view.layoutIfNeeded()
            }
            let line = view.caretRect(for: position)
            guard !line.isNull, line.height > 0, line.midY.isFinite else { return }
            // A temporary margin rule travels with the text. It changes
            // neither the attributed string nor the reader's selection.
            let rule = editMark
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            rule.frame = CGRect(x: max(3, view.textContainerInset.left - 11), y: line.minY.rounded(),
                                width: 2.5, height: line.height.rounded(.up))
            rule.backgroundColor = view.tintColor.resolvedColor(with: traitCollection).cgColor
            rule.cornerRadius = 1.25
            rule.opacity = 0
            view.layer.addSublayer(rule)
            let pulse = CAKeyframeAnimation(keyPath: "opacity")
            pulse.values = [0.78, 0.78, 0]
            pulse.keyTimes = [0, 0.65, 1]
            pulse.duration = 1.55
            rule.add(pulse, forKey: "history.change")
            CATransaction.commit()
        }
    }

    // Reuse only already-resolved media. A moved image must still match a
    // whole source line; ambiguous repeats stay as their Markdown source.
    private func pictures(in text: String) -> [NoteTypography.Illustration] {
        guard !illustrations.isEmpty else { return [] }
        let body = text as NSString
        return illustrations.compactMap { item in
            let source = item.source
            let found = body.range(of: source, options: .literal)
            guard found.location != NSNotFound,
                  found.location == 0 || body.character(at: found.location - 1) == 10,
                  NSMaxRange(found) == body.length || body.character(at: NSMaxRange(found)) == 10,
                  found.location == item.start || body.range(of: source, options: [.literal, .backwards]) == found
            else { return nil }
            var moved = item
            moved.start = found.location
            return moved
        }
    }

    @objc func dismiss() {
        cancelReveal()
        job?.cancel()
        dial.retire()
        close()
    }

    override func accessibilityPerformEscape() -> Bool { dismiss(); return true }
}
#endif

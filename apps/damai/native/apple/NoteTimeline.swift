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
    private let status = UILabel()
    private lazy var dial = HistoryDial { [weak self] index in self?.seek(index) }
    private var job: Task<Void, Never>?
    private var points = [NoteHistory.Point]()
    private var scrub = NoteScrub(latest: 0)

    init(note: NativeNote, illustrations: [NoteTypography.Illustration], close: @escaping () -> Void) {
        self.note = note
        self.illustrations = illustrations
        self.close = close
        surface = WritingSurface(text: note.text, selection: NSRange(), font: "sans", size: NoteTools.fontSize,
                                 lineHeight: NoteTools.lineHeight, live: NoteTools.live,
                                 illustrations: illustrations, reading: true)
        super.init(frame: .zero)
        accessibilityViewIsModal = true
        backgroundColor = .systemBackground
        surface.onImage = { [weak self] image in
            var owner: UIResponder? = self
            while let current = owner {
                if let host = current as? UIViewController {
                    NoteMedia.present(from: host, name: "Preview", image: image)
                    return
                }
                owner = current.next
            }
        }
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
        for part in [surface, dial, status, done] as [UIView] { addSubview(part) }

        job = Task { [weak self] in
            let result = await Task.detached(priority: .userInitiated) {
                try? Self.index(note)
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
        done.frame = CGRect(x: safe.maxX - 59, y: safe.minY + 5, width: 44, height: 44)
        let h: CGFloat = traitCollection.verticalSizeClass == .compact ? 100 : 136
        dial.frame = CGRect(x: safe.minX, y: safe.maxY - h, width: safe.width, height: h)
        status.frame = CGRect(x: safe.minX + 16, y: dial.isHidden ? safe.maxY - 62 : safe.midY - 30,
                              width: max(0, safe.width - 32), height: 60)
        let foot = dial.isHidden ? status.frame.minY : dial.frame.maxY
        surface.frame = CGRect(x: safe.minX, y: done.frame.maxY + 4,
                               width: safe.width, height: max(0, foot - done.frame.maxY - 4))
    }

    // Format once off the main thread. Resolving hundreds of localized
    // timestamps on first appearance can hold up the entry transition.
    private nonisolated static func index(_ note: NativeNote) throws -> ([NoteHistory.Point], [HistoryDial.Stop]) {
        let history = try NoteHistory.points(id: note.id, text: note.text, snapshot: note.snapshot,
                                             createdAt: note.createdAt)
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
            if point.limited { caption += " · Recent only" }
            return .init(title: title, caption: caption, magnitude: point.magnitude)
        }
        return (history, stops)
    }

    private func seek(_ index: Int) {
        guard points.indices.contains(index), let snapshot = note.snapshot,
              let next = scrub.request(index) else { return }
        let point = points[next]
        job = Task { [weak self] in
            let text = await Task.detached(priority: .userInitiated) {
                try? NoteHistory.preview(snapshot: snapshot, point: point)
            }.value
            guard let self, !Task.isCancelled else { return }
            job = nil
            if scrub.finish(next) {
                surface.isHidden = text == nil
                status.text = text == nil ? "This version is unavailable." : nil
                if let text { surface.showPreview(text, illustrations: pictures(in: text)) }
            } else { seek(scrub.requested) }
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

    @objc private func dismiss() {
        job?.cancel()
        dial.retire()
        close()
    }

    override func accessibilityPerformEscape() -> Bool { dismiss(); return true }
}
#endif

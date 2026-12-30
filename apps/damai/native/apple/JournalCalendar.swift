#if os(iOS)
import UIKit

/// Work in the date written on each entry, even when the phone has since
/// changed time zones. The picker shows the user's calendar and first weekday.
final class JournalCalendar: UIViewController, UICalendarViewDelegate, UICalendarSelectionSingleDateDelegate {
    private let store: JournalLocal
    private let kind: JournalKind?
    private let start: Date
    private let picker = UICalendarView()
    private let scroll = UIScrollView()
    private let hint = UILabel()
    private var days = Set<Int64>()
    private let calendar: Calendar
    private var load: Task<Void, Never>?
    private var opening: Task<Void, Never>?
    var pick: ((JournalRecord) -> Void)?

    init(store: JournalLocal, kind: JournalKind?, anchor: JournalRecord?, now: Date = .now) {
        self.store = store
        self.kind = kind
        var local = Calendar.current
        start = anchor?.calendarDate ?? now.addingTimeInterval(TimeInterval(local.timeZone.secondsFromGMT(for: now)))
        local.timeZone = .gmt
        calendar = local
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }
    deinit {
        load?.cancel()
        opening?.cancel()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Jump to date"
        view.backgroundColor = .systemBackground
        navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in
            self?.dismiss(animated: true)
        })
        view.addSubview(scroll)
        scroll.addSubview(picker)
        scroll.addSubview(hint)
        for panel in [picker as UIView, hint, scroll] { panel.translatesAutoresizingMaskIntoConstraints = false }
        let width = picker.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -32)
        width.priority = .defaultHigh
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scroll.contentLayoutGuide.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor),
            picker.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 6),
            picker.centerXAnchor.constraint(equalTo: scroll.contentLayoutGuide.centerXAnchor),
            picker.widthAnchor.constraint(lessThanOrEqualToConstant: 460), width,
            hint.topAnchor.constraint(equalTo: picker.bottomAnchor, constant: 7),
            hint.centerXAnchor.constraint(equalTo: picker.centerXAnchor),
            hint.widthAnchor.constraint(equalTo: picker.widthAnchor),
            hint.heightAnchor.constraint(greaterThanOrEqualToConstant: 24),
            hint.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -6)
        ])
        hint.accessibilityIdentifier = "journal.dayHint"
        hint.textColor = .secondaryLabel
        hint.textAlignment = .center
        hint.numberOfLines = 0
        hint.font = .preferredFont(forTextStyle: .footnote)
        hint.adjustsFontForContentSizeCategory = true
        picker.accessibilityIdentifier = "journal.calendar"
        // Let UIKit mark today in the device time zone. Only translate
        // numeric calendar components to UTC when querying the journal.
        picker.calendar = .current
        picker.locale = .autoupdatingCurrent
        picker.selectionBehavior = UICalendarSelectionSingleDate(delegate: self)
        picker.setVisibleDateComponents(components(start), animated: false)
        picker.delegate = self
        showMonth()
    }

    func preferredHeight(in width: CGFloat) -> CGFloat {
        loadViewIfNeeded()
        let target = CGSize(width: min(460, max(260, width - 32)), height: 0)
        let size = picker.systemLayoutSizeFitting(target, withHorizontalFittingPriority: .required,
                                                  verticalFittingPriority: .fittingSizeLevel)
        let label = max(24, ceil(hint.font.lineHeight))
        // Leave room for the navigation bar, grabber, and date feedback.
        return ceil(max(size.height, target.width) + 68 + 19 + label)
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        opening?.cancel()
        load?.cancel()
    }

    private func components(_ date: Date) -> DateComponents {
        calendar.dateComponents([.era,.year,.month,.day], from: date)
    }

    private func civil(_ value: DateComponents) -> Date? {
        var date = value
        date.calendar = calendar
        date.timeZone = .gmt
        if date.day == nil { date.day = 1 }
        return calendar.date(from: date)
    }

    private func day(_ date: Date) -> Int64 {
        JournalRecord.localDay(JournalRecord.millis(date))
    }

    func calendarView(_ calendarView: UICalendarView, didChangeVisibleDateComponentsFrom previousDateComponents: DateComponents) {
        showMonth()
    }

    private func showMonth() {
        opening?.cancel()
        load?.cancel()
        hint.text = nil
        guard let date = civil(picker.visibleDateComponents),
              let month = calendar.dateInterval(of: .month, for: date) else { return }
        let range = max(0,day(month.start))..<max(0,day(month.end))
        load = Task { [weak self, store, kind] in
            do {
                let result = try await store.calendarDays(range, kind: kind)
                guard let self, !Task.isCancelled else { return }
                days = Set(result.keys)
                let visible = range.map { key in self.components(Date(timeIntervalSince1970: Double(key - 1) * 86_400)) }
                picker.reloadDecorations(forDateComponents: visible, animated: false)
            } catch {
                if !Task.isCancelled { self?.hint.text = error.localizedDescription }
            }
        }
    }

    func calendarView(_ calendarView: UICalendarView, decorationFor dateComponents: DateComponents) -> UICalendarView.Decoration? {
        guard let date = civil(dateComponents), days.contains(day(date)) else { return nil }
        return .default(color: .systemBlue, size: .small)
    }

    func dateSelection(_ selection: UICalendarSelectionSingleDate, didSelectDate components: DateComponents?) {
        opening?.cancel()
        guard let components, let date = civil(components) else { return }
        let key = day(date)
        opening = Task { [weak self, store, kind] in
            do {
                // A tap can beat the decorations or follow a background sync.
                // Re-read just this day before dismissing the calendar.
                let hit = key < 0 ? nil : try await store.calendarDays(key..<key+1, kind: kind)[key]
                guard !Task.isCancelled else { return }
                if let hit, let record = try await store.head(hit)?.event, record.day == key,
                   kind == nil || record.body.kind == kind {
                    guard let self, !Task.isCancelled, !isBeingDismissed,
                          navigationController?.isBeingDismissed != true else { return }
                    let callback = pick
                    navigationController?.dismiss(animated: true) { callback?(record) }
                } else {
                    guard let self, !Task.isCancelled else { return }
                    selection.setSelected(nil, animated: false)
                    let message = kind == nil ? "No entries on this day" : "No matches on this day"
                    hint.text = message
                    view.layoutIfNeeded()
                    scroll.scrollRectToVisible(hint.frame.insetBy(dx: 0, dy: -5), animated: JournalChrome.moving)
                    UIAccessibility.post(notification: .announcement, argument: message)
                }
            } catch {
                if !Task.isCancelled { self?.hint.text = error.localizedDescription }
            }
        }
    }
}
#endif

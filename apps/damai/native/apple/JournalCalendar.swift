#if os(iOS)
import UIKit

// One recycled month at a time. A day always means the date on the entry,
// even if the phone has since crossed the date line. No photo originals.
final class JournalCalendar: UIViewController, UICollectionViewDataSource, UICollectionViewDelegate {
    private let store: JournalLocal
    private let kind: JournalKind?
    private let calendar: Calendar
    private let start: Date
    private let anchor: Int64?
    private let today: Int64
    private var range: ClosedRange<Int> = 0...0
    private var index = 0
    private let pager = UICollectionViewFlowLayout()
    private lazy var months = UICollectionView(frame: .zero, collectionViewLayout: pager)
    private let monthTitle = UIButton(type: .system)
    private let previous = JournalChrome.button("chevron.backward", "Previous month", "journal.previous", size: 16, glass: false)
    private let nextMonth = JournalChrome.button("chevron.forward", "Next month", "journal.next", size: 16, glass: false)
    private var weekdays = [UILabel]()
    private let hint = UILabel()
    private var load: Task<Void, Never>?
    private var opening: Task<Void, Never>?
    var pick: ((JournalRecord) -> Void)?

    init(store: JournalLocal, kind: JournalKind?, anchor: JournalRecord?, now: Date = .now) {
        self.store = store
        self.kind = kind
        self.anchor = anchor?.day
        var local = Calendar.current
        let here = now.addingTimeInterval(TimeInterval(local.timeZone.secondsFromGMT(for: now)))
        local.timeZone = .gmt
        calendar = local
        today = JournalRecord.localDay(JournalRecord.millis(here))
        let date = anchor?.calendarDate ?? here
        start = local.dateInterval(of: .month, for: date)?.start ?? date
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }
    deinit {
        load?.cancel()
        opening?.cancel()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        view.tintColor = .label
        navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in
            self?.dismiss(animated: true)
        })
        navigationItem.titleView = monthTitle
        monthTitle.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        monthTitle.setTitleColor(.label, for: .normal)
        monthTitle.accessibilityIdentifier = "journal.month"
        monthTitle.showsMenuAsPrimaryAction = true
        navigationItem.leftBarButtonItems = [UIBarButtonItem(customView: previous), UIBarButtonItem(customView: nextMonth)]
        for button in [previous, nextMonth] { button.frame.size = CGSize(width: 44, height: 44) }
        previous.addAction(UIAction { [weak self] _ in self?.move(-1) }, for: .touchUpInside)
        nextMonth.addAction(UIAction { [weak self] _ in self?.move(1) }, for: .touchUpInside)
        let symbols = calendar.veryShortStandaloneWeekdaySymbols
        for i in 0..<7 {
            let label = UILabel()
            label.font = .systemFont(ofSize: 12, weight: .medium)
            label.textColor = .secondaryLabel
            label.textAlignment = .center
            label.text = symbols[(calendar.firstWeekday - 1 + i) % 7].uppercased()
            label.isAccessibilityElement = false
            weekdays.append(label)
            view.addSubview(label)
        }
        months.backgroundColor = .clear
        months.accessibilityIdentifier = "journal.calendar"
        months.contentInsetAdjustmentBehavior = .never
        months.isPagingEnabled = true
        months.showsHorizontalScrollIndicator = false
        months.register(Month.self, forCellWithReuseIdentifier: "month")
        pager.minimumLineSpacing = 0
        pager.scrollDirection = .horizontal
        months.dataSource = self
        months.delegate = self
        view.addSubview(months)
        hint.accessibilityIdentifier = "journal.dayHint"
        hint.textColor = .secondaryLabel
        hint.textAlignment = .center
        hint.font = .preferredFont(forTextStyle: .footnote)
        hint.adjustsFontSizeToFitWidth = true
        view.addSubview(hint)
        updateMonth()
        load = Task { [weak self, store, kind] in
            do {
                guard let bounds = try await store.calendarBounds(kind: kind),
                      let self, !Task.isCancelled else { return }
                let lower = min(0, offset(bounds.lowerBound)), upper = max(0, offset(bounds.upperBound))
                guard lower != upper else { return }
                range = lower...upper
                index = -lower
                months.reloadData()
                view.setNeedsLayout()
                updateMonth()
            } catch { if !Task.isCancelled { self?.hint.text = error.localizedDescription } }
        }
    }

    private func offset(_ day: Int64) -> Int {
        let date = Date(timeIntervalSince1970: Double(day - 1) * 86_400)
        guard let first = calendar.dateInterval(of: .month, for: date)?.start else { return 0 }
        return calendar.dateComponents([.month], from: start, to: first).month ?? 0
    }

    private func month(_ page: Int) -> Date {
        calendar.date(byAdding: .month, value: page + range.lowerBound, to: start) ?? start
    }

    private func titleForMonth(_ page: Int) -> String {
        let label = DateFormatter()
        label.locale = .autoupdatingCurrent
        label.calendar = calendar
        label.timeZone = .gmt
        label.setLocalizedDateFormatFromTemplate("LLLL yyyy")
        return label.string(from: month(page)).localizedCapitalized
    }

    private func updateMonth() {
        if !isViewLoaded { return }
        monthTitle.setTitle(titleForMonth(index), for: .normal)
        monthTitle.sizeToFit()
        previous.isEnabled = index > 0
        nextMonth.isEnabled = index + 1 < range.count
        if range.count == 1 {
            navigationItem.leftBarButtonItems?.forEach { $0.isHidden = true }
            monthTitle.isUserInteractionEnabled = false
            return
        }
        navigationItem.leftBarButtonItems?.forEach { $0.isHidden = false }
        // Provide quick jumps on long timelines without constructing one
        // UIAction for every month since the earliest possible journal entry.
        let neighbors = [0, index - 12, index - 1, index + 1, index + 12, range.count - 1]
        let targets = Set(neighbors.filter { (0..<range.count).contains($0) && $0 != index }).sorted()
        monthTitle.isUserInteractionEnabled = true
        monthTitle.menu = UIMenu(children: targets.map { page in
            UIAction(title: titleForMonth(page)) { [weak self] _ in self?.show(page) }
        })
    }

    private func move(_ direction: Int) { show(index + direction) }
    private func show(_ page: Int) {
        guard (0..<range.count).contains(page), months.bounds.width > 0 else { return }
        let animated = abs(page - index) == 1 && JournalChrome.moving
        index = page
        opening?.cancel()
        hint.text = nil
        updateMonth()
        months.setContentOffset(CGPoint(x: CGFloat(page) * months.bounds.width, y: 0), animated: animated)
    }

    func preferredHeight(in width: CGFloat) -> CGFloat {
        let column = min(62, max(36, (width - 28) / 7))
        // Keep the sheet still while paging. Most months need five rows.
        // Even when a sixth is needed, each day retains a 44pt tap target.
        return ceil(68 + 31 + max(6 * 44, 5 * column) + 23)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let area = view.bounds.inset(by: view.safeAreaInsets)
        let w = max(7, min(area.width - 20, 434)), x = (view.bounds.width - w) / 2
        for (i, label) in weekdays.enumerated() {
            let column = view.effectiveUserInterfaceLayoutDirection == .rightToLeft ? 6 - i : i
            label.frame = CGRect(x: x + CGFloat(column) * w / 7, y: area.minY + 2, width: w / 7, height: 26)
        }
        let height = max(6, min(w / 7 * 6, area.height - 53))
        let frame = CGRect(x: x, y: area.minY + 31, width: w, height: height)
        if pager.itemSize != frame.size { pager.itemSize = frame.size }
        months.frame = frame
        if !months.isTracking && !months.isDecelerating && !months.isDragging {
            let target = CGFloat(index) * frame.width
            if abs(months.contentOffset.x - target) > 0.5 { months.contentOffset.x = target }
        }
        hint.frame = CGRect(x: x, y: frame.maxY + 1, width: w, height: 21)
    }

    func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int { range.count }

    func collectionView(_ collectionView: UICollectionView, cellForItemAt path: IndexPath) -> UICollectionViewCell {
        let cell = collectionView.dequeueReusableCell(withReuseIdentifier: "month", for: path) as! Month
        let page = path.item
        cell.show(month(page), calendar: calendar, store: store, kind: kind, anchor: anchor, today: today,
                  pick: { [weak self] key in self?.open(key) },
                  failed: { [weak self] message in
            if self?.index == page { self?.hint.text = message }
        })
        return cell
    }

    func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
        opening?.cancel()
        hint.text = nil
    }
    func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { settle() }
    func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
        if !decelerate { settle() }
    }
    private func settle() {
        let page = Int((months.contentOffset.x / max(1, months.bounds.width)).rounded())
        guard page != index, (0..<range.count).contains(page) else { return }
        index = page
        updateMonth()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        opening?.cancel()
        load?.cancel()
    }

    private func open(_ key: Int64) {
        opening?.cancel()
        opening = Task { [weak self, store, kind] in
            do {
                // A tap can precede thumbnails or race a sync. Read a
                // single day again and check the winner before navigating.
                let hit = key < 0 ? nil : try await store.calendarDays(key..<key+1, kind: kind)[key]
                try Task.checkCancellation()
                if let hit, let record = try await store.head(hit)?.event, record.day == key,
                   kind == nil || record.body.kind == kind {
                    guard let self, !Task.isCancelled, !isBeingDismissed,
                          navigationController?.isBeingDismissed != true else { return }
                    let callback = pick
                    navigationController?.dismiss(animated: true) { callback?(record) }
                } else {
                    guard let self, !Task.isCancelled else { return }
                    let message = kind == nil ? "No entries on this day" : "No matches on this day"
                    hint.text = message
                    UIAccessibility.post(notification: .announcement, argument: message)
                }
            } catch { if !Task.isCancelled { self?.hint.text = error.localizedDescription } }
        }
    }
}

private final class Month: UICollectionViewCell {
    private var days = [JournalDay]()
    private var first = 0
    private var load: Task<Void, Never>?
    private var visible = 0

    deinit { load?.cancel() }
    override func prepareForReuse() {
        super.prepareForReuse()
        load?.cancel()
    }

    func show(_ month: Date, calendar: Calendar, store: JournalLocal, kind: JournalKind?,
              anchor: Int64?, today: Int64, pick: @escaping (Int64) -> Void, failed: @escaping (String) -> Void) {
        load?.cancel()
        guard let dates = calendar.range(of: .day, in: .month, for: month) else { return }
        first = (calendar.component(.weekday, from: month) - calendar.firstWeekday + 7) % 7
        visible = dates.count
        let initial = JournalRecord.localDay(JournalRecord.millis(month))
        let full = DateFormatter()
        full.locale = .autoupdatingCurrent
        full.calendar = calendar
        full.timeZone = .gmt
        full.dateStyle = .full
        while days.count < visible {
            let day = JournalDay()
            days.append(day)
            contentView.addSubview(day)
        }
        for (i, button) in days.enumerated() {
            button.isHidden = i >= visible
            if button.isHidden { continue }
            let key = initial + Int64(i)
            let date = Date(timeIntervalSince1970: Double(key - 1) * 86_400)
            button.setDay(key, label: calendar.component(.day, from: date), name: full.string(from: date),
                          selected: key == anchor, today: key == today, tap: pick)
        }
        setNeedsLayout()
        let range = max(0, initial)..<max(0, initial + Int64(visible))
        load = Task { [weak self, store] in
            do {
                let result = try await store.calendarMonth(range, kind: kind)
                guard let self, !Task.isCancelled else { return }
                for day in days where !day.isHidden { day.show(result[day.key]) }
                for day in days where !day.isHidden {
                    guard let preview = result[day.key]?.preview else { continue }
                    let key = day.key
                    let image = try? await JournalImages.shared.image(preview, in: store, preview: true, diameter: 160)
                    guard !Task.isCancelled, day.key == key else { return }
                    if let image { day.photo(image) }
                }
            } catch { if !Task.isCancelled { failed(error.localizedDescription) } }
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let weeks = CGFloat(max(5, (first + visible + 6) / 7))
        let w = bounds.width / 7, h = min(bounds.height / weeks, w + 4)
        let rtl = effectiveUserInterfaceLayoutDirection == .rightToLeft
        for (i, day) in days.enumerated() where !day.isHidden {
            let column = (i + first) % 7, row = (i + first) / 7
            day.frame = CGRect(x: w * CGFloat(rtl ? 6 - column : column), y: CGFloat(row) * h, width: w, height: h)
        }
    }
}

private final class JournalDay: UIControl {
    private static let occupied = UIColor { traits in
        UIColor.label.resolvedColor(with: traits).withAlphaComponent(
            traits.userInterfaceStyle == .dark || traits.accessibilityContrast == .high ? 0.13 : 0.055)
    }
    private let disc = UIImageView()
    private let shade = UIView()
    private let label = UILabel()
    private let ring = UIView()
    private var isToday = false
    private var tap: ((Int64) -> Void)?
    private(set) var key: Int64 = 0

    init() {
        super.init(frame: .zero)
        disc.clipsToBounds = true
        disc.contentMode = .scaleAspectFill
        addSubview(disc)
        shade.backgroundColor = .black.withAlphaComponent(0.44)
        shade.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        disc.addSubview(shade)
        ring.isUserInteractionEnabled = false
        ring.layer.borderWidth = 1.5
        addSubview(ring)
        label.adjustsFontSizeToFitWidth = true
        label.textAlignment = .center
        label.font = UIFontMetrics(forTextStyle: .body).scaledFont(for: .systemFont(ofSize: 16.5, weight: .medium),
                                                                  maximumPointSize: 22)
        addSubview(label)
        isAccessibilityElement = true
        addAction(UIAction { [weak self] _ in
            guard let self else { return }
            tap?(key)
        }, for: .touchUpInside)
    }
    required init?(coder: NSCoder) { fatalError() }

    func setDay(_ day: Int64, label number: Int, name: String, selected: Bool, today: Bool, tap: @escaping (Int64) -> Void) {
        self.tap = tap
        key = day
        isToday = today
        accessibilityLabel = name
        accessibilityIdentifier = "journal.day.\(day)"
        accessibilityTraits = selected ? [.button, .selected] : .button
        label.text = number.formatted()
        ring.isHidden = !selected
        disc.image = nil
        disc.tintColor = .black
        shade.isHidden = true
        label.textColor = today ? .systemRed : .tertiaryLabel
        label.shadowColor = nil
        disc.backgroundColor = .clear
        accessibilityValue = nil
    }

    func show(_ day: JournalCalendarDay?) {
        guard let day else { accessibilityValue = "No entries"; return }
        accessibilityValue = day.count == 1 ? "1 entry" : "\(day.count) entries"
        if !isToday { label.textColor = .label }
        disc.backgroundColor = Self.occupied
    }

    func photo(_ image: UIImage) {
        disc.backgroundColor = .black
        disc.image = image
        shade.isHidden = false
        label.textColor = .white
        label.shadowColor = UIColor.black.withAlphaComponent(0.4)
        label.shadowOffset = CGSize(width: 0, height: 1)
        accessibilityValue = (accessibilityValue ?? "") + ", photo"
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let size = max(1, min(46, bounds.width - 7, bounds.height - 5))
        disc.frame = CGRect(x: round((bounds.width-size)/2), y: round((bounds.height-size)/2), width: size, height: size)
        disc.layer.cornerRadius = size / 2
        shade.frame = disc.bounds
        ring.layer.borderColor = UIColor.label.resolvedColor(with: traitCollection).cgColor
        ring.frame = disc.frame.insetBy(dx: -2.5, dy: -2.5)
        ring.layer.cornerRadius = (size+5) / 2
        label.frame = disc.frame.insetBy(dx: 2, dy: 0)
    }
    override var isHighlighted: Bool {
        didSet {
            let scale: CGFloat = isHighlighted && JournalChrome.moving ? 0.91 : 1
            UIView.animate(withDuration: JournalChrome.moving ? 0.14 : 0, delay: 0,
                           options: [.beginFromCurrentState, .allowUserInteraction]) {
                self.transform = CGAffineTransform(scaleX: scale, y: scale)
            }
        }
    }
}
#endif

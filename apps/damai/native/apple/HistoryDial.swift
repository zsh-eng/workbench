#if os(iOS)
import UIKit

/// Native ruler over the note. The scroll view supplies motion, while only
/// the visible portion of the scale is drawn, independent of revision count.
@MainActor
final class HistoryDial: UIView, UIScrollViewDelegate {
    struct Stop {
        let title: String
        let caption: String
        let magnitude: Double
    }

    var paperColor: UIColor = .systemBackground { didSet { setNeedsLayout() } }

    private let onSelect: (Int) -> Void
    private let scroll = UIScrollView()
    private let time = UILabel()
    private let date = UILabel()
    private let fade = CAGradientLayer()
    private let windowedScale = UIView()
    private var covered: ClosedRange<CGFloat>?
    private let ends = CAGradientLayer()
    private let graduations = CAShapeLayer()
    private let changes = CAShapeLayer()
    private let needle = CALayer()
    private let feedback = UISelectionFeedbackGenerator()
    private var stops: [Stop] = []
    private var heights: [CGFloat] = []
    private var scale = DialScale(count: 0)
    private var selected = 0
    private var followingFinger = false
    private var needsPosition = true
    private var lastFeedback: CFTimeInterval = 0

    init(onSelect: @escaping (Int) -> Void) {
        self.onSelect = onSelect
        super.init(frame: .zero)
        isAccessibilityElement = true
        accessibilityLabel = "Version history"
        accessibilityIdentifier = "history.dial"
        layer.addSublayer(fade)
        windowedScale.layer.mask = ends
        ends.startPoint = CGPoint(x: 0, y: 0.5)
        ends.endPoint = CGPoint(x: 1, y: 0.5)
        ends.colors = [UIColor.clear, .black, .black, .clear, .clear, .black, .black, .clear].map(\.cgColor)
        for marks in [graduations, changes] {
            marks.lineCap = .round
            marks.fillColor = nil
            scroll.layer.addSublayer(marks)
        }
        needle.cornerRadius = 1
        for label in [date, time] {
            label.textAlignment = .center
            label.adjustsFontSizeToFitWidth = true
            label.minimumScaleFactor = 0.8
            label.isAccessibilityElement = false
            addSubview(label)
        }
        date.textColor = .secondaryLabel
        scroll.delegate = self
        scroll.scrollsToTop = false
        scroll.showsHorizontalScrollIndicator = false
        scroll.showsVerticalScrollIndicator = false
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.decelerationRate = .fast
        scroll.semanticContentAttribute = .playback
        scroll.accessibilityElementsHidden = true
        scroll.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tap(_:))))
        windowedScale.addSubview(scroll)
        addSubview(windowedScale)
        layer.addSublayer(needle)
        registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitAccessibilityContrast.self,
                                 UITraitPreferredContentSizeCategory.self, UITraitDisplayScale.self]) {
            (view: HistoryDial, _: UITraitCollection) in
            view.setNeedsLayout()
        }
        NotificationCenter.default.addObserver(self, selector: #selector(updateAccessibility),
            name: UIAccessibility.reduceTransparencyStatusDidChangeNotification, object: nil)
    }

    required init?(coder: NSCoder) { fatalError("Storyboard not supported") }

    func configure(stops: [Stop], index: Int) {
        followingFinger = false
        self.stops = stops
        scale = DialScale(count: stops.count)
        heights = scale.normalized(stops.map(\.magnitude))
        selected = scale.clamp(index)
        needsPosition = true
        scroll.isScrollEnabled = stops.count > 1
        accessibilityTraits = stops.count > 1 ? .adjustable : .staticText
        isHidden = stops.isEmpty
        updateStamp()
        setNeedsLayout()
    }

    func retire() {
        followingFinger = false
        scroll.delegate = nil
        scroll.isScrollEnabled = false
        isUserInteractionEnabled = false
        isAccessibilityElement = false
    }

    /// Reflect keyboard and external navigation without echoing a selection
    /// or arresting a drag when the preview acknowledges the same revision.
    func move(to index: Int, animated: Bool) {
        guard !stops.isEmpty, selected != scale.clamp(index) else { return }
        followingFinger = false
        selected = scale.clamp(index)
        updateStamp()
        center(animated: animated)
    }

    @objc private func updateAccessibility() { setNeedsLayout() }

    override func tintColorDidChange() {
        super.tintColorDidChange()
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.width > 0, bounds.height > 0 else { return }
        let compact = bounds.height < 120
        let metrics = UIFontMetrics(forTextStyle: .headline)
        time.font = metrics.scaledFont(
            for: .monospacedDigitSystemFont(ofSize: compact ? 17 : 20, weight: .medium),
            maximumPointSize: compact ? 20 : 25, compatibleWith: traitCollection)
        date.font = UIFontMetrics(forTextStyle: .footnote).scaledFont(
            for: .systemFont(ofSize: 13), maximumPointSize: compact ? 15 : 18, compatibleWith: traitCollection)
        let rail = CGRect(x: 12, y: bounds.height - (compact ? 43 : 54),
                          width: max(0, bounds.width - 24), height: compact ? 43 : 54)
        let labelWidth = max(0, bounds.width - 32)
        let timeHeight = ceil(time.font.lineHeight)
        let dateHeight = ceil(date.font.lineHeight)
        time.frame = CGRect(x: 16, y: rail.minY - timeHeight - (compact ? 0 : 3),
                            width: labelWidth, height: timeHeight)
        date.frame = CGRect(x: 16, y: time.frame.minY - dateHeight - 2,
                            width: labelWidth, height: dateHeight)

        let opaque = UIAccessibility.isReduceTransparencyEnabled
        let canvas = paperColor.resolvedColor(with: traitCollection)
        let label = UIColor.label.resolvedColor(with: traitCollection)
        let strong = traitCollection.accessibilityContrast == .high
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        fade.frame = bounds
        fade.colors = [canvas.withAlphaComponent(opaque ? 1 : 0).cgColor, canvas.cgColor, canvas.cgColor]
        fade.locations = [0, NSNumber(value: Double(max(0.03, date.frame.minY / bounds.height))), 1]
        // A fixed mask gives the playhead clearance. The scrolling marks
        // behind it retain their original paths, including during a reversal.
        let pixels = max(1, traitCollection.displayScale)
        let weight = (1.5 * pixels).rounded() / pixels
        if ends.frame != rail || changes.lineWidth != weight { covered = nil }
        windowedScale.frame = bounds
        ends.frame = rail
        let gap = min(0.06, 2 / max(1, rail.width))
        ends.locations = [0, 0.16, 0.5 - gap * 3, 0.5 - gap, 0.5 + gap, 0.5 + gap * 3, 0.84, 1]
            .map { NSNumber(value: Double($0)) }
        graduations.strokeColor = label.withAlphaComponent(strong ? 0.48 : 0.24).cgColor
        changes.strokeColor = label.withAlphaComponent(strong ? 0.94 : 0.70).cgColor
        graduations.lineWidth = 1
        changes.lineWidth = weight
        let centerX = (bounds.midX * pixels).rounded() / pixels
        needle.frame = CGRect(x: centerX - 1, y: rail.minY + 2, width: 2, height: rail.height - 8)
        needle.backgroundColor = tintColor.cgColor
        CATransaction.commit()

        if needsPosition || scroll.bounds.size != bounds.size {
            followingFinger = false
            needsPosition = true
            covered = nil
            scroll.frame = bounds
            scroll.contentSize = CGSize(width: bounds.width + scale.extent, height: bounds.height)
            needsPosition = false
            center(animated: false)
        }
        coverVisibleScale()
    }

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        point.y >= date.frame.minY - 6 && super.point(inside: point, with: event)
    }

    private func coverVisibleScale() {
        let offset = scroll.contentOffset.x
        guard !needsPosition, !stops.isEmpty, covered?.contains(offset) != true else { return }
        let rail = ends.frame
        guard !rail.isEmpty else { return }
        // Draw a margin on either side. Near the middle of a short history
        // a single pair of paths then covers the whole gesture, in either
        // direction. Keep the backing size bounded for longer histories.
        let half = rail.width / 2
        let margin = min(320, half * 1.25)
        let midpoint = scale.extent / 2
        let anchor = abs(offset - midpoint) <= margin ? midpoint : offset
        let first = Int(floor((anchor - half - margin) / DialScale.step))
        let last = Int(ceil((anchor + half + margin) / DialScale.step))
        let lower = CGFloat(first) * DialScale.step
        let upper = CGFloat(last) * DialScale.step
        covered = (lower + half)...(upper - half)

        let fine = CGMutablePath()
        let edits = CGMutablePath()
        let pixels = max(1, traitCollection.displayScale)
        let y = rail.height - 10
        let maxHeight = y - 8
        let origin = ((bounds.midX + lower - 2) * pixels).rounded() / pixels
        let frame = CGRect(x: origin, y: rail.minY, width: upper - lower + 4, height: rail.height)
        for tick in first...last {
            let index = tick / scale.subdivisions
            let inside = tick >= 0 && tick <= scale.lastTick
            let real = inside && tick.isMultiple(of: scale.subdivisions)
            let height: CGFloat
            if real {
                height = 12 + heights[index] * (maxHeight - 12)
            } else if inside {
                height = tick.isMultiple(of: 5) ? 8 : 5
            } else {
                // A quiet continuation of the ruler gives even two edits
                // a spatial reference, without inventing a version to visit.
                height = 3
            }
            let stroke = real ? changes : graduations
            let radius = stroke.lineWidth * 0.5
            let center = bounds.midX + CGFloat(tick) * DialScale.step
            let x = ((center - radius) * pixels).rounded() / pixels + radius - origin
            let path = real ? edits : fine
            path.move(to: CGPoint(x: x, y: y))
            path.addLine(to: CGPoint(x: x, y: y - height))
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        graduations.frame = frame
        changes.frame = frame
        graduations.path = fine
        changes.path = edits
        CATransaction.commit()
    }

    private func center(animated: Bool) {
        guard !needsPosition else { return }
        let target = CGPoint(x: scale.position(selected), y: 0)
        if scroll.contentOffset != target || scroll.isDecelerating {
            scroll.setContentOffset(target, animated: animated && !UIAccessibility.isReduceMotionEnabled)
        }
    }

    private func updateStamp() {
        guard stops.indices.contains(selected) else { return }
        let stop = stops[selected]
        if time.text != stop.title { time.text = stop.title }
        if date.text != stop.caption { date.text = stop.caption }
        accessibilityValue = "\(stop.title), \(stop.caption), \(selected + 1) of \(stops.count)"
    }

    private func select(_ index: Int, center: Bool) {
        guard stops.indices.contains(index), selected != index else { return }
        let singleStep = abs(index - selected) == 1
        selected = index
        updateStamp()
        if center { self.center(animated: true) }
        // Only slow, deliberate crossings. Never buzz along a coast.
        let now = CACurrentMediaTime()
        let direct = scroll.isDragging && singleStep &&
            abs(scroll.panGestureRecognizer.velocity(in: scroll).x) < min(450, scale.pitch * 10)
        if (direct || center) && !UIAccessibility.isVoiceOverRunning && now - lastFeedback > 0.11 {
            lastFeedback = now
            feedback.selectionChanged()
            if direct { feedback.prepare() }
        }
        onSelect(selected)
    }

    @objc private func tap(_ tap: UITapGestureRecognizer) {
        guard tap.state == .ended, !scroll.isDragging else { return }
        followingFinger = false
        let x = scroll.contentOffset.x + tap.location(in: self).x - bounds.midX
        let target = scale.nearest(x)
        if target == selected { center(animated: true) }
        else { select(target, center: true) }
    }

    override func accessibilityIncrement() {
        followingFinger = false
        select(selected + 1, center: true)
    }

    override func accessibilityDecrement() {
        followingFinger = false
        select(selected - 1, center: true)
    }

    func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
        followingFinger = true
        feedback.prepare()
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        coverVisibleScale()
        if followingFinger { select(scale.nearest(scrollView.contentOffset.x), center: false) }
    }

    func scrollViewWillEndDragging(_ scrollView: UIScrollView, withVelocity velocity: CGPoint,
                                   targetContentOffset: UnsafeMutablePointer<CGPoint>) {
        let proposed = UIAccessibility.isReduceMotionEnabled ? scrollView.contentOffset.x
                                                            : targetContentOffset.pointee.x
        targetContentOffset.pointee.x = scale.position(scale.nearest(proposed))
    }

    func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
        if !decelerate { settle() }
    }

    func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) {
        if !scrollView.isDragging { settle() }
    }

    private func settle() {
        guard followingFinger else { return }
        followingFinger = false
        select(scale.nearest(scroll.contentOffset.x), center: false)
        center(animated: true)
    }
}

/// One major mark per recorded stop, with optional ruler subdivisions.
/// The same mapping drives drawing, tapping, snapping and accessibility.
private struct DialScale {
    static let step: CGFloat = 5
    let subdivisions: Int
    let count: Int
    var pitch: CGFloat { CGFloat(subdivisions) * Self.step }
    var lastTick: Int { max(0, count - 1) * subdivisions }
    var extent: CGFloat { CGFloat(lastTick) * Self.step }

    init(count: Int) {
        self.count = count
        switch count {
        case ...4: subdivisions = 12
        case 5...8: subdivisions = 8
        case 9...18: subdivisions = 5
        case 19...48: subdivisions = 3
        case 49...128: subdivisions = 2
        default: subdivisions = 1
        }
    }

    func clamp(_ index: Int) -> Int { max(0, min(count - 1, index)) }
    func position(_ index: Int) -> CGFloat { CGFloat(clamp(index)) * pitch }
    func nearest(_ x: CGFloat) -> Int { clamp(Int((max(0, min(x, extent)) / pitch).rounded())) }

    func normalized(_ values: [Double]) -> [CGFloat] {
        // Square-root scaling keeps small edits visible next to an import.
        let roots = values.map { CGFloat($0.isFinite && $0 > 0 ? $0.squareRoot() : 0) }
        let peak = max(1, roots.max() ?? 0)
        return roots.map { $0 / peak }
    }
}
#endif

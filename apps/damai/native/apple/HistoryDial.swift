import CoreGraphics
import Foundation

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
    var onDrag: (() -> Void)?
    var onSettle: ((Int) -> Void)?
    private let scroll = UIScrollView()
    private let trace = MotionTrace("History")
    private let time = UILabel()
    private let date = UILabel()
    private let fade = CAGradientLayer()
    private let windowedScale = UIView()
    private let ends = CAGradientLayer()
    private let scaleLayer = CALayer()
    private let latest = CALayer()
    private var marks: [CALayer] = []
    private var drawn: Range<Int> = 0..<0
    private var highlighted: Int?
    private var renderedOffset: CGFloat?
    private let feedback = UISelectionFeedbackGenerator()
    private let endpoint = UIImpactFeedbackGenerator(style: .soft)
    private var clicks = DialFeedback()
    private var stops: [Stop] = []
    private var heights: [CGFloat] = []
    private var scale = DialScale(count: 0)
    private var selected = 0
    private var followingFinger = false
    private var needsPosition = true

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
        ends.colors = [UIColor.clear, .black, .black, .clear].map(\.cgColor)
        ends.locations = [0, 0.26, 0.74, 1]
        scroll.layer.addSublayer(scaleLayer)
        scaleLayer.addSublayer(latest)
        latest.cornerRadius = 2
        for label in [date, time] {
            label.textAlignment = .center
            label.adjustsFontSizeToFitWidth = true
            label.minimumScaleFactor = 0.8
            label.isAccessibilityElement = false
            addSubview(label)
        }
        date.textColor = .secondaryLabel
        scroll.delegate = self
        // End stops belong to the scroll view itself. Compressing a bounce
        // only on screen leaves hidden travel to unwind on reversal.
        scroll.bounces = false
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
        clicks = DialFeedback()
        highlighted = nil
        // Exercise the actual UIKit configuration on each debug fixture.
        assert(!scroll.bounces, "History must discard excess drag at the ends")
        scroll.isScrollEnabled = stops.count > 1
        accessibilityTraits = stops.count > 1 ? .adjustable : .staticText
        isHidden = stops.isEmpty
        updateStamp()
        setNeedsLayout()
    }

    func retire() {
        trace.end()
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
        renderScale()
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
            for: .monospacedDigitSystemFont(ofSize: compact ? 18 : 23, weight: .medium),
            maximumPointSize: compact ? 21 : 27, compatibleWith: traitCollection)
        date.font = UIFontMetrics(forTextStyle: .footnote).scaledFont(
            for: .systemFont(ofSize: 13), maximumPointSize: compact ? 15 : 18, compatibleWith: traitCollection)
        let railWidth = max(0, min(bounds.width - 32, 270))
        let rail = CGRect(x: bounds.midX - railWidth / 2, y: bounds.height - (compact ? 42 : 52),
                          width: railWidth, height: compact ? 42 : 52)
        let labelWidth = max(0, bounds.width - 32)
        let timeHeight = ceil(time.font.lineHeight)
        let dateHeight = ceil(date.font.lineHeight)
        time.frame = CGRect(x: 16, y: rail.minY - timeHeight - (compact ? 0 : 3),
                            width: labelWidth, height: timeHeight)
        date.frame = CGRect(x: 16, y: time.frame.minY - dateHeight - 2,
                            width: labelWidth, height: dateHeight)

        let opaque = UIAccessibility.isReduceTransparencyEnabled
        let canvas = paperColor.resolvedColor(with: traitCollection)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        fade.frame = bounds
        fade.colors = [canvas.withAlphaComponent(opaque ? 1 : 0).cgColor, canvas.cgColor, canvas.cgColor]
        fade.locations = [0, NSNumber(value: Double(max(0.03, date.frame.minY / bounds.height))), 1]
        windowedScale.frame = bounds
        ends.frame = rail
        let capacity = Int(ceil(rail.width / scale.pitch)) + 5
        while marks.count < capacity {
            let mark = CALayer()
            mark.anchorPoint = CGPoint(x: 0.5, y: 1)
            mark.isHidden = true
            scaleLayer.addSublayer(mark)
            marks.append(mark)
        }
        CATransaction.commit()

        if needsPosition || scroll.bounds.size != bounds.size {
            // A keyboard/safe-area change can arrive mid-stroke. The left
            // and right scroll limits are independent of width. Grow the
            // content first (or shrink the frame first) to keep them valid
            // throughout the resize, without interrupting the pan.
            let opening = needsPosition
            needsPosition = true
            let content = CGSize(width: bounds.width + scale.extent, height: bounds.height)
            if bounds.width > scroll.bounds.width { scroll.contentSize = content }
            scroll.frame = bounds
            if scroll.contentSize != content { scroll.contentSize = content }
            needsPosition = false
            if opening { center(animated: false) }
            else { scrollViewDidScroll(scroll) }
        }
        renderScale(force: true)
    }

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        point.y >= date.frame.minY - 6 && super.point(inside: point, with: event)
    }

    /// A ring of retained layers travels with the scroll view. Only the
    /// departing and arriving marks change height between stops.
    private func renderScale(force: Bool = false) {
        guard !needsPosition, !marks.isEmpty, !stops.isEmpty else { return }
        let x = scale.bounded(scroll.contentOffset.x)
        let rail = ends.frame
        let center = scale.nearest(x)
        let half = Int(ceil(rail.width / scale.pitch / 2)) + 1
        let visible = max(0, center - half)..<min(stops.count, center + half + 1)
        if !force && drawn == visible && highlighted == selected && renderedOffset == x { return }
        let pixels = max(1, traitCollection.displayScale)
        let strong = traitCollection.accessibilityContrast == .high
        let width = (1.7 * pixels).rounded() / pixels
        let tall: CGFloat = rail.height < 50 ? 22.0 : 28.0
        let baseline = ((rail.midY + tall / 2) * pixels).rounded() / pixels
        let label = UIColor.label.resolvedColor(with: traitCollection)
        let ink = label.withAlphaComponent(strong ? 0.72 : 0.42)
        let color = tintColor.resolvedColor(with: traitCollection)
        let midpoint = ((bounds.midX - width / 2) * pixels).rounded() / pixels + width / 2
        let last = stops.count - 1

        CATransaction.begin()
        CATransaction.setDisableActions(true)
        if force || drawn != visible {
            for index in drawn where !visible.contains(index) {
                let mark = marks[index % marks.count]
                mark.removeAllAnimations()
                mark.isHidden = true
            }
            latest.backgroundColor = ink.cgColor
            latest.frame = CGRect(x: midpoint + scale.extent - 2, y: baseline - tall - 6, width: 4, height: 4)
        }
        latest.isHidden = selected == last || !visible.contains(last)
        for index in visible {
            let active = selected == index
            let mark = marks[index % marks.count]
            let height = scale.tickHeight(index, level: heights[index], offset: x, selected: selected, tall: tall)
            if !force && drawn.contains(index) && active == (highlighted == index) {
                if mark.bounds.height != height { mark.bounds.size.height = height }
                continue
            }
            let thickness = active ? max(2, width) : width
            mark.isHidden = false
            mark.position = CGPoint(x: midpoint + scale.position(index), y: baseline)
            mark.bounds = CGRect(x: 0, y: 0, width: thickness, height: height)
            mark.cornerRadius = thickness / 2
            mark.backgroundColor = active ? color.cgColor : ink.cgColor
        }
        renderedOffset = x
        highlighted = selected
        drawn = visible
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
        let old = selected
        selected = index
        updateStamp()
        renderScale()
        if center { self.center(animated: true) }
        if !UIAccessibility.isVoiceOverRunning {
            let pulse = clicks.change(from: old, to: index, count: stops.count,
                                      direct: center || scroll.isDragging, now: CACurrentMediaTime())
            switch pulse {
            case .selection:
                feedback.selectionChanged()
                feedback.prepare()
            case .stop:
                endpoint.impactOccurred(intensity: 0.64)
                feedback.prepare()
            case .none: break
            }
        }
        onSelect(selected)
        if center { onSettle?(selected) }
    }

    @objc private func tap(_ tap: UITapGestureRecognizer) {
        guard tap.state == .ended, !scroll.isDragging else { return }
        let hit = tap.location(in: self)
        guard ends.frame.contains(hit) else { settle(); return }
        let offset = scroll.contentOffset.x
        let x = scale.bounded(offset) + hit.x - bounds.midX
        let target = scale.nearest(x)
        // Do not jump when tapping blank space beyond either end.
        guard abs(x - scale.position(target)) <= max(18, scale.pitch) else { settle(); return }
        followingFinger = false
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
        onDrag?()
        trace.begin(in: self)
        followingFinger = true
        feedback.prepare()
        endpoint.prepare()
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        guard !needsPosition else { return }
        // A fresh pan can interrupt a tap animation or the previous fling
        // before that gesture's final callback. A live drag always wins.
        if scrollView.isDragging { followingFinger = true }
        if followingFinger {
            select(scale.tracking(scrollView.contentOffset.x, from: selected), center: false)
        }
        renderScale()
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
        if !scrollView.isDragging && !scrollView.isTracking { settle() }
    }

    private func settle() {
        trace.end()
        guard followingFinger else { return }
        followingFinger = false
        select(scale.nearest(scroll.contentOffset.x), center: false)
        center(animated: true)
        onSettle?(selected)
    }
}

#endif

enum HistoryViewport {
    static func destination(line: CGRect, start: CGFloat, height: CGFloat, limit: CGFloat) -> CGFloat? {
        guard height > 0, limit > 0, !line.isNull, line.height > 0, line.midY.isFinite,
              line.minY < start || line.maxY > start + height else { return nil }
        let target = min(limit, max(0, (line.midY - height * 0.38).rounded()))
        // Returning a few points below zero chops off the title. Keep the
        // whole opening line when the desired reading position is near it.
        let snapped: CGFloat = line.maxY <= height && target < min(48, height * 0.1) ? 0 : target
        return abs(snapped - start) > 1 ? snapped : nil
    }
}

/// A tick is a destination, including on sparse timelines. The moving mark,
/// the label, the preview, and feedback all follow the same selected index.
struct DialScale {
    let count: Int
    var pitch: CGFloat {
        switch count {
        case ...4: return 36
        case 5...8: return 24
        default: return 15
        }
    }
    var extent: CGFloat { position(count - 1) }
    func clamp(_ index: Int) -> Int { max(0, min(count - 1, index)) }
    func position(_ index: Int) -> CGFloat { CGFloat(clamp(index)) * pitch }
    func bounded(_ x: CGFloat) -> CGFloat { max(0, min(x, extent)) }
    func nearest(_ x: CGFloat) -> Int { clamp(Int((bounded(x) / pitch).rounded())) }

    // Reject finger noise at a boundary. Taps and the final landing retain
    // their exact nearest-stop semantics.
    func tracking(_ x: CGFloat, from current: Int) -> Int {
        let distance = x - position(current)
        if abs(distance) < pitch * 0.56 { return current }
        return nearest(x)
    }

    // Height follows position, not elapsed time. At a reversal the taller
    // notch changes hands immediately; there are no queued releases to
    // leave a second tall tick behind. Even the largest unselected revision
    // stays shorter than the selected stop in compact landscape.
    func tickHeight(_ index: Int, level: CGFloat, offset: CGFloat, selected: Int, tall: CGFloat) -> CGFloat {
        let x = bounded(offset)
        let near = max(0, 1 - abs(x - position(index)) / pitch)
        let lift = near * near * (3 - 2 * near)
        if index == selected { return tall - 3 * (1 - lift) }
        let base = 10 + level * 8
        return base + (18 - base) * lift
    }

    func normalized(_ values: [Double]) -> [CGFloat] {
        let roots = values.map { CGFloat($0.isFinite && $0 > 0 ? $0.squareRoot() : 0) }
        let peak = max(1, roots.max() ?? 0)
        return roots.map { $0 / peak }
    }
}

struct DialFeedback {
    enum Pulse { case none, selection, stop }
    private var last: TimeInterval = -.infinity

    mutating func change(from old: Int, to value: Int, count: Int,
                         direct: Bool, now: TimeInterval) -> Pulse {
        guard old != value, count > 1 else { return .none }
        let end = value == 0 || value == count - 1
        // One light click per notch at hand speed. A fling skips samples;
        // never play a queue of haptics after the selector has passed.
        if !end && (!direct || now - last < 0.038) { return .none }
        if end && now - last < 0.022 { return .none }
        last = now
        return end ? .stop : .selection
    }
}

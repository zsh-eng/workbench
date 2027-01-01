#if os(iOS)
import UIKit
import os

/// Gesture intervals for Instruments. The optional development probe reports
/// callback spacing, not GPU presentation times. It never records content.
@MainActor
final class MotionTrace {
    private let name: StaticString
    private static let points = OSSignposter(subsystem: "app.zsheng.damai", category: .pointsOfInterest)
    private var interval: OSSignpostIntervalState?
    init(_ name: StaticString) { self.name = name }

    func begin(in view: UIView) {
        end()
        interval = Self.points.beginInterval(name, id: Self.points.makeSignpostID())
        #if DEBUG
        guard Self.sampling, let screen = view.window?.windowScene?.screen else { return }
        let probe = Probe()
        let display = CADisplayLink(target: probe, selector: #selector(Probe.frame(_:)))
        let hz = Float(screen.maximumFramesPerSecond)
        display.preferredFrameRateRange = CAFrameRateRange(minimum: min(60, hz), maximum: hz, preferred: hz)
        display.add(to: .main, forMode: .common)
        self.probe = probe
        probe.link = display
        probe.owner = self
        #endif
    }

    func end() {
        if let interval { Self.points.endInterval(name, interval) }
        interval = nil
        #if DEBUG
        guard let probe else { return }
        probe.link?.invalidate()
        self.probe = nil
        let sorted = probe.ms.sorted()
        guard !sorted.isEmpty else { return }
        let label = String(describing: name)
        let p50 = sorted[sorted.count / 2]
        let p95 = sorted[sorted.count * 95 / 100]
        let peak = sorted.last ?? 0
        let log = Logger(subsystem: "app.zsheng.damai", category: "Frame intervals")
        log.notice("\(label, privacy: .public) n=\(sorted.count) median=\(p50) p95=\(p95) max=\(peak) ms")
        #endif
    }

    #if DEBUG
    private static let sampling = ProcessInfo.processInfo.environment["DAMAI_TRACE_FRAMES"] == "1"
    private var probe: Probe?
    private final class Probe: NSObject {
        weak var link: CADisplayLink?
        weak var owner: MotionTrace?
        var ms = [Double]()
        var last: Double?
        @objc func frame(_ link: CADisplayLink) {
            guard owner != nil else { link.invalidate(); return }
            if let last { ms.append((link.timestamp - last) * 1_000) }
            last = link.timestamp
            if ms.count >= 7200 { link.invalidate() }
        }
    }
    #endif
}

@MainActor
final class SidebarBridge: SidebarDrawer {
    private let list = LibraryList(frame: .zero)

    init(in root: UIView, page: UIView) {
        super.init(in: root, page: page, right: false)
        addSubview(list)
        list.onAction = { [weak self] op, index in
            guard let self, open, !blocked else { return }
            if op == "close" { close() }
            else { onAction?(op, index) }
        }
        layout()
    }

    required init?(coder: NSCoder) { fatalError("Storyboard not supported") }

    func display(file: String, title: String, rows: [LibraryList.Row], selected: Int?,
                 open: Bool, blocked: Bool, dark: Bool, warning: Bool = false, reveal: Int? = nil) {
        list.display(title: title, rows: rows, selected: selected.flatMap { rows.indices.contains($0) ? $0 : nil },
                     warning: warning)
        update(file: file, open: open, blocked: blocked, dark: dark)
        if open, let reveal { list.reveal(reveal) }
    }

    func select(_ row: Int) { list.select(row) }

    override func reset() {
        list.clear()
        super.reset()
    }

    override func placeContent(safe: UIEdgeInsets) {
        // The parallax transform can change the list's own safe area.
        // Keep row geometry tied to the stationary window throughout.
        list.windowInsets = UIEdgeInsets(top: safe.top, left: safe.left, bottom: safe.bottom, right: 0)
        list.frame = CGRect(x: 0, y: 0, width: width, height: bounds.height)
    }
}

/// One travel model for both sides. Translate the whole editor page without
/// resizing it or disturbing its selection. A hidden drawer never changes the
/// page's transform, even when the window size or safe area changes.
@MainActor
class SidebarDrawer: UIView, UIGestureRecognizerDelegate {
    var onAction: ((String, Int?) -> Void)?
    var isShowing: Bool { !isHidden }

    private weak var root: UIView?
    private weak var page: UIView?
    private let shade = UIButton(type: .custom)
    private let edge = UIView()
    private let pan = UIPanGestureRecognizer()
    private let right: Bool
    private var sign: CGFloat { right ? -1 : 1 }
    private(set) var file = ""
    private(set) var blocked = true
    private(set) var open = false
    private(set) var width: CGFloat = 0
    private var drag: CGFloat?
    private var animator: UIViewPropertyAnimator?
    private lazy var trace = right ? MotionTrace("Note details") : MotionTrace("Files")

    init(in root: UIView, page: UIView, right: Bool) {
        self.right = right
        self.root = root
        self.page = page
        super.init(frame: .zero)
        isHidden = true
        clipsToBounds = true
        accessibilityViewIsModal = true
        backgroundColor = UIColor { traits in
            traits.userInterfaceStyle == .dark
                ? UIColor(red: 0.087, green: 0.10, blue: 0.12, alpha: 1)
                : UIColor(red: 0.975, green: 0.975, blue: 0.968, alpha: 1)
        }
        root.insertSubview(self, belowSubview: page)
        edge.isUserInteractionEnabled = false
        edge.layer.shadowColor = UIColor.black.cgColor
        edge.layer.shadowRadius = 12
        edge.layer.shadowOffset = CGSize(width: right ? 2 : -2, height: 0)
        root.insertSubview(edge, belowSubview: page)
        shade.backgroundColor = .black
        shade.alpha = 0
        shade.isHidden = true
        shade.isAccessibilityElement = false
        shade.addTarget(self, action: #selector(close), for: .touchUpInside)
        root.addSubview(shade)

        // The host grants a reveal only from an eligible editor touch.
        // Once revealed, closing can begin anywhere, even over a row.
        pan.maximumNumberOfTouches = 1
        pan.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
        pan.delegate = self
        pan.addTarget(self, action: #selector(swipe))
        root.addGestureRecognizer(pan)
    }

    required init?(coder: NSCoder) { fatalError("Storyboard not supported") }

    func update(file: String, open: Bool, blocked: Bool, dark: Bool) {
        let different = self.file != file
        self.file = file
        self.blocked = blocked
        overrideUserInterfaceStyle = dark ? .dark : .light
        let show = open && !blocked
        if show != self.open || ((different || blocked) && drag != nil) {
            drag = nil
            settle(show, velocity: 0)
        }
    }

    func reset() {
        blocked = true
        file = ""
        releasePage()
    }

    private func releasePage() {
        guard isShowing else { return }
        open = false
        drag = nil
        interrupt()
        paint(0)
        rest()
    }

    func layout() {
        guard let root else { return }
        let size = root.bounds.size
        let next = SidebarTravel.width(in: root.bounds, leading: right ? root.safeAreaInsets.right : root.safeAreaInsets.left)
        if width != next || edge.bounds.size != size {
            interrupt()
            drag = nil
            width = next
            // Cover the maximum 14-point elastic overshoot behind the page.
            bounds.size = CGSize(width: width + 14, height: size.height)
            center = CGPoint(x: right ? size.width - bounds.midX : bounds.midX, y: size.height / 2)
            for view in [shade, edge] {
                view.bounds = root.bounds
                view.center = CGPoint(x: root.bounds.midX, y: root.bounds.midY)
            }
            edge.layer.shadowPath = UIBezierPath(roundedRect: root.bounds, cornerRadius: 30).cgPath
            if isShowing {
                paint(open ? width : 0)
                rest()
            }
        }
        placeContent(safe: root.safeAreaInsets)
    }

    func placeContent(safe: UIEdgeInsets) {}
    func visibilityChanged(_ visible: Bool) {}

    @objc final func close() {
        guard open else { return }
        drag = nil
        settle(false, velocity: 0)
        onAction?("close", nil)
    }

    override func accessibilityPerformEscape() -> Bool {
        guard open else { return false }
        close()
        return true
    }

    private var offset: CGFloat { max(0, sign * (page?.transform.tx ?? 0)) }

    private func reveal() {
        // A keyboard command can switch sides during the previous spring.
        // Finish that handoff before the new side takes over the page.
        if isHidden, let root {
            for case let other as SidebarDrawer in root.subviews where other !== self && other.page === page {
                other.releasePage()
            }
        }
        isHidden = false
        shade.isHidden = false
        page?.clipsToBounds = true
        visibilityChanged(true)
    }

    private func rest() {
        trace.end()
        isHidden = !open
        accessibilityElementsHidden = !open
        shade.isHidden = !open
        page?.clipsToBounds = open
        page?.accessibilityElementsHidden = open
        visibilityChanged(open)
    }

    private func paint(_ x: CGFloat) {
        let progress = min(1, x / max(1, width))
        let shift = CGAffineTransform(translationX: sign * x, y: 0)
        page?.transform = shift
        page?.layer.cornerRadius = 30 * progress
        edge.transform = shift
        edge.layer.shadowOpacity = Float(progress) * 0.13
        shade.transform = shift
        shade.alpha = 0.09 * progress
        let behind = UIAccessibility.isReduceMotionEnabled ? 0 : 0.18 * width * (1 - progress)
        transform = CGAffineTransform(translationX: -sign * behind, y: 0)
    }

    private func interrupt() {
        guard let animator else { return }
        let x = page?.layer.presentation().map { sign * $0.affineTransform().tx } ?? offset
        self.animator = nil
        if animator.state == .active { animator.stopAnimation(true) }
        paint(max(0, x))
    }

    private func settle(_ to: Bool, velocity: CGFloat) {
        interrupt()
        let changed = open != to
        open = to
        if to && changed { page?.endEditing(true) }
        reveal()
        let x: CGFloat = to ? width : 0
        let distance = x - offset
        guard abs(distance) > 0.5, !UIAccessibility.isReduceMotionEnabled else {
            paint(x)
            rest()
            if changed { UIAccessibility.post(notification: .layoutChanged, argument: nil) }
            return
        }
        let initial = CGVector(dx: min(9, max(-4, velocity / distance)), dy: 0)
        let spring = UISpringTimingParameters(dampingRatio: 0.93, initialVelocity: initial)
        let motion = UIViewPropertyAnimator(duration: 0.37, timingParameters: spring)
        motion.isUserInteractionEnabled = true
        motion.addAnimations { [weak self] in self?.paint(x) }
        motion.addCompletion { [weak self, weak motion] _ in
            guard let self, animator === motion else { return }
            animator = nil
            rest()
            if changed { UIAccessibility.post(notification: .layoutChanged, argument: nil) }
        }
        animator = motion
        motion.startAnimation()
    }

    func begin(file: String) -> Bool {
        guard !blocked, file == self.file, !open, width > 0, drag == nil else { return false }
        start()
        return true
    }

    private func start() {
        trace.begin(in: self)
        interrupt()
        reveal()
        drag = offset
    }

    func move(_ delta: CGFloat) {
        guard let drag else { return }
        paint(SidebarTravel.offset(start: drag, delta: sign * delta, width: width))
    }

    func finish(velocity: CGFloat) {
        guard drag != nil else { return }
        drag = nil
        let target = SidebarTravel.settle(open: open, offset: offset, velocity: sign * velocity, width: width)
        let changed = target != open
        settle(target, velocity: sign * velocity)
        if changed { onAction?(target ? "open" : "close", nil) }
    }

    func cancel() {
        guard drag != nil else { return }
        drag = nil
        settle(open, velocity: 0)
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        (open || animator != nil) && drag == nil && !blocked && !UIAccessibility.isVoiceOverRunning
    }

    override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        guard gestureRecognizer === pan else { return super.gestureRecognizerShouldBegin(gestureRecognizer) }
        let velocity = pan.velocity(in: root)
        return (open || animator != nil) && drag == nil && abs(velocity.x) > abs(velocity.y) * 1.12
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        other is UIPanGestureRecognizer && other.view?.isDescendant(of: self) == true
    }

    @objc private func swipe() {
        switch pan.state {
        case .began: start(); move(pan.translation(in: root).x)
        case .changed: move(pan.translation(in: root).x)
        case .ended:
            move(pan.translation(in: root).x)
            finish(velocity: pan.velocity(in: root).x)
        case .cancelled, .failed: cancel()
        default: break
        }
    }
}
#endif

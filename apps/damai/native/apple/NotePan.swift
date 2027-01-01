#if os(iOS)
import UIKit

/// The same stroke is both a progress trace and the finished magnifier.
/// Draw from the end of the handle so even a short drag reads as search.
@MainActor
private final class SearchGlyph: UIView {
    private let guide = CAShapeLayer()
    private let stroke = CAShapeLayer()
    private let faint: Float = 0.28

    init() {
        super.init(frame: CGRect(x: 0, y: 0, width: 24, height: 24))
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        alpha = 0
        let path = CGMutablePath()
        path.move(to: CGPoint(x: 21, y: 21))
        path.addRelativeArc(center: CGPoint(x: 10, y: 10), radius: 7.1,
                            startAngle: .pi / 4, delta: 2 * .pi)
        stroke.opacity = 0.68
        for line in [guide, stroke] {
            line.frame = bounds
            line.path = path
            line.fillColor = nil
            line.lineCap = .round
            line.lineJoin = .round
            line.lineWidth = 2
            layer.addSublayer(line)
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    func prepare(dark: Bool) {
        // Match the palette that opens on release, including a manually chosen theme.
        let accent = dark ? UIColor(red: 0.51, green: 0.84, blue: 0.77, alpha: 1)
                          : UIColor(red: 0.07, green: 0.41, blue: 0.37, alpha: 1)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        guide.removeAnimation(forKey: "opacity")
        guide.opacity = faint
        for line in [guide, stroke] {
            line.contentsScale = traitCollection.displayScale
            line.strokeColor = accent.cgColor
        }
        CATransaction.commit()
    }

    func track(progress: CGFloat, armed: Bool, reduced: Bool) {
        // Scrub the ink directly with the finger. Only the transition to a
        // solid lens eases in and out, so reversing the drag never trails.
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        stroke.strokeEnd = progress * 0.92
        let opacity: Float = armed ? 1 : faint
        if guide.opacity != opacity {
            CATransaction.setDisableActions(reduced)
            CATransaction.setAnimationDuration(0.1)
            guide.opacity = opacity
        }
        CATransaction.commit()

        let reveal = min(1, progress * 2)
        alpha = reveal
        let scale = 0.66 + 0.34 * reveal
        transform = reduced ? .identity : CGAffineTransform(rotationAngle: (1 - reveal) * .pi / 6)
            .scaledBy(x: scale, y: scale)
    }
}

/// UIKit-only gesture tracking. A native editor can grant its own starts
/// after checking the text selection, hit target and visible content offset.
@MainActor
final class NoteMotion: NSObject, UIGestureRecognizerDelegate {
    struct Start {
        let id: Int
        let file: String
        let point: CGPoint
        let search: Bool
        let header: CGFloat
        let dark: Bool
    }

    weak var sidebar: SidebarBridge?
    weak var details: DetailsPanel?
    var context: (() -> (file: String, text: UITextView?, dark: Bool)?)?
    private enum Axis { case pull, library, details, scroll }
    private let action: (String, String) -> Void
    private let pan = UIPanGestureRecognizer()
    var enabled: Bool {
        get { pan.isEnabled }
        set { pan.isEnabled = newValue; if !newValue { reset() } }
    }
    private let tick = UIImpactFeedbackGenerator(style: .light)
    private let symbol = SearchGlyph()
    private let heightLimit: CGFloat = 96
    private let dragScale: CGFloat = 120
    private var carry: CGFloat = 0
    private var start: Start?
    private var origin: CGPoint?
    private var size = CGSize.zero
    private var axis: Axis?
    private var armed = false
    private var ticked = false
    private var spring: UIViewPropertyAnimator?

    init(in view: UIView, action: @escaping (String, String) -> Void) {
        self.action = action
        super.init()
        pan.maximumNumberOfTouches = 1
        pan.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
        pan.cancelsTouchesInView = false
        pan.delaysTouchesBegan = false
        pan.delaysTouchesEnded = false
        pan.delegate = self
        pan.addTarget(self, action: #selector(update))
        view.addGestureRecognizer(pan)
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        reset()
        guard let view = pan.view, pan.state == .possible, !UIAccessibility.isVoiceOverRunning else { return false }
        origin = touch.location(in: view)
        size = view.bounds.size
        guard let context = context?(), let origin, sidebar?.isShowing != true, details?.isShowing != true else { return false }
        let text = context.text
        let atEdge = min(origin.x, size.width - origin.x) <= 24
        // A swipe inside a wide table belongs to its columns. The screen
        // edge remains available to open either workspace drawer.
        if !atEdge, let table = touch.view as? NoteTableView, table.contentSize.width > table.bounds.width {
            return false
        }
        guard text?.markedTextRange == nil, (text?.selectedRange.length ?? 0) == 0 else { return false }
        if !atEdge && text?.isFirstResponder == true { return false }
        let top = (text?.contentOffset.y ?? 0) <= 1
        start = Start(id: 0, file: context.file, point: origin, search: top && text?.isFirstResponder != true,
                      header: 0, dark: context.dark)
        return true
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        // A long press can acquire the text-selection handles after a
        // valid start. Never track that drag as a pull or drawer swipe.
        !(other is UILongPressGestureRecognizer)
    }

    @objc private func update() {
        guard let view = pan.view, view.window?.windowScene?.activationState == .foregroundActive,
              view.bounds.size == size, pan.state != .cancelled, pan.state != .failed else {
            reset()
            return
        }
        let ended = pan.state == .ended
        defer { if ended { reset() } }
        guard let start else { return }
        // Measure against the stationary window, even when the note moves.
        let delta = pan.translation(in: view.window)
        let x = abs(delta.x), y = abs(delta.y)
        if axis == nil {
            let travel = max(x, y)
            if travel < 6 || (travel < 18 && travel < min(x, y) * 1.25) { return }
            if x > y {
                if delta.x > 0, sidebar?.begin(file: start.file) == true {
                    axis = .library
                } else if delta.x < 0, details?.begin(file: start.file) == true {
                    axis = .details
                } else {
                    axis = .scroll
                }
            } else if delta.y > 0 && start.search {
                axis = .pull
                if spring?.state == .active {
                    // Catch an unfinished return where it is on screen. Only
                    // this new finger's travel counts towards opening search.
                    let height = view.layer.presentation()?.affineTransform().ty ?? 0
                    carry = dragScale * atanh(min(0.99, max(0, height / heightLimit)))
                    spring?.stopAnimation(true)
                }
                spring = nil
                // A sibling stays clear of the scroll view's clipping boundary,
                // including long pulls on compact landscape phones.
                if let parent = view.superview, symbol.superview !== parent {
                    parent.insertSubview(symbol, aboveSubview: view)
                }
                symbol.prepare(dark: start.dark)
                tick.prepare()
            } else {
                axis = .scroll
            }
        }

        switch axis {
        case .pull:
            let distance = max(0, delta.y)
            // Keep the same release and reversal thresholds as noteGestures.ts.
            let threshold: CGFloat = 72
            armed = distance >= (armed ? 46 : threshold)
            let progress = min(1, max(0, (distance - 8) / (threshold - 8)))
            // One continuous drag curve. Roughly 52 pt at the threshold,
            // with no change of slope when the haptic fires.
            let height = heightLimit * tanh(max(0, delta.y + carry) / dragScale)
            let reduced = UIAccessibility.isReduceMotionEnabled
            view.transform = reduced ? .identity : CGAffineTransform(translationX: 0, y: height)
            let baseline = view.center.y - size.height / 2 + start.header
            symbol.center = CGPoint(x: view.center.x, y: baseline + (reduced ? 12 : height / 2))
            symbol.track(progress: progress, armed: armed, reduced: reduced)
            if armed && !ticked {
                tick.impactOccurred(intensity: 0.45)
                ticked = true
            }
            if ended && armed { action("view.quickOpen", start.file) }
        case .library:
            sidebar?.move(delta.x)
            if ended {
                sidebar?.finish(velocity: pan.velocity(in: view.window).x)
                axis = nil
            }
        case .details:
            details?.move(delta.x)
            if ended {
                details?.finish(velocity: pan.velocity(in: view.window).x)
                axis = nil
            }
        default: break
        }
    }

    private func reset() {
        defer {
            start = nil
            origin = nil
            axis = nil
            ticked = false
            armed = false
            carry = 0
        }
        if case .library = axis { sidebar?.cancel() }
        if case .details = axis { details?.cancel() }
        guard case .pull = axis, let view = pan.view else { return }
        let baseline = view.center.y - size.height / 2 + (start?.header ?? 0)
        let restore = { [weak view, weak symbol] in
            view?.transform = .identity
            symbol?.center.y = baseline
            symbol?.alpha = 0
        }
        let height = view.transform.ty
        guard !UIAccessibility.isReduceMotionEnabled, height > 0 else { restore(); return }
        // Convert finger speed through the derivative of the drag curve, then
        // normalize it by the remaining travel back to rest. Cap short flicks.
        let speed = pan.state == .ended ? pan.velocity(in: view.window).y : 0
        let fraction = height / heightLimit
        let slope = (heightLimit / dragScale) * (1 - fraction * fraction)
        let velocity = min(14, max(-8, -speed * slope / height))
        let timing = UISpringTimingParameters(dampingRatio: 0.89, initialVelocity: CGVector(dx: 0, dy: velocity))
        let animator = UIViewPropertyAnimator(duration: armed ? 0.24 : 0.32, timingParameters: timing)
        animator.addAnimations(restore)
        spring = animator
        animator.startAnimation()
    }
}
#endif

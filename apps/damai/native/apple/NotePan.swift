#if os(iOS)
import UIKit
import WebKit

/// The editor grants a single physical touch. No document text, touch-move
/// stream or haptic requests cross the bridge while UIKit tracks the pull.
@MainActor
final class NotePan: NSObject, WKScriptMessageHandlerWithReply {
    private weak var browser: Browser?
    private let motion: NoteMotion

    init(_ browser: Browser) {
        self.browser = browser
        motion = NoteMotion(in: browser.web) { [weak browser] command, file in
            guard let browser, browser.host?.presentedViewController == nil,
                  browser.web.window?.windowScene?.activationState == .foregroundActive else { return }
            browser.command(command, target: file)
        }
        super.init()
        browser.web.configuration.userContentController.addScriptMessageHandler(
            self, contentWorld: .page, name: "damaiPan"
        )
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping @MainActor (Any?, String?) -> Void) {
        guard let browser, browser.accepts(message),
              let body = message.body as? [String: Any] else {
            reply(false, nil)
            return
        }
        if let id = body["cancel"] as? Int {
            motion.cancel(id)
            reply(true, nil)
            return
        }
        guard let host = browser.host, host.presentedViewController == nil,
              browser.web.window?.windowScene?.activationState == .foregroundActive,
              let id = body["id"] as? Int, let file = body["file"] as? String,
              !file.isEmpty, file.utf8.count <= 1024,
              let x = body["x"] as? Double, let y = body["y"] as? Double,
              let top = body["top"] as? Double, (0...160).contains(top),
              let atTop = body["atTop"] as? Bool, let dark = body["dark"] as? Bool else {
            reply(false, nil)
            return
        }
        // The app pins WebKit above the keyboard. Its visual viewport and
        // innerHeight can therefore still match while a software keyboard is up.
        let keyboard = host.view.keyboardLayoutGuide.layoutFrame.height > 110
        let edge = x <= 20 || browser.web.bounds.width - x <= 20
        guard !keyboard || edge else { reply(false, nil); return }
        let start = NoteMotion.Start(id: id, file: file, point: CGPoint(x: x, y: y),
                                     search: atTop && !keyboard, header: top, dark: dark)
        reply(motion.allow(start), nil)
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

    private enum Axis { case pull, horizontal(CGFloat), scroll }
    private let action: (String, String) -> Void
    private let pan = UIPanGestureRecognizer()
    private let tick = UISelectionFeedbackGenerator()
    private let symbol = UIImageView(image: UIImage(
        systemName: "magnifyingglass", withConfiguration: UIImage.SymbolConfiguration(pointSize: 19, weight: .medium)
    ))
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
        symbol.isUserInteractionEnabled = false
        symbol.isAccessibilityElement = false
        symbol.alpha = 0
        symbol.sizeToFit()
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
        return true
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        // A long press can acquire the text-selection handles after a
        // valid start. Never track that drag as a pull or drawer swipe.
        !(other is UILongPressGestureRecognizer)
    }

    func allow(_ request: Start) -> Bool {
        guard let origin, start == nil,
              abs(origin.x - request.point.x) < 12, abs(origin.y - request.point.y) < 12 else { return false }
        start = request
        // The first movement can arrive before WebKit delivers touchstart.
        if pan.state == .began || pan.state == .changed { update() }
        return true
    }

    func cancel(_ id: Int) {
        if start?.id == id { reset() }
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
        // Measure against the stationary parent, even when the note moves.
        let delta = pan.translation(in: view.superview)
        let x = abs(delta.x), y = abs(delta.y)
        if axis == nil {
            let travel = max(x, y)
            if travel < 6 || (travel < 18 && travel < min(x, y) * 1.25) { return }
            if x > y {
                axis = .horizontal(delta.x > 0 ? 1 : -1)
            } else if delta.y > 0 && start.search {
                axis = .pull
                if spring?.state == .active { spring?.stopAnimation(true) }
                spring = nil
                // A sibling stays clear of the scroll view's clipping boundary,
                // including long pulls on compact landscape phones.
                if let parent = view.superview, symbol.superview !== parent {
                    parent.insertSubview(symbol, aboveSubview: view)
                }
                symbol.overrideUserInterfaceStyle = start.dark ? .dark : .light
                tick.prepare()
            } else {
                axis = .scroll
            }
        }

        switch axis {
        case .pull:
            let distance = max(0, delta.y)
            armed = distance >= (armed ? 46 : 72)
            if armed && !ticked {
                tick.selectionChanged()
                ticked = true
            }
            let extra = max(0, distance - 72) * 0.43
            let height = min(72, distance) * 0.72 + extra / (1 + extra / 46)
            let reduced = UIAccessibility.isReduceMotionEnabled
            view.transform = reduced ? .identity : CGAffineTransform(translationX: 0, y: height)
            let baseline = view.center.y - size.height / 2 + start.header
            symbol.center = CGPoint(x: view.center.x, y: baseline + (reduced ? 12 : height / 2))
            symbol.tintColor = armed ? .label : .secondaryLabel
            symbol.alpha = min(1, max(0, (distance - 12) / 60))
            if ended && armed { action("view.quickOpen", start.file) }
        case .horizontal(let sign):
            // Direct DOM tracking revokes this fallback. When WebKit instead
            // captures the scroll before a directional move, rescue on release.
            guard ended else { return }
            let distance = delta.x * sign
            let speed = min(1300, max(-1300, pan.velocity(in: view.superview).x * sign))
            let width = min(364, size.width * 0.9)
            if distance >= 22 && (distance + speed * 0.145 > width * 0.34 || distance > width * 0.79) {
                action(sign > 0 ? "view.sidebar" : "view.inspector", start.file)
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
        }
        guard case .pull = axis, let view = pan.view else { return }
        let baseline = view.center.y - size.height / 2 + (start?.header ?? 0)
        let restore = { [weak view, weak symbol] in
            view?.transform = .identity
            symbol?.center.y = baseline
            symbol?.alpha = 0
        }
        if UIAccessibility.isReduceMotionEnabled {
            restore()
        } else {
            let animator = UIViewPropertyAnimator(duration: armed ? 0.2 : 0.28, dampingRatio: 0.91, animations: restore)
            spring = animator
            animator.startAnimation()
        }
    }
}
#endif

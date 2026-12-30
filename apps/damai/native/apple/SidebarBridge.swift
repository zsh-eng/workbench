#if os(iOS)
import UIKit
import WebKit

/// The editor, navigation and bottom bar live on one page. Translate the page
/// as a unit so WebKit doesn't rewrap text or resize its selection mid-drag.
@MainActor
final class SidebarBridge: NSObject, WKScriptMessageHandlerWithReply, UIGestureRecognizerDelegate {
    private weak var browser: Browser?
    private weak var root: UIView?
    private weak var page: UIView?
    private let list = LibraryList(frame: .zero)
    private let shade = UIButton(type: .custom)
    private let edge = UIView()
    private let pan = UIPanGestureRecognizer()
    private var session: String?
    private var version: String?
    private var rows: [LibraryList.Row] = []
    private var file = ""
    private var blocked = true
    private var open = false
    private var width: CGFloat = 0
    private var size = CGSize.zero
    private var drag: CGFloat?
    private var animator: UIViewPropertyAnimator?

    init(_ browser: Browser, in root: UIView, page: UIView) {
        self.browser = browser
        self.root = root
        self.page = page
        super.init()
        root.insertSubview(list, belowSubview: page)
        root.insertSubview(edge, belowSubview: page)
        edge.isUserInteractionEnabled = false
        edge.layer.shadowColor = UIColor.black.cgColor
        edge.layer.shadowRadius = 12
        edge.layer.shadowOffset = CGSize(width: -2, height: 0)
        edge.layer.shadowOpacity = 0
        shade.accessibilityLabel = "Close sidebar"
        shade.addTarget(self, action: #selector(close), for: .touchUpInside)
        root.addSubview(shade)
        list.onAction = { [weak self] in self?.send($0, index: $1) }
        pan.maximumNumberOfTouches = 1
        pan.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
        pan.delegate = self
        pan.addTarget(self, action: #selector(swipe))
        // The entire window, including the list, can dismiss the sidebar.
        root.addGestureRecognizer(pan)
        rest()
        browser.web.configuration.userContentController.addScriptMessageHandler(
            self, contentWorld: .page, name: "damaiSidebar"
        )
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping @MainActor (Any?, String?) -> Void) {
        guard let browser, browser.accepts(message), let body = message.body as? [String: Any],
              let token = body["session"] as? String, UUID(uuidString: token) != nil else {
            reply(false, nil)
            return
        }
        if body["op"] as? String == "detach" {
            if token == session { reset() }
            reply(true, nil)
            return
        }
        guard body["op"] as? String == "sync",
              let nextVersion = body["version"] as? String, UUID(uuidString: nextVersion) != nil,
              let visible = body["open"] as? Bool, let disabled = body["blocked"] as? Bool,
              let name = body["title"] as? String, let current = body["file"] as? String,
              let selected = body["selected"] as? Int, let warning = body["warning"] as? Bool,
              let dark = body["dark"] as? Bool else {
            reply(false, nil)
            return
        }
        if token != session { reset() }
        if nextVersion != version {
            guard let labels = body["rows"] as? [[String: Any]] else {
                reply(false, nil)
                return
            }
            var next = [LibraryList.Row]()
            next.reserveCapacity(labels.count)
            for label in labels {
                guard let title = label["name"] as? String, let depth = label["depth"] as? Int,
                      depth >= 0 else {
                    reply(false, nil)
                    return
                }
                next.append(.init(name: title, depth: depth, expanded: label["expanded"] as? Bool))
            }
            rows = next
            version = nextVersion
        }
        session = token
        blocked = disabled
        let changed = file != current
        file = current
        list.overrideUserInterfaceStyle = dark ? .dark : .light
        root?.backgroundColor = dark ? UIColor(white: 0.092, alpha: 1) : UIColor(white: 0.973, alpha: 1)
        list.display(title: name, rows: rows, selected: rows.indices.contains(selected) ? selected : nil, warning: warning)
        if visible, let target = body["reveal"] as? Int { list.reveal(target) }
        if blocked || changed || visible != open {
            if drag != nil { drag = nil }
            if (visible && !blocked) != open || animator == nil {
                settle(visible && !blocked, velocity: 0)
            }
        }
        reply(true, nil)
    }

    func reset() {
        session = nil
        version = nil
        blocked = true
        rows.removeAll()
        list.clear()
        file = ""
        drag = nil
        open = false
        interrupt()
        paint(0)
        rest()
    }

    func layout() {
        guard let root else { return }
        let next = SidebarTravel.width(in: root.bounds, leading: root.safeAreaInsets.left)
        guard size != root.bounds.size || width != next else { return }
        interrupt()
        size = root.bounds.size
        width = next
        drag = nil
        list.bounds = CGRect(x: 0, y: 0, width: width, height: size.height)
        list.center = CGPoint(x: width / 2, y: size.height / 2)
        for layer in [shade, edge] {
            layer.bounds = root.bounds
            layer.center = CGPoint(x: size.width / 2, y: size.height / 2)
        }
        edge.layer.shadowPath = UIBezierPath(roundedRect: root.bounds, cornerRadius: 30).cgPath
        paint(open ? width : 0)
        rest()
    }

    private func send(_ action: String, index: Int? = nil) {
        guard let browser, let session, let version, !blocked, BundledSite.isMainPage(browser.web.url) else { return }
        if action == "close", open { settle(false, velocity: 0) }
        var detail: [String: Any] = ["session": session, "version": version, "file": file, "op": action]
        if let index { detail["index"] = index }
        browser.web.callAsyncJavaScript(
            "return !window.dispatchEvent(new CustomEvent('damai:sidebar', {detail, cancelable:true}));",
            arguments: ["detail": detail], in: nil, in: .page
        ) { [weak self] result in
            guard action == "open", let self, self.session == session, self.open else { return }
            if case .success(let value) = result, value as? Bool == true { return }
            self.settle(false, velocity: 0)
        }
    }

    @objc private func close() { send("close") }

    private func reveal() {
        list.isHidden = false
        page?.clipsToBounds = true
        shade.isHidden = false
    }

    private func rest() {
        list.isHidden = !open
        list.accessibilityElementsHidden = !open
        page?.clipsToBounds = open
        page?.accessibilityElementsHidden = open
        shade.isHidden = !open
    }

    private func paint(_ x: CGFloat) {
        let progress = min(1, x / max(1, width))
        let shift = CGAffineTransform(translationX: x, y: 0)
        page?.transform = shift
        page?.layer.cornerRadius = 30 * min(1, progress * 3)
        edge.transform = shift
        edge.layer.shadowOpacity = Float(progress) * 0.13
        shade.transform = shift
        shade.backgroundColor = UIColor.black.withAlphaComponent(progress * 0.09)
        let behind = UIAccessibility.isReduceMotionEnabled ? 0 : -0.18 * width * (1 - progress)
        list.transform = CGAffineTransform(translationX: behind, y: 0)
    }

    private func interrupt() {
        guard let animator else { return }
        let x = page?.layer.presentation()?.affineTransform().tx ?? page?.transform.tx ?? 0
        self.animator = nil
        animator.stopAnimation(true)
        paint(x)
    }

    private func settle(_ to: Bool, velocity: CGFloat) {
        interrupt()
        let changed = open != to
        open = to
        if to && changed { browser?.web.endEditing(true) }
        let x: CGFloat = to ? width : 0
        let distance = x - (page?.transform.tx ?? 0)
        guard abs(distance) > 0.5, !UIAccessibility.isReduceMotionEnabled else {
            paint(x)
            rest()
            if changed { UIAccessibility.post(notification: .layoutChanged, argument: nil) }
            return
        }
        reveal()
        let start = CGVector(dx: min(9, max(-4, velocity / distance)), dy: 0)
        let spring = UISpringTimingParameters(dampingRatio: 0.93, initialVelocity: start)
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

    // NoteMotion has the editor's explicit single-touch grant. Only it can
    // start a reveal over text, respecting selections and scrollable tables.
    func begin(file: String) -> Bool {
        guard !blocked, file == self.file, !open, session != nil, width > 0 else { return false }
        start()
        return true
    }

    private func start() {
        interrupt()
        reveal()
        drag = page?.transform.tx ?? 0
    }

    func move(_ delta: CGFloat) {
        guard let drag else { return }
        paint(SidebarTravel.offset(start: drag, delta: delta, width: width))
    }

    func finish(velocity: CGFloat) {
        guard drag != nil else { return }
        drag = nil
        let target = SidebarTravel.settle(open: open, offset: page?.transform.tx ?? 0, velocity: velocity, width: width)
        let changed = target != open
        settle(target, velocity: velocity)
        if changed { send(target ? "open" : "close") }
    }

    func cancel() {
        guard drag != nil else { return }
        drag = nil
        settle(open, velocity: 0)
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        (open || animator != nil) && drag == nil && !blocked && !UIAccessibility.isVoiceOverRunning && browser?.host?.presentedViewController == nil
    }

    func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        let velocity = pan.velocity(in: root)
        return (open || animator != nil) && abs(velocity.x) > abs(velocity.y) * 1.12
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        other is UIPanGestureRecognizer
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

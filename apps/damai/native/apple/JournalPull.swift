#if os(iOS)
import UIKit

// Use the table's own rubber band at the start of history. A drag on the
// title can reach Search from anywhere, without paging back to the first day.
@MainActor
final class JournalPull: NSObject, UIGestureRecognizerDelegate {
    private let badge = JournalChrome.glass()
    private let glyph = UIImageView(image: JournalChrome.symbol("magnifyingglass", size: 16, weight: .medium))
    private let feedback = UIImpactFeedbackGenerator(style: .soft)
    private let pan = UIPanGestureRecognizer()
    private weak var header: UIView?
    private weak var table: UITableView?
    private var activate: (() -> Void)?
    private var enabled: (() -> Bool)?
    private var armed = false
    private var touched = false
    private var usingTitle = false
    private var visible = false
    private var origin: CGPoint = .zero

    func install(in host: UIView, header: UIView, table: UITableView, enabled: @escaping () -> Bool,
                 activate: @escaping () -> Void) {
        self.header = header
        self.table = table
        self.enabled = enabled
        self.activate = activate
        badge.isUserInteractionEnabled = false
        badge.isAccessibilityElement = false
        badge.isHidden = true
        badge.bounds = CGRect(x: 0, y: 0, width: 34, height: 34)
        badge.alpha = 0
        glyph.tintColor = .label
        glyph.contentMode = .center
        glyph.frame = badge.bounds
        badge.contentView.addSubview(glyph)
        host.insertSubview(badge, belowSubview: header)
        pan.maximumNumberOfTouches = 1
        pan.delegate = self
        pan.addTarget(self, action: #selector(move(_:)))
        host.addGestureRecognizer(pan)
        table.panGestureRecognizer.require(toFail: pan)
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        guard let header, enabled?() == true else { return false }
        origin = touch.location(in: header)
        return origin.y <= header.bounds.maxY + 5 && origin.x >= 60 && origin.x <= header.bounds.maxX - 60
    }
    func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        let velocity = pan.velocity(in: header)
        return velocity.y > abs(velocity.x) * 1.15 && enabled?() == true
    }

    @objc private func move(_ gesture: UIPanGestureRecognizer) {
        switch gesture.state {
        case .began, .changed:
            usingTitle = true
            let d = max(0, gesture.location(in: header).y - origin.y)
            let travel = min(d, 68) * 0.74 + 37 * (1 - exp(-max(0, d - 68) / 58))
            if JournalChrome.moving { table?.transform = CGAffineTransform(translationX: 0, y: travel) }
            draw(travel: travel, progress: d / 68)
        case .ended: finish(commit: true)
        case .cancelled, .failed: finish(commit: false)
        default: break
        }
    }

    func stretch(_ distance: CGFloat) {
        guard !usingTitle, enabled?() == true, distance > 0 || visible else { return }
        draw(travel: min(92, max(0, distance)), progress: max(0, distance) / 47)
    }
    func release(cancelled: Bool) {
        if visible && !usingTitle { finish(commit: !cancelled) }
    }
    func cancel() { if visible || usingTitle { finish(commit: false) } }

    private func draw(travel: CGFloat, progress: CGFloat) {
        guard let header else { return }
        if !visible {
            feedback.prepare()
            badge.isHidden = false
            visible = true
        }
        let next = progress >= (armed ? 0.76 : 1)
        if next && !touched {
            touched = true
            feedback.impactOccurred(intensity: 0.45)
        }
        if armed != next {
            armed = next
            glyph.tintColor = next ? JournalChrome.action : .label
        }
        let amount = min(1, max(0, (progress - 0.12) / 0.88))
        badge.center = CGPoint(x: header.center.x, y: header.frame.maxY + (JournalChrome.moving ? travel - 23 : 27))
        badge.alpha = min(1, amount * 1.3)
        let scale: CGFloat = JournalChrome.moving ? (0.72 + amount * 0.28) : 1
        badge.transform = CGAffineTransform(scaleX: scale, y: scale)
    }

    private func finish(commit: Bool) {
        let search = commit && armed && enabled?() == true
        let moved = usingTitle
        usingTitle = false
        visible = false
        armed = false
        touched = false
        glyph.tintColor = .label
        JournalChrome.animate({
            if moved { self.table?.transform = .identity }
            self.badge.alpha = 0
            self.badge.transform = CGAffineTransform(translationX: 0, y: -18).scaledBy(x: 0.8, y: 0.8)
        }, duration: search ? 0.18 : 0.3, bounce: 0.91) { [weak self] _ in
            guard let self, !visible else { return }
            badge.isHidden = true
        }
        if search { activate?() }
    }
}
#endif

import Foundation

// Do not let a little horizontal drift at touch-down steal scrolling.
// Both actions resolve against the same cone, before the table starts
// dragging. Once the user commits, they can move freely off the target.
enum JournalDrag {
    static func isHorizontal(_ delta: CGPoint) -> Bool {
        abs(delta.x) > 2 * abs(delta.y)
    }
}

// Outgoing messages move left. Keep the finger and the paper together
// until the reply threshold, then absorb excess travel without a hard stop.
struct JournalReplyMotion {
    static let threshold: CGFloat = 60
    static func direction(dx: CGFloat, dy: CGFloat) -> Bool? {
        if max(abs(dx), abs(dy)) < 6 { return nil }
        return dx < 0 && JournalDrag.isHorizontal(CGPoint(x: dx, y: dy))
    }

    let distance: CGFloat
    var progress: CGFloat { min(1, max(0, distance / Self.threshold)) }
    var armed: Bool { distance >= Self.threshold }
    var offset: CGFloat {
        if !armed { return max(0, distance) }
        let extra = (distance - Self.threshold) * 0.4
        return Self.threshold + 100 * extra / (100 + extra)
    }
}

#if os(iOS)
import UIKit

// Resolve the direction before a table pan takes possession. A rejected
// touch is left to UIKit for scrolling, text links, media or a long press.
private final class ReplyRecognizer: UIGestureRecognizer {
    private var start = CGPoint.zero
    private(set) var motion = JournalReplyMotion(distance: 0)
    private(set) var originY: CGFloat = 0

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        guard state == .possible, numberOfTouches == 1, let touch = touches.first else {
            state = state == .possible ? .failed : .cancelled
            return
        }
        start = touch.location(in: nil)
        originY = touch.location(in: view).y
    }

    private func track(_ touch: UITouch, end: Bool) {
        let point = touch.location(in: nil)
        let dx = point.x - start.x
        motion = JournalReplyMotion(distance: -dx)
        if state == .possible {
            if end { state = .failed; return }
            guard let horizontal = JournalReplyMotion.direction(dx: dx, dy: point.y - start.y) else { return }
            state = horizontal ? .began : .failed
        } else if state == .began || state == .changed {
            state = end ? .ended : .changed
        }
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        if let touch = touches.first { track(touch, end: false) }
    }
    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        if let touch = touches.first { track(touch, end: true) }
    }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
        state = state == .possible ? .failed : .cancelled
    }
    override func reset() {
        super.reset()
        motion = JournalReplyMotion(distance: 0)
    }
}

private final class ReplyMark: UIView {
    private let progress = CAShapeLayer()
    private let glyph = UIImageView(image: JournalChrome.symbol("arrowshape.turn.up.left.fill", size: 14, weight: .medium))

    init() {
        super.init(frame: CGRect(x: 0, y: 0, width: 33, height: 33))
        isUserInteractionEnabled = false
        accessibilityElementsHidden = true
        backgroundColor = UIColor(white: 0.08, alpha: 0.46)
        layer.cornerRadius = 16.5
        progress.fillColor = nil
        progress.strokeColor = UIColor.white.cgColor
        progress.lineWidth = 1.5
        progress.lineCap = .round
        progress.path = UIBezierPath(arcCenter: CGPoint(x: 16.5, y: 16.5), radius: 15,
                                     startAngle: -.pi / 2, endAngle: .pi * 1.5, clockwise: true).cgPath
        layer.addSublayer(progress)
        glyph.tintColor = .white
        glyph.center = CGPoint(x: 16, y: 16)
        addSubview(glyph)
    }
    required init?(coder: NSCoder) { fatalError() }

    func update(_ motion: JournalReplyMotion, right: CGFloat, centerY: CGFloat) {
        let amount = motion.progress
        let scale = JournalChrome.moving ? 0.58 + 0.42 * amount : 1
        center = CGPoint(x: right + 30 - min(60, motion.offset) * 0.85, y: centerY)
        alpha = min(1, amount * 1.4)
        transform = CGAffineTransform(scaleX: scale, y: scale)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        progress.strokeEnd = amount
        CATransaction.commit()
    }
}

@MainActor
final class JournalSwipe: NSObject, UIGestureRecognizerDelegate {
    private let gesture = ReplyRecognizer()
    private weak var host: JournalView?
    private var event: JournalRecord?
    private var mark: ReplyMark?
    private var impact: UIImpactFeedbackGenerator?
    private var dragging = false

    init(_ bubble: UIView) {
        super.init()
        gesture.delegate = self
        gesture.addTarget(self, action: #selector(handle))
        bubble.addGestureRecognizer(gesture)
    }

    func bind(_ record: JournalRecord, to host: JournalView) {
        if event?.id != record.id || self.host !== host { clear() }
        self.host = host
        event = record
    }

    func clear() {
        event = nil
        host = nil
        if dragging {
            gesture.isEnabled = false
            gesture.isEnabled = true
        }
        gesture.view?.layer.removeAnimation(forKey: "transform")
        gesture.view?.transform = .identity
        mark?.removeFromSuperview()
        mark = nil
        impact = nil
        dragging = false
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        guard host?.canReply == true else { return false }
        var node = touch.view
        while let view = node, view !== gesture.view {
            if view is UITextView || view.accessibilityIdentifier == "journal.seek" { return false }
            node = view.superview
        }
        return true
    }

    @objc private func handle() {
        guard let bubble = gesture.view, let container = bubble.superview else { return }
        switch gesture.state {
        case .began, .changed:
            if !dragging {
                dragging = true
                impact = UIImpactFeedbackGenerator(style: .light)
                impact?.prepare()
                let view = ReplyMark()
                container.insertSubview(view, belowSubview: bubble)
                mark = view
            }
            let motion = gesture.motion
            let edge = bubble.center.x + bubble.bounds.width / 2
            let dy = bubble.bounds.height > 136 ? gesture.originY - bubble.bounds.midY : 0
            mark?.update(motion, right: edge, centerY: bubble.center.y + dy)
            bubble.transform = CGAffineTransform(translationX: -motion.offset, y: 0)
            if motion.armed {
                impact?.impactOccurred(intensity: 0.7)
                impact = nil
            }
        case .ended, .cancelled, .failed:
            let commit = gesture.state == .ended && dragging && gesture.motion.armed
            dragging = false
            impact = nil
            let symbol = mark
            mark = nil
            JournalChrome.animate({
                bubble.transform = .identity
                symbol?.alpha = 0
            }, duration: 0.30, bounce: 0.82) { _ in symbol?.removeFromSuperview() }
            if commit, let event { host?.reply(to: event) }
        default: break
        }
    }
}

@MainActor
final class JournalQuoteButton: UIControl {
    private let rule = UIView()
    private let title = UILabel()
    private let detail = UILabel()
    private let composer: Bool
    private weak var host: JournalView?
    private var reference: JournalReply?
    private var lookup: Task<Void, Never>?
    private var resolved = false

    static func height(_ traits: UITraitCollection) -> CGFloat {
        max(44, ceil(headline(traits).lineHeight) + ceil(body(traits).lineHeight) + 11)
    }

    private static func headline(_ traits: UITraitCollection) -> UIFont {
        UIFontMetrics(forTextStyle: .caption1).scaledFont(for: .systemFont(ofSize: 13, weight: .semibold),
                                                          maximumPointSize: 19, compatibleWith: traits)
    }
    private static func body(_ traits: UITraitCollection) -> UIFont {
        UIFontMetrics(forTextStyle: .footnote).scaledFont(for: .systemFont(ofSize: 14),
                                                          maximumPointSize: 20, compatibleWith: traits)
    }

    init(composer: Bool) {
        self.composer = composer
        super.init(frame: .zero)
        isHidden = true
        isAccessibilityElement = true
        accessibilityIdentifier = composer ? "journal.reply" : "journal.quote"
        accessibilityTraits = .button
        accessibilityHint = "Jump to original message"
        for part in [rule, title, detail] {
            part.isUserInteractionEnabled = false
            addSubview(part)
        }
        let tint = composer ? JournalChrome.action : JournalChrome.time
        rule.backgroundColor = tint
        rule.layer.cornerRadius = 1.5
        title.textColor = tint
        detail.textColor = composer ? .label : JournalChrome.ink
        layer.cornerRadius = composer ? 0 : 7
        layer.cornerCurve = .continuous
        if !composer { backgroundColor = tint.withAlphaComponent(0.09) }
        addAction(UIAction { [weak self] _ in
            guard let self, let reference else { return }
            host?.followQuote(reference)
        }, for: .touchUpInside)
    }
    required init?(coder: NSCoder) { fatalError() }

    override var isHighlighted: Bool {
        didSet { alpha = isHighlighted ? 0.6 : 1 }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        title.font = Self.headline(traitCollection)
        detail.font = Self.body(traitCollection)
        let base = ceil(title.font.lineHeight), line = ceil(detail.font.lineHeight)
        let top = max(0, floor((bounds.height - base - line - 1) / 2))
        let padding: CGFloat = composer ? 0 : 7
        let width = max(0, bounds.width - 10 - padding)
        rule.frame = CGRect(x: 0, y: composer ? top : 1, width: 3, height: composer ? base + line + 1 : bounds.height - 2)
        title.frame = CGRect(x: 10, y: top, width: width, height: base)
        detail.frame = CGRect(x: 10, y: top + base + 1, width: width, height: line)
    }

    func display(_ reply: JournalReply?, host: JournalView?) {
        if reference == reply, self.host === host { retry(); return }
        lookup?.cancel()
        lookup = nil
        resolved = false
        reference = reply
        self.host = host
        isHidden = reply == nil
        accessibilityElementsHidden = reply == nil
        isAccessibilityElement = reply != nil
        if let reply, let record = host?.visibleQuote(reply) {
            present(record)
        } else {
            title.text = composer ? "Reply" : "Earlier message"
            detail.text = nil
            accessibilityLabel = title.text
            retry()
        }
    }

    func retry() {
        guard !resolved, lookup == nil, let reference, let store = host?.store else { return }
        lookup = Task { [weak self] in
            let record = try? await store.quoted(reference)
            guard !Task.isCancelled, let self, self.reference == reference else { return }
            lookup = nil
            if let record { present(record) }
            else {
                detail.text = "Unavailable on this device"
                accessibilityLabel = "Earlier message unavailable on this device"
            }
        }
    }

    private func present(_ record: JournalRecord) {
        resolved = true
        let date = JournalChrome.dateText(record) + " · " + JournalChrome.clock(record)
        let text = record.body.excerpt.prefix(160).split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        title.text = date
        detail.text = text
        accessibilityLabel = (composer ? "Reply to " : "Quoted message, ") + date + ", " + text
    }
}
#endif

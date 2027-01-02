import Foundation
import CoreGraphics

// Keep the first action below the lifted message, at the original touch.
// If the keyboard constrains the lift, reveal whole rows under the held
// finger. Once it lets go, the menu can use the space above the touch.
struct JournalMenuPlacement {
    static let padding: CGFloat = 6
    static let gap: CGFloat = 5
    let held: CGRect
    let resting: CGRect

    init(safe: CGRect, bubble: CGRect, size: CGSize, row: CGFloat, press: CGPoint?) {
        let inset = Self.padding
        let minY = safe.minY + bubble.height + Self.gap
        let top = max(minY, press.map { $0.y - inset - row / 2 } ?? (bubble.maxY + Self.gap - 16))
        var x = bubble.maxX - size.width
        if let press {
            if press.x < x + inset { x = bubble.minX }
            x = max(press.x + inset - size.width, min(x, press.x - inset))
        }
        x = min(safe.maxX - size.width, max(safe.minX, x))
        resting = CGRect(origin: CGPoint(x: x, y: min(top, safe.maxY - size.height)), size: size)
        guard let press, press.y > resting.minY + row, size.height > row + 2 * inset else {
            held = resting
            return
        }
        let y = min(top, safe.maxY - row - 2 * inset)
        let count = max(1, floor((safe.maxY - y - 2 * inset) / row))
        held = CGRect(x: x, y: y, width: size.width, height: min(size.height, count * row + 2 * inset))
    }
}

#if os(iOS)
import UIKit

struct JournalMessageAction {
    let title: String
    let image: UIImage?
    let run: () -> Void
}

// A conversation has a reading order. UIKit's context menu can switch the
// position of preview and actions at the bottom of the screen. Keep the
// message first, and move it together with its actions above the keyboard.
@MainActor
final class JournalMessageMenu: UIView {
    private weak var source: UIView?
    private weak var host: UIView?
    private let actions: [JournalMessageAction]
    private let background = UIVisualEffectView()
    private let panel = JournalChrome.glass()
    private let scroll = UIScrollView()
    private let lifted = UIView()
    private var buttons = [UIButton]()
    private var origin = CGRect.zero
    private var finger: CGPoint?
    private var resting = CGRect.zero
    private var selected: Int?
    private var closing = false
    private var expansion: UIViewPropertyAnimator?

    init(source: UIView, host: UIView, actions: [JournalMessageAction]) {
        self.source = source
        self.host = host
        self.actions = actions
        super.init(frame: .zero)
        accessibilityViewIsModal = true
        accessibilityIdentifier = "journal.messageMenu"
        background.isUserInteractionEnabled = false
        addSubview(background)
        let outside = UIButton(type: .custom)
        outside.accessibilityLabel = "Dismiss menu"
        outside.accessibilityIdentifier = "journal.dismissMenu"
        outside.addAction(UIAction { [weak self] _ in self?.close() }, for: .touchUpInside)
        outside.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        addSubview(outside)
        lifted.isUserInteractionEnabled = false
        lifted.accessibilityElementsHidden = true
        lifted.clipsToBounds = true
        addSubview(lifted)
        addSubview(panel)
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.alwaysBounceVertical = false
        panel.contentView.addSubview(scroll)
        accessibilityElements = [panel, outside]
    }
    required init?(coder: NSCoder) { fatalError() }

    func open(in window: UIWindow, press: CGPoint?, scale: CGFloat) -> Bool {
        guard let source, let host, host.window === window,
              !window.subviews.contains(where: { $0 is JournalMessageMenu }) else { return false }
        let rect = source.convert(source.bounds, to: window)
        guard rect.intersects(window.bounds), rect.height >= 1, rect.width >= 1 else { return false }
        frame = window.bounds
        background.frame = bounds
        var safe = bounds.inset(by: window.safeAreaInsets).insetBy(dx: 12, dy: 10)
        let keyboard = host.convert(host.keyboardLayoutGuide.layoutFrame, to: window)
        if keyboard.width > safe.width * 0.7, keyboard.minY > safe.minY + 100 {
            safe.size.height = min(safe.height, keyboard.minY - safe.minY - 12)
        }
        guard safe.height > 95 else { return false }
        let font = UIFontMetrics(forTextStyle: .body).scaledFont(for: .systemFont(ofSize: 16.5),
            maximumPointSize: 25, compatibleWith: source.traitCollection)
        let row = max(46, ceil(font.lineHeight) + 20)
        let padding = JournalMenuPlacement.padding
        let content = row * CGFloat(actions.count) + 2 * padding
        let gap = JournalMenuPlacement.gap
        let longest = actions.map { ($0.title as NSString).size(withAttributes: [.font: font]).width }.max() ?? 0
        let width = min(safe.width, max(204, ceil(longest) + 78))
        let height = min(content, max(row, safe.height - min(safe.height * 0.42, max(rect.height, 70)) - gap))
        let limit = max(28, safe.height - height - gap)
        // Use a bounded snapshot, even for a many-screen message. Keep the
        // lines around the press visible instead of rasterizing the entire note.
        let visible = rect.intersection(safe)
        guard !visible.isNull else { return false }
        let center = press?.y ?? visible.midY
        let offset = min(max(0, rect.height - limit), max(0, center - rect.minY - limit / 2))
        let slice = CGRect(x: 0, y: offset, width: rect.width + 7, height: min(rect.height - offset, limit))
        guard let parent = source.superview,
              let copy = parent.resizableSnapshotView(from: source.convert(slice, to: parent),
                                                      afterScreenUpdates: scale < 1, withCapInsets: .zero)
        else { return false }
        origin = source.convert(slice, to: window)
        lifted.frame = origin
        copy.frame = lifted.bounds
        copy.transform = CGAffineTransform(scaleX: scale, y: scale)
        lifted.addSubview(copy)
        if slice.height < rect.height {
            lifted.layer.cornerRadius = 14
            lifted.layer.cornerCurve = .continuous
        }
        // The snapshot includes a 7pt allowance for the tail. Match
        // the two straight right edges and let the tail sit outside.
        let right = min(safe.maxX, max(safe.minX + max(width, rect.width), rect.maxX))
        let bubble = CGRect(x: right - rect.width, y: origin.minY, width: rect.width, height: origin.height)
        let placement = JournalMenuPlacement(safe: safe, bubble: bubble,
                                             size: CGSize(width: width, height: height), row: row, press: press)
        let target = CGRect(x: bubble.minX, y: placement.held.minY - gap - origin.height,
                            width: origin.width, height: origin.height)
        resting = placement.resting
        panel.frame = placement.held
        scroll.frame = panel.bounds
        scroll.contentSize = CGSize(width: width, height: content)
        for (i, action) in actions.enumerated() {
            let button = UIButton(type: .custom)
            button.frame = CGRect(x: padding, y: padding + row * CGFloat(i), width: width - 2 * padding, height: row)
            button.layer.cornerRadius = 14
            button.layer.cornerCurve = .continuous
            button.accessibilityIdentifier = "journal.messageAction.\(i)"
            button.accessibilityLabel = action.title
            let label = UILabel(frame: CGRect(x: 43, y: 0, width: width - 68, height: row))
            label.font = font
            label.text = action.title
            label.adjustsFontSizeToFitWidth = true
            label.minimumScaleFactor = 0.8
            button.addSubview(label)
            let icon = UIImageView(image: action.image)
            icon.contentMode = .center
            icon.tintColor = .label
            icon.preferredSymbolConfiguration = .init(pointSize: 16, weight: .regular)
            icon.frame = CGRect(x: 9, y: 0, width: 24, height: row)
            button.addSubview(icon)
            button.addAction(UIAction { [weak self] _ in self?.choose(i) }, for: .touchUpInside)
            button.addAction(UIAction { [weak self] _ in self?.highlight(i) }, for: [.touchDown, .touchDragEnter])
            button.addAction(UIAction { [weak self] _ in self?.highlight(nil) }, for: [.touchCancel, .touchDragExit])
            buttons.append(button)
            scroll.addSubview(button)
        }

        window.addSubview(self)
        // Never reparent the live view. It may be a player or an image
        // loading on a recycled cell. The original takes over on dismissal.
        source.layer.opacity = 0
        panel.alpha = 0
        if JournalChrome.moving {
            panel.transform = CGAffineTransform(translationX: 12, y: -16).scaledBy(x: 0.90, y: 0.86)
        }
        if !UIAccessibility.isVoiceOverRunning {
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
        }
        NotificationCenter.default.addObserver(self, selector: #selector(cancel),
            name: UIApplication.willResignActiveNotification, object: nil)
        // Finish the effect transition completely. Parking a property animator
        // partway through a blur leaves UIKit waiting for an idle window.
        JournalChrome.animate({
            self.background.effect = UIBlurEffect(style: .systemUltraThinMaterial)
            self.background.backgroundColor = UIColor.black.withAlphaComponent(0.095)
            self.panel.alpha = 1
            self.panel.transform = .identity
            copy.transform = .identity
            self.lifted.frame = target
        }, duration: 0.32, bounce: 0.87)
        UIAccessibility.post(notification: .screenChanged, argument: buttons.first)
        return true
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        if let window, window.bounds.size != bounds.size || source?.window !== window { cancel() }
    }

    func startTracking(_ point: CGPoint) { finger = point }
    func track(_ point: CGPoint) {
        guard let finger, let window, !closing else { return }
        // Don't select whatever happens to animate under a stationary finger.
        guard hypot(point.x - finger.x, point.y - finger.y) > 12 else { highlight(nil); return }
        let local = scroll.convert(point, from: window)
        let next = scroll.bounds.contains(local) ? buttons.firstIndex { $0.frame.contains(local) } : nil
        if next != nil && selected != next { UISelectionFeedbackGenerator().selectionChanged() }
        highlight(next)
    }
    private func highlight(_ index: Int?) {
        if let selected { buttons[selected].backgroundColor = .clear }
        selected = index
        if let index { buttons[index].backgroundColor = .tertiaryLabel.withAlphaComponent(0.12) }
    }
    func release() {
        finger = nil
        if let selected { choose(selected); return }
        guard !closing, panel.frame != resting else { return }
        let expand = {
            self.lifted.frame.origin.y = self.resting.minY - JournalMenuPlacement.gap - self.lifted.bounds.height
            self.panel.frame = self.resting
            self.scroll.frame = self.panel.bounds
        }
        guard JournalChrome.moving else { expand(); return }
        let motion = UIViewPropertyAnimator(duration: 0.23, dampingRatio: 0.94, animations: expand)
        motion.isUserInteractionEnabled = true
        motion.addCompletion { [weak self] _ in self?.expansion = nil }
        expansion = motion
        motion.startAnimation()
    }

    // A second finger can catch the menu while it unfolds above the
    // keyboard. Freeze at the visible rows before UIKit picks a button.
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        if event?.type == .touches, let expansion, expansion.isRunning {
            expansion.stopAnimation(false)
            expansion.finishAnimation(at: .current)
        }
        return super.hitTest(point, with: event)
    }

    func key(_ key: String) {
        guard !closing else { return }
        switch key {
        case UIKeyCommand.inputEscape: close()
        case "\r": if let selected { choose(selected) }
        default:
            let down = key == UIKeyCommand.inputDownArrow
            let i = ((selected ?? (down ? -1 : 0)) + buttons.count + (down ? 1 : -1)) % buttons.count
            highlight(i)
            scroll.scrollRectToVisible(buttons[i].frame, animated: JournalChrome.moving)
            UIAccessibility.post(notification: .layoutChanged, argument: buttons[i])
        }
    }

    private func choose(_ index: Int) { dismiss(actions[index].run) }
    func close() { dismiss(nil) }
    override func accessibilityPerformEscape() -> Bool { close(); return true }

    private func dismiss(_ completion: (() -> Void)?) {
        guard !closing else { return }
        closing = true
        // Outside dismissal has no pending action. Immediately return
        // subsequent touches to the conversation during the visual fade.
        if completion == nil { isUserInteractionEnabled = false }
        JournalChrome.animate({
            self.background.effect = nil
            self.panel.alpha = 0
            self.background.backgroundColor = .clear
            if let source = self.source, let window = self.window, source.window === window {
                self.lifted.frame = self.origin
            } else { self.lifted.alpha = 0 }
        }, duration: 0.23, bounce: 1) { [weak self] _ in
            guard let self, self.superview != nil else { return }
            self.cancel()
            completion?()
        }
    }

    // The lifted snapshot targets a fixed point in the window. Restore
    // the real bubble before an interrupting drag can move it away.
    static func finishOutsideDismissal(in window: UIWindow?) {
        guard let window else { return }
        for case let menu as JournalMessageMenu in window.subviews
            where menu.closing && !menu.isUserInteractionEnabled {
            menu.cancel()
        }
    }

    @objc func cancel() {
        closing = true
        NotificationCenter.default.removeObserver(self)
        source?.layer.opacity = 1
        UIAccessibility.post(notification: .layoutChanged, argument: source)
        source = nil
        removeFromSuperview()
    }
}
#endif

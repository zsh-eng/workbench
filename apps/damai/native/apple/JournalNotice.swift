#if os(iOS)
import UIKit

// A recovery action belongs to the chat. It must be reachable with the
// keyboard up, without taking focus or covering the newest message.
@MainActor
final class JournalNotice {
    let button = JournalChrome.button(nil, "", "journal.notice")
    private var persistent = false
    private var expiry: Task<Void, Never>?
    private var action: (() -> Void)?

    init() {
        button.isHidden = true
        button.configuration?.imagePadding = 7
        button.configuration?.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { input in
            var output = input
            output.font = .systemFont(ofSize: 14, weight: .medium)
            return output
        }
        button.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            let run = action
            // Keep a failed Retry in place until the write succeeds.
            if !persistent { dismiss() }
            run?()
        }, for: .touchUpInside)
    }

    func show(_ title: String, image: String, persistent: Bool = false, duration: Double = 7, action: @escaping () -> Void) {
        expiry?.cancel()
        self.persistent = persistent
        self.action = action
        button.configuration?.image = JournalChrome.symbol(image, size: 14, weight: .medium)
        button.configuration?.title = title
        button.accessibilityLabel = title
        button.accessibilityHint = nil
        let animate = button.isHidden && JournalChrome.moving
        button.isHidden = false
        button.superview?.setNeedsLayout()
        if animate {
            button.alpha = 0
            JournalChrome.animate({ self.button.alpha = 1 }, duration: 0.18)
        }
        UIAccessibility.post(notification: .announcement, argument: title)
        guard !persistent, !UIAccessibility.isVoiceOverRunning else { return }
        expiry = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(duration)) }
            catch { return }
            self?.dismiss()
        }
    }

    func dismiss() {
        expiry?.cancel()
        expiry = nil
        button.isHidden = true
        button.superview?.setNeedsLayout()
        action = nil
    }

    var clearance: CGFloat { button.isHidden ? 0 : 52 }

    func layout(in bounds: CGRect, above footer: CGRect) {
        guard !button.isHidden else { return }
        let width = min(bounds.width - 126, button.intrinsicContentSize.width + 32)
        button.frame = CGRect(x: floor(bounds.midX - width/2), y: footer.minY - clearance, width: width, height: 44)
    }
}
#endif

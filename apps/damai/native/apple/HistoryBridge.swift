#if os(iOS)
import UIKit
import WebKit

/// A local, read-only presentation. The web worker owns the mapping from
/// an index to an immutable Loro frontier. Only labels and magnitudes cross.
@MainActor
final class HistoryBridge: NSObject, WKScriptMessageHandlerWithReply {
    private weak var browser: Browser?
    private var session: String?
    private var rail: HistoryDial?
    private var close: UIButton?
    private var pending: Int?
    private var sending = false

    init(_ browser: Browser) {
        self.browser = browser
        super.init()
        browser.web.configuration.userContentController.addScriptMessageHandler(
            self, contentWorld: .page, name: "damaiHistory"
        )
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping @MainActor (Any?, String?) -> Void) {
        guard let browser, browser.accepts(message), let body = message.body as? [String: Any],
              let token = body["session"] as? String, UUID(uuidString: token) != nil else {
            reply(false, nil)
            return
        }
        switch body["op"] as? String {
        case "show":
            guard let host = browser.host, let items = body["stops"] as? [[String: Any]],
                  !items.isEmpty, let index = body["index"] as? Int, items.indices.contains(index) else {
                reply(false, nil)
                return
            }
            let stops = items.compactMap { item -> HistoryDial.Stop? in
                guard let title = item["title"] as? String, let caption = item["caption"] as? String,
                      let size = item["magnitude"] as? Double, size.isFinite, size >= 0 else { return nil }
                return HistoryDial.Stop(title: title, caption: caption, magnitude: size)
            }
            guard stops.count == items.count else { reply(false, nil); return }
            clear(animated: false)
            session = token
            let dial = HistoryDial { [weak self] value in self?.changed(value) }
            let dark = body["dark"] as? Bool == true
            dial.overrideUserInterfaceStyle = dark ? .dark : .light
            dial.paperColor = browser.web.themeColor ?? .systemBackground
            dial.tintColor = dark ? UIColor(red: 0.51, green: 0.84, blue: 0.77, alpha: 1)
                                  : UIColor(red: 0.07, green: 0.41, blue: 0.37, alpha: 1)
            let button = UIButton(type: .system)
            if #available(iOS 26.0, *) {
                button.configuration = .glass()
            } else {
                button.configuration = .gray()
            }
            button.configuration?.cornerStyle = .capsule
            button.configuration?.image = UIImage(systemName: "xmark",
                withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .semibold))
            button.overrideUserInterfaceStyle = dial.overrideUserInterfaceStyle
            button.tintColor = .label
            button.accessibilityLabel = "Close version history"
            button.accessibilityIdentifier = "history.close"
            button.addTarget(self, action: #selector(done), for: .touchUpInside)
            for view in [button, dial] as [UIView] {
                view.translatesAutoresizingMaskIntoConstraints = false
                host.view.addSubview(view)
            }
            let safe = host.view.safeAreaLayoutGuide
            let height = dial.heightAnchor.constraint(equalToConstant: host.traitCollection.verticalSizeClass == .compact ? 100 : 136)
            dial.registerForTraitChanges([UITraitVerticalSizeClass.self]) { (view: HistoryDial, _) in
                height.constant = view.traitCollection.verticalSizeClass == .compact ? 100 : 136
            }
            NSLayoutConstraint.activate([
                height,
                dial.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
                dial.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
                dial.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
                button.topAnchor.constraint(equalTo: safe.topAnchor, constant: 5),
                button.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -15),
                button.widthAnchor.constraint(equalToConstant: 44),
                button.heightAnchor.constraint(equalToConstant: 44)
            ])
            rail = dial
            close = button
            dial.configure(stops: stops, index: index)
            host.view.layoutIfNeeded()
            if !UIAccessibility.isReduceMotionEnabled {
                dial.alpha = 0
                dial.transform = CGAffineTransform(translationX: 0, y: 12)
                button.alpha = 0
                UIView.animate(withDuration: 0.24, delay: 0, options: [.allowUserInteraction, .curveEaseOut]) {
                    dial.transform = .identity
                    dial.alpha = 1
                    button.alpha = 1
                }
            }
            UIAccessibility.post(notification: .layoutChanged, argument: dial)
        case "close":
            if token == session { clear(animated: true) }
        default:
            reply(false, nil)
            return
        }
        reply(true, nil)
    }

    @objc private func done() {
        guard let session, let browser, BundledSite.isMainPage(browser.web.url) else { return }
        browser.web.callAsyncJavaScript(
            "window.dispatchEvent(new CustomEvent('damai:history', {detail:{session,op:'close'}}));",
            arguments: ["session": session], in: nil, in: .page, completionHandler: nil
        )
    }

    private func changed(_ index: Int) {
        // If the web process is busy, keep only the latest selection.
        guard let session, let browser, BundledSite.isMainPage(browser.web.url) else { return }
        if sending { pending = index; return }
        sending = true
        browser.web.callAsyncJavaScript(
            "window.dispatchEvent(new CustomEvent('damai:history', {detail:{session,index,op:'seek'}}));",
            arguments: ["session": session, "index": index], in: nil, in: .page
        ) { [weak self] _ in
            guard let self, self.session == session else { return }
            self.sending = false
            if let next = self.pending {
                self.pending = nil
                self.changed(next)
            }
        }
    }

    func clear(animated: Bool) {
        session = nil
        pending = nil
        sending = false
        guard let rail, let close else { return }
        self.rail = nil
        self.close = nil
        rail.isUserInteractionEnabled = false
        close.isUserInteractionEnabled = false
        let remove = { rail.removeFromSuperview(); close.removeFromSuperview() }
        if animated && !UIAccessibility.isReduceMotionEnabled {
            UIView.animate(withDuration: 0.14, delay: 0, options: [.beginFromCurrentState, .curveEaseOut]) {
                rail.alpha = 0
                rail.transform = CGAffineTransform(translationX: 0, y: 6)
                close.alpha = 0
            } completion: { _ in remove() }
        } else { remove() }
    }
}
#endif

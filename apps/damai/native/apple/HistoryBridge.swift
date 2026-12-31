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
    private weak var retiringRail: HistoryDial?
    private weak var retiringClose: UIButton?
    private var pending: Int?
    private var sent: Int?
    private var sequence = 0
    private var inFlight = 0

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
            let dial = HistoryDial { [weak self] value in self?.changed(value, session: token) }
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
            button.addTarget(self, action: #selector(done(_:)), for: .touchUpInside)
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

    @objc private func done(_ sender: UIButton) {
        guard sender === close, let session, let browser, BundledSite.isMainPage(browser.web.url) else { return }
        // Start the exit on touch-up, even if the last preview is still rendering.
        clear(animated: true)
        browser.web.callAsyncJavaScript(
            "window.dispatchEvent(new CustomEvent('damai:history', {detail:{session,op:'close'}}));",
            arguments: ["session": session], in: nil, in: .page, completionHandler: nil
        )
    }

    private func changed(_ index: Int, session token: String) {
        guard session == token, let browser, BundledSite.isMainPage(browser.web.url) else { return }
        // A direction change can go straight to WebKit while the previous
        // dispatch returns. Under sustained load retain only the latest unsent
        // value. Returning to the last sent position cancels that pending jump.
        if index == sent { pending = nil; return }
        if inFlight >= 2 { pending = index; return }
        inFlight += 1
        sequence += 1
        sent = index
        let serial = sequence
        let detail: [String: Any] = ["session": token, "op": "seek", "sequence": serial, "index": index]
        browser.web.callAsyncJavaScript(
            "window.dispatchEvent(new CustomEvent('damai:history', {detail}));",
            arguments: ["detail": detail], in: nil, in: .page
        ) { [weak self] result in
            guard let self, self.session == token else { return }
            self.inFlight -= 1
            if case .failure = result, serial == self.sequence { self.sent = nil }
            if let next = self.pending {
                self.pending = nil
                self.changed(next, session: token)
            }
        }
    }

    func clear(animated: Bool) {
        session = nil
        pending = nil
        sent = nil
        sequence = 0
        inFlight = 0
        // A new opening can overlap the old rail's short exit.
        if !animated {
            retiringRail?.removeFromSuperview()
            retiringClose?.removeFromSuperview()
        }
        guard let rail, let close else { return }
        self.rail = nil
        self.close = nil
        rail.retire()
        close.isUserInteractionEnabled = false
        close.isAccessibilityElement = false
        let remove = { rail.removeFromSuperview(); close.removeFromSuperview() }
        if animated && !UIAccessibility.isReduceMotionEnabled {
            retiringRail = rail
            retiringClose = close
            UIView.animate(withDuration: 0.14, delay: 0, options: [.beginFromCurrentState, .curveEaseOut]) {
                rail.alpha = 0
                rail.transform = CGAffineTransform(translationX: 0, y: 6)
                close.alpha = 0
            } completion: { _ in remove() }
        } else { remove() }
    }
}
#endif

#if os(iOS)
import UIKit

// An outline on the same 24pt canvas as the neighboring system symbols.
@MainActor
func journalSymbol() -> UIImage {
    UIGraphicsImageRenderer(size: CGSize(width: 24, height: 24)).image { context in
        let ink = context.cgContext
        ink.setStrokeColor(UIColor.black.cgColor)
        ink.setFillColor(UIColor.black.cgColor)
        ink.setLineWidth(1.65)
        ink.setLineJoin(.round)
        ink.setLineCap(.round)
        // The tail runs into the rim as one unbroken curve.
        ink.move(to: CGPoint(x: 12.1, y: 3))
        ink.addCurve(to: CGPoint(x: 22, y: 11.45),
                     control1: CGPoint(x: 17.95, y: 3), control2: CGPoint(x: 22, y: 6.55))
        ink.addCurve(to: CGPoint(x: 12.1, y: 20),
                     control1: CGPoint(x: 22, y: 16.45), control2: CGPoint(x: 17.95, y: 20))
        ink.addCurve(to: CGPoint(x: 8.5, y: 19.47),
                     control1: CGPoint(x: 10.75, y: 20), control2: CGPoint(x: 9.58, y: 19.82))
        ink.addCurve(to: CGPoint(x: 3.35, y: 20.94),
                     control1: CGPoint(x: 6.7, y: 20.7), control2: CGPoint(x: 4.95, y: 21.06))
        ink.addCurve(to: CGPoint(x: 4.25, y: 16.94),
                     control1: CGPoint(x: 4.19, y: 19.54), control2: CGPoint(x: 4.49, y: 18.34))
        ink.addCurve(to: CGPoint(x: 2, y: 11.45),
                     control1: CGPoint(x: 2.88, y: 15.47), control2: CGPoint(x: 2, y: 13.66))
        ink.addCurve(to: CGPoint(x: 12.1, y: 3),
                     control1: CGPoint(x: 2, y: 6.61), control2: CGPoint(x: 6.18, y: 3))
        ink.closePath()
        ink.strokePath()
        for x: CGFloat in [7.8, 12, 16.2] {
            ink.fillEllipse(in: CGRect(x: x - 1.1, y: 10.5, width: 2.2, height: 2.2))
        }
    }.withRenderingMode(.alwaysTemplate)
}

/// Retain each timeline across pops without keeping a bottom bar or a
/// second navigation controller. UIKit owns the push and interactive pop.
private final class WorkspaceStack: UINavigationController {
    private let notes = NativeWorkspace()
    private var personal: JournalView?
    private var sample: JournalView?
    private var opening = false
    private static let preferPersonal = "Journal.preferPersonalOverSample"

    override func viewDidLoad() {
        super.viewDidLoad()
        setNavigationBarHidden(true, animated: false)
        navigationBar.tintColor = .label
        notes.openJournal = { [weak self] in self?.showJournal() }
        setViewControllers([notes], animated: false)
    }

    private func showJournal() {
        let useSample = JournalLocal.sampleAvailable && !UserDefaults.standard.bool(forKey: Self.preferPersonal)
        open(sample: useSample, from: notes)
    }

    private func canOpen(from source: UIViewController) -> Bool {
        topViewController === source && transitionCoordinator == nil && presentedViewController == nil &&
            source.presentedViewController == nil && source.viewIfLoaded?.window?.windowScene?.activationState == .foregroundActive
    }

    private func open(sample useSample: Bool, from source: UIViewController) {
        guard !opening, canOpen(from: source) else { return }
        opening = true
        let next = timeline(sample: useSample)
        next.beginOpening { [weak self, weak source, weak next] in
            guard let self else { return }
            opening = false
            guard let source, let next, canOpen(from: source) else { return }
            if let previous = source as? JournalView {
                let change = { [weak self, weak previous, weak next] in
                    guard let self, let previous, let next, canOpen(from: previous) else { return }
                    UserDefaults.standard.set(!useSample, forKey: Self.preferPersonal)
                    setViewControllers([notes, next], animated: false)
                }
                if previous.canLeave(forNotes: false, change) { change() }
            } else {
                opening = true
                Task { [self] in
                    defer { self.opening = false }
                    if await self.notes.prepareForJournal(), self.canOpen(from: source) {
                        self.pushViewController(next, animated: JournalChrome.moving)
                    }
                }
            }
        }
    }

    private func timeline(sample useSample: Bool) -> JournalView {
        #if targetEnvironment(simulator)
        if ProcessInfo.processInfo.arguments.contains("-JournalDemo") {
            if let personal { return personal }
            let store = JournalLocal(home: URL.temporaryDirectory.appending(path: UUID().uuidString))
            let demo = JournalView(store: store, demo: true)
            personal = demo
            return demo
        }
        #endif
        let next: JournalView
        if useSample {
            next = sample ?? JournalView(store: .sample)
            sample = next
        } else {
            next = personal ?? JournalView(store: .personal)
            personal = next
        }
        if JournalLocal.sampleAvailable {
            next.switchJournal = { [weak self, weak next] in
                if let next { self?.open(sample: !useSample, from: next) }
            }
        }
        return next
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene)
        #if DAMAI_JOURNAL_BENCHMARK && targetEnvironment(simulator)
        JournalBenchmark.launch(in: window)
        #else
        window.rootViewController = WorkspaceStack()
        #endif
        self.window = window
        window.makeKeyAndVisible()
        DispatchQueue.global(qos: .utility).async { _ = JournalStaging.live }
    }
}

@main
final class MobileApp: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Workspace", sessionRole: session.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}
#endif

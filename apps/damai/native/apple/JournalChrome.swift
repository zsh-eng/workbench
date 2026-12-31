#if os(iOS)
import UIKit

@MainActor
enum JournalChrome {
    static let ink = UIColor { $0.userInterfaceStyle == .dark ? .white : UIColor(red: 0.035, green: 0.08, blue: 0.077, alpha: 1) }
    static let bubble = UIColor { $0.userInterfaceStyle == .dark
        ? UIColor(red: 0.10, green: 0.26, blue: 0.24, alpha: 1)
        : UIColor(red: 0.87, green: 0.993, blue: 0.92, alpha: 1) }
    static let time = UIColor { $0.userInterfaceStyle == .dark
        ? UIColor(red: 0.67, green: 0.87, blue: 0.79, alpha: 1)
        : UIColor(red: 0.105, green: 0.49, blue: 0.38, alpha: 1) }
    // One ink family for actions, links, replies and media. Only the live
    // microphone and the audio playhead have a warm color.
    static let action = UIColor { $0.userInterfaceStyle == .dark
        ? UIColor(red: 0.84, green: 0.97, blue: 0.92, alpha: 1)
        : UIColor(red: 0.065, green: 0.255, blue: 0.215, alpha: 1) }
    static let playhead = UIColor { $0.userInterfaceStyle == .dark
        ? UIColor(red: 1, green: 0.52, blue: 0.38, alpha: 1)
        : UIColor(red: 0.85, green: 0.19, blue: 0.115, alpha: 1) }
    static let secondary = UIColor { $0.userInterfaceStyle == .dark
        ? UIColor(red: 0.76, green: 0.87, blue: 0.89, alpha: 1)
        : UIColor(red: 0.27, green: 0.38, blue: 0.36, alpha: 1) }
    static let dayFill = UIColor { traits in
        let solid = traits.accessibilityContrast == .high
        return traits.userInterfaceStyle == .dark
            ? UIColor(red: 0.03, green: 0.12, blue: 0.17, alpha: solid ? 1 : 0.73)
            : UIColor(red: 0.96, green: 1, blue: 0.99, alpha: solid ? 1 : 0.68)
    }
    static let dayInk = UIColor { $0.userInterfaceStyle == .dark
        ? .white : UIColor(red: 0.11, green: 0.25, blue: 0.24, alpha: 1) }
    static let send = UIColor { $0.userInterfaceStyle == .dark
        ? UIColor(red: 0.065, green: 0.155, blue: 0.14, alpha: 1)
        : UIColor(red: 0.083, green: 0.18, blue: 0.162, alpha: 1) }
    static var moving: Bool { !UIAccessibility.isReduceMotionEnabled }
    static func glass(_ interactive: Bool = false) -> UIVisualEffectView {
        if #available(iOS 26, *) {
            let effect = UIGlassEffect(style: .regular)
            effect.isInteractive = interactive
            let surface = UIVisualEffectView(effect: effect)
            surface.cornerConfiguration = .capsule(maximumRadius: 23)
            return surface
        } else {
            let surface = UIVisualEffectView(effect: UIBlurEffect(style: .systemThickMaterial))
            surface.clipsToBounds = true
            surface.layer.cornerRadius = 22
            return surface
        }
    }

    static func button(_ symbol: String?, _ name: String, _ id: String, size: CGFloat = 19,
                       glass: Bool = true, weight: UIImage.SymbolWeight = .medium) -> UIButton {
        let result = UIButton(type: .system)
        var config: UIButton.Configuration
        if #available(iOS 26, *), glass {
            config = .glass()
        } else {
            config = .plain()
            if glass { config.background.backgroundColor = .secondarySystemGroupedBackground }
        }
        config.cornerStyle = .capsule
        config.contentInsets = .zero
        config.baseForegroundColor = .label
        if let symbol {
            config.image = UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: size, weight: weight))
        }
        result.configuration = config
        result.accessibilityLabel = name
        result.accessibilityIdentifier = id
        result.isPointerInteractionEnabled = true
        return result
    }

    static func animate(_ block: @escaping () -> Void, duration: TimeInterval = 0.32, bounce: CGFloat = 0.86,
                        done: ((Bool) -> Void)? = nil) {
        guard moving else { block(); done?(true); return }
        UIView.animate(withDuration: duration, delay: 0, usingSpringWithDamping: bounce, initialSpringVelocity: 0,
                       options: [.beginFromCurrentState, .allowUserInteraction], animations: block, completion: done)
    }

    // Search marks sit behind the glyphs. Other jumps follow the item
    // contour. Neither creates a selection or participates in hit testing.
    static func indicate(in view: UIView, path: CGPath, focus: UIView,
                         above fill: CALayer? = nil) -> CAShapeLayer {
        let mark = CAShapeLayer()
        let tint = JournalChrome.action.resolvedColor(with: view.traitCollection)
        mark.path = path
        if let fill {
            let region = path.boundingBoxOfPath.insetBy(dx: -1, dy: -1)
            mark.frame = region
            mark.bounds = region
            mark.fillColor = tint.withAlphaComponent(0.22).cgColor
            view.layer.insertSublayer(mark, above: fill)
        } else {
            mark.frame = view.bounds
            mark.fillColor = tint.withAlphaComponent(0.065).cgColor
            mark.strokeColor = tint.withAlphaComponent(0.65).cgColor
            mark.lineJoin = .round
            mark.lineWidth = 1.5
            view.layer.addSublayer(mark)
        }
        if moving {
            let fade = CABasicAnimation(keyPath: "opacity")
            fade.fromValue = 1
            fade.toValue = 0
            fade.beginTime = mark.convertTime(CACurrentMediaTime(), from: nil) + 0.68
            fade.duration = 0.36
            fade.timingFunction = CAMediaTimingFunction(name: .easeOut)
            fade.fillMode = .forwards
            fade.isRemovedOnCompletion = false
            mark.add(fade, forKey: "reveal")
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.05) { [weak mark] in mark?.removeFromSuperlayer() }
        if UIAccessibility.isVoiceOverRunning {
            UIAccessibility.post(notification: .layoutChanged, argument: focus)
        }
        return mark
    }

    nonisolated static func symbol(_ name: String, size: CGFloat = 20, weight: UIImage.SymbolWeight = .regular) -> UIImage? {
        UIImage(systemName: name, withConfiguration: UIImage.SymbolConfiguration(pointSize: size, weight: weight))
    }

    static func dateText(_ row: JournalRecord, today: Date = .now) -> String {
        var calendar = Calendar.autoupdatingCurrent
        calendar.timeZone = TimeZone(secondsFromGMT: row.offset * 60) ?? .current
        if calendar.isDate(row.date, inSameDayAs: today) { return "Today" }
        if let yesterday = calendar.date(byAdding: .day, value: -1, to: today),
           calendar.isDate(row.date, inSameDayAs: yesterday) { return "Yesterday" }
        let sameYear = calendar.component(.year, from: row.date) == calendar.component(.year, from: today)
        var format = Date.FormatStyle().month(.wide).day()
        format.timeZone = calendar.timeZone
        return row.date.formatted(sameYear ? format : format.year())
    }

    static func clock(_ row: JournalRecord) -> String {
        var format = Date.FormatStyle(date: .omitted, time: .shortened)
        format.timeZone = TimeZone(secondsFromGMT: row.offset * 60) ?? .current
        return row.date.formatted(format)
    }
}

// Only for plain controls whose artwork lives inside their hit target.
// Glass and UIKit's navigation controls already handle their own feedback.
@MainActor
final class JournalButtonPress: NSObject {
    static let day = JournalButtonPress(travel: 3.6)
    static let playback = JournalButtonPress(travel: 4.2)
    static let transcript = JournalButtonPress(travel: 2.6)
    private static let key = "journal.buttonPress"
    private let travel: CGFloat

    private init(travel: CGFloat) { self.travel = travel }

    func install(on control: UIControl) {
        control.addTarget(self, action: #selector(down), for: [.touchDown, .touchDragEnter])
        control.addTarget(self, action: #selector(releaseInside), for: .touchUpInside)
        control.addTarget(self, action: #selector(cancel), for: [.touchDragExit, .touchUpOutside, .touchCancel])
    }

    @objc private func down(_ sender: UIControl) { show(.press, on: sender) }
    @objc private func releaseInside(_ sender: UIControl) { show(.release, on: sender) }
    @objc private func cancel(_ sender: UIControl) { show(.cancel, on: sender) }

    static func reset(_ control: UIControl) {
        let layer = control.layer
        guard !CATransform3DIsIdentity(layer.sublayerTransform) || layer.animation(forKey: key) != nil else { return }
        layer.removeAnimation(forKey: key)
        UIView.performWithoutAnimation { layer.sublayerTransform = CATransform3DIdentity }
    }

    private enum Phase { case press, release, cancel }

    private func show(_ phase: Phase, on control: UIControl) {
        guard JournalChrome.moving, control.isEnabled, control.window != nil else {
            Self.reset(control)
            return
        }
        let layer = control.layer
        guard phase == .press || !CATransform3DIsIdentity(layer.sublayerTransform) else { return }
        // Bound the total travel in points. The control, scroll layout and
        // accessibility frame stay still even if a finger crosses its edge.
        let amount = min(0.10, travel / max(1, control.bounds.width))
        let scale = phase == .press ? 1 - amount : 1
        let target = CATransform3DMakeScale(scale, scale, 1)
        let start = (layer.presentation() ?? layer).sublayerTransform
        UIView.performWithoutAnimation { layer.sublayerTransform = target }

        // A scroll view can deliver both ends of a tap in one frame. Start
        // at the visible scale and include a short dip instead of snapping.
        if phase == .release, start.m11 > 1 - amount * 0.4 {
            let tap = CAKeyframeAnimation(keyPath: "sublayerTransform")
            let scales: [CGFloat] = [start.m11, 1 - amount * 0.64, 1 + amount * 0.07, 1]
            tap.values = scales.map {
                NSValue(caTransform3D: CATransform3DMakeScale($0, $0, 1))
            }
            tap.keyTimes = [0, 0.2, 0.65, 1]
            let turn = CAMediaTimingFunction(name: .easeInEaseOut)
            tap.timingFunctions = [CAMediaTimingFunction(name: .easeOut), turn, turn]
            tap.duration = 0.24
            layer.add(tap, forKey: Self.key)
            return
        }

        let animation: CABasicAnimation
        if phase == .release {
            let spring = CASpringAnimation(perceptualDuration: 0.24, bounce: 0.42)
            spring.duration = spring.settlingDuration
            animation = spring
        } else {
            animation = CABasicAnimation()
            animation.duration = phase == .press ? 0.095 : 0.12
            animation.timingFunction = CAMediaTimingFunction(name: .easeOut)
        }
        animation.keyPath = "sublayerTransform"
        animation.fromValue = NSValue(caTransform3D: start)
        animation.toValue = NSValue(caTransform3D: target)
        // One keyed animation. A new gesture takes over immediately, with
        // no delayed completion that can bounce a cancelled or reused cell.
        layer.add(animation, forKey: Self.key)
    }
}

// A static drawing behind the scroll view. No live blur on messages,
// scroll-linked wallpaper or per-frame path generation.
@MainActor
final class JournalWallpaper: UIImageView {
    private var drawing: Task<Void, Never>?
    private var requested: Bool?

    init() {
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        contentMode = .scaleAspectFill
        clipsToBounds = true
        render()
        registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitAccessibilityContrast.self]) {
            (wallpaper: JournalWallpaper, _) in wallpaper.render()
        }
    }

    required init?(coder: NSCoder) { fatalError() }

    private func render() {
        let dark = traitCollection.userInterfaceStyle == .dark
        let flat = dark ? UIColor(red: 0.054, green: 0.111, blue: 0.155, alpha: 1)
                        : UIColor(red: 0.80, green: 0.90, blue: 0.87, alpha: 1)
        backgroundColor = flat
        if traitCollection.accessibilityContrast == .high {
            drawing?.cancel()
            requested = nil
            image = nil
            return
        }
        guard requested != dark else { return }
        requested = dark
        drawing?.cancel()
        image = nil
        // No view state or resolved trait colors cross to the raster job.
        // One cached controller needs only its current appearance in memory.
        drawing = Task.detached(priority: .userInitiated) { [weak self] in
            guard !Task.isCancelled else { return }
            let bitmap = autoreleasepool { Self.raster(dark: dark, flat: flat) }
            guard !Task.isCancelled else { return }
            await self?.install(bitmap, dark: dark)
        }
    }

    private func install(_ bitmap: UIImage, dark: Bool) {
        guard requested == dark, !Task.isCancelled else { return }
        if window != nil && JournalChrome.moving {
            let blend = CATransition()
            blend.type = .fade
            blend.duration = 0.16
            layer.add(blend, forKey: "appearance")
        }
        image = bitmap
    }

    nonisolated private static func raster(dark: Bool, flat: UIColor) -> UIImage {
        let size = CGSize(width: 480, height: 960)
        let format = UIGraphicsImageRendererFormat()
        format.opaque = true
        format.scale = 2
        return UIGraphicsImageRenderer(size: size, format: format).image { drawing in
            let ctx = drawing.cgContext
            flat.setFill()
            ctx.fill(CGRect(origin: .zero, size: size))
            func glow(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat, _ rgb: UInt32) {
                let c = UIColor(red: CGFloat(rgb >> 16)/255, green: CGFloat(rgb >> 8 & 0xff)/255, blue: CGFloat(rgb & 0xff)/255, alpha: 1)
                let colors = [c.cgColor, c.withAlphaComponent(0).cgColor] as CFArray
                let center = CGPoint(x: x, y: y)
                guard let g = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: nil) else { return }
                ctx.drawRadialGradient(g, startCenter: center, startRadius: 0, endCenter: center, endRadius: r, options: [])
            }
            glow(45, 45, 670, dark ? 0x113F43 : 0xB4DECB)
            glow(442, 164, 505, dark ? 0x173449 : 0xADCEE6)
            glow(185, 568, 526, dark ? 0x152B35 : 0xE2EDD2)
            glow(-12, 810, 425, dark ? 0x123037 : 0x95CDBF)
            glow(452, 1024, 570, dark ? 0x091E2A : 0x9ECEDD)
            // Scattered line illustrations are rendered once at the same
            // scale as a paper notebook. Keep a clear tonal gap to ink.
            let line = dark ? UIColor(red: 0.56, green: 0.91, blue: 0.94, alpha: 0.103)
                            : UIColor(red: 0.06, green: 0.29, blue: 0.28, alpha: 0.13)
            let motifs = ["moon.stars", "paperplane", "fish", "camera", "sun.max", "leaf", "cup.and.saucer",
                          "cloud", "mountain.2", "bird", "sailboat", "pencil.and.ruler", "book", "umbrella",
                          "bicycle", "eyeglasses", "globe.asia.australia", "headphones", "sparkles", "star",
                          "water.waves", "signpost.right", "binoculars", "paperclip", "ladybug", "map",
                          "tree", "lightbulb", "tortoise", "guitars", "kite", "wind", "hare", "moon.zzz",
                          "bubbles.and.sparkles", "tent", "butterfly", "sun.horizon", "airplane", "rainbow"]
            var seed: UInt32 = 8826
            func next(_ max: CGFloat) -> CGFloat {
                seed = seed &* 1664525 &+ 1013904223
                return CGFloat(seed >> 8) / 16777216 * max
            }
            for r in 0...16 {
                for c in 0...7 {
                    let x = CGFloat(c) * 72 + (r.isMultiple(of: 2) ? 9 : 45) + next(12) - 6
                    let y = CGFloat(r) * 61 + next(16) - 5
                    let symbol = motifs[(r * 13 + c * 7 + r / 4) % motifs.count]
                    ctx.saveGState()
                    ctx.translateBy(x: x, y: y)
                    ctx.rotate(by: next(1.1) - 0.55)
                    let side = 24 + next(18)
                    if let mark = JournalChrome.symbol(symbol, size: side, weight: .ultraLight)?.withTintColor(line, renderingMode: .alwaysOriginal) {
                        let factor = min(1, 52 / mark.size.width)
                        mark.draw(in: CGRect(x: -mark.size.width * factor * 0.5, y: -mark.size.height * factor * 0.5,
                                             width: mark.size.width * factor, height: mark.size.height * factor))
                    }
                    ctx.restoreGState()
                    ctx.setStrokeColor(line.cgColor)
                    ctx.setLineWidth(0.9)
                    let p = CGPoint(x: x + 23 + next(9), y: y + next(13) + 13)
                    if next(1) > 0.47 {
                        let arm = 2 + next(3)
                        ctx.move(to: CGPoint(x: p.x, y: p.y - arm))
                        for i in 1...8 {
                            let angle = CGFloat(i) * .pi / 4
                            let radius = i.isMultiple(of: 2) ? arm : arm * 0.35
                            ctx.addLine(to: CGPoint(x: p.x + sin(angle) * radius, y: p.y - cos(angle) * radius))
                        }
                        ctx.strokePath()
                    } else {
                        ctx.strokeEllipse(in: CGRect(x: p.x, y: p.y, width: 3, height: 3))
                    }
                }
            }
        }
    }
}

// A hint belongs to the empty window only. Do not fabricate a day or
// placeholder message in a new personal journal.
final class JournalEmpty: UIStackView {
    private let title = UILabel()
    private let compose = UIButton(type: .system)
    var newDocument: (() -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        axis = .vertical
        alignment = .center
        spacing = 1
        isHidden = true
        title.adjustsFontForContentSizeCategory = true
        title.font = .preferredFont(forTextStyle: .subheadline)
        title.textAlignment = .center
        title.numberOfLines = 0
        compose.accessibilityIdentifier = "journal.emptyDocument"
        compose.titleLabel?.adjustsFontForContentSizeCategory = true
        compose.titleLabel?.font = .preferredFont(forTextStyle: .body)
        compose.addAction(UIAction { [weak self] _ in self?.newDocument?() }, for: .touchUpInside)
        addArrangedSubview(title)
        addArrangedSubview(compose)
        let target = compose.heightAnchor.constraint(greaterThanOrEqualToConstant: 44)
        target.priority = .defaultHigh
        target.isActive = true
    }
    required init(coder: NSCoder) { fatalError() }

    func show(_ kind: JournalKind?, hasDraft: Bool) {
        title.text = switch kind {
        case nil: "What’s on your mind?"
        case .text: "No messages yet"
        case .photos: "No photos yet"
        case .voice: "No voice messages yet"
        case .place: "No locations yet"
        case .document: hasDraft ? "Unfinished document" : "No documents yet"
        }
        title.textColor = kind == .document ? .secondaryLabel : JournalChrome.ink.withAlphaComponent(0.68)
        compose.isHidden = kind != .document
        compose.setTitle(hasDraft ? "Resume draft" : "Write a document", for: .normal)
        isUserInteractionEnabled = kind == .document
        isHidden = false
    }

    func layout(between top: CGFloat, and bottom: CGFloat, width: CGFloat) {
        guard !isHidden else { return }
        let fit = systemLayoutSizeFitting(CGSize(width: max(0, width - 60), height: 0),
                                          withHorizontalFittingPriority: .required, verticalFittingPriority: .fittingSizeLevel)
        alpha = bottom - top >= fit.height + 8 ? 1 : 0
        frame = CGRect(x: 30, y: floor((top + bottom - fit.height)/2), width: fit.width, height: fit.height)
    }
}
#endif

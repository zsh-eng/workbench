#if os(iOS)
import UIKit
import PDFKit
import AVKit
import CryptoKit
import ImageIO
import CoreText
import UniformTypeIdentifiers

// Read dimensions before laying out the page. Decode only images TextKit
// asks to paint. Image delivery never rewrites text storage, undo or selection.
@MainActor
final class NoteArtwork {
    private static let cache: NSCache<NSString, UIImage> = {
        let cache = NSCache<NSString, UIImage>()
        cache.totalCostLimit = 24 * 1024 * 1024
        cache.countLimit = 32
        return cache
    }()
    let file: NativeNote
    let size: CGSize
    private let store: NativeVault
    private let asset: NativeNote.Asset
    private let key: NSString
    var cached: UIImage? { Self.cache.object(forKey: key) }
    private var loading: Task<CGImage?, Never>?

    private init(_ file: NativeNote, _ asset: NativeNote.Asset, _ size: CGSize, _ store: NativeVault, _ key: NSString) {
        self.key = key
        self.file = file
        self.asset = asset
        self.size = size
        self.store = store
    }

    static func prepare(_ file: NativeNote, store: NativeVault) async -> NoteArtwork? {
        guard let asset = file.asset else { return nil }
        let profile = await store.profile
        let key = (profile.path + "/" + asset.digest + "/" + asset.type) as NSString
        if let hit = cache.object(forKey: key) {
            return NoteArtwork(file, asset, hit.size, store, key)
        }
        // The restricted vector renderer validates unsupported shapes while
        // rendering. Preserve Markdown fallback for unsupported drawings.
        if asset.type == "image/svg+xml" {
            guard let data = try? await store.bytes(asset),
                  let image = await Task.detached(operation: { NoteMedia.svg(data) }).value else { return nil }
            let art = NoteArtwork(file, asset, image.size, store, key)
            art.remember(image)
            return art
        }
        guard let size = await store.rasterSize(asset) else { return nil }
        return NoteArtwork(file, asset, size, store, key)
    }

    private func remember(_ image: UIImage) {
        let cost = image.cgImage.map { $0.bytesPerRow * $0.height } ?? 0
        Self.cache.setObject(image, forKey: key, cost: cost)
    }

    func thumbnail() async -> UIImage? {
        if let hit = cached { return hit }
        if loading == nil {
            loading = Task.detached(priority: .userInitiated) { [store, asset] in
                guard let bytes = try? await store.bytes(asset) else { return nil }
                if asset.type == "image/svg+xml" { return NoteMedia.svg(bytes)?.cgImage }
                guard let input = CGImageSourceCreateWithData(bytes as CFData, nil) else { return nil }
                let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
                                                kCGImageSourceThumbnailMaxPixelSize: 1024,
                                                kCGImageSourceCreateThumbnailWithTransform: true,
                                                kCGImageSourceShouldCacheImmediately: true]
                return CGImageSourceCreateThumbnailAtIndex(input, 0, options as CFDictionary)
            }
        }
        let result = await loading?.value
        loading = nil
        guard let result else { return nil }
        if let hit = cached { return hit }
        let image = UIImage(cgImage: result)
        remember(image)
        return image
    }
}

private extension NativeVault {
    func rasterSize(_ asset: NativeNote.Asset) -> CGSize? {
        // Only read image metadata here. Validate the complete object through
        // bytes(_:) before drawing or sharing any pixels.
        guard asset.digest.utf8.count == 64, asset.digest.allSatisfy(\.isHexDigit) else { return nil }
        let url = profile.appending(path: "objects/" + asset.digest)
        guard let input = CGImageSourceCreateWithURL(url as CFURL, nil),
              let props = CGImageSourceCopyPropertiesAtIndex(input, 0, nil) as? [CFString: Any],
              let w = props[kCGImagePropertyPixelWidth] as? Int, let h = props[kCGImagePropertyPixelHeight] as? Int,
              w > 0, h > 0, max(w, h) <= 100_000 else { return nil }
        let scale = min(1, 1024 / CGFloat(max(w, h)))
        let rotated = (5...8).contains(props[kCGImagePropertyOrientation] as? Int ?? 1)
        return CGSize(width: max(1, (CGFloat(rotated ? h : w) * scale).rounded()),
                      height: max(1, (CGFloat(rotated ? w : h) * scale).rounded()))
    }
}

@MainActor
final class NotePreview: UIImageView {
    private var art: NoteArtwork?
    private var loaded = false
    var loadedImage: (UIImage, NativeNote)? {
        guard loaded, let image, let art else { return nil }
        return (image, art.file)
    }

    func show(_ next: NoteArtwork) {
        guard next !== art else { return }
        art = next
        image = next.cached
        loaded = image != nil
        backgroundColor = image == nil ? .secondarySystemFill : .clear
        guard image == nil else { return }
        Task { [weak self] in
            let thumbnail = await next.thumbnail()
            guard let self, self.art === next else { return }
            self.backgroundColor = .clear
            self.loaded = thumbnail != nil
            self.image = thumbnail ?? UIImage(systemName: "photo.badge.exclamationmark")
        }
    }
}

// The vault supplies the bytes. An attachment's name is for display and
// type selection only. No filesystem paths or remote URLs are resolved.
@MainActor
enum NoteMedia {
    static func present(from host: UIViewController, name: String, data: Data, source: UIView? = nil) {
        let ext = (name as NSString).pathExtension.lowercased()
        let viewer: NoteAttachment
        switch ext {
        case "pdf":
            viewer = NotePDF(name, data)
        case "mp4", "webm", "mov", "mp3", "m4a", "wav", "flac", "ogg":
            viewer = NoteMovie(name, data)
        default:
            NoteLightbox(name, data).open(from: host, source: source)
            return
        }
        guard host.viewIfLoaded?.window != nil, host.presentedViewController == nil else { return }
        let nav = UINavigationController(rootViewController: viewer)
        nav.modalPresentationStyle = .fullScreen
        host.present(nav, animated: !UIAccessibility.isReduceMotionEnabled)
    }

    nonisolated static func svg(_ data: Data) -> UIImage? {
        NoteDrawing.render(data, maximum: 1024)
    }

    // Keep rendered previews separate from the unmodified original for sharing.
    static func present(from host: UIViewController, name: String, image: UIImage,
                        original: Data? = nil, source: UIView? = nil, diagram: Bool = false, edit: (() -> Void)? = nil) {
        let viewer = NoteLightbox(name, original)
        viewer.diagram = diagram
        viewer.edit = edit
        viewer.picture.image = image
        viewer.open(from: host, source: source)
    }
}


// Static line art, including Fieldwork's bathymetric sketch. Interpret only
// local geometry and colors. There is no resource loader or script engine.
// Unsupported content leaves the original available through Share.
final class NoteDrawing: NSObject, XMLParserDelegate {
    private typealias Attributes = [String: String]
    private let maximum: Int
    private var canvas: CGContext?
    private var stack = [Attributes]()
    private var text = ""
    private var shapes = 0
    private var segments = 0
    private var invalid = false
    private enum Failure: Error { case unsupported }

    private init(maximum: Int) { self.maximum = maximum }

    static func render(_ data: Data, maximum: Int) -> UIImage? {
        guard data.count <= 2 * 1024 * 1024, !data.contains(0),
              let xml = String(data: data, encoding: .utf8), !xml.contains("<!DOCTYPE"), !xml.contains("<!ENTITY") else { return nil }
        let parser = XMLParser(data: data)
        parser.externalEntityResolvingPolicy = .never
        let drawing = NoteDrawing(maximum: maximum)
        parser.delegate = drawing
        guard parser.parse(), !drawing.invalid, drawing.stack.isEmpty, let image = drawing.canvas?.makeImage() else { return nil }
        return UIImage(cgImage: image)
    }

    static func scanner(_ string: String) -> Scanner {
        let scan = Scanner(string: string)
        scan.charactersToBeSkipped = CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: ","))
        return scan
    }

    private static func number(_ scan: Scanner) throws -> CGFloat {
        guard let value = scan.scanDouble(), abs(value) <= 1_000_000 else { throw Failure.unsupported }
        return CGFloat(value)
    }

    private static func length(_ source: String?, _ fallback: CGFloat = 0) throws -> CGFloat {
        guard let source else { return fallback }
        let scan = scanner(source)
        let value = try number(scan)
        _ = scan.scanString("px")
        guard scan.isAtEnd else { throw Failure.unsupported }
        return value
    }

    private func begin(_ attributes: Attributes) throws {
        let box: CGRect
        if let dimensions = attributes["viewBox"] {
            let scan = Self.scanner(dimensions)
            box = try CGRect(x: Self.number(scan), y: Self.number(scan), width: Self.number(scan), height: Self.number(scan))
        } else {
            box = try CGRect(x: 0, y: 0, width: Self.length(attributes["width"]), height: Self.length(attributes["height"]))
        }
        guard box.size.width >= 1, box.size.height >= 1 else { throw Failure.unsupported }
        let scale = min(3, CGFloat(maximum) / max(box.width, box.height))
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(data: nil, width: Int(ceil(box.width * scale)), height: Int(ceil(box.height * scale)),
                                      bitsPerComponent: 8, bytesPerRow: 0, space: space,
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw Failure.unsupported }
        context.translateBy(x: 0, y: CGFloat(context.height))
        context.scaleBy(x: scale, y: -scale)
        context.translateBy(x: -box.minX, y: -box.minY)
        canvas = context
    }

    private static func color(_ source: String) throws -> CGColor? {
        if source == "none" { return nil }
        if source == "black" { return CGColor(gray: 0, alpha: 1) }
        if source == "white" { return CGColor(gray: 1, alpha: 1) }
        guard source.hasPrefix("#"), source.count == 4 || source.count == 7 else { throw Failure.unsupported }
        let hex = source.dropFirst()
        let full = hex.count == 3 ? hex.map { String(repeating: $0, count: 2) }.joined() : String(hex)
        guard let bits = UInt32(full, radix: 16) else { throw Failure.unsupported }
        return CGColor(srgbRed: CGFloat(bits >> 16) / 255, green: CGFloat((bits >> 8) & 255) / 255,
                       blue: CGFloat(bits & 255) / 255, alpha: 1)
    }

    static func trace(_ data: String, in path: CGMutablePath, segments: inout Int,
                      arc: ((Scanner, CGPoint, CGMutablePath) throws -> Void)? = nil) throws {
        let scan = Self.scanner(data)
        var command: Character = "M"
        while !scan.isAtEnd {
            segments += 1
            guard segments <= 65536 else { throw Failure.unsupported }
            if let token = scan.scanCharacters(from: .letters) {
                guard token.count == 1, let first = token.first else { throw Failure.unsupported }
                command = first
            }
            let origin = command.isLowercase ? path.currentPoint : .zero
            func point() throws -> CGPoint {
                try CGPoint(x: Self.number(scan) + origin.x, y: Self.number(scan) + origin.y)
            }
            switch command {
            case "M", "m":
                path.move(to: try point())
                command = command == "M" ? "L" : "l"
            case "L", "l": path.addLine(to: try point())
            case "H", "h": path.addLine(to: try CGPoint(x: Self.number(scan) + origin.x, y: path.currentPoint.y))
            case "V", "v": path.addLine(to: try CGPoint(x: path.currentPoint.x, y: Self.number(scan) + origin.y))
            case "C", "c":
                let c1 = try point(), c2 = try point()
                path.addCurve(to: try point(), control1: c1, control2: c2)
            case "Q", "q":
                let control = try point()
                path.addQuadCurve(to: try point(), control: control)
            case "A", "a":
                guard let arc else { throw Failure.unsupported }
                try arc(scan, origin, path)
            case "Z", "z":
                path.closeSubpath()
                command = "M"
            default: throw Failure.unsupported
            }
        }
    }

    private func draw(_ tag: String, attributes a: Attributes) throws {
        guard let canvas else { throw Failure.unsupported }
        func value(_ key: String, _ fallback: CGFloat = 0) throws -> CGFloat { try Self.length(a[key], fallback) }
        let fill = try Self.color(a["fill"] ?? "black")
        let stroke = try Self.color(a["stroke"] ?? "none")
        let width = try value("stroke-width", 1)
        guard (0...512).contains(width) else { throw Failure.unsupported }
        canvas.saveGState()
        defer { canvas.restoreGState() }
        canvas.setAlpha(try value("opacity", 1))
        let path = CGMutablePath()
        switch tag {
        case "path": try Self.trace(a["d"] ?? "", in: path, segments: &segments)
        case "rect":
            let rect = try CGRect(x: value("x"), y: value("y"), width: value("width"), height: value("height"))
            path.addRect(rect)
        case "circle", "ellipse":
            let x = try value("cx"), y = try value("cy")
            let w = try value(tag == "circle" ? "r" : "rx"), h = try value(tag == "circle" ? "r" : "ry")
            path.addEllipse(in: CGRect(x: x - w, y: y - h, width: w * 2, height: h * 2))
        case "line":
            path.move(to: try CGPoint(x: value("x1"), y: value("y1")))
            path.addLine(to: try CGPoint(x: value("x2"), y: value("y2")))
        case "polyline", "polygon":
            try Self.trace(a["points"] ?? "", in: path, segments: &segments)
            if tag == "polygon" { path.closeSubpath() }
        case "text":
            let size = try value("font-size", 16)
            guard let fill, (1...512).contains(size), text.utf8.count <= 8192 else { throw Failure.unsupported }
            let font = CTFontCreateWithName((a["font-family"]?.contains("mono") == true ? "Menlo" : "Helvetica") as CFString, size, nil)
            let label = NSAttributedString(string: text, attributes: [
                .init(kCTFontAttributeName as String): font, .init(kCTForegroundColorAttributeName as String): fill,
                .init(kCTKernAttributeName as String): try value("letter-spacing")
            ])
            canvas.textMatrix = CGAffineTransform(scaleX: 1, y: -1)
            canvas.textPosition = try CGPoint(x: value("x"), y: value("y"))
            CTLineDraw(CTLineCreateWithAttributedString(label), canvas)
            return
        default: throw Failure.unsupported
        }
        if let fill {
            canvas.addPath(path)
            canvas.setFillColor(fill)
            canvas.fillPath(using: a["fill-rule"] == "evenodd" ? .evenOdd : .winding)
        }
        if let stroke, width > 0 {
            canvas.addPath(path)
            canvas.setStrokeColor(stroke)
            canvas.setLineWidth(width)
            canvas.strokePath()
        }
    }

    func parser(_ parser: XMLParser, didStartElement tag: String, namespaceURI: String?,
                qualifiedName: String?, attributes a: [String: String]) {
        do {
            shapes += 1
            guard shapes <= 2048, stack.count < 32, a["transform"] == nil, a["style"] == nil,
                  (tag == "svg") == stack.isEmpty else { throw Failure.unsupported }
            if tag == "svg" { try begin(a) }
            let inherited = ["fill", "stroke", "stroke-width", "font-family", "font-size", "letter-spacing", "opacity"]
            var attributes = a
            for key in inherited where a[key] == nil { attributes[key] = stack.last?[key] }
            stack.append(attributes)
            if tag == "text" { text = "" }
            else if !["svg", "g", "title", "desc"].contains(tag) { try draw(tag, attributes: attributes) }
        } catch { invalid = true; parser.abortParsing() }
    }

    func parser(_ parser: XMLParser, foundCharacters string: String) { text += string }

    func parser(_ parser: XMLParser, didEndElement tag: String, namespaceURI: String?, qualifiedName: String?) {
        guard let attributes = stack.popLast() else { invalid = true; return }
        if tag == "text" {
            do { try draw(tag, attributes: attributes) }
            catch { invalid = true; parser.abortParsing() }
        }
    }
}

private class NoteAttachment: UIViewController {
    let name: String
    let bytes: Data?
    private let spinner = UIActivityIndicatorView(style: .medium)
    var moving: Bool { !UIAccessibility.isReduceMotionEnabled }
    var format: UTType { UTType(filenameExtension: (name as NSString).pathExtension) ?? .data }

    init(_ name: String, _ data: Data?) {
        self.name = (name as NSString).lastPathComponent
        bytes = data
        super.init(nibName: nil, bundle: nil)
        title = self.name
    }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        spinner.center = view.center
        spinner.autoresizingMask = [.flexibleLeftMargin, .flexibleRightMargin, .flexibleTopMargin, .flexibleBottomMargin]
        view.addSubview(spinner)
        spinner.startAnimating()
        navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in
            self?.close()
        })
        navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .action, primaryAction: UIAction { [weak self] _ in
            self?.share()
        })
        navigationItem.rightBarButtonItem?.accessibilityLabel = "Share original"
    }

    func ready() { spinner.stopAnimating() }

    func unavailable(_ reason: String) {
        ready()
        let error = UILabel()
        error.numberOfLines = 0
        error.font = .preferredFont(forTextStyle: .body)
        error.textColor = .secondaryLabel
        error.textAlignment = .center
        error.text = reason + "\nYou can still share the original file."
        error.frame = view.bounds.insetBy(dx: 32, dy: 0)
        error.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(error)
    }

    override var keyCommands: [UIKeyCommand]? {
        [UIKeyCommand(input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(close))]
    }
    override func accessibilityPerformEscape() -> Bool { close(); return true }

    @objc func close() {
        guard presentedViewController == nil, !isBeingDismissed else { return }
        dismiss(animated: moving)
    }

    func share(anchor: UIView? = nil) {
        guard let bytes, presentedViewController == nil else { return }
        let provider = NSItemProvider()
        provider.suggestedName = name
        provider.registerDataRepresentation(forTypeIdentifier: format.identifier, visibility: .all) { done in
            done(bytes, nil)
            return nil
        }
        let sheet = UIActivityViewController(activityItemsConfiguration: UIActivityItemsConfiguration(itemProviders: [provider]))
        if Bundle.main.object(forInfoDictionaryKey: "NSPhotoLibraryAddUsageDescription") == nil {
            sheet.excludedActivityTypes = [.saveToCameraRoll]
        }
        if let anchor {
            sheet.popoverPresentationController?.sourceView = anchor
            sheet.popoverPresentationController?.sourceRect = anchor.bounds
        } else {
            sheet.popoverPresentationController?.sourceItem = navigationItem.rightBarButtonItem
        }
        present(sheet, animated: moving)
    }
}

private final class NoteLightbox: NoteAttachment, UIScrollViewDelegate, UIGestureRecognizerDelegate {
    let picture = UIImageView()
    private let scroll = UIScrollView()
    private let tools = UIView()
    private let zoom = UIButton(type: .system)
    var diagram = false
    private var hostBackground = UIColor.black
    var edit: (() -> Void)?
    private let actionButton = UIButton(type: .system)
    private let exit = UIButton(type: .system)
    private var fitted = CGSize.zero
    private var zoomed: Bool { scroll.zoomScale > 1.001 }

    func open(from host: UIViewController, source: UIView?) {
        guard host.viewIfLoaded?.window != nil, host.presentedViewController == nil else { return }
        hostBackground = host.traitCollection.userInterfaceStyle == .dark ? .black : .white
        modalPresentationStyle = .fullScreen
        modalTransitionStyle = .crossDissolve
        overrideUserInterfaceStyle = .dark
        if #available(iOS 18, *), moving, let source = source as? UIImageView,
           let preview = source.image, source.window != nil, !source.bounds.isEmpty {
            if picture.image == nil { picture.image = preview }
            let options = UIViewController.Transition.ZoomOptions()
            options.interactiveDismissShouldBegin = { [weak self] context in
                guard let self else { return false }
                return context.willBegin && !zoomed && !scroll.isZooming && context.velocity.dy > abs(context.velocity.dx)
            }
            options.alignmentRectProvider = { [weak self] _ in
                guard let self, !zoomed, !picture.bounds.isEmpty else { return nil }
                return picture.convert(picture.bounds, to: view)
            }
            preferredTransition = .zoom(options: options) { [weak source, weak host] _ in
                guard let source, let root = host?.viewIfLoaded, source.image === preview,
                      source.isDescendant(of: root), !source.isHidden,
                      root.bounds.intersects(source.convert(source.bounds, to: root)) else { return nil }
                return source
            }
        } else {
            let swipe = UISwipeGestureRecognizer(target: self, action: #selector(close))
            swipe.direction = .down
            swipe.delegate = self
            scroll.addGestureRecognizer(swipe)
        }
        host.present(self, animated: moving)
    }

    func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        !zoomed && !scroll.isZooming
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = name == "Equation" && diagram ? hostBackground : .black
        view.accessibilityIdentifier = "note.lightbox"
        scroll.delegate = self
        scroll.maximumZoomScale = 6
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.showsVerticalScrollIndicator = false
        scroll.showsHorizontalScrollIndicator = false
        view.insertSubview(scroll, at: 0)
        scroll.addSubview(picture)
        picture.isAccessibilityElement = true
        picture.accessibilityLabel = name
        picture.accessibilityTraits = .image
        picture.contentMode = .scaleAspectFit
        let single = UITapGestureRecognizer(target: self, action: #selector(toggleTools))
        let double = UITapGestureRecognizer(target: self, action: #selector(doubleTap(_:)))
        double.numberOfTapsRequired = 2
        single.require(toFail: double)
        scroll.addGestureRecognizer(single)
        scroll.addGestureRecognizer(double)
        view.addSubview(tools)
        for button in [exit, zoom, actionButton] {
            var style = UIButton.Configuration.filled()
            style.cornerStyle = .capsule
            style.baseForegroundColor = .white
            style.baseBackgroundColor = UIColor(white: 0.15, alpha: 0.8)
            button.configuration = style
            tools.addSubview(button)
        }
        exit.configuration?.image = UIImage(systemName: "xmark")
        exit.accessibilityLabel = "Close image"
        exit.addTarget(self, action: #selector(close), for: .touchUpInside)
        if let edit {
            actionButton.configuration?.image = UIImage(systemName: "chevron.left.forwardslash.chevron.right")
            actionButton.accessibilityLabel = name == "Equation" ? "Edit equation source" : "Edit diagram source"
            actionButton.addAction(UIAction { [weak self] _ in
                guard let self else { return }
                dismiss(animated: moving, completion: edit)
            }, for: .touchUpInside)
        } else {
            actionButton.configuration?.image = UIImage(systemName: "square.and.arrow.up")
            actionButton.accessibilityLabel = "Share original"
            actionButton.isHidden = bytes == nil
            actionButton.addAction(UIAction { [weak self] _ in self?.share(anchor: self?.actionButton) }, for: .touchUpInside)
        }
        zoom.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            magnify(CGPoint(x: picture.bounds.midX, y: picture.bounds.midY))
        }, for: .touchUpInside)
        zoom.isEnabled = picture.image != nil
        if picture.image != nil { ready() }
        let vector = (name as NSString).pathExtension.lowercased() == "svg"
        guard let bytes else {
            if picture.image == nil { unavailable("Couldn’t preview this image.") }
            return
        }
        Task { [weak self] in
            let raster = await Task.detached(priority: .userInitiated) {
                vector ? NoteDrawing.render(bytes, maximum: 3072) : Self.decode(bytes)
            }.value
            guard let self else { return }
            guard let raster else {
                if picture.image == nil { unavailable("Couldn’t preview this image.") }
                return
            }
            ready()
            zoom.isEnabled = true
            picture.image = raster
            if !zoomed && !scroll.isZooming { fitted = .zero; view.setNeedsLayout() }
        }
    }

    private nonisolated static func decode(_ bytes: Data) -> UIImage? {
        let settings: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 4096,
            kCGImageSourceShouldCacheImmediately: true
        ]
        guard let source = CGImageSourceCreateWithData(bytes as CFData, nil),
              let identifier = CGImageSourceGetType(source), let type = UTType(identifier as String),
              type.conforms(to: .image), type != .svg, CGImageSourceGetCount(source) > 0,
              let frame = CGImageSourceCreateThumbnailAtIndex(source, CGImageSourceGetPrimaryImageIndex(source),
                                                             settings as CFDictionary) else { return nil }
        return UIImage(cgImage: frame)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        scroll.frame = view.bounds
        let frame = view.safeAreaLayoutGuide.layoutFrame
        tools.frame = CGRect(x: frame.minX + 12, y: frame.minY + 6, width: frame.width - 24, height: 44)
        exit.frame = CGRect(x: 0, y: 0, width: 44, height: 44)
        zoom.frame = CGRect(x: tools.bounds.width - 44, y: 0, width: 44, height: 44)
        actionButton.frame = zoom.frame.offsetBy(dx: -52, dy: 0)
        guard let size = picture.image?.size, size.width > 0, size.height > 0,
              !view.bounds.isEmpty, fitted != view.bounds.size else { return }
        fitted = view.bounds.size
        scroll.zoomScale = 1
        // Keep a diagram's first node below the controls at fit zoom.
        let safe = diagram ? CGSize(width: frame.width - 24,
            height: fitted.height - 2 * max(tools.frame.maxY + 12, view.safeAreaInsets.bottom)) : fitted
        let ratio = min(max(1, safe.width) / size.width, max(1, safe.height) / size.height)
        picture.frame = CGRect(x: 0, y: 0, width: ratio * size.width, height: ratio * size.height)
        scroll.contentSize = picture.bounds.size
        scrollViewDidZoom(scroll)
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { picture }

    func scrollViewDidZoom(_ scrollView: UIScrollView) {
        picture.center = CGPoint(x: max(fitted.width, scroll.contentSize.width) / 2,
                                 y: max(fitted.height, scroll.contentSize.height) / 2)
        if zoom.isSelected != zoomed || zoom.configuration?.image == nil {
            zoom.isSelected = zoomed
            zoom.configuration?.image = UIImage(systemName: zoomed ? "arrow.down.right.and.arrow.up.left" : "plus.magnifyingglass")
            zoom.accessibilityLabel = zoomed ? "Fit image" : "Zoom in"
        }
    }

    @objc private func toggleTools() {
        guard !UIAccessibility.isVoiceOverRunning, picture.image != nil else { return }
        UIView.animate(withDuration: moving ? 0.16 : 0, delay: 0,
                       options: [.beginFromCurrentState, .allowUserInteraction]) {
            self.tools.alpha = self.tools.alpha == 0 ? 1 : 0
        }
    }

    @objc private func doubleTap(_ tap: UITapGestureRecognizer) { magnify(tap.location(in: picture)) }

    private func magnify(_ point: CGPoint) {
        guard picture.image != nil else { return }
        if zoomed { scroll.setZoomScale(1, animated: moving); return }
        let w = fitted.width / 3, h = fitted.height / 3
        scroll.zoom(to: CGRect(x: point.x - w / 2, y: point.y - h / 2, width: w, height: h), animated: moving)
    }
}

private final class NotePDF: NoteAttachment, PDFViewDelegate {
    private let pdf = PDFView()
    private var key: String?
    private let number = UITextField()
    private let count = UILabel()
    private let previous = UIBarButtonItem()
    private let nextButton = UIBarButtonItem()

    override func viewDidLoad() {
        super.viewDidLoad()
        guard let bytes else { return }
        pdf.displayMode = .singlePageContinuous
        pdf.displayDirection = .vertical
        pdf.backgroundColor = .secondarySystemBackground
        pdf.accessibilityIdentifier = "note.pdf"
        pdf.delegate = self
        pdf.isFindInteractionEnabled = true
        pdf.translatesAutoresizingMaskIntoConstraints = false
        view.insertSubview(pdf, at: 0)
        let guide = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            pdf.leftAnchor.constraint(equalTo: guide.leftAnchor),
            pdf.topAnchor.constraint(equalTo: guide.topAnchor),
            pdf.rightAnchor.constraint(equalTo: guide.rightAnchor),
            pdf.bottomAnchor.constraint(equalTo: guide.bottomAnchor)
        ])
        pdf.isHidden = true
        Task { [weak self] in
            let (document, digest) = await Task.detached(priority: .userInitiated) {
                (PDFDocument(data: bytes), SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined())
            }.value
            guard let self else { return }
            guard let document, !document.isLocked, document.pageCount > 0 else {
                unavailable(document?.isLocked == true ? "This PDF is locked." : "Couldn’t preview this PDF.")
                return
            }
            show(document, digest: digest)
        }
    }

    private func show(_ document: PDFDocument, digest: String) {
        ready()
        previous.primaryAction = UIAction(image: UIImage(systemName: "chevron.up")) { [weak self] _ in self?.backPage() }
        previous.accessibilityLabel = "Previous page"
        nextButton.primaryAction = UIAction(image: UIImage(systemName: "chevron.down")) { [weak self] _ in self?.forwardPage() }
        nextButton.accessibilityLabel = "Next page"
        number.font = .monospacedDigitSystemFont(ofSize: 16, weight: .medium)
        number.textAlignment = .right
        number.keyboardType = .numberPad
        number.accessibilityLabel = "Page number"
        number.addAction(UIAction { [weak self] _ in self?.number.selectAll(nil) }, for: .editingDidBegin)
        number.addAction(UIAction { [weak self] _ in self?.jump() }, for: .editingDidEndOnExit)
        number.addAction(UIAction { [weak self] _ in self?.updatePage() }, for: .editingDidEnd)
        number.widthAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        number.heightAnchor.constraint(equalToConstant: 44).isActive = true
        count.text = "/ " + String(document.pageCount)
        let counter = UIStackView(arrangedSubviews: [number, count])
        counter.spacing = 5
        let page = UIBarButtonItem(customView: counter)
        let controls = UIToolbar()
        controls.items = [
            UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { [weak self] _ in self?.number.resignFirstResponder() }),
            .flexibleSpace(),
            UIBarButtonItem(title: "Go", primaryAction: UIAction { [weak self] _ in self?.jump() })
        ]
        controls.sizeToFit()
        number.inputAccessoryView = controls
        let search = UIBarButtonItem(systemItem: .search, primaryAction: UIAction { [weak self] _ in
            self?.pdf.findInteraction.presentFindNavigator(showingReplace: false)
        })
        let fit = UIBarButtonItem(image: UIImage(systemName: "arrow.left.and.right"), primaryAction: UIAction { [weak self] _ in
            self?.pdf.autoScales = true
        })
        fit.accessibilityLabel = "Fit width"
        toolbarItems = [previous, .flexibleSpace(), page, .flexibleSpace(), nextButton, .flexibleSpace(), fit, .flexibleSpace(), search]
        navigationController?.setToolbarHidden(false, animated: false)
        navigationController?.view.layoutIfNeeded()
        pdf.isHidden = false
        pdf.document = document
        pdf.autoScales = true
        pdf.layoutIfNeeded()
        key = digest
        if let mark = Self.places.first(where: { $0.digest == digest }),
           (0..<document.pageCount).contains(mark.index), let page = document.page(at: mark.index) {
            if mark.zoom > 1.001 { pdf.scaleFactor = pdf.scaleFactorForSizeToFit * mark.zoom }
            pdf.go(to: PDFDestination(page: page, at: mark.point))
        }
        NotificationCenter.default.addObserver(self, selector: #selector(updatePage), name: .PDFViewPageChanged, object: pdf)
        NotificationCenter.default.addObserver(self, selector: #selector(save), name: UIApplication.willResignActiveNotification, object: nil)
        updatePage()
        becomeFirstResponder()
    }

    // Store a page-space point and zoom relative to the fitted width, never
    // a pixel offset tied to a particular phone or a path that can be renamed.
    private struct Place: Codable {
        let digest: String
        let index: Int
        let point: CGPoint
        let zoom: CGFloat
    }
    private static let storageKey = "damai.notes.pdf.positions"
    private static var places: [Place] {
        guard let data = UserDefaults.standard.data(forKey: storageKey) else { return [] }
        return (try? JSONDecoder().decode([Place].self, from: data)) ?? []
    }

    @objc private func save() {
        guard let key, let document = pdf.document, let destination = pdf.currentDestination,
              let page = destination.page, pdf.scaleFactorForSizeToFit > 0 else { return }
        let mark = Place(digest: key, index: document.index(for: page), point: destination.point,
                         zoom: pdf.scaleFactor / pdf.scaleFactorForSizeToFit)
        let places = [mark] + Self.places.filter { $0.digest != key }.prefix(99)
        if let data = try? JSONEncoder().encode(places) { UserDefaults.standard.set(data, forKey: Self.storageKey) }
    }

    override func viewWillDisappear(_ animated: Bool) {
        save()
        super.viewWillDisappear(animated)
    }

    @objc private func updatePage() {
        guard let document = pdf.document, let current = pdf.currentPage else { return }
        let n = document.index(for: current) + 1
        if !number.isFirstResponder {
            number.text = String(n)
            number.textColor = .label
            number.accessibilityHint = "Enter a page from 1 to \(document.pageCount)"
        }
        previous.isEnabled = n > 1
        nextButton.isEnabled = n < document.pageCount
    }

    private func jump() {
        guard let document = pdf.document, let n = Int(number.text ?? ""), (1...document.pageCount).contains(n),
              let target = document.page(at: n - 1) else {
            number.textColor = .systemRed
            UIAccessibility.post(notification: .announcement, argument: number.accessibilityHint)
            return
        }
        number.resignFirstResponder()
        pdf.go(to: target)
        updatePage()
    }

    // Keep external URL actions inside the app’s normal web-link policy.
    func pdfViewWillClick(onLink sender: PDFView, with url: URL) {
        guard let url = Browser.webURL(url.absoluteString), presentedViewController == nil else { return }
        present(Browser.preview(url), animated: moving)
    }

    override var canBecomeFirstResponder: Bool { true }
    override var keyCommands: [UIKeyCommand]? {
        (super.keyCommands ?? []) + [
            UIKeyCommand(input: UIKeyCommand.inputPageUp, modifierFlags: [], action: #selector(backPage)),
            UIKeyCommand(input: UIKeyCommand.inputPageDown, modifierFlags: [], action: #selector(forwardPage)),
            UIKeyCommand(input: UIKeyCommand.inputHome, modifierFlags: [], action: #selector(firstPage)),
            UIKeyCommand(input: UIKeyCommand.inputEnd, modifierFlags: [], action: #selector(lastPage))
        ]
    }
    @objc private func backPage() { pdf.goToPreviousPage(nil) }
    @objc private func forwardPage() { pdf.goToNextPage(nil) }
    @objc private func firstPage() { pdf.goToFirstPage(nil) }
    @objc private func lastPage() { pdf.goToLastPage(nil) }
}

// AVPlayer seeks through an immutable in-memory snapshot, including while
// offline. Never write private vault bytes to a temporary playback file.
private final class NoteMovie: NoteAttachment {
    private var loader: LocalMedia?
    private let player = AVPlayerViewController()
    private var observation: NSKeyValueObservation?

    override func viewDidLoad() {
        super.viewDidLoad()
        guard let bytes else { return }
        let source = LocalMedia(bytes, format)
        loader = source
        let asset = AVURLAsset(url: URL(string: "damai-media://local/asset")!, options: [
            AVURLAssetReferenceRestrictionsKey: AVAssetReferenceRestrictions.forbidAll.rawValue
        ])
        asset.resourceLoader.setDelegate(source, queue: DispatchQueue(label: "app.zsheng.damai.media"))
        let item = AVPlayerItem(asset: asset)
        player.allowsPictureInPicturePlayback = false
        addChild(player)
        player.view.frame = view.bounds
        player.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.insertSubview(player.view, at: 0)
        player.didMove(toParent: self)
        observation = item.observe(\.status, options: [.new]) { [weak self] item, _ in
            Task { @MainActor in
                guard let self else { return }
                switch item.status {
                case .readyToPlay: self.ready()
                case .failed:
                    self.player.view.isHidden = true
                    self.unavailable("Couldn’t play this file.")
                default: break
                }
            }
        }
        player.player = AVPlayer(playerItem: item)
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        if navigationController?.isBeingDismissed == true { player.player?.pause() }
    }
}

private final class LocalMedia: NSObject, AVAssetResourceLoaderDelegate {
    private let bytes: Data
    private let type: UTType

    init(_ data: Data, _ type: UTType) {
        bytes = data
        self.type = type
    }

    func resourceLoader(_ resourceLoader: AVAssetResourceLoader,
                        shouldWaitForLoadingOfRequestedResource request: AVAssetResourceLoadingRequest) -> Bool {
        guard request.request.url?.absoluteString == "damai-media://local/asset" else { return false }
        if let info = request.contentInformationRequest {
            info.contentType = type.identifier
            info.contentLength = Int64(bytes.count)
            info.isByteRangeAccessSupported = true
        }
        if let range = request.dataRequest {
            let start = Int(range.currentOffset)
            guard start >= 0, start <= bytes.count, range.requestedLength >= 0 else { return false }
            let length = range.requestsAllDataToEndOfResource ? bytes.count - start : min(bytes.count - start, range.requestedLength)
            let offset = bytes.startIndex + start
            range.respond(with: bytes[offset..<(offset + length)])
        }
        request.finishLoading()
        return true
    }
}
#endif

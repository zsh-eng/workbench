#if os(iOS)
import UIKit
import PDFKit
import AVKit
import CryptoKit
import ImageIO
import UniformTypeIdentifiers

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

    // WebKit already rasterizes inline SVGs. Accept the rendered preview
    // separately so sharing can still deliver an untouched original.
    static func present(from host: UIViewController, name: String, image: UIImage,
                        original: Data? = nil, source: UIView? = nil) {
        let viewer = NoteLightbox(name, original)
        viewer.picture.image = image
        viewer.open(from: host, source: source)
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
    private let shareButton = UIButton(type: .system)
    private let exit = UIButton(type: .system)
    private var fitted = CGSize.zero
    private var zoomed: Bool { scroll.zoomScale > 1.001 }

    func open(from host: UIViewController, source: UIView?) {
        guard host.viewIfLoaded?.window != nil, host.presentedViewController == nil else { return }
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
        view.backgroundColor = .black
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
        for button in [exit, zoom, shareButton] {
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
        shareButton.configuration?.image = UIImage(systemName: "square.and.arrow.up")
        shareButton.accessibilityLabel = "Share original"
        shareButton.isHidden = bytes == nil
        shareButton.addAction(UIAction { [weak self] _ in self?.share(anchor: self?.shareButton) }, for: .touchUpInside)
        zoom.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            magnify(CGPoint(x: picture.bounds.midX, y: picture.bounds.midY))
        }, for: .touchUpInside)
        zoom.isEnabled = picture.image != nil
        if picture.image != nil { ready() }
        guard let bytes, format != .svg else {
            if picture.image == nil { unavailable("Couldn’t preview this image.") }
            return
        }
        Task { [weak self] in
            let raster = await Task.detached(priority: .userInitiated) {
                Self.decode(bytes)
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
        shareButton.frame = zoom.frame.offsetBy(dx: -52, dy: 0)
        guard let size = picture.image?.size, size.width > 0, size.height > 0,
              !view.bounds.isEmpty, fitted != view.bounds.size else { return }
        fitted = view.bounds.size
        scroll.zoomScale = 1
        let ratio = min(fitted.width / size.width, fitted.height / size.height)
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
        UIView.animate(withDuration: moving ? 0.16 : 0) { self.tools.alpha = self.tools.alpha == 0 ? 1 : 0 }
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
    private let page = UIBarButtonItem()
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
        page.primaryAction = UIAction { [weak self] _ in self?.jump() }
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
        page.title = "\(n) / \(document.pageCount)"
        page.accessibilityLabel = "PDF page \(n) of \(document.pageCount)"
        page.accessibilityHint = "Go to page"
        previous.isEnabled = n > 1
        nextButton.isEnabled = n < document.pageCount
    }

    private func jump() {
        guard let document = pdf.document, presentedViewController == nil else { return }
        let alert = UIAlertController(title: "Go to page", message: nil, preferredStyle: .alert)
        alert.addTextField { field in
            field.keyboardType = .numberPad
            field.placeholder = "1–\(document.pageCount)"
            field.accessibilityLabel = "Page number"
        }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        let go = UIAlertAction(title: "Go", style: .default) { [weak self, weak alert] _ in
            guard let n = Int(alert?.textFields?.first?.text ?? ""), (1...document.pageCount).contains(n),
                  let page = document.page(at: n - 1) else { return }
            self?.pdf.go(to: page)
        }
        alert.addAction(go)
        alert.preferredAction = go
        present(alert, animated: moving)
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

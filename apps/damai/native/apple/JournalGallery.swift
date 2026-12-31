#if os(iOS)
import UIKit
import ImageIO
import MapKit
import UniformTypeIdentifiers

// A cell only reads the visible mosaic's small, local previews. Keep both
// ImageIO decompression and the original file's integrity check off the UI.
actor JournalImages {
    static let shared = JournalImages()
    private let previews: NSCache<NSString, UIImage> = {
        let cache = NSCache<NSString, UIImage>()
        cache.totalCostLimit = 18 * 1024 * 1024
        return cache
    }()

    func image(_ file: JournalFile, in store: JournalLocal, preview: Bool, diameter: Int = 900) async throws -> UIImage {
        try Task.checkCancellation()
        let key = (store.home.path + "/" + file.digest + "/" + String(diameter)) as NSString
        if preview, let image = previews.object(forKey: key) { return image }
        let data = try await store.bytes(file)
        try Task.checkCancellation()
        return try autoreleasepool {
            let options = [kCGImageSourceShouldCache: false] as CFDictionary
            let thumbnail: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: preview ? diameter : 3072,
                kCGImageSourceShouldCacheImmediately: true
            ]
            guard let source = CGImageSourceCreateWithData(data as CFData, options),
                  let type = CGImageSourceGetType(source), UTType(type as String)?.conforms(to: .image) == true,
                  let frame = CGImageSourceCreateThumbnailAtIndex(source, CGImageSourceGetPrimaryImageIndex(source),
                                                                 thumbnail as CFDictionary)
            else { throw JournalProblem.corrupt }
            let image = UIImage(cgImage: frame)
            if preview { previews.setObject(image, forKey: key, cost: frame.bytesPerRow * frame.height) }
            return image
        }
    }
}

@MainActor
final class JournalGallery: UIView {
    static let coordinateFont = UIFont.monospacedDigitSystemFont(ofSize: 13, weight: .regular)
    static func coordinates(_ lat: Double, _ lon: Double) -> String {
        String(format: "%.5f, %.5f", lat, lon)
    }
    static let coordinatesFromBottom: CGFloat = 17

    private final class Tile: UIButton {
        let cover = UIImageView()
    }
    private var tiles = [Tile]()
    private var requests = [Int: Task<Void, Never>]()
    private var pending = [Int: () -> Void]()
    private var place: JournalPlaceCard?
    private var widePair = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        layer.cornerRadius = 15
        layer.cornerCurve = .continuous
        clipsToBounds = true
    }

    required init?(coder: NSCoder) { fatalError() }

    deinit { requests.values.forEach { $0.cancel() } }

    func clear() {
        requests.values.forEach { $0.cancel() }
        requests.removeAll()
        pending.removeAll()
        tiles.removeAll()
        place = nil
        subviews.forEach { $0.removeFromSuperview() }
    }

    private func loadTile(_ index: Int, _ file: JournalFile, store: JournalLocal, show: @escaping (UIImage) -> Void) {
        requests[index] = Task { [weak self] in
            let image = try? await JournalImages.shared.image(file, in: store, preview: true)
            guard let self, !Task.isCancelled, tiles.indices.contains(index) else { return }
            requests[index] = nil
            if let image { show(image) }
            else {
                tiles[index].setImage(JournalChrome.symbol("icloud.and.arrow.down"), for: .normal)
                pending[index] = { [weak self] in self?.loadTile(index, file, store: store, show: show) }
            }
        }
    }
    func retryPhotos() {
        let retries = pending.values
        pending.removeAll()
        for retry in retries { retry() }
    }

    func show(_ body: JournalBody, store: JournalLocal, host: UIViewController, previewPin: Bool = false) {
        clear()
        switch body.kind {
        case .photos:
            guard let photos = body.photos, (1...12).contains(photos.count) else { return }
            widePair = photos.count == 2 && photos.allSatisfy { $0.width * 2 > $0.height * 3 }
            for (i, photo) in photos.prefix(5).enumerated() {
                let tile = Tile(type: .custom)
                tile.frame = bounds
                tile.accessibilityIdentifier = "journal.photo.\(i)"
                tile.accessibilityLabel = "Photo \(i + 1) of \(photos.count)"
                tile.backgroundColor = .tertiarySystemFill
                tile.clipsToBounds = true
                tile.tintColor = .secondaryLabel
                tile.setImage(JournalChrome.symbol("photo"), for: .normal)
                addSubview(tile)
                tiles.append(tile)
                let cover = tile.cover
                cover.frame = tile.bounds
                cover.contentMode = .scaleAspectFill
                cover.clipsToBounds = true
                cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
                tile.addSubview(cover)
                if i == 4, photos.count > 5 {
                    let more = UILabel(frame: tile.bounds)
                    more.text = "+\(photos.count - 5)"
                    more.textAlignment = .center
                    more.font = .systemFont(ofSize: 23, weight: .semibold)
                    more.textColor = .white
                    more.backgroundColor = UIColor.black.withAlphaComponent(0.36)
                    more.autoresizingMask = [.flexibleWidth, .flexibleHeight]
                    tile.addSubview(more)
                    tile.accessibilityHint = "Swipe through the gallery for \(photos.count - 5) more photos."
                }
                let showPreview: (UIImage) -> Void = { [weak tile, weak cover] image in
                    cover?.image = image
                    tile?.setImage(nil, for: .normal)
                }
                tile.addAction(UIAction { [weak self, weak tile, weak host] _ in
                    guard let host else { return }
                    let viewer = JournalLightbox(photos: photos, index: i, store: store)
                    // The preview may have arrived between initial display and the tap.
                    viewer.restorePreview = showPreview
                    viewer.open(from: host) { [weak self, weak tile] page in
                        // Reuse replaces every tile. Page six and beyond have no visible source.
                        guard let self, let tile, tiles.indices.contains(i), tiles[i] === tile,
                              tiles.indices.contains(page) else { return nil }
                        return tiles[page].cover
                    }
                }, for: .touchUpInside)
                loadTile(i, photo.preview, store: store, show: showPreview)
            }
        case .place:
            guard let lat = body.latitude, let lon = body.longitude else { return }
            let center = CLLocationCoordinate2D(latitude: lat, longitude: lon)
            guard CLLocationCoordinate2DIsValid(center) else { return }
            let card = JournalPlaceCard(center: center, label: body.label, automatic: previewPin)
            place = card
            addSubview(card)
        default: return
        }
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        place?.frame = bounds
        // A large lead portrait plus two smaller photos, or balanced rows.
        let w = bounds.width, h = bounds.height
        guard w > 4, h > 4, !tiles.isEmpty else { return }
        let seam: CGFloat = 1.5
        let half = floor((h - seam) / 2)
        if tiles.count == 3 {
            let x = floor(w * 0.59)
            tiles[0].frame = CGRect(x: 0, y: 0, width: x - seam, height: h)
            tiles[1].frame = CGRect(x: x, y: 0, width: w - x, height: half)
            tiles[2].frame = CGRect(x: x, y: half + seam, width: w - x, height: h - half - seam)
            return
        }
        let rows = tiles.count > 2 || widePair ? 2 : 1
        let first = rows == 1 ? tiles.count : tiles.count / 2
        for (i, tile) in tiles.enumerated() {
            let top = i < first, count = top ? first : tiles.count - first
            let column = top ? i : i - first
            let width = (w + seam) / CGFloat(count)
            let x = floor(CGFloat(column) * width)
            let end = column + 1 == count ? w : floor(CGFloat(column + 1) * width) - seam
            tile.frame = CGRect(x: x, y: top ? 0 : half + seam, width: end - x,
                                height: rows == 1 ? h : (top ? half : h - half - seam))
        }
    }

    // Called only when the user has chosen to preview a pin with Apple Maps.
    static func prepareMap(at center: CLLocationCoordinate2D, traits: UITraitCollection) {
        JournalMapSnapshots.shared.request(center, traits: traits, trigger: .user)
    }
}

@MainActor
final class JournalLightbox: UIPageViewController, UIPageViewControllerDataSource, UIPageViewControllerDelegate {
    var restorePreview: ((UIImage) -> Void)?
    private let photos: [JournalPhoto]
    private let store: JournalLocal
    private var index: Int
    private let initialIndex: Int
    private weak var initialPreview: UIImage?
    private var paging = false
    private let count = UILabel()
    private let close = JournalChrome.button("xmark", "Close", "journal.gallery.close")
    private let share = JournalChrome.button("square.and.arrow.up", "Share photo", "journal.gallery.share")

    init(photos: [JournalPhoto], index: Int, store: JournalLocal) {
        self.photos = photos
        self.index = index
        initialIndex = index
        self.store = store
        super.init(transitionStyle: .scroll, navigationOrientation: .horizontal, options: [.interPageSpacing: 12])
        modalPresentationStyle = .fullScreen
        modalTransitionStyle = .crossDissolve
        overrideUserInterfaceStyle = .dark
    }

    required init?(coder: NSCoder) { fatalError() }
    // The source is a verified local thumbnail, never a snapshot of the composer
    // or the whole message. A full-screen presenter may be detached until dismissal.
    func open(from host: UIViewController, thumbnail: @escaping (Int) -> UIImageView?) {
        guard host.presentedViewController == nil, host.viewIfLoaded?.window != nil else { return }
        let source: (Int) -> UIImageView? = { [weak host] page in
            guard let root = host?.viewIfLoaded, let tile = thumbnail(page), tile.image != nil,
                  !tile.bounds.isEmpty, tile.isDescendant(of: root) else { return nil }
            var ancestor: UIView? = tile
            while let view = ancestor {
                guard !view.isHidden, view.alpha > 0.01 else { return nil }
                if view === root || view.clipsToBounds {
                    let visible = (view as? UIScrollView).map { view.bounds.inset(by: $0.adjustedContentInset) } ?? view.bounds
                    guard visible.contains(tile.convert(tile.bounds, to: view).insetBy(dx: 0.5, dy: 0.5)) else { return nil }
                }
                if view === root { return tile }
                ancestor = view.superview
            }
            return nil
        }
        if #available(iOS 18, *), JournalChrome.moving, let tile = source(index) {
            initialPreview = tile.image
            let options = UIViewController.Transition.ZoomOptions()
            options.interactiveDismissShouldBegin = { [weak self] context in
                context.willBegin && self?.canDismiss(context.velocity) == true
            }
            options.alignmentRectProvider = { [weak self] _ in
                guard let self, let page = currentPage else { return nil }
                return page.photoFrame(in: view)
            }
            preferredTransition = .zoom(options: options) { [weak self] _ in
                guard let self, JournalChrome.moving, !paging else { return nil }
                return source(index)
            }
        }
        host.present(self, animated: JournalChrome.moving)
    }

    private var currentPage: JournalPhotoPage? { viewControllers?.first as? JournalPhotoPage }

    private func canDismiss(_ velocity: CGVector) -> Bool {
        JournalChrome.moving && !paging && presentedViewController == nil && velocity.dy > abs(velocity.dx)
            && currentPage?.atRest == true
    }

    override var keyCommands: [UIKeyCommand]? {
        [UIKeyCommand(input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(closeViewer))]
    }

    @objc private func closeViewer() {
        guard presentedViewController == nil, !isBeingDismissed else { return }
        dismiss(animated: JournalChrome.moving)
    }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
    override var prefersStatusBarHidden: Bool { close.alpha == 0 }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        dataSource = self
        delegate = self
        setViewControllers([page(index)], direction: .forward, animated: false)
        count.font = .monospacedDigitSystemFont(ofSize: 15, weight: .medium)
        count.textColor = .white
        count.textAlignment = .center
        count.layer.cornerRadius = 16
        count.clipsToBounds = true
        count.backgroundColor = UIColor.black.withAlphaComponent(0.46)
        for control in [close, count, share] { view.addSubview(control) }
        close.addAction(UIAction { [weak self] _ in self?.closeViewer() }, for: .touchUpInside)
        share.showsMenuAsPrimaryAction = true
        share.menu = UIMenu(children: [
            UIAction(title: "Share a copy", subtitle: "Up to 3,072 pixels", image: UIImage(systemName: "photo")) { [weak self] _ in
                self?.sharePhoto(original: false)
            },
            UIAction(title: "Share original", subtitle: "May include location and camera details",
                     image: UIImage(systemName: "doc")) { [weak self] _ in self?.sharePhoto(original: true) }
        ])
        update()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let safe = view.safeAreaLayoutGuide.layoutFrame
        close.frame = CGRect(x: safe.minX + 12, y: safe.minY + 4, width: 44, height: 44)
        share.frame = CGRect(x: safe.maxX - 56, y: close.frame.minY, width: 44, height: 44)
        count.frame = CGRect(x: safe.midX - 44, y: close.center.y - 16, width: 88, height: 32)
    }

    override func accessibilityPerformEscape() -> Bool {
        closeViewer()
        return true
    }

    private func update() {
        count.text = "\(index + 1) of \(photos.count)"
        share.isEnabled = currentPage?.picture != nil
    }

    private func page(_ i: Int) -> JournalPhotoPage {
        let page = JournalPhotoPage(photo: photos[i], index: i, store: store)
        if i == initialIndex {
            page.previewReady = restorePreview
            page.seed(initialPreview)
        }
        page.ready = { [weak self] in self?.update() }
        page.toggle = { [weak self] in
            guard let self, !UIAccessibility.isVoiceOverRunning else { return }
            let alpha: CGFloat = self.close.alpha == 0 ? 1 : 0
            JournalChrome.animate({
                for control in [self.close, self.count, self.share] { control.alpha = alpha }
                self.setNeedsStatusBarAppearanceUpdate()
            }, duration: 0.22, bounce: 1)
        }
        return page
    }

    func pageViewController(_ pager: UIPageViewController, viewControllerBefore current: UIViewController) -> UIViewController? {
        guard let current = current as? JournalPhotoPage, current.index > 0 else { return nil }
        return page(current.index - 1)
    }

    func pageViewController(_ pager: UIPageViewController, viewControllerAfter current: UIViewController) -> UIViewController? {
        guard let current = current as? JournalPhotoPage, current.index + 1 < photos.count else { return nil }
        return page(current.index + 1)
    }

    func pageViewController(_ pager: UIPageViewController, willTransitionTo pendingViewControllers: [UIViewController]) {
        paging = true
    }

    func pageViewController(_ pager: UIPageViewController, didFinishAnimating finished: Bool,
                            previousViewControllers: [UIViewController], transitionCompleted completed: Bool) {
        paging = false
        if let currentPage { index = currentPage.index }
        update()
    }

    private func sharePhoto(original: Bool) {
        guard !paging, let current = currentPage, current.index == index,
              let picture = current.picture else { return }
        if !original {
            presentShare(UIActivityViewController(activityItems: [picture], applicationActivities: nil))
            return
        }
        let photo = photos[index], provider = NSItemProvider()
        let format = UTType(mimeType: photo.file.type) ?? .image
        provider.suggestedName = (photo.name as NSString).lastPathComponent
        // Supply the original HEIC/JPEG, including its metadata, only on a
        // share request. No unprotected temporary copies in the app sandbox.
        provider.registerDataRepresentation(forTypeIdentifier: format.identifier, visibility: .all) { [store] done in
            Task {
                do { done(try await store.bytes(photo.file), nil) }
                catch { done(nil, error) }
            }
            return nil
        }
        presentShare(UIActivityViewController(activityItemsConfiguration: UIActivityItemsConfiguration(itemProviders: [provider])))
    }

    private func presentShare(_ sheet: UIActivityViewController) {
        if Bundle.main.object(forInfoDictionaryKey: "NSPhotoLibraryAddUsageDescription") == nil {
            sheet.excludedActivityTypes = [.saveToCameraRoll]
        }
        sheet.popoverPresentationController?.sourceView = share
        sheet.popoverPresentationController?.sourceRect = share.bounds
        present(sheet, animated: JournalChrome.moving)
    }
}

@MainActor
private final class JournalPhotoPage: UIViewController, UIScrollViewDelegate {
    let index: Int
    var previewReady: ((UIImage) -> Void)?
    var toggle: (() -> Void)?
    var ready: (() -> Void)?
    var picture: UIImage? { available ? image.image : nil }
    private var available = false
    private let photo: JournalPhoto
    private let store: JournalLocal
    private let scroll = UIScrollView()
    private let image = UIImageView()
    private let retry = UIButton(type: .system)
    private let spinner = UIActivityIndicatorView(style: .medium)
    private var loading: Task<Void, Never>?
    private var viewport = CGSize.zero

    init(photo: JournalPhoto, index: Int, store: JournalLocal) {
        self.photo = photo
        self.store = store
        self.index = index
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        scroll.delegate = self
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.maximumZoomScale = 6
        scroll.showsHorizontalScrollIndicator = false
        scroll.showsVerticalScrollIndicator = false
        view.addSubview(scroll)
        scroll.addSubview(image)
        image.contentMode = .scaleAspectFit
        image.isAccessibilityElement = true
        image.accessibilityTraits = .image
        image.accessibilityLabel = photo.name.isEmpty ? "Photo \(index + 1)" : photo.name
        let single = UITapGestureRecognizer(target: self, action: #selector(tap))
        let double = UITapGestureRecognizer(target: self, action: #selector(zoom(_:)))
        double.numberOfTapsRequired = 2
        single.require(toFail: double)
        scroll.addGestureRecognizer(single)
        scroll.addGestureRecognizer(double)
        retry.configuration = .tinted()
        retry.configuration?.cornerStyle = .capsule
        retry.tintColor = .white
        retry.isHidden = true
        retry.addAction(UIAction { [weak self] _ in self?.loadPhoto() }, for: .touchUpInside)
        view.addSubview(spinner)
        view.addSubview(retry)
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        if !available { loadPhoto() }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        loading?.cancel()
        available = false
        image.image = nil
        scroll.zoomScale = 1
    }

    // Show the tapped preview during presentation. It never enables sharing.
    func seed(_ preview: UIImage?) { image.image = preview }

    var atRest: Bool {
        scroll.zoomScale == scroll.minimumZoomScale && !scroll.isZooming && !scroll.isZoomBouncing
            && !scroll.isDragging && !scroll.isDecelerating
    }

    func photoFrame(in container: UIView) -> CGRect? {
        guard atRest, image.image != nil, !image.bounds.isEmpty, image.isDescendant(of: container) else { return nil }
        return image.convert(image.bounds, to: container)
    }

    private func loadPhoto() {
        loading?.cancel()
        retry.isHidden = true
        if image.image == nil { spinner.startAnimating() }
        loading = Task { [weak self, photo, store] in
            if let preview = try? await JournalImages.shared.image(photo.preview, in: store, preview: true) {
                guard !Task.isCancelled else { return }
                self?.display(preview)
                self?.previewReady?(preview)
            }
            do {
                let original = try await JournalImages.shared.image(photo.file, in: store, preview: false)
                guard !Task.isCancelled else { return }
                self?.display(original)
                self?.available = true
            } catch {
                guard !Task.isCancelled else { return }
                self?.retry.configuration?.title = self?.image.image == nil ? "Photo unavailable · Retry" : "Preview only · Retry original"
                self?.spinner.stopAnimating()
                self?.retry.isHidden = false
            }
            self?.ready?()
        }
    }

    private func display(_ picture: UIImage) {
        spinner.stopAnimating()
        image.image = picture
        if scroll.zoomScale == 1 { fit() }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        scroll.frame = view.bounds
        spinner.center = scroll.center
        if view.bounds.size != viewport {
            viewport = view.bounds.size
            scroll.zoomScale = 1
            fit()
        }
        retry.frame = CGRect(x: view.bounds.midX - 136, y: view.safeAreaLayoutGuide.layoutFrame.maxY - 60, width: 272, height: 44)
    }

    private func fit() {
        guard let size = image.image?.size else { return }
        let scale = min(viewport.width / size.width, viewport.height / size.height)
        image.frame = CGRect(x: 0, y: 0, width: size.width * scale, height: size.height * scale)
        scroll.contentSize = image.bounds.size
        scrollViewDidZoom(scroll)
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { image }

    func scrollViewDidZoom(_ scrollView: UIScrollView) {
        image.center = CGPoint(x: max(viewport.width, scroll.contentSize.width) / 2,
                               y: max(viewport.height, scroll.contentSize.height) / 2)
    }

    @objc private func tap() { toggle?() }

    @objc private func zoom(_ sender: UITapGestureRecognizer) {
        guard image.image != nil else { return }
        if scroll.zoomScale > 1 {
            scroll.setZoomScale(1, animated: JournalChrome.moving)
        } else {
            let point = sender.location(in: image)
            let w = viewport.width / 3, h = viewport.height / 3
            scroll.zoom(to: CGRect(x: point.x - w / 2, y: point.y - h / 2, width: w, height: h),
                        animated: JournalChrome.moving)
        }
    }
}

// Picker, visible Journal pins and explicit taps share a small memory-only cache.
// Imported coordinates require a tap. No geocoding or location access on scroll.
@MainActor
private final class JournalMapSnapshots: NSObject {
    static let shared = JournalMapSnapshots()
    enum Trigger { case cached, visible, user }
    static let cooldown: Duration = .seconds(4)
    private final class Render {
        let key: String
        var deadline: Task<Void, Never>?
        var retryAfter: ContinuousClock.Instant?
        var loader: MKMapSnapshotter?
        var snapshot: MKMapSnapshotter.Snapshot?
        let cards = NSHashTable<JournalPlaceCard>.weakObjects()

        init(_ key: String) { self.key = key }
    }
    private var recent = [Render]()

    override init() {
        super.init()
        for event in [UIApplication.didEnterBackgroundNotification, UIApplication.didReceiveMemoryWarningNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(clear), name: event, object: nil)
        }
    }

    @objc private func clear() {
        for render in recent { finish(render, with: nil) }
    }

    func detach(_ card: JournalPlaceCard) {
        for render in recent { render.cards.remove(card) }
    }

    private func finish(_ render: Render, with result: MKMapSnapshotter.Snapshot?, failed: Bool = false) {
        render.deadline?.cancel()
        render.deadline = nil
        let loader = render.loader
        render.loader = nil
        render.snapshot = result
        if result == nil {
            if failed { render.retryAfter = .now.advanced(by: Self.cooldown) }
            else { recent.removeAll { $0 === render } }
            loader?.cancel()
        }
        for card in render.cards.allObjects { card.display(result, retry: failed) }
        render.cards.removeAllObjects()
    }

    func request(_ center: CLLocationCoordinate2D, traits: UITraitCollection, trigger: Trigger, card: JournalPlaceCard? = nil) {
        let key = "\(center.latitude):\(center.longitude):\(traits.userInterfaceStyle.rawValue):" +
                  "\(traits.displayScale):\(traits.accessibilityContrast.rawValue)"
        if let found = recent.first(where: { $0.key == key }) {
            if let snapshot = found.snapshot { card?.display(snapshot); return }
            if found.loader != nil {
                if let card { card.loading(); found.cards.add(card) }
                return
            }
            guard trigger != .cached else { return }
            if trigger == .visible, let retry = found.retryAfter, retry > .now {
                card?.display(nil, retry: true)
                return
            }
            recent.removeAll { $0 === found }
        }
        guard trigger != .cached else { return }
        guard CLLocationCoordinate2DIsValid(center), abs(center.latitude) < 85.05,
              UIApplication.shared.applicationState != .background else {
            card?.display(nil)
            return
        }
        if recent.count >= 8, let oldest = recent.first(where: { $0.loader == nil }) ?? recent.first {
            finish(oldest, with: nil)
        }
        let settings = MKMapSnapshotter.Options()
        settings.size = CGSize(width: 286, height: 126)
        settings.traitCollection = traits
        settings.region = MKCoordinateRegion(center: center, latitudinalMeters: 380, longitudinalMeters: 765)
        settings.preferredConfiguration = MKStandardMapConfiguration(elevationStyle: .flat, emphasisStyle: .muted)
        let render = Render(key)
        if let card { card.loading(); render.cards.add(card) }
        let loader = MKMapSnapshotter(options: settings)
        render.loader = loader
        recent.append(render)
        render.deadline = Task { [weak self, weak render] in
            do { try await Task.sleep(for: .seconds(8)) } catch { return }
            guard let render, render.loader != nil else { return }
            self?.finish(render, with: nil, failed: true)
        }
        loader.start { [weak self, weak render] result, _ in
            guard let render, render.loader != nil else { return }
            self?.finish(render, with: result, failed: result == nil)
        }
    }
}

@MainActor
private final class JournalPlaceCard: UIView {
    private let centerPoint: CLLocationCoordinate2D
    private let open = UIButton(type: .custom)
    private let preview = UIButton(type: .custom)
    private let map = UIImageView()
    private let pin = UIImageView(image: JournalChrome.symbol("mappin.circle.fill", size: 35, weight: .semibold))
    private let hint = UILabel(), title = UILabel(), coordinates = UILabel()
    private let arrow = UIImageView(image: JournalChrome.symbol("arrow.up.forward", size: 13, weight: .semibold))
    private var point = CGPoint(x: 0.5, y: 0.5)

    private let automatic: Bool
    private var pending: Task<Void, Never>?
    private var viewport: NSKeyValueObservation?
    private var retried = false

    init(center: CLLocationCoordinate2D, label: String?, automatic: Bool) {
        centerPoint = center
        self.automatic = automatic
        super.init(frame: .zero)
        title.text = JournalPlaceLabel.first(label) ?? "Pinned location"
        title.font = .systemFont(ofSize: 15, weight: .semibold)
        title.textColor = JournalChrome.ink
        coordinates.text = JournalGallery.coordinates(center.latitude, center.longitude)
        coordinates.font = JournalGallery.coordinateFont
        coordinates.textColor = JournalChrome.time
        arrow.tintColor = JournalChrome.time
        open.accessibilityLabel = "Open \(title.text ?? "pin") in Maps"
        open.accessibilityValue = coordinates.text
        open.accessibilityIdentifier = "journal.place.open"
        open.addTarget(self, action: #selector(openMaps), for: .touchUpInside)
        open.addSubview(title)
        open.addSubview(coordinates)
        open.addSubview(arrow)
        addSubview(open)
        preview.backgroundColor = JournalChrome.time.withAlphaComponent(0.1)
        preview.accessibilityIdentifier = "journal.place.preview"
        preview.addTarget(self, action: #selector(load), for: .touchUpInside)
        pin.preferredSymbolConfiguration = UIImage.SymbolConfiguration(paletteColors: [.white, .systemRed])
        pin.contentMode = .scaleAspectFit
        pin.layer.shadowOpacity = 0.2
        pin.layer.shadowOffset = CGSize(width: 0, height: 2)
        pin.layer.shadowRadius = 3
        hint.font = .systemFont(ofSize: 14, weight: .medium)
        hint.textColor = JournalChrome.action
        hint.adjustsFontSizeToFitWidth = true
        hint.textAlignment = .center
        preview.addSubview(map)
        preview.addSubview(pin)
        preview.addSubview(hint)
        addSubview(preview)
        registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitDisplayScale.self, UITraitAccessibilityContrast.self]) {
            (card: JournalPlaceCard, _) in card.refresh()
        }
        NotificationCenter.default.addObserver(self, selector: #selector(resume),
                                               name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        refresh()
    }

    @objc private func resume() {
        if window != nil, automatic, map.image == nil, preview.isEnabled { refresh() }
    }

    private func cancelWait() {
        viewport = nil
        pending?.cancel()
        pending = nil
    }

    private func refresh() {
        cancelWait()
        JournalMapSnapshots.shared.detach(self)
        map.image = nil
        point = CGPoint(x: 0.5, y: 0.5)
        retried = false
        preview.isEnabled = true
        preview.accessibilityLabel = "Load preview with Apple Maps"
        hint.isHidden = false
        hint.text = automatic ? "Loading map…" : "Preview with Apple Maps"
        setNeedsLayout()
        guard window != nil else { return }
        // Reuse the picker's result immediately, even when still in flight.
        JournalMapSnapshots.shared.request(centerPoint, traits: traitCollection, trigger: .cached, card: self)
        schedule()
    }

    // Being configured by a table prefetch is not an appearance. Wait briefly
    // for a flick to settle before sending visible, confirmed pins to MapKit.
    private func schedule(after delay: Duration = .milliseconds(180)) {
        guard automatic, window != nil, map.image == nil, preview.isEnabled, pending == nil else { return }
        pending = Task { [weak self] in
            do { try await Task.sleep(for: delay) } catch { return }
            guard !Task.isCancelled, let self else { return }
            pending = nil
            loadIfVisible()
        }
    }

    private func loadIfVisible() {
        guard window != nil, UIApplication.shared.applicationState == .active else { return }
        var parent = superview
        while let view = parent {
            guard !view.isHidden, view.alpha > 0.01 else { return }
            if let scroll = view as? UIScrollView {
                if scroll.isDragging || scroll.isDecelerating { schedule(); return }
                let visible = scroll.bounds.inset(by: scroll.adjustedContentInset)
                if !visible.intersects(preview.convert(preview.bounds, to: scroll)) {
                    // A long caption can enter the viewport before its pin.
                    if viewport == nil {
                        viewport = scroll.observe(\.contentOffset) { [weak self] _, _ in
                            MainActor.assumeIsolated { self?.schedule() }
                        }
                    }
                    return
                }
            }
            parent = view.superview
        }
        viewport = nil
        JournalMapSnapshots.shared.request(centerPoint, traits: traitCollection, trigger: .visible, card: self)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        let w = bounds.width, h = max(0, bounds.height - 52)
        preview.frame = CGRect(x: 0, y: 0, width: w, height: h)
        map.frame = preview.bounds
        pin.frame = CGRect(x: w * point.x - 20, y: h * point.y - (map.image == nil ? 32 : 40), width: 40, height: 40)
        hint.frame = CGRect(x: 0, y: h / 2 + 12, width: w, height: 21)
        open.frame = CGRect(x: 0, y: h, width: w, height: 52)
        title.frame = CGRect(x: 9, y: 5, width: max(0, w - 40), height: 19)
        arrow.frame = CGRect(x: w - 25, y: 7, width: 15, height: 15)
        coordinates.frame = CGRect(x: 9, y: open.bounds.height - JournalGallery.coordinatesFromBottom - 10,
                                   width: max(0, w - 18), height: 20)
        coordinates.adjustsFontSizeToFitWidth = true
    }

    @objc private func load() {
        guard map.image == nil else { openMaps(); return }
        cancelWait()
        retried = true
        JournalMapSnapshots.shared.request(centerPoint, traits: traitCollection, trigger: .user, card: self)
    }

    func loading() {
        cancelWait()
        hint.text = "Loading map…"
        preview.accessibilityLabel = hint.text
        preview.isEnabled = false
    }

    func display(_ result: MKMapSnapshotter.Snapshot?, retry: Bool = false) {
        cancelWait()
        preview.isEnabled = true
        guard let result, case let marker = result.point(for: centerPoint),
              CGRect(origin: .zero, size: result.image.size).contains(marker) else {
            hint.text = "Map unavailable · Retry"
            preview.accessibilityLabel = "Retry Apple Maps preview"
            if retry, !retried {
                retried = true
                schedule(after: JournalMapSnapshots.cooldown)
            }
            return
        }
        point = CGPoint(x: marker.x / result.image.size.width, y: marker.y / result.image.size.height)
        hint.isHidden = true
        map.image = result.image
        preview.accessibilityLabel = open.accessibilityLabel
        setNeedsLayout()
    }

    @objc private func openMaps() {
        let item: MKMapItem
        if #available(iOS 26, *) {
            item = MKMapItem(location: CLLocation(latitude: centerPoint.latitude, longitude: centerPoint.longitude), address: nil)
        } else {
            item = MKMapItem(placemark: MKPlacemark(coordinate: centerPoint))
        }
        item.name = title.text
        if !item.openInMaps() {
            title.text = "Maps unavailable"
            UIAccessibility.post(notification: .announcement, argument: title.text)
        }
    }
}
#endif

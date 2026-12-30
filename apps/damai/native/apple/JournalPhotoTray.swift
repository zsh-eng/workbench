#if os(iOS)
import Photos
import PhotosUI
import UIKit

// The tray only chooses assets. The composer owns the caption and imports
// originals, one at a time, after the sheet has finished dismissing.
@MainActor
final class JournalPhotoTray: UIViewController, UISheetPresentationControllerDelegate,
                              UICollectionViewDataSource, UICollectionViewDelegateFlowLayout,
                              UICollectionViewDataSourcePrefetching, PHPhotoLibraryChangeObserver {
    var selected: ([PHAsset]) -> Void = { _ in }
    var useSystem: () -> Void = {}
    var camera: () -> Void = {}
    var location: () -> Void = {}
    var document: () -> Void = {}
    var cancelled: () -> Void = {}
    var allowsOtherKinds = true

    private let limit: Int
    private let flow: UICollectionViewFlowLayout
    private let grid: UICollectionView
    private let heading = UILabel()
    private let action = UIButton(type: .system)
    private let limited = UIButton(type: .system)
    private let tabs = UIStackView()
    private let add = UIButton(type: .system)
    private let tick = UISelectionFeedbackGenerator()
    private var completed = false
    private var suspended = false

    private var access = PHAuthorizationStatus.notDetermined
    private var readable: Bool { access == .authorized || access == .limited }
    private var assets: PHFetchResult<PHAsset>?
    private var chosen = [PHAsset]()
    private var count: Int { assets?.count ?? 0 }
    private var loading: Bool { readable && assets == nil && limit > 0 }
    private var library: PHPhotoLibrary?
    private let queries = DispatchQueue(label: "app.zsheng.damai.recent-photos", qos: .userInitiated)
    private var generation = 0
    private var manager: PHCachingImageManager?
    private var warm = [IndexPath: PHAsset]()
    private var pixels = CGSize.zero
    private let options: PHImageRequestOptions = {
        let options = PHImageRequestOptions()
        options.isNetworkAccessAllowed = false
        options.deliveryMode = .opportunistic
        options.resizeMode = .fast
        return options
    }()

    init(limit: Int) {
        self.limit = min(12, max(0, limit))
        let layout = UICollectionViewFlowLayout()
        flow = layout
        grid = UICollectionView(frame: .zero, collectionViewLayout: layout)
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .pageSheet
        if let sheet = sheetPresentationController {
            sheet.detents = [.medium(), .large()]
            sheet.prefersGrabberVisible = true
            sheet.prefersEdgeAttachedInCompactHeight = true
            sheet.delegate = self
        }
    }

    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "journal.tray"
        view.backgroundColor = .systemBackground
        let close = JournalChrome.button("xmark", "Cancel", "journal.tray.close", size: 17, glass: false)
        close.addAction(UIAction { [weak self] _ in self?.cancel() }, for: .touchUpInside)
        heading.font = .preferredFont(forTextStyle: .headline)
        heading.adjustsFontForContentSizeCategory = true
        heading.adjustsFontSizeToFitWidth = true
        heading.minimumScaleFactor = 0.65
        heading.textAlignment = .center
        heading.accessibilityTraits = .header
        action.tintColor = JournalChrome.action
        action.titleLabel?.font = .preferredFont(forTextStyle: .body)
        action.titleLabel?.adjustsFontForContentSizeCategory = true
        action.titleLabel?.adjustsFontSizeToFitWidth = true
        action.titleLabel?.minimumScaleFactor = 0.6
        action.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            if chosen.isEmpty { finish(useSystem) }
            else {
                chosen.removeAll()
                updateSelection()
            }
        }, for: .touchUpInside)

        limited.setTitle("Limited Access · Manage Photos", for: .normal)
        limited.titleLabel?.font = .preferredFont(forTextStyle: .subheadline)
        limited.titleLabel?.adjustsFontForContentSizeCategory = true
        limited.titleLabel?.numberOfLines = 0
        limited.titleLabel?.textAlignment = .center
        limited.tintColor = JournalChrome.action
        limited.accessibilityIdentifier = "journal.tray.access"
        limited.addAction(UIAction { [weak self] _ in self?.manageAccess() }, for: .touchUpInside)

        flow.itemSize = CGSize(width: 128, height: 128)
        flow.minimumLineSpacing = 1
        flow.minimumInteritemSpacing = 1
        grid.contentInsetAdjustmentBehavior = .never
        grid.backgroundColor = .systemBackground
        grid.accessibilityIdentifier = "journal.tray.grid"
        grid.dataSource = self
        grid.delegate = self
        grid.prefetchDataSource = self
        grid.alwaysBounceVertical = true
        grid.register(Tile.self, forCellWithReuseIdentifier: "photo")
        grid.register(Shortcut.self, forCellWithReuseIdentifier: "shortcut")
        grid.register(Note.self, forSupplementaryViewOfKind: UICollectionView.elementKindSectionFooter,
                      withReuseIdentifier: "note")

        tabs.distribution = .fillEqually
        tab("Photos", "photo.on.rectangle.fill") { [weak self] in
            guard let self else { return }
            grid.setContentOffset(.zero, animated: JournalChrome.moving)
        }
        tab("Location", "location") { [weak self] in
            guard let self else { return }
            finish(location)
        }
        tab("Document", "doc.text") { [weak self] in
            guard let self else { return }
            finish(document)
        }
        var style = UIButton.Configuration.filled()
        style.cornerStyle = .capsule
        style.baseBackgroundColor = JournalChrome.send
        style.baseForegroundColor = .white
        style.background.backgroundInsets = .init(top: 6, leading: 14, bottom: 6, trailing: 14)
        add.configuration = style
        add.titleLabel?.adjustsFontSizeToFitWidth = true
        add.titleLabel?.minimumScaleFactor = 0.65
        add.accessibilityIdentifier = "journal.tray.add"
        add.addAction(UIAction { [weak self] _ in
            guard let self, !chosen.isEmpty, chosen.count <= limit else { return }
            let picked = chosen
            finish { [selected = self.selected] in selected(picked) }
        }, for: .touchUpInside)

        let header = UIView()
        for part in [close, heading, action] {
            part.translatesAutoresizingMaskIntoConstraints = false
            header.addSubview(part)
        }
        // Both sets of actions determine the same bar height. Selecting
        // a photo never moves the last row under the user's finger.
        let bar = UIView()
        for part in [tabs, add] {
            part.translatesAutoresizingMaskIntoConstraints = false
            bar.addSubview(part)
            NSLayoutConstraint.activate([
                part.leadingAnchor.constraint(equalTo: bar.leadingAnchor),
                part.trailingAnchor.constraint(equalTo: bar.trailingAnchor),
                part.topAnchor.constraint(equalTo: bar.topAnchor),
                part.bottomAnchor.constraint(equalTo: bar.bottomAnchor)
            ])
        }
        let stack = UIStackView(arrangedSubviews: [header, limited, grid, bar])
        stack.axis = .vertical
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        let safe = view.safeAreaLayoutGuide
        let limitedHeight = limited.heightAnchor.constraint(greaterThanOrEqualToConstant: 44)
        limitedHeight.priority = .defaultHigh
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: safe.topAnchor, constant: 10),
            stack.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            stack.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
            header.heightAnchor.constraint(greaterThanOrEqualToConstant: 48),
            close.leadingAnchor.constraint(equalTo: header.leadingAnchor, constant: 5),
            close.centerYAnchor.constraint(equalTo: header.centerYAnchor),
            close.widthAnchor.constraint(equalToConstant: 44),
            close.heightAnchor.constraint(equalToConstant: 44),
            action.trailingAnchor.constraint(equalTo: header.trailingAnchor, constant: -8),
            action.widthAnchor.constraint(equalTo: header.widthAnchor, multiplier: 0.23),
            action.heightAnchor.constraint(equalTo: header.heightAnchor),
            action.centerYAnchor.constraint(equalTo: header.centerYAnchor),
            heading.centerXAnchor.constraint(equalTo: header.centerXAnchor),
            heading.trailingAnchor.constraint(equalTo: action.leadingAnchor, constant: -2),
            heading.topAnchor.constraint(equalTo: header.topAnchor, constant: 6),
            heading.bottomAnchor.constraint(equalTo: header.bottomAnchor, constant: -6),
            bar.heightAnchor.constraint(greaterThanOrEqualToConstant: 56),
            limitedHeight
        ])
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (tray: JournalPhotoTray, _) in
            tray.updateTextSize()
        }
        updateTextSize()
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(hidePhotos(_:)), name: UIScene.didEnterBackgroundNotification, object: nil)
        center.addObserver(self, selector: #selector(resume(_:)), name: UIScene.didActivateNotification, object: nil)
        refresh()
    }

    // Keep unchosen photos out of the app switcher. The user's Photos
    // selection and authorization may change in Settings while we're away.
    @objc private func hidePhotos(_ notification: Notification) {
        guard let scene = notification.object as? UIWindowScene, scene === view.window?.windowScene else { return }
        suspended = true
        generation += 1
        stopCaching()
        grid.alpha = 0
        add.isEnabled = false
    }

    @objc private func resume(_ notification: Notification) {
        guard let scene = notification.object as? UIWindowScene, scene === view.window?.windowScene else { return }
        suspended = false
        refresh()
    }

    private func tab(_ name: String, _ symbol: String, _ tapped: @escaping () -> Void) {
        let button = UIButton(type: .system)
        let current = tabs.arrangedSubviews.isEmpty
        var style = UIButton.Configuration.plain()
        style.image = JournalChrome.symbol(symbol, size: 21, weight: .medium)
        style.imagePlacement = .top
        style.imagePadding = 3
        style.contentInsets = .init(top: 6, leading: 2, bottom: 5, trailing: 2)
        style.baseForegroundColor = current ? JournalChrome.action : .secondaryLabel
        style.title = name
        style.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { value in
            var attributes = value
            attributes.font = UIFont.preferredFont(forTextStyle: .caption1)
            return attributes
        }
        button.configuration = style
        button.titleLabel?.adjustsFontForContentSizeCategory = true
        button.titleLabel?.adjustsFontSizeToFitWidth = true
        button.titleLabel?.minimumScaleFactor = 0.6
        button.accessibilityIdentifier = "journal.tray." + name.lowercased()
        if current {
            button.isEnabled = limit > 0
            button.accessibilityTraits.insert(.selected)
            button.accessibilityHint = "Scroll to the most recent photos."
        }
        button.addAction(UIAction { _ in tapped() }, for: .touchUpInside)
        tabs.addArrangedSubview(button)
    }

    private func updateTextSize() {
        if traitCollection.preferredContentSizeCategory.isAccessibilityCategory {
            sheetPresentationController?.selectedDetentIdentifier = .large
        }
        flow.invalidateLayout()
    }

    private func cancel() { finish(cancelled) }

    override func accessibilityPerformEscape() -> Bool {
        cancel()
        return true
    }

    private func finish(_ callback: @escaping () -> Void) {
        guard !completed, presentedViewController == nil, !isBeingDismissed else { return }
        completed = true
        dismiss(animated: JournalChrome.moving, completion: callback)
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        guard presentationController.presentedViewController === self, !completed else { return }
        completed = true
        cancelled()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        // Managing limited access may cover the tray without dismissing it.
        if completed || isBeingDismissed || presentingViewController == nil {
            generation += 1
            stopLibrary()
        }
    }

    // Checking status never prompts. Only the explicit Show Recents action
    // asks for library access. Browse always uses the private system picker.
    private func manageAccess() {
        guard !completed, limit > 0, presentedViewController == nil else { return }
        switch PHPhotoLibrary.authorizationStatus(for: .readWrite) {
        case .notDetermined:
            PHPhotoLibrary.requestAuthorization(for: .readWrite) { [weak self] _ in
                DispatchQueue.main.async { [weak self] in self?.refresh() }
            }
        case .limited:
            PHPhotoLibrary.shared().presentLimitedLibraryPicker(from: self)
        case .denied:
            if let settings = URL(string: UIApplication.openSettingsURLString) {
                UIApplication.shared.open(settings)
            }
        default: refresh()
        }
    }

    nonisolated func photoLibraryDidChange(_ changeInstance: PHChange) {
        DispatchQueue.main.async { [weak self] in self?.refresh() }
    }

    private func refresh() {
        guard !completed, !suspended else { return }
        generation += 1
        let ticket = generation
        access = PHPhotoLibrary.authorizationStatus(for: .readWrite)
        guard readable, limit > 0 else {
            stopLibrary()
            replace(nil)
            return
        }
        if library == nil {
            library = PHPhotoLibrary.shared()
            library?.register(self)
            manager = PHCachingImageManager()
            replace(nil)
        }
        // PHFetchResult is lazy. Don't enumerate a library or decode an
        // original while opening the sheet. Browse reaches older albums.
        queries.async { [weak self] in
            let fetch = PHFetchOptions()
            fetch.includeHiddenAssets = false
            fetch.fetchLimit = 600
            fetch.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
            let result = PHAsset.fetchAssets(with: .image, options: fetch)
            _ = result.firstObject
            DispatchQueue.main.async { [weak self] in
                guard let self, !self.completed, self.generation == ticket else { return }
                guard PHPhotoLibrary.authorizationStatus(for: .readWrite) == self.access else {
                    self.refresh()
                    return
                }
                self.replace(result)
            }
        }
    }

    private func replace(_ next: PHFetchResult<PHAsset>?) {
        stopCaching()
        assets = next
        // The user can change their limited selection or delete an image in
        // another window. Keep the order of the remaining authorized assets.
        chosen = chosen.compactMap { asset in
            guard let next else { return nil }
            let index = next.index(of: asset)
            return index == NSNotFound ? nil : next.object(at: index)
        }
        limited.isHidden = access != .limited || count == 0
        grid.reloadData()
        grid.alpha = 1
        updateSelection()
        view.setNeedsLayout()
    }

    private func stopCaching() {
        manager?.stopCachingImagesForAllAssets()
        warm.removeAll()
    }

    private func stopLibrary() {
        library?.unregisterChangeObserver(self)
        library = nil
        stopCaching()
        for case let tile as Tile in grid.visibleCells { tile.releasePhoto() }
        manager = nil
    }

    override func didReceiveMemoryWarning() {
        super.didReceiveMemoryWarning()
        stopCaching()
    }

    private enum Route { case camera, browse, access }
    private var routes: [Route] {
        if count > 0 || loading { return [.camera] }
        if limit == 0 || access == .restricted || access == .authorized { return [.camera, .browse] }
        return [.camera, .browse, .access]
    }

    private var note: String? {
        guard !loading, count == 0 else { return nil }
        if limit == 0 { return "This entry already has 12 photos. Remove one to add another." }
        switch access {
        case .notDetermined:
            return "Browse to share individual photos, or allow access to see recent photos here."
        case .limited:
            return "No photos are shared with Damai. Browse your library or change your selection."
        case .denied:
            return "Browse to choose individual photos. To show recent photos here, allow access in Settings."
        case .restricted:
            return "Access to recent photos is restricted. You can still use the system picker."
        default: return "There are no recent photos."
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let width = grid.bounds.width
        guard width > 0 else { return }
        let scale = max(traitCollection.displayScale, 1)
        let empty = !loading && count == 0
        let columns = CGFloat(empty ? routes.count : min(6, max(3, Int(width / 128))))
        let fitted = max(1, floor((width - columns + 1) * scale / columns) / scale)
        let side = empty ? min(148, fitted) : fitted
        let margin = empty ? max(0, floor((width - (side + 1) * columns + 1) / 2)) : 0
        let inset = UIEdgeInsets(top: 0, left: margin, bottom: 0, right: margin)
        if flow.sectionInset != inset { flow.sectionInset = inset }
        // Reuse one PhotoKit size across small iPad window resizes.
        let edge = min(384, 64 * ceil(side * scale / 64))
        let target = CGSize(width: edge, height: edge)
        if pixels != target {
            stopCaching()
            pixels = target
            for case let tile as Tile in grid.visibleCells { load(tile) }
        }
        let size = CGSize(width: side, height: side)
        if flow.itemSize != size { flow.itemSize = size }
    }

    func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int {
        loading ? 12 : routes.count + count
    }

    func collectionView(_ collectionView: UICollectionView, layout: UICollectionViewLayout,
                        referenceSizeForFooterInSection section: Int) -> CGSize {
        guard let note else { return .zero }
        let width = collectionView.bounds.width
        let text = (note as NSString).boundingRect(with: CGSize(width: max(1, width - 44), height: .greatestFiniteMagnitude),
            options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: [.font: UIFont.preferredFont(forTextStyle: .subheadline)], context: nil)
        return CGSize(width: width, height: ceil(text.height) + 36)
    }

    func collectionView(_ collectionView: UICollectionView, viewForSupplementaryElementOfKind kind: String,
                        at indexPath: IndexPath) -> UICollectionReusableView {
        let footer = collectionView.dequeueReusableSupplementaryView(ofKind: kind, withReuseIdentifier: "note",
                                                                     for: indexPath) as! Note
        footer.label.text = note
        return footer
    }

    func collectionView(_ collectionView: UICollectionView, cellForItemAt path: IndexPath) -> UICollectionViewCell {
        if path.item < routes.count {
            let cell = collectionView.dequeueReusableCell(withReuseIdentifier: "shortcut", for: path) as! Shortcut
            switch routes[path.item] {
            case .camera: cell.show("Camera", "camera.fill", "camera", enabled: chosen.isEmpty && limit > 0)
            case .browse: cell.show("Browse", "photo.stack", "browse", enabled: limit > 0)
            case .access:
                if access == .denied { cell.show("Settings", "gearshape", "access") }
                else if access == .limited { cell.show("Manage", "photo.badge.plus", "access") }
                else { cell.show("Show Recents", "photo.on.rectangle", "access") }
            }
            return cell
        }
        let tile = collectionView.dequeueReusableCell(withReuseIdentifier: "photo", for: path) as! Tile
        if let assets {
            let asset = assets.object(at: path.item - 1)
            tile.asset = asset
            tile.accessibilityIdentifier = "journal.tray.photo.\(path.item - 1)"
        }
        return tile
    }

    func collectionView(_ collectionView: UICollectionView, willDisplay cell: UICollectionViewCell, forItemAt path: IndexPath) {
        if let tile = cell as? Tile {
            load(tile)
            stopWarming([path])
            mark(tile)
        } else if path.item == 0, let camera = cell as? Shortcut {
            camera.enable(chosen.isEmpty && limit > 0)
        }
    }

    func collectionView(_ collectionView: UICollectionView, didEndDisplaying cell: UICollectionViewCell, forItemAt path: IndexPath) {
        (cell as? Tile)?.releasePhoto()
    }

    private func load(_ tile: Tile) {
        guard !suspended, let manager, pixels.width > 0 else { return }
        tile.request(manager, pixels, options)
    }

    // Limit preheating to twelve thumbnails beyond the visible cells.
    // Release them as they appear, change size or leave the scroll path.
    func collectionView(_ collectionView: UICollectionView, prefetchItemsAt paths: [IndexPath]) {
        guard !suspended, let assets, let manager, pixels.width > 0 else { return }
        var start = [PHAsset]()
        for path in paths where path.item > 0 && path.item <= assets.count && warm[path] == nil {
            if warm.count == 12 { break }
            let asset = assets.object(at: path.item - 1)
            warm[path] = asset
            start.append(asset)
        }
        if !start.isEmpty { manager.startCachingImages(for: start, targetSize: pixels, contentMode: .aspectFill, options: options) }
    }

    func collectionView(_ collectionView: UICollectionView, cancelPrefetchingForItemsAt paths: [IndexPath]) {
        stopWarming(paths)
    }

    private func stopWarming(_ paths: [IndexPath]) {
        let stop = paths.compactMap { warm.removeValue(forKey: $0) }
        if !stop.isEmpty { manager?.stopCachingImages(for: stop, targetSize: pixels, contentMode: .aspectFill, options: options) }
    }

    func collectionView(_ collectionView: UICollectionView, didSelectItemAt path: IndexPath) {
        collectionView.deselectItem(at: path, animated: false)
        guard !completed, limit > 0 else { return }
        if path.item < routes.count {
            guard chosen.isEmpty else { return }
            switch routes[path.item] {
            case .camera: finish(camera)
            case .browse: finish(useSystem)
            case .access: manageAccess()
            }
            return
        }
        guard let tile = collectionView.cellForItem(at: path) as? Tile, let asset = tile.asset else { return }
        if let index = position(asset) {
            chosen.remove(at: index)
        } else {
            if tile.unavailable {
                journalError(JournalCaptureError("Open this photo in Photos to download it, then try again."))
                return
            }
            guard tile.hasPreview else { return }
            guard chosen.count < limit else {
                journalError(JournalCaptureError("An entry can have 12 photos. Deselect one to choose a different photo."))
                return
            }
            chosen.append(asset)
        }
        tick.selectionChanged()
        updateSelection(animated: tile)
    }

    private func position(_ asset: PHAsset) -> Int? {
        chosen.firstIndex { $0.localIdentifier == asset.localIdentifier }
    }

    private func mark(_ tile: Tile, animated: Bool = false) {
        let order = tile.asset.flatMap { position($0) }.map { $0 + 1 }
        tile.mark(order, animated: animated)
    }

    private func updateSelection(animated tile: Tile? = nil) {
        // No grid reload on a tap. Update only the visible order badges.
        for case let cell as Tile in grid.visibleCells { mark(cell, animated: tile === cell) }
        let camera = grid.cellForItem(at: IndexPath(item: 0, section: 0)) as? Shortcut
        camera?.enable(chosen.isEmpty && limit > 0)
        let picking = !chosen.isEmpty
        heading.text = picking ? "\(chosen.count) Selected" : (count > 0 || loading ? "Recents" : "Photos")
        action.isHidden = !picking && count == 0 && !loading
        action.setTitle(picking ? "Clear" : "Browse", for: .normal)
        action.accessibilityLabel = picking ? "Clear selection" : "Browse all photos"
        action.accessibilityIdentifier = picking ? "journal.tray.clear" : "journal.tray.browse"
        tabs.isHidden = !allowsOtherKinds || picking
        add.isHidden = !tabs.isHidden
        add.isEnabled = picking
        add.configuration?.title = !picking ? "Add Photos" : chosen.count == 1 ? "Add 1 Photo" : "Add \(chosen.count) Photos"
        if tile != nil && UIAccessibility.isVoiceOverRunning {
            UIAccessibility.post(notification: .announcement, argument: "\(chosen.count) of \(limit) selected")
        }
    }

    private final class Note: UICollectionReusableView {
        let label = UILabel()
        override init(frame: CGRect) {
            super.init(frame: frame)
            label.textColor = .secondaryLabel
            label.font = .preferredFont(forTextStyle: .subheadline)
            label.adjustsFontForContentSizeCategory = true
            label.numberOfLines = 0
            label.textAlignment = .center
            addSubview(label)
        }
        required init?(coder: NSCoder) { fatalError() }
        override func layoutSubviews() {
            super.layoutSubviews()
            label.frame = bounds.insetBy(dx: 22, dy: 12)
        }
    }

    private final class Shortcut: UICollectionViewCell {
        private let icon = UIImageView()
        private let text = UILabel()
        override init(frame: CGRect) {
            super.init(frame: frame)
            isAccessibilityElement = true
            icon.contentMode = .center
            text.textAlignment = .center
            text.font = .preferredFont(forTextStyle: .subheadline)
            text.adjustsFontForContentSizeCategory = true
            text.adjustsFontSizeToFitWidth = true
            text.minimumScaleFactor = 0.5
            contentView.addSubview(icon)
            contentView.addSubview(text)
        }
        required init?(coder: NSCoder) { fatalError() }

        func show(_ label: String, _ symbol: String, _ name: String, enabled: Bool = true) {
            let camera = name == "camera"
            backgroundColor = camera ? UIColor(white: 0.13, alpha: 1) : .secondarySystemBackground
            icon.image = JournalChrome.symbol(symbol, size: camera ? 32 : 26, weight: .medium)
            icon.tintColor = camera ? .white : JournalChrome.action
            text.text = camera ? nil : label
            text.textColor = JournalChrome.action
            accessibilityLabel = label
            accessibilityIdentifier = "journal.tray." + name
            enable(enabled)
            setNeedsLayout()
        }

        func enable(_ enabled: Bool) {
            contentView.alpha = enabled ? 1 : 0.35
            accessibilityTraits = enabled ? [.button] : [.button, .notEnabled]
        }
        override var isHighlighted: Bool {
            didSet { alpha = isHighlighted ? 0.72 : 1 }
        }
        override func layoutSubviews() {
            super.layoutSubviews()
            let height = text.text == nil ? 0 : min(text.font.lineHeight + 8, bounds.height * 0.45)
            icon.frame = CGRect(x: 0, y: bounds.midY - 20 - height / 2, width: bounds.width, height: 40)
            text.frame = CGRect(x: 4, y: icon.frame.maxY, width: bounds.width - 8, height: height)
        }
    }

    private final class Tile: UICollectionViewCell {
        var asset: PHAsset?
        private let image = UIImageView()
        private let badge = UILabel()
        private let cloud = UIImageView(image: JournalChrome.symbol("icloud.slash", size: 22))
        private weak var manager: PHImageManager?
        private var requestID = PHInvalidImageRequestID
        private var version = 0
        var unavailable: Bool { !cloud.isHidden }
        var hasPreview: Bool { image.image != nil }

        override init(frame: CGRect) {
            super.init(frame: frame)
            backgroundColor = .tertiarySystemFill
            image.contentMode = .scaleAspectFill
            image.clipsToBounds = true
            cloud.contentMode = .center
            cloud.tintColor = .secondaryLabel
            cloud.backgroundColor = .secondarySystemBackground
            cloud.isHidden = true
            badge.layer.borderWidth = 1.8
            badge.layer.borderColor = UIColor.white.cgColor
            badge.layer.cornerRadius = 12
            badge.layer.masksToBounds = true
            badge.font = .monospacedDigitSystemFont(ofSize: 14, weight: .semibold)
            badge.textAlignment = .center
            badge.textColor = .white
            for part in [image, cloud, badge] { contentView.addSubview(part) }
        }
        required init?(coder: NSCoder) { fatalError() }

        override var isHighlighted: Bool {
            didSet { contentView.alpha = isHighlighted ? 0.78 : 1 }
        }
        override func layoutSubviews() {
            super.layoutSubviews()
            image.frame = bounds
            cloud.frame = bounds
            badge.center = CGPoint(x: bounds.maxX - 19, y: 19)
            badge.bounds = CGRect(x: 0, y: 0, width: 24, height: 24)
        }

        override func prepareForReuse() {
            super.prepareForReuse()
            releasePhoto()
            asset = nil
            accessibilityIdentifier = nil
        }

        // Date formatting stays off the scroll path.
        override var accessibilityLabel: String? {
            get {
                guard let date = asset?.creationDate else { return "Photo" }
                return "Photo, " + date.formatted(date: .abbreviated, time: .standard)
            }
            set { super.accessibilityLabel = newValue }
        }

        func releasePhoto(keepingPreview: Bool = false) {
            version += 1
            if requestID != PHInvalidImageRequestID { manager?.cancelImageRequest(requestID) }
            requestID = PHInvalidImageRequestID
            if !keepingPreview { image.image = nil }
            cloud.isHidden = true
            accessibilityHint = nil
        }

        func request(_ manager: PHCachingImageManager, _ pixels: CGSize, _ options: PHImageRequestOptions) {
            guard let asset else { return }
            releasePhoto(keepingPreview: true)
            self.manager = manager
            let ticket = version
            requestID = manager.requestImage(for: asset, targetSize: pixels, contentMode: .aspectFill,
                                             options: options) { [weak self] photo, info in
                guard info?[PHImageCancelledKey] as? Bool != true else { return }
                let missing = photo == nil && info?[PHImageResultIsDegradedKey] as? Bool != true
                DispatchQueue.main.async { [weak self] in
                    guard let self, self.version == ticket else { return }
                    // A local preview can arrive before PhotoKit reports
                    // the sharper image is in iCloud. The user can still
                    // choose it. Only the import may fetch the original.
                    if let photo { self.image.image = photo }
                    let unavailable = missing && !self.hasPreview
                    self.cloud.isHidden = !unavailable
                    self.badge.isHidden = !self.hasPreview && self.badge.text == nil
                    self.accessibilityHint = unavailable ? "Download in Photos to use this photo." : nil
                }
            }
        }

        func mark(_ order: Int?, animated: Bool) {
            isAccessibilityElement = asset != nil
            accessibilityTraits = order == nil ? [.button] : [.button, .selected]
            accessibilityValue = order.map { "Selection \($0)" }
            badge.isHidden = !hasPreview && order == nil
            badge.text = order.map { String($0) }
            badge.backgroundColor = order == nil ? UIColor.black.withAlphaComponent(0.25) : JournalChrome.send
            image.alpha = order == nil ? 1 : 0.8
            if animated && JournalChrome.moving {
                badge.transform = CGAffineTransform(scaleX: 0.78, y: 0.78)
                JournalChrome.animate({ self.badge.transform = .identity }, duration: 0.22, bounce: 0.72)
            }
        }
    }
}
#endif

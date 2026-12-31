#if os(iOS)
import Photos
import PhotosUI
import UIKit

// The tray only chooses assets. The composer owns the caption and imports
// originals, one at a time, after the sheet has finished dismissing.
@MainActor
final class JournalPhotoTray: UIViewController, UISheetPresentationControllerDelegate,
                              UICollectionViewDataSource, UICollectionViewDelegateFlowLayout,
                              UICollectionViewDataSourcePrefetching, PHPhotoLibraryChangeObserver,
                              UIGestureRecognizerDelegate {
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
    private var refreshing = false
    private weak var preview: Preview?
    private static let shortcuts = UISheetPresentationController.Detent.Identifier("journal.shortcuts")
    private let sweep = UIPanGestureRecognizer()
    private var sweepOrigin = CGPoint.zero
    private var sweepSelecting = false
    private var sweepGeneration = 0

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
            access = PHPhotoLibrary.authorizationStatus(for: .readWrite)
            configureSheet()
            sheet.prefersGrabberVisible = true
            sheet.prefersEdgeAttachedInCompactHeight = true
            sheet.delegate = self
        }
    }

    required init?(coder: NSCoder) { fatalError() }

    // Give the permission-free choices a fitted first stop. Preserve a
    // deliberate expansion when PhotoKit reports a changed library.
    private func configureSheet() {
        guard let sheet = sheetPresentationController else { return }
        let compact = !loading && count == 0 && traitCollection.preferredContentSizeCategory <= .large
        let first: UISheetPresentationController.Detent.Identifier = compact ? Self.shortcuts : .medium
        guard sheet.detents.first?.identifier != first else { return }
        let expanded = (sheet.detents.count > 1 && sheet.selectedDetentIdentifier == .large)
            || traitCollection.preferredContentSizeCategory.isAccessibilityCategory
        // Resolve from the container only. Feeding a laid-out grid's
        // rounded height back into an opening sheet can oscillate forever
        // between safe-area values on the transition frame.
        let initial: UISheetPresentationController.Detent = compact
            ? .custom(identifier: first) { min($0.maximumDetentValue, 320) }
            : .medium()
        sheet.detents = [initial, .large()]
        sheet.selectedDetentIdentifier = expanded ? .large : first
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "journal.tray"
        view.backgroundColor = .systemBackground
        let close = JournalChrome.button("xmark", "Cancel", "journal.tray.close", size: 17)
        close.configuration?.background.backgroundInsets = .init(top: 4, leading: 4, bottom: 4, trailing: 4)
        close.addAction(UIAction { [weak self] _ in self?.cancel() }, for: .touchUpInside)
        heading.font = .preferredFont(forTextStyle: .headline)
        heading.adjustsFontForContentSizeCategory = true
        heading.adjustsFontSizeToFitWidth = true
        heading.minimumScaleFactor = 0.65
        heading.textAlignment = .center
        heading.accessibilityTraits = .header
        action.tintColor = JournalChrome.action
        action.contentHorizontalAlignment = .trailing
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
        sweep.maximumNumberOfTouches = 1
        sweep.delegate = self
        sweep.addTarget(self, action: #selector(swept(_:)))
        grid.addGestureRecognizer(sweep)
        grid.panGestureRecognizer.require(toFail: sweep)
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
        style.contentInsets = .init(top: 10, leading: 16, bottom: 10, trailing: 16)
        style.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { value in
            var attributes = value
            attributes.font = .preferredFont(forTextStyle: .headline)
            return attributes
        }
        add.configuration = style
        add.titleLabel?.adjustsFontForContentSizeCategory = true
        add.titleLabel?.adjustsFontSizeToFitWidth = true
        add.titleLabel?.minimumScaleFactor = 0.65
        add.accessibilityIdentifier = "journal.tray.add"
        add.addAction(UIAction { [weak self] _ in
            guard let self, canPick, !chosen.isEmpty, chosen.count <= limit else { return }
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
        }
        let stack = UIStackView(arrangedSubviews: [header, limited, grid, bar])
        stack.axis = .vertical
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        let safe = view.safeAreaLayoutGuide
        let limitedHeight = limited.heightAnchor.constraint(greaterThanOrEqualToConstant: 44)
        limitedHeight.priority = .defaultHigh
        // Use the sheet rim for the outer margin. Only the capsule's
        // padding can cross into the bottom inset, never its label.
        let bottom = stack.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -18)
        bottom.priority = .init(999)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: safe.topAnchor, constant: 10),
            stack.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            bottom,
            stack.bottomAnchor.constraint(lessThanOrEqualTo: safe.bottomAnchor, constant: 12),
            header.heightAnchor.constraint(greaterThanOrEqualToConstant: 48),
            close.leadingAnchor.constraint(equalTo: header.leadingAnchor, constant: 12),
            close.centerYAnchor.constraint(equalTo: header.centerYAnchor),
            close.widthAnchor.constraint(equalToConstant: 44),
            close.heightAnchor.constraint(equalToConstant: 44),
            action.trailingAnchor.constraint(equalTo: header.trailingAnchor, constant: -20),
            action.widthAnchor.constraint(equalTo: header.widthAnchor, multiplier: 0.23),
            action.heightAnchor.constraint(equalTo: header.heightAnchor),
            action.centerYAnchor.constraint(equalTo: header.centerYAnchor),
            heading.centerXAnchor.constraint(equalTo: header.centerXAnchor),
            heading.trailingAnchor.constraint(equalTo: action.leadingAnchor, constant: -2),
            heading.topAnchor.constraint(equalTo: header.topAnchor, constant: 6),
            heading.bottomAnchor.constraint(equalTo: header.bottomAnchor, constant: -6),
            tabs.topAnchor.constraint(equalTo: bar.topAnchor, constant: 8),
            tabs.leadingAnchor.constraint(equalTo: bar.leadingAnchor),
            tabs.trailingAnchor.constraint(equalTo: bar.trailingAnchor),
            tabs.bottomAnchor.constraint(equalTo: bar.bottomAnchor),
            add.leadingAnchor.constraint(equalTo: bar.leadingAnchor, constant: 16),
            add.trailingAnchor.constraint(equalTo: bar.trailingAnchor, constant: -16),
            add.topAnchor.constraint(equalTo: bar.topAnchor, constant: 16),
            add.bottomAnchor.constraint(equalTo: bar.bottomAnchor),
            add.heightAnchor.constraint(greaterThanOrEqualToConstant: 48),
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
    private func ownsScene(_ notification: Notification) -> Bool {
        guard let scene = notification.object as? UIWindowScene else { return false }
        return scene === view.window?.windowScene || scene === preview?.viewIfLoaded?.window?.windowScene
    }

    @objc private func hidePhotos(_ notification: Notification) {
        guard ownsScene(notification) else { return }
        suspended = true
        preview?.hidePhoto()
        generation += 1
        stopCaching()
        grid.alpha = 0
        add.isEnabled = false
    }

    @objc private func resume(_ notification: Notification) {
        guard ownsScene(notification) else { return }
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
        style.baseForegroundColor = current ? JournalChrome.action : JournalChrome.secondary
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
            PHPhotoLibrary.shared().presentLimitedLibraryPicker(from: self) { [weak self] _ in
                DispatchQueue.main.async { [weak self] in self?.refresh() }
            }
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
        refreshing = true
        add.isEnabled = false
        if access == .limited {
            // A limited library can revoke a photo without changing status.
            grid.alpha = 0
            preview?.hidePhoto()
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
        refreshing = false
        assets = next
        // The user can change their limited selection or delete an image in
        // another window. Keep the order of the remaining authorized assets.
        chosen = chosen.compactMap { asset in
            guard let next else { return nil }
            let index = next.index(of: asset)
            return index == NSNotFound ? nil : next.object(at: index)
        }
        if let preview, !preview.isBeingDismissed {
            if let asset = current(preview.asset) {
                preview.show(asset, order: position(asset), full: chosen.count == limit)
            } else {
                preview.hidePhoto()
                preview.dismiss(animated: false)
            }
        }
        configureSheet()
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
            return "Use Browse to choose photos without giving library access."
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
        let fit = JournalPhotoGrid(width: width, scale: scale, shortcuts: empty ? routes.count : nil)
        let side = fit.side, margin = fit.margin, gap = fit.gap
        if flow.minimumInteritemSpacing != gap { flow.minimumInteritemSpacing = gap }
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
        let width = collectionView.bounds.width
        return CGSize(width: width, height: noteHeight(width))
    }

    private func noteHeight(_ width: CGFloat) -> CGFloat {
        guard let note else { return 0 }
        let text = (note as NSString).boundingRect(with: CGSize(width: max(1, width - 44), height: .greatestFiniteMagnitude),
            options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: [.font: UIFont.preferredFont(forTextStyle: .subheadline)], context: nil)
        return ceil(text.height) + 34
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
            cell.shortcut = !loading && count == 0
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
            tile.owner = self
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
        guard !completed, !suspended, limit > 0 else { return }
        if path.item < routes.count {
            guard chosen.isEmpty else { return }
            switch routes[path.item] {
            case .camera: finish(camera)
            case .browse: finish(useSystem)
            case .access: manageAccess()
            }
            return
        }
        if let tile = collectionView.cellForItem(at: path) as? Tile {
            _ = pick(tile, previewing: true)
        }
    }

    private var canPick: Bool {
        !completed && !suspended && !refreshing && readable && limit > 0
            && PHPhotoLibrary.authorizationStatus(for: .readWrite) == access
    }

    private func current(_ asset: PHAsset) -> PHAsset? {
        guard let assets else { return nil }
        let index = assets.index(of: asset)
        return index == NSNotFound ? nil : assets.object(at: index)
    }

    private func toggle(_ asset: PHAsset, tile: Tile? = nil) {
        if let index = position(asset) { chosen.remove(at: index) }
        else { chosen.append(asset) }
        tick.selectionChanged()
        updateSelection(animated: tile)
    }

    private func pick(_ tile: Tile, previewing: Bool = false) -> Bool {
        guard canPick, presentedViewController == nil, let asset = tile.asset,
              grid.indexPath(for: tile) != nil else { return false }
        let order = position(asset)
        if order == nil || previewing {
            if tile.unavailable {
                journalError(JournalCaptureError("Open this photo in Photos to download it, then try again."))
                return false
            }
            guard tile.hasPreview else { return false }
        }
        if previewing {
            let screen = Preview(asset: asset)
            preview = screen
            screen.show(asset, order: order, full: chosen.count == limit, thumbnail: tile.image.image)
            screen.choose = { [weak self, weak screen] in
                guard let self, let screen, preview === screen, canPick, !screen.isBeingDismissed,
                      let found = current(asset), position(found) != nil || chosen.count < limit else { return }
                toggle(found)
                screen.dismiss(animated: JournalChrome.moving)
            }
            present(screen, animated: JournalChrome.moving)
        } else {
            guard order != nil || chosen.count < limit else {
                journalError(JournalCaptureError("An entry can have 12 photos. Deselect one to choose a different photo."))
                return false
            }
            toggle(asset, tile: tile)
        }
        return true
    }

    // A horizontal start selects (or deselects) every tile crossed, once.
    // A scroll or a sheet pull can win before we change a single badge.
    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        guard gesture === sweep, canPick, !UIAccessibility.isVoiceOverRunning, !grid.isDecelerating else { return false }
        let origin = touch.location(in: grid)
        guard origin.x > 44, let path = grid.indexPathForItem(at: origin),
              let tile = grid.cellForItem(at: path) as? Tile, tile.hasPreview, let asset = tile.asset else { return false }
        sweepOrigin = origin
        sweepGeneration = generation
        sweepSelecting = position(asset) == nil
        return true
    }

    func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        let point = gesture.location(in: grid)
        let dx = abs(point.x - sweepOrigin.x), dy = abs(point.y - sweepOrigin.y)
        return gesture === sweep && sweepGeneration == generation && dx > 8 && dy <= 5 && dx > dy * 2
    }

    @objc private func swept(_ gesture: UIPanGestureRecognizer) {
        // Approval was checked at touch-down. Refresh and background both
        // change generation, including when limited access keeps its status.
        guard sweepGeneration == generation, !completed, !suspended,
              gesture.state == .began || gesture.state == .changed || gesture.state == .ended else { return }
        let end = gesture.location(in: grid)
        let dx = end.x - sweepOrigin.x, dy = end.y - sweepOrigin.y
        // Fast drags can cross a whole thumbnail between samples.
        let steps = max(1, Int(ceil(hypot(dx, dy) / max(1, flow.itemSize.width * 0.5))))
        for step in 0...steps {
            let t = CGFloat(step) / CGFloat(steps)
            let point = CGPoint(x: sweepOrigin.x + dx * t, y: sweepOrigin.y + dy * t)
            guard let path = grid.indexPathForItem(at: point),
                  let tile = grid.cellForItem(at: path) as? Tile, let asset = tile.asset,
                  (position(asset) == nil) == sweepSelecting,
                  !sweepSelecting || (tile.hasPreview && chosen.count < limit) else { continue }
            toggle(asset, tile: tile)
        }
        sweepOrigin = end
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
        add.isEnabled = picking && !refreshing && !suspended
        add.configuration?.title = !picking ? "Add Photos" : chosen.count == 1 ? "Add 1 Photo" : "Add \(chosen.count) Photos"
        if tile != nil && UIAccessibility.isVoiceOverRunning {
            UIAccessibility.post(notification: .announcement, argument: "\(chosen.count) of \(limit) selected")
        }
    }

    private final class Note: UICollectionReusableView {
        let label = UILabel()
        override init(frame: CGRect) {
            super.init(frame: frame)
            label.textColor = JournalChrome.secondary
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
        var shortcut = false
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
            let camera = name == "camera" && !shortcut
            layer.cornerRadius = shortcut ? 17 : 0
            layer.cornerCurve = .continuous
            text.numberOfLines = shortcut ? 2 : 1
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
            let fit = text.sizeThatFits(CGSize(width: max(1, bounds.width - 8), height: bounds.height))
            let height = text.text == nil ? 0 : min(fit.height + 6, bounds.height * 0.48)
            icon.frame = CGRect(x: 0, y: bounds.midY - 20 - height / 2, width: bounds.width, height: 40)
            text.frame = CGRect(x: 4, y: icon.frame.maxY, width: bounds.width - 8, height: height)
        }
    }

    // Preview stays over the tray, so its scene notifications also protect
    // the full-screen image. Only Add, back on the tray, starts an import.
    private final class Preview: UIViewController, UIScrollViewDelegate {
        let asset: PHAsset
        var choose: (() -> Void)?
        private let close = JournalChrome.button("xmark", "Close preview", "journal.tray.preview.close", size: 17)
        private let confirm = UIButton(type: .system)
        private let scroll = UIScrollView()
        private let image = UIImageView()
        private var request = PHInvalidImageRequestID
        private var version = 0

        init(asset: PHAsset) {
            self.asset = asset
            super.init(nibName: nil, bundle: nil)
            modalPresentationStyle = .overFullScreen
            modalTransitionStyle = .crossDissolve
            overrideUserInterfaceStyle = .dark
        }
        required init?(coder: NSCoder) { fatalError() }

        override func viewDidLoad() {
            super.viewDidLoad()
            view.backgroundColor = .black
            view.accessibilityIdentifier = "journal.tray.preview"
            close.addAction(UIAction { [weak self] _ in self?.done() }, for: .touchUpInside)
            confirm.configuration = .filled()
            confirm.configuration?.cornerStyle = .capsule
            confirm.configuration?.baseBackgroundColor = JournalChrome.send
            confirm.accessibilityIdentifier = "journal.tray.preview.select"
            confirm.addAction(UIAction { [weak self] _ in self?.choose?() }, for: .touchUpInside)
            scroll.contentInsetAdjustmentBehavior = .never
            scroll.delegate = self
            scroll.showsHorizontalScrollIndicator = false
            scroll.showsVerticalScrollIndicator = false
            scroll.maximumZoomScale = 5
            image.contentMode = .scaleAspectFit
            image.isAccessibilityElement = true
            image.accessibilityTraits = .image
            image.accessibilityLabel = "Photo"
            scroll.addSubview(image)
            let double = UITapGestureRecognizer(target: self, action: #selector(zoom(_:)))
            double.numberOfTapsRequired = 2
            scroll.addGestureRecognizer(double)
            for part in [scroll, close, confirm] { view.addSubview(part) }
        }

        override func viewDidLayoutSubviews() {
            super.viewDidLayoutSubviews()
            let safe = view.safeAreaLayoutGuide.layoutFrame
            close.frame = CGRect(x: safe.minX + 12, y: safe.minY + 4, width: 44, height: 44)
            let width = max(1, min(340, safe.width - 32))
            let height = max(48, confirm.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height)
            confirm.frame = CGRect(x: safe.midX - width / 2, y: safe.maxY - height - 8, width: width, height: height)
            let frame = CGRect(x: 0, y: close.frame.maxY, width: view.bounds.width,
                               height: max(0, confirm.frame.minY - close.frame.maxY - 8))
            guard scroll.frame != frame else { return }
            scroll.frame = frame
            fit()
        }

        // Zoom the image itself. A landscape shot on a tall screen otherwise
        // has more empty scrollable space than image after a pinch.
        private func fit() {
            guard let size = image.image?.size, size.width > 0, size.height > 0, !scroll.bounds.isEmpty else { return }
            scroll.zoomScale = 1
            let factor = min(scroll.bounds.width / size.width, scroll.bounds.height / size.height)
            image.frame = CGRect(x: 0, y: 0, width: size.width * factor, height: size.height * factor)
            scroll.contentSize = image.bounds.size
            scrollViewDidZoom(scroll)
        }

        func scrollViewDidZoom(_ scrollView: UIScrollView) {
            image.center = CGPoint(x: max(scrollView.bounds.width, scrollView.contentSize.width) / 2,
                                   y: max(scrollView.bounds.height, scrollView.contentSize.height) / 2)
        }

        func viewForZooming(in scrollView: UIScrollView) -> UIView? { image }

        @objc private func zoom(_ gesture: UITapGestureRecognizer) {
            if scroll.zoomScale > 1 { scroll.setZoomScale(1, animated: JournalChrome.moving); return }
            let p = gesture.location(in: image)
            guard image.image != nil, image.bounds.contains(p) else { return }
            let size = CGSize(width: scroll.bounds.width / 3, height: scroll.bounds.height / 3)
            scroll.zoom(to: CGRect(x: p.x - size.width / 2, y: p.y - size.height / 2,
                                   width: size.width, height: size.height), animated: JournalChrome.moving)
        }

        override var keyCommands: [UIKeyCommand]? {
            [UIKeyCommand(input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(done))]
        }

        @objc private func done() { dismiss(animated: JournalChrome.moving) }
        override func accessibilityPerformEscape() -> Bool { done(); return true }

        func show(_ asset: PHAsset, order: Int?, full: Bool, thumbnail: UIImage? = nil) {
            loadViewIfNeeded()
            // Only the initial tap supplies a thumbnail. A library refresh can
            // replace the photo's contents without changing its identifier.
            hidePhoto()
            if let thumbnail {
                image.image = thumbnail
                fit()
            }
            let blocked = order == nil && full
            let title = order != nil ? "Deselect Photo" : blocked ? "Photo Limit Reached" : "Select Photo"
            confirm.configuration?.title = title
            confirm.accessibilityValue = order.map { "Selection \($0 + 1)" }
            confirm.isEnabled = !blocked && (thumbnail != nil || order != nil)
            view.setNeedsLayout()
            let options = PHImageRequestOptions()
            options.deliveryMode = .opportunistic
            options.isNetworkAccessAllowed = false
            options.resizeMode = .fast
            let ticket = version
            request = PHImageManager.default().requestImage(for: asset, targetSize: CGSize(width: 2048, height: 2048),
                                                            contentMode: .aspectFit, options: options) { [weak self] picture, info in
                guard info?[PHImageCancelledKey] as? Bool != true else { return }
                DispatchQueue.main.async { [weak self] in
                    guard let self, version == ticket else { return }
                    if let picture {
                        let refit = image.image == nil || scroll.zoomScale == 1
                        image.image = picture
                        if refit { fit() }
                        confirm.configuration?.title = title
                        confirm.isEnabled = !blocked
                    } else if image.image == nil && order == nil {
                        confirm.configuration?.title = "Preview Unavailable"
                    }
                }
            }
        }

        func hidePhoto() {
            version += 1
            if request != PHInvalidImageRequestID { PHImageManager.default().cancelImageRequest(request) }
            request = PHInvalidImageRequestID
            image.image = nil
            confirm.isEnabled = false
        }

        override func viewDidDisappear(_ animated: Bool) {
            super.viewDidDisappear(animated)
            hidePhoto()
        }
    }

    private final class Tile: UICollectionViewCell {
        weak var owner: JournalPhotoTray?
        var asset: PHAsset?
        let image = UIImageView()
        private let check = UIButton(type: .custom)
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
            badge.layer.cornerRadius = 13
            badge.layer.masksToBounds = true
            badge.font = .monospacedDigitSystemFont(ofSize: 14, weight: .semibold)
            badge.textAlignment = .center
            badge.textColor = .white
            check.isAccessibilityElement = false
            check.isPointerInteractionEnabled = true
            check.addAction(UIAction { [weak self] _ in
                guard let self else { return }
                _ = owner?.pick(self)
            }, for: .touchUpInside)
            check.addSubview(badge)
            for part in [image, cloud, check] { contentView.addSubview(part) }
            accessibilityCustomActions = [UIAccessibilityCustomAction(name: "Preview photo") { [weak self] _ in
                guard let self else { return false }
                return owner?.pick(self, previewing: true) == true
            }]
        }
        required init?(coder: NSCoder) { fatalError() }

        override var isHighlighted: Bool {
            didSet { contentView.alpha = isHighlighted ? 0.78 : 1 }
        }
        override func layoutSubviews() {
            super.layoutSubviews()
            image.frame = bounds
            cloud.frame = bounds
            check.frame = CGRect(x: bounds.maxX - 44, y: 0, width: 44, height: 44)
            badge.center = CGPoint(x: check.bounds.midX, y: check.bounds.midY)
            badge.bounds = CGRect(x: 0, y: 0, width: 26, height: 26)
        }

        override func accessibilityActivate() -> Bool {
            owner?.pick(self) == true
        }

        override func prepareForReuse() {
            super.prepareForReuse()
            releasePhoto()
            asset = nil
            owner = nil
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

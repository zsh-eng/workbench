#if os(iOS)
import UIKit
import ImageIO

// Keep the draft strip independent of the timeline's larger image cache.
// The writer may be between selecting the image and staging it in SQLite.
private actor JournalAlbumThumbnails {
    func decode(_ file: JournalFile, staged: Data?, store: JournalLocal) async throws -> UIImage {
        try Task.checkCancellation()
        let bytes: Data
        if let staged {
            guard staged.count == file.size, JournalFile.hash(staged) == file.digest else { throw JournalProblem.corrupt }
            bytes = staged
        } else {
            bytes = try await store.bytes(file)
        }
        try Task.checkCancellation()
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 208,
            kCGImageSourceShouldCacheImmediately: true
        ]
        guard let source = CGImageSourceCreateWithData(bytes as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              let frame = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
        else { throw JournalProblem.corrupt }
        return UIImage(cgImage: frame)
    }
}

@MainActor
final class JournalAlbum: UIView, UICollectionViewDataSource, UICollectionViewDelegate {
    var onChange: (([JournalPhoto]) -> Void)?
    var onAdd: (() -> Void)?
    var isEnabled = true {
        didSet {
            if !isEnabled { cancelDrag() }
            add.isEnabled = isEnabled
            strip.allowsSelection = isEnabled
            refresh()
        }
    }

    private weak var writer: JournalWriter?
    private weak var host: UIViewController?
    private let strip: UICollectionView
    private let add = UIButton(type: .system)
    private let thumbnails = JournalAlbumThumbnails()
    private var loading: Task<Void, Never>?
    private var images = [String: UIImage]()
    private var photos = [JournalPhoto]()
    private var moving = false

    override init(frame: CGRect) {
        let layout = UICollectionViewFlowLayout()
        layout.scrollDirection = .horizontal
        layout.itemSize = CGSize(width: 76, height: 76)
        layout.minimumLineSpacing = 0
        layout.sectionInset = UIEdgeInsets(top: 0, left: 10, bottom: 0, right: 4)
        strip = UICollectionView(frame: .zero, collectionViewLayout: layout)
        super.init(frame: frame)
        strip.accessibilityIdentifier = "journal.album"
        strip.backgroundColor = .clear
        strip.showsHorizontalScrollIndicator = false
        strip.contentInsetAdjustmentBehavior = .never
        strip.register(Tile.self, forCellWithReuseIdentifier: "photo")
        strip.dataSource = self
        strip.delegate = self
        strip.addGestureRecognizer(UILongPressGestureRecognizer(target: self, action: #selector(drag(_:))))
        addSubview(strip)

        var style = UIButton.Configuration.plain()
        style.image = JournalChrome.symbol("plus", size: 15, weight: .medium)
        style.background.backgroundInsets = NSDirectionalEdgeInsets(top: 4, leading: 4, bottom: 4, trailing: 4)
        style.background.backgroundColor = .tertiarySystemFill
        style.cornerStyle = .capsule
        style.baseForegroundColor = .label
        add.configuration = style
        add.isHidden = true
        add.accessibilityIdentifier = "journal.album.add"
        add.accessibilityLabel = "Add photos"
        add.addAction(UIAction { [weak self] _ in
            guard let self, current, photos.count < 12 else { return }
            onAdd?()
        }, for: .touchUpInside)
        addSubview(add)
    }

    required init?(coder: NSCoder) { fatalError() }
    deinit { loading?.cancel() }

    override func layoutSubviews() {
        super.layoutSubviews()
        add.frame = CGRect(x: bounds.width - 44, y: bounds.midY - 22, width: 44, height: 44)
        strip.frame = CGRect(x: 0, y: 0, width: max(0, add.isHidden ? bounds.width : add.frame.minX - 6), height: bounds.height)
    }

    func display(_ writer: JournalWriter?, host: UIViewController) {
        self.host = host
        let next = writer?.draft.body.photos ?? []
        let switching = self.writer !== writer
        guard switching || photos != next else { return }
        cancelDrag()
        loading?.cancel()
        self.writer = writer
        if switching {
            images.removeAll()
            strip.contentOffset = .zero
        } else {
            images = images.filter { key, _ in next.contains { $0.preview.digest == key } }
        }
        let appended = !switching && next.count > photos.count && !photos.isEmpty
        photos = next
        add.isHidden = photos.isEmpty || photos.count >= 12
        setNeedsLayout()
        strip.reloadData()
        if appended && strip.bounds.width > 0 {
            strip.scrollToItem(at: IndexPath(item: photos.count - 1, section: 0), at: .right, animated: JournalChrome.moving)
        }
        guard let writer, !photos.isEmpty else { return }
        loading = Task { [weak self, weak writer, thumbnails, store = writer.store] in
            for photo in next {
                guard !Task.isCancelled else { return }
                let file = photo.preview
                if self?.images[file.digest] != nil { continue }
                let staged = writer?.files[file.digest]
                var image = try? await thumbnails.decode(file, staged: staged, store: store)
                if image == nil, !Task.isCancelled {
                    // A display fallback only. Do not rewrite the draft on open.
                    image = try? await thumbnails.decode(photo.file, staged: writer?.files[photo.file.digest], store: store)
                }
                guard !Task.isCancelled, let self, photos.contains(where: { $0.preview.digest == file.digest }) else { continue }
                images[file.digest] = image
                refresh()
            }
        }
    }

    func revealIssue(at index: Int) {
        guard current, photos.indices.contains(index) else { return }
        layoutIfNeeded()
        strip.layoutIfNeeded()
        strip.scrollToItem(at: IndexPath(item: index, section: 0), at: .centeredHorizontally, animated: false)
    }

    private var current: Bool {
        isEnabled && !moving && !photos.isEmpty && photos == writer?.draft.body.photos
    }

    func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int { photos.count }

    func collectionView(_ collectionView: UICollectionView, cellForItemAt indexPath: IndexPath) -> UICollectionViewCell {
        let tile = collectionView.dequeueReusableCell(withReuseIdentifier: "photo", for: indexPath) as! Tile
        configure(tile, at: indexPath.item)
        return tile
    }

    private func refresh() {
        guard !moving else { return }
        for case let tile as Tile in strip.visibleCells {
            if let path = strip.indexPath(for: tile) { configure(tile, at: path.item) }
        }
    }

    private func configure(_ tile: Tile, at i: Int) {
        guard photos.indices.contains(i) else { return }
        tile.album = self
        tile.picture.image = images[photos[i].preview.digest]
        tile.placeholder.isHidden = tile.picture.image != nil
        tile.remove.isEnabled = isEnabled
        tile.remove.alpha = isEnabled ? 1 : 0.45
        tile.accessibilityIdentifier = "journal.album.photo.\(i)"
        tile.remove.accessibilityIdentifier = "journal.album.remove.\(i)"
        tile.accessibilityLabel = "Photo \(i + 1) of \(photos.count)"
        tile.accessibilityTraits = isEnabled ? [.image, .button] : [.image, .button, .notEnabled]
        tile.accessibilityHint = "Opens the photo viewer."
        var actions = [UIAccessibilityCustomAction]()
        if isEnabled {
            for (name, delta) in [("Move earlier", -1), ("Move later", 1), ("Remove photo", 0)]
                where photos.indices.contains(i + delta) {
                actions.append(UIAccessibilityCustomAction(name: name) { [weak self, weak tile] _ in
                    guard let self, let tile else { return false }
                    return change(tile, by: delta)
                })
            }
        }
        tile.accessibilityCustomActions = actions
    }

    func collectionView(_ collectionView: UICollectionView, didSelectItemAt indexPath: IndexPath) {
        strip.deselectItem(at: indexPath, animated: false)
        guard current, let writer, photos.indices.contains(indexPath.item) else { return }
        Task { [weak self, photos, writer] in
            await writer.flush()
            guard let self, self.writer === writer, current, self.photos == photos, let host,
                  host.viewIfLoaded?.window != nil, host.presentedViewController == nil else { return }
            if let error = writer.failed, writer.files[photos[indexPath.item].file.digest] != nil {
                host.journalError(error)
                return
            }
            let viewer = JournalLightbox(photos: photos, index: indexPath.item, store: writer.store)
            let digest = photos[indexPath.item].preview.digest
            viewer.restorePreview = { [weak self, weak writer] preview in
                guard let self, self.writer === writer, self.photos == photos, images[digest] == nil else { return }
                images[digest] = preview
                refresh()
            }
            viewer.open(from: host) { [weak self, weak writer] page in
                // Look up the current slot each time. Duplicate images are distinct
                // pages, and scrolling or replacing a draft can recycle a tile.
                let path = IndexPath(item: page, section: 0)
                guard let self, let writer, self.writer === writer, current, self.photos == photos,
                      strip.indexPathsForVisibleItems.contains(path),
                      let tile = strip.cellForItem(at: path) as? Tile,
                      tile.picture.image === images[photos[page].preview.digest] else { return nil }
                return tile.picture
            }
        }
    }

    // Resolve the live index for every action. A file digest can occur more
    // than once and identifies only the image, never a position in the album.
    @discardableResult
    private func change(_ tile: Tile, by delta: Int) -> Bool {
        guard current, let path = strip.indexPath(for: tile), photos.indices.contains(path.item + delta) else { return false }
        if delta == 0 {
            let removed = photos.remove(at: path.item)
            if !photos.contains(where: { $0.preview.digest == removed.preview.digest }) {
                images[removed.preview.digest] = nil
            }
            strip.deleteItems(at: [path])
            add.isHidden = photos.isEmpty
            setNeedsLayout()
        } else {
            let target = IndexPath(item: path.item + delta, section: 0)
            photos.insert(photos.remove(at: path.item), at: target.item)
            strip.moveItem(at: path, to: target)
            strip.scrollToItem(at: target, at: .centeredHorizontally, animated: JournalChrome.moving)
        }
        refresh()
        onChange?(photos)
        return true
    }

    private func cancelDrag() {
        if moving {
            strip.cancelInteractiveMovement()
            moving = false
            refresh()
        }
    }

    @objc private func drag(_ gesture: UILongPressGestureRecognizer) {
        let point = gesture.location(in: strip)
        switch gesture.state {
        case .began:
            guard current, photos.count > 1, let path = strip.indexPathForItem(at: point),
                  let tile = strip.cellForItem(at: path) as? Tile,
                  !tile.remove.point(inside: gesture.location(in: tile.remove), with: nil) else { return }
            moving = strip.beginInteractiveMovementForItem(at: path)
        case .changed:
            if moving { strip.updateInteractiveMovementTargetPosition(point) }
        case .ended:
            if moving {
                moving = false
                strip.endInteractiveMovement()
                // UIKit finishes remapping visible cells as the move callback returns.
                DispatchQueue.main.async { [weak self] in self?.refresh() }
            }
        default: cancelDrag()
        }
    }

    func collectionView(_ collectionView: UICollectionView, moveItemAt source: IndexPath, to destination: IndexPath) {
        guard source != destination, photos.indices.contains(source.item), photos.indices.contains(destination.item),
              photos == writer?.draft.body.photos else { return }
        photos.insert(photos.remove(at: source.item), at: destination.item)
        onChange?(photos)
    }

    // A 44-point round target in the corner. The center of both the
    // thumbnail and the cell must still open the photo or begin a drag.
    private final class RemoveButton: UIButton {
        override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
            let dx = point.x - bounds.midX, dy = point.y - bounds.midY
            return dx * dx + dy * dy <= 22 * 22
        }
    }

    private final class Tile: UICollectionViewCell {
        weak var album: JournalAlbum?
        let picture = UIImageView()
        let placeholder = UIImageView(image: JournalChrome.symbol("photo", size: 20))
        let remove = RemoveButton(frame: .zero)

        override init(frame: CGRect) {
            super.init(frame: frame)
            isAccessibilityElement = true
            picture.frame = CGRect(x: 0, y: 7, width: 64, height: 64)
            picture.backgroundColor = .tertiarySystemFill
            picture.contentMode = .scaleAspectFill
            picture.clipsToBounds = true
            picture.layer.cornerCurve = .continuous
            picture.layer.cornerRadius = 13
            placeholder.frame = picture.bounds
            placeholder.tintColor = .secondaryLabel
            placeholder.contentMode = .center
            picture.addSubview(placeholder)
            contentView.addSubview(picture)
            remove.frame = CGRect(x: 32, y: 0, width: 44, height: 44)
            let badge = UIImageView(image: JournalChrome.symbol("xmark", size: 10, weight: .bold))
            badge.frame = CGRect(x: 14, y: 5, width: 21, height: 21)
            badge.layer.cornerRadius = 10.5
            badge.backgroundColor = .black.withAlphaComponent(0.64)
            badge.contentMode = .center
            badge.tintColor = .white
            remove.addSubview(badge)
            remove.addAction(UIAction { [weak self] _ in
                guard let self else { return }
                album?.change(self, by: 0)
            }, for: .touchUpInside)
            contentView.addSubview(remove)
        }
        required init?(coder: NSCoder) { fatalError() }
    }
}
#endif

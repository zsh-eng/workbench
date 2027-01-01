import AppKit
import SwiftUI

/// Look up one tile on demand. Scrolling never publishes frames to SwiftUI.
@MainActor final class GridReference {
    weak var scroll: GridScroll?
}

/// AppKit scrolls a single document. Its height represents the entire card,
/// but it only owns views for the viewport and a few rows on either side.
struct MacGrid: NSViewRepresentable {
    let roll: GalleryController
    let density: Double
    let rotations: [String: Int]
    var reference: GridReference? = nil
    let inspect: (Int) -> Void
    @Environment(\.accessibilityReduceMotion) var reduced
    @Environment(\.isEnabled) var enabled

    func makeNSView(context: Context) -> GridScroll { GridScroll() }
    func updateNSView(_ scroll: GridScroll, context: Context) {
        reference?.scroll = scroll
        scroll.configure(self)
    }
    static func dismantleNSView(_ scroll: GridScroll, coordinator: ()) {
        scroll.clear()
    }
}

@MainActor final class GridScroll: NSScrollView {
    private final class Canvas: NSView {
        override var isFlipped: Bool { true }
    }
    private let canvas = Canvas()
    private var grid: MacGrid?
    private var geometry: GalleryLayout?
    private var bound: [Int: TileView] = [:]
    private var pool: [TileView] = []
    private var viewport = 0..<0
    private var buffered = 0..<0
    private var session: String?
    private var revision = -1
    private var pixels = 0
    private var transitioning: Int?

    func finishTransition() {
        if let transitioning { bound[transitioning]?.alphaValue = 1 }
        transitioning = nil
    }

    init() {
        super.init(frame: .zero)
        drawsBackground = false
        hasVerticalScroller = true
        hasHorizontalScroller = false
        automaticallyAdjustsContentInsets = false
        documentView = canvas
        contentView.postsBoundsChangedNotifications = true
        NotificationCenter.default.addObserver(self, selector: #selector(scrolled),
            name: NSView.boundsDidChangeNotification, object: contentView)
    }

    required init?(coder: NSCoder) { fatalError() }

    // The lightbox covers the entire full-size content window, top to bottom.
    func transitionTile(_ index: Int, reveal: Bool) -> (rect: CGRect, image: CGImage?)? {
        guard let geometry, (0..<geometry.count).contains(index), let window else { return nil }
        let rect = geometry.frame(index)
        if reveal, !contentView.bounds.contains(rect) {
            canvas.scrollToVisible(rect)
            bind()
        }
        let frame = canvas.convert(rect, to: nil)
        return (CGRect(x: frame.minX, y: window.frame.height - frame.maxY,
                       width: frame.width, height: frame.height), bound[index]?.raster)
    }

    func hideTransitionTile(_ index: Int) {
        finishTransition()
        transitioning = index
        bound[index]?.alphaValue = 0
    }

    func configure(_ value: MacGrid) {
        let id = value.roll.items.first?.generation
        let reset = grid == nil || id != session
        let dirty = reset || value.roll.gridRevision != revision ||
            grid?.rotations != value.rotations || grid?.reduced != value.reduced
        if reset { clear() }
        grid = value
        revision = value.roll.gridRevision
        session = id
        resize(reset: reset, dirty: dirty)
    }

    func clear() {
        finishTransition()
        for view in bound.values { view.recycle(); view.removeFromSuperview() }
        for view in pool { view.removeFromSuperview() }
        bound.removeAll()
        pool.removeAll()
        grid = nil
        viewport = 0..<0
        buffered = 0..<0
        geometry = nil
    }

    override func layout() {
        super.layout()
        resize()
    }

    override func viewDidChangeBackingProperties() {
        super.viewDidChangeBackingProperties()
        resize()
    }

    private var positioning = false
    @objc private func scrolled() {
        if !positioning { bind() }
    }

    private func resize(reset: Bool = false, dirty: Bool = false) {
        guard let grid, !positioning, contentSize.width > 1 else { return }
        let width = contentSize.width
        let columns = max(1, Int((width - 26) / (125 + 42 * grid.density)))
        let layout = GalleryLayout(count: grid.roll.items.count, available: width, columns: columns,
                                   inset: 16, gap: 6, aspect: 1.23)
        let bucket = RasterKey.gridSize(layout.width, scale: window?.backingScaleFactor ?? 2)
        let changed = geometry != layout || pixels != bucket
        if changed {
            positioning = true
            let old = geometry
            let first = viewport.lowerBound
            geometry = layout
            pixels = bucket
            canvas.setFrameSize(NSSize(width: width, height: layout.extent + 12))
            if reset || old?.columns != columns {
                contentView.scroll(to: NSPoint(x: 0, y: reset ? 0 : layout.frame(first).minY))
                reflectScrolledClipView(contentView)
            }
            positioning = false
        }
        bind(force: dirty || changed, reframe: changed)
    }

    private func bind(force: Bool = false, reframe: Bool = false) {
        guard let grid, let geometry, contentSize.height > 0,
              geometry.count == grid.roll.items.count else { return }
        let y = contentView.bounds.minY
        let visible = geometry.range(top: y, viewport: contentSize.height)
        guard force || visible != viewport else { return }
        let next = geometry.range(top: y, viewport: contentSize.height, extraRows: 3)
        let previous = viewport
        viewport = visible
        if next != buffered {
            for i in buffered where !next.contains(i) {
                guard let cell = bound.removeValue(forKey: i) else { continue }
                cell.recycle()
                pool.append(cell)
            }
            buffered = next
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        func update(_ i: Int) {
            let cell: TileView
            if let existing = bound[i] {
                if !force && previous.contains(i) == visible.contains(i) { return }
                cell = existing
            } else {
                cell = pool.popLast() ?? TileView()
                bound[i] = cell
                if cell.superview == nil { canvas.addSubview(cell) }
                cell.alphaValue = transitioning == i ? 0 : 1
                cell.isHidden = false
                cell.frame = geometry.frame(i)
            }
            if reframe { cell.frame = geometry.frame(i) }
            let item = grid.roll.items[i]
            cell.bind(index: i, item: item, grid: grid, pixels: pixels, visible: visible.contains(i)) { [weak self] index, pick in
                guard let grid = self?.grid, grid.roll.items.indices.contains(index), grid.enabled else { return }
                let current = grid.roll.items[index]
                guard current.hasPreview else { return }
                if pick { grid.roll.toggle(current) } else { grid.inspect(index) }
            }
        }
        for i in visible { update(i) }
        for i in next where !visible.contains(i) { update(i) }
        while pool.count > geometry.columns * 3 { pool.removeLast().removeFromSuperview() }
        for cell in pool where !cell.isHidden { cell.isHidden = true }
        CATransaction.commit()
        if visible != previous || force { grid.roll.setViewport(visible) }
    }
}

@MainActor private final class TileView: NSView {
    private let photo = CALayer()
    private(set) var raster: CGImage? {
        didSet { photo.contents = raster }
    }
    private let badge = CAShapeLayer()
    private let check = CAShapeLayer()
    private var label = ""
    private var error: String?
    private var index = 0
    private var action: ((Int, Bool) -> Void)?
    private var key: RasterKey?
    private var ticket: GalleryRaster.Ticket?
    private var visible = false
    private var selectable = false
    private var picked: Bool?
    private var turns = 0
    private var identifierKey: String?
    private var ready = false
    private static let accent = NSColor(srgbRed: 0.79, green: 0.2, blue: 0.105, alpha: 1)
    private static let empty = NSColor(white: 0.94, alpha: 1).cgColor

    init() {
        super.init(frame: .zero)
        wantsLayer = true
        layer?.backgroundColor = Self.empty
        layer?.cornerRadius = 11
        layer?.masksToBounds = true
        layer?.borderColor = Self.accent.cgColor
        photo.contentsGravity = .resizeAspectFill
        layer?.addSublayer(photo)
        setAccessibilityElement(true)
        setAccessibilityRole(.button)
        badge.bounds = CGRect(x: 0, y: 0, width: 22, height: 22)
        badge.path = CGPath(ellipseIn: badge.bounds.insetBy(dx: 1, dy: 1), transform: nil)
        badge.strokeColor = NSColor.white.cgColor
        badge.lineWidth = 2
        let path = CGMutablePath()
        path.move(to: CGPoint(x: 6, y: 11))
        path.addLine(to: CGPoint(x: 10, y: 7))
        path.addLine(to: CGPoint(x: 16, y: 15))
        check.path = path
        check.strokeColor = NSColor.white.cgColor
        check.fillColor = nil
        check.lineWidth = 2
        check.lineCap = .round
        check.lineJoin = .round
        badge.addSublayer(check)
        layer?.addSublayer(badge)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func layout() {
        super.layout()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        photo.bounds = CGRect(origin: .zero, size: turns.isMultiple(of: 2) ? bounds.size :
            CGSize(width: bounds.height, height: bounds.width))
        photo.position = CGPoint(x: bounds.midX, y: bounds.midY)
        photo.setAffineTransform(CGAffineTransform(rotationAngle: -.pi * CGFloat(turns) / 2))
        badge.frame = NSRect(x: bounds.width - 31, y: bounds.height - 31, width: 22, height: 22)
        CATransaction.commit()
    }

    override func mouseDown(with event: NSEvent) {
        if selectable, convert(event.locationInWindow, from: nil).x >= bounds.width - 41,
           convert(event.locationInWindow, from: nil).y >= bounds.height - 41 { toggle() }
        else if ready { action?(index, false) }
    }
    override func accessibilityPerformPress() -> Bool {
        if ready { action?(index, false) }
        return ready
    }
    private func toggle() { action?(index, true) }

    override func accessibilityLabel() -> String? {
        ready ? "Preview " + label : error ?? "Loading preview"
    }
    override func accessibilityCustomActions() -> [NSAccessibilityCustomAction]? {
        guard selectable else { return [] }
        return [NSAccessibilityCustomAction(name: picked == true ? "Deselect" : "Select", handler: { [weak self] in
            self?.toggle()
            return true
        })]
    }
    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        badge.contentsScale = window?.backingScaleFactor ?? 2
        check.contentsScale = badge.contentsScale
    }

    func recycle() {
        GalleryRaster.shared.cancel(ticket)
        photo.removeAllAnimations()
        raster = nil
        key = nil; ticket = nil; action = nil; identifierKey = nil
        ready = false; visible = false
    }

    func bind(index: Int, item: GalleryItem, grid: MacGrid, pixels: Int, visible: Bool,
              action: @escaping (Int, Bool) -> Void) {
        let roll = grid.roll
        let selected = roll.selected.contains(item.id)
        let eligible = roll.canSelect(item)
        let rotation = grid.rotations[item.id] ?? 0
        let changed = identifierKey != item.id || ready != item.hasPreview
        let promoted = !self.visible && visible
        self.visible = visible
        if changed {
            self.index = index
            self.action = action
            identifierKey = item.id
            ready = item.hasPreview
            label = item.filename
        }
        error = item.previewError
        selectable = eligible && !roll.downloading
        if badge.isHidden == eligible { badge.isHidden = !eligible }
        if picked != selected {
            picked = selected
            badge.fillColor = (selected ? Self.accent : NSColor.black.withAlphaComponent(0.22)).cgColor
            check.isHidden = !selected
            layer?.borderWidth = selected ? 3 : 0
        }
        if turns != rotation { turns = rotation; needsLayout = true }
        if !changed, key?.pixels == pixels, !(promoted && ticket != nil) {
            if promoted && raster != nil { roll.decodedTile(item) }
            return
        }
        guard let url = roll.thumbnailURL(for: item) else {
            if key != nil { recycle() }
            return
        }
        let next = RasterKey(url: url, pixels: pixels, orientation: item.orientation, padded: item.letterboxed)
        let old = ticket
        if key?.url != url { raster = nil }
        key = next
        let animate = !grid.reduced && visible && changed && old == nil
        let hit = GalleryRaster.shared.cached(next)
        if let hit {
            raster = hit
            ticket = nil
            if visible { roll.decodedTile(item) }
        } else {
            ticket = GalleryRaster.shared.request(next, prefetch: !visible) { [weak self, weak roll] image in
                guard let self, self.key == next else { return }
                self.ticket = nil
                guard let image else { self.error = "Preview unavailable"; return }
                CATransaction.begin()
                CATransaction.setDisableActions(true)
                self.raster = image
                if animate && self.visible {
                    let fade = CABasicAnimation(keyPath: "opacity")
                    fade.fromValue = 0; fade.toValue = 1; fade.duration = 0.12
                    self.photo.add(fade, forKey: "reveal")
                }
                CATransaction.commit()
                if self.visible { roll?.decodedTile(item) }
            }
        }
        GalleryRaster.shared.cancel(old)
    }
}

import Foundation

enum LightboxInput {
    // AppKit can report the entire hosting window as visible for both
    // unclipped regions. Never consume input from the other region.
    static func contains(_ point: CGPoint, bounds: CGRect, visible: CGRect) -> Bool {
        bounds.contains(point) && visible.contains(point)
    }
}

/// All points are in the visible photo viewport, with the origin at top left.
struct LightboxTransform: Equatable {
    private(set) var scale: CGFloat = 1
    private(set) var offset: CGSize = .zero

    static let doubleSize = LightboxTransform(scale: 2)

    static func cover(source: CGSize, turns: Int, tile: CGRect) -> (image: CGRect, crop: CGRect) {
        let swap = !turns.isMultiple(of: 2)
        let w = swap ? source.height : source.width
        let h = swap ? source.width : source.height
        let factor = max(tile.width / w, tile.height / h)
        return (CGRect(x: tile.midX - w * factor / 2, y: tile.midY - h * factor / 2,
                       width: w * factor, height: h * factor), tile)
    }

    func frame(source: CGSize, turns: Int, in viewport: CGSize) -> CGRect {
        guard source.width > 0, source.height > 0 else { return .zero }
        let swap = !turns.isMultiple(of: 2)
        let w = swap ? source.height : source.width
        let h = swap ? source.width : source.height
        let factor = min(viewport.width / w, viewport.height / h) * scale
        return CGRect(x: (viewport.width - w * factor) / 2 + offset.width,
                      y: (viewport.height - h * factor) / 2 + offset.height,
                      width: w * factor, height: h * factor)
    }

    mutating func pan(to proposed: CGSize, content: CGSize, in viewport: CGSize) {
        let x = max(0, (content.width - viewport.width) / 2)
        let y = max(0, (content.height - viewport.height) / 2)
        offset = CGSize(width: min(x, max(-x, proposed.width)), height: min(y, max(-y, proposed.height)))
    }

    mutating func scroll(dx: CGFloat, dy: CGFloat, precise: Bool, content: CGSize, in viewport: CGSize) {
        guard scale > 1 else { return }
        // Trackpads report points. Conventional wheels report lines.
        let unit: CGFloat = precise ? 1 : 16
        pan(to: CGSize(width: offset.width + dx * unit, height: offset.height + dy * unit),
            content: content, in: viewport)
    }

    mutating func zoom(to requested: CGFloat, at point: CGPoint, content: CGSize, in viewport: CGSize) {
        let next = min(6, max(1, requested))
        if next == 1 { self = Self(); return }
        let ratio = next / scale
        scale = next
        // Preserve the pixel under the pointer unless that would expose an edge.
        let proposed = CGSize(width: offset.width * ratio + (point.x - viewport.width / 2) * (1 - ratio),
                              height: offset.height * ratio + (point.y - viewport.height / 2) * (1 - ratio))
        pan(to: proposed, content: CGSize(width: content.width * ratio, height: content.height * ratio), in: viewport)
    }
}

struct FilmstripScrub {
    static let pitch: CGFloat = 54
    private(set) var remainder: CGFloat = 0

    static func horizontalDelta(dx: CGFloat, dy: CGFloat) -> CGFloat {
        // Discard sideways drift during a vertical gesture.
        abs(dx) > abs(dy) ? dx : 0
    }

    // Keep sub-frame motion between events. Discard overscroll at either end
    // so reversing direction moves the strip immediately.
    mutating func advance(index: Int, count: Int, points: CGFloat) -> Int {
        let position = min(CGFloat(count - 1), max(0, CGFloat(index) - remainder - points / Self.pitch))
        let closest = position.rounded()
        remainder = closest - position
        return Int(closest)
    }
}

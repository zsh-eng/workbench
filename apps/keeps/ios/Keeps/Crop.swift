import Foundation
import CoreGraphics

// Geometry is in source-height units. The crop center stays in the unrotated
// source so a quarter turn or a flip preserves exactly the chosen subject.
struct Crop: Equatable, Sendable {
    var aspect: CGFloat
    var center: CGPoint = .zero
    var window: CGSize
    var turns = 0
    var mirrored = false
    var degrees: CGFloat = 0
    var locked = false

    init(aspect: CGFloat) {
        self.aspect = aspect
        window = CGSize(width: aspect, height: 1)
    }

    var radians: CGFloat { (CGFloat(turns) * 90 + degrees) * .pi / 180 }
    var sign: CGFloat { mirrored ? -1 : 1 }
    var ratio: CGFloat { window.width / window.height }
    var isOriginal: Bool {
        turns.isMultiple(of: 4) && !mirrored && degrees == 0 &&
        abs(window.width - aspect) < 0.00001 && abs(window.height - 1) < 0.00001
    }

    func display(_ point: CGPoint) -> CGPoint {
        let c = cos(radians), s = sin(radians)
        return CGPoint(x: sign * (point.x * c - point.y * s), y: point.x * s + point.y * c)
    }

    func source(_ point: CGPoint) -> CGPoint {
        let c = cos(radians), s = sin(radians)
        return CGPoint(x: sign * point.x * c + point.y * s, y: -sign * point.x * s + point.y * c)
    }

    // Inverse-project all four corners. Their bounding box must fit the photo.
    func maximumWidth(for ratio: CGFloat) -> CGFloat {
        let c = abs(cos(radians)), s = abs(sin(radians))
        return min(aspect / (c + s / ratio), 1 / (s + c / ratio))
    }

    mutating func constrain() {
        let r = ratio, limit = maximumWidth(for: r)
        let w = min(limit, max(limit / 12, window.width))
        window = CGSize(width: w, height: w / r)
        let c = abs(cos(radians)), s = abs(sin(radians))
        let dx = max(0, (aspect - w * c - window.height * s) / 2)
        let dy = max(0, (1 - w * s - window.height * c) / 2)
        center.x = min(dx, max(-dx, center.x))
        center.y = min(dy, max(-dy, center.y))
    }

    mutating func straighten(_ angle: CGFloat) {
        let fraction = window.width / maximumWidth(for: ratio)
        degrees = abs(angle) < 0.6 ? 0 : min(45, max(-45, angle))
        setRatio(ratio, fraction: fraction)
    }

    mutating func setRatio(_ ratio: CGFloat, fraction: CGFloat = 1) {
        let width = maximumWidth(for: ratio) * fraction
        window = CGSize(width: width, height: width / ratio)
        constrain()
    }

    mutating func turnRight() {
        turns += mirrored ? -1 : 1
        window = CGSize(width: window.height, height: window.width)
        constrain()
    }

    mutating func move(_ delta: CGSize, scale: CGFloat) {
        let change = source(CGPoint(x: delta.width / scale, y: delta.height / scale))
        center.x -= change.x
        center.y -= change.y
        constrain()
    }

    mutating func zoom(_ factor: CGFloat, at anchor: CGPoint) {
        let initial = window
        window = CGSize(width: initial.width / factor, height: initial.height / factor)
        constrain()
        move(CGSize(width: (window.width - initial.width) * (anchor.x - 0.5),
                    height: (window.height - initial.height) * (anchor.y - 0.5)), scale: 1)
    }

    mutating func crop(to rect: CGRect, inside box: CGRect) {
        let scale = box.width / window.width
        window = CGSize(width: rect.width / scale, height: rect.height / scale)
        move(CGSize(width: box.midX - rect.midX, height: box.midY - rect.midY), scale: scale)
    }

    func outputSize(source: CGSize) -> CGSize {
        let scale = min(source.height, source.width / aspect)
        return CGSize(width: max(1, (window.width * scale).rounded(.down)),
                      height: max(1, (window.height * scale).rounded(.down)))
    }
}

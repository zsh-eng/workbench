import CoreGraphics
import Foundation

/// In points in the stationary window. Width changes how far the editor moves,
/// not the effort needed to close a large sidebar with a thumb.
enum SidebarTravel {
    static func width(in bounds: CGRect, leading: CGFloat) -> CGFloat {
        max(0, min(bounds.width - 52, 368 + leading))
    }

    static func offset(start: CGFloat, delta: CGFloat, width: CGFloat) -> CGFloat {
        // A spring can be caught beyond full width. Carry only its visible
        // travel into the next drag, so reversing never owes hidden distance.
        let x = max(0, start + delta)
        let edge = max(width, start)
        if x <= edge { return x }
        let remaining = width + 14 - edge
        guard remaining > 0 else { return edge }
        let excess = (x - edge) * 0.36
        return edge + excess / (1 + excess / remaining)
    }

    static func settle(open: Bool, offset: CGFloat, velocity: CGFloat, width: CGFloat) -> Bool {
        guard width > 0 else { return false }
        let v = min(1_900, max(-1_900, velocity))
        // A reversal just before lifting can catch the page. Ignore a
        // diagonal flick with only a few points of horizontal travel.
        if v < -550 && offset < width - 14 { return false }
        if v > 550 && offset > 14 { return true }
        let projected = offset + v * 0.145
        let threshold = open ? width - min(width * 0.30, 86) : min(width * 0.38, 128)
        return projected > threshold
    }
}

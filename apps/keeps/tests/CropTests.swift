import Foundation
import CoreGraphics

@main
struct CropTests {
    static func main() {
        var cases = 0
        for aspect: CGFloat in [1.5, 2/3, 1, 16/9] {
            var crop = Crop(aspect: aspect)
            for _ in 0..<4 { crop.turnRight() }
            precondition(crop.isOriginal)
            for angle in stride(from: -45, through: 45, by: 3) {
                for ratio: CGFloat in [1, 4/5, 3/2, 9/16] {
                    for mirror in [true, false] {
                        for turn in 0..<4 {
                            crop = Crop(aspect: aspect)
                            crop.turns = turn
                            crop.mirrored = mirror
                            crop.straighten(CGFloat(angle))
                            crop.setRatio(ratio)
                            crop.zoom(1.6, at: CGPoint(x: 0.2, y: 0.7))
                            crop.move(CGSize(width: 274, height: -310), scale: 320)
                            precondition(abs(crop.ratio - ratio) < 1e-6)
                            for dx: CGFloat in [-0.5, 0.5] {
                                for dy: CGFloat in [-0.5, 0.5] {
                                    let corner = CGPoint(x: dx * crop.window.width, y: dy * crop.window.height)
                                    let point = crop.source(corner)
                                    precondition(abs(point.x + crop.center.x) <= aspect / 2 + 1e-6)
                                    precondition(abs(point.y + crop.center.y) <= 0.5 + 1e-6)
                                    let projected = crop.display(point)
                                    precondition(abs(projected.x - corner.x) < 1e-6 && abs(projected.y - corner.y) < 1e-6)
                                }
                            }
                            cases += 1
                        }
                    }
                }
            }
        }

        var crop = Crop(aspect: 1.5)
        crop.crop(to: CGRect(x: 150, y: 0, width: 150, height: 200),
                  inside: CGRect(x: 0, y: 0, width: 300, height: 200))
        precondition(crop.center == CGPoint(x: 0.375, y: 0))
        precondition(crop.outputSize(source: CGSize(width: 6240, height: 4160)) == CGSize(width: 3120, height: 4160))
        crop.straighten(0.4)
        precondition(crop.degrees == 0)
        print("PASS: \(cases) rotated/mirrored crop bounds, inverse transforms, full-size export dimensions and zero snap")
    }
}

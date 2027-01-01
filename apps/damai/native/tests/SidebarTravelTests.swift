import CoreGraphics
import Foundation

@main
struct SidebarTravelTests {
    static func main() {
        for w in stride(from: 300, through: 1040, by: 5) {
            let screen = CGRect(x: 0, y: 0, width: w, height: 844)
            let width = SidebarTravel.width(in: screen, leading: 0)
            precondition(screen.width - width >= 52 && width <= 368)
            func finish(_ open: Bool, _ x: CGFloat, _ v: CGFloat) -> Bool {
                SidebarTravel.settle(open: open, offset: x, velocity: v, width: width)
            }
            precondition(finish(false, 36, 780))
            precondition(!finish(false, 36, 80))
            precondition(!finish(true, width - 34, -600))
            precondition(!finish(true, width - 95, 0))
            precondition(finish(true, width - 12, -90))
            precondition(finish(true, width * 0.3, 680))
            precondition(!finish(false, width * 0.7, -720))
            var last: CGFloat = 0
            for i in -20...900 {
                let dx = CGFloat(i)
                let x = SidebarTravel.offset(start: 0, delta: dx, width: width)
                precondition(x >= last && x < width + 14)
                if dx >= 0 && dx <= width { precondition(x == dx) }
                let caught = SidebarTravel.offset(start: x, delta: 0, width: width)
                precondition(abs(x - caught) < 0.001)
                if dx >= 10 {
                    let reverse = SidebarTravel.offset(start: x, delta: -10, width: width)
                    precondition(reverse == x - 10)
                }
                last = x
            }
        }
        print("Sidebar drag, flick, reversal and resistance checks passed")
    }
}

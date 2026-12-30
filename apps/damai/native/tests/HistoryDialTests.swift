import Foundation

@main
struct HistoryDialTests {
    static func main() {
        for count in [1, 2, 4, 5, 8, 12, 19, 64, 128, 512] {
            let dial = DialScale(count: count)
            let last = count - 1
            precondition(dial.extent == CGFloat(last) * dial.pitch)
            precondition(dial.nearest(-500) == 0 && dial.nearest(dial.extent + 500) == last)
            for index in 0..<count {
                let x = dial.position(index)
                precondition(dial.nearest(x) == index)
                precondition(dial.correction(x) == 0)
                for direction in [-1, 1] {
                    let delta = CGFloat(direction) * dial.pitch
                    precondition(dial.tracking(x + delta * 0.54, from: index) == index)
                    precondition(dial.tracking(x + delta * 0.57, from: index) == dial.clamp(index + direction))
                }
            }
            var old = 0
            for x in stride(from: -170.0, through: Double(dial.extent) + 170, by: 0.7) {
                let new = dial.tracking(x, from: old)
                precondition(new >= old && new <= old + 1 && new <= last)
                let adjusted = x - dial.correction(x)
                precondition(adjusted > -16 && adjusted < dial.extent + 16)
                old = new
            }
            precondition(old == last)
        }
        var feedback = DialFeedback()
        var time = 0.0
        for i in 1...15 {
            time += 0.05
            let tick = feedback.change(from: i - 1, to: i, count: 16, direct: true, now: time)
            precondition(tick == (i == 15 ? .stop : .selection))
        }
        precondition(feedback.change(from: 15, to: 14, count: 16, direct: true, now: time + 0.01) == .none)
        precondition(feedback.change(from: 14, to: 11, count: 16, direct: false, now: time + 0.2) == .none)
        precondition(feedback.change(from: 11, to: 0, count: 16, direct: false, now: time + 0.3) == .stop)
        precondition(feedback.change(from: 0, to: 0, count: 16, direct: true, now: time + 0.6) == .none)
        print("History dial: exact stops, reversals, travel, and feedback passed.")
    }
}

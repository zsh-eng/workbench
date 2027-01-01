import CoreGraphics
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
                precondition(dial.bounded(x) == x)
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
                precondition((0...dial.extent).contains(dial.bounded(x)))
                old = new
            }
            precondition(old == last)
            // Simulate successive deltas at both hard stops without lifting.
            // Excess travel must never move the threshold for reversing.
            for direction: CGFloat in [-1, 1] {
                let end = direction > 0 ? last : 0
                for excess: CGFloat in [0, 8, 16, 64, 100, 900] {
                    let x = dial.bounded(dial.position(end) + direction * excess)
                    precondition(x == dial.position(end))
                    let before = dial.bounded(x - direction * dial.pitch * 0.55)
                    let after = dial.bounded(x - direction * dial.pitch * 0.57)
                    precondition(dial.tracking(before, from: end) == end)
                    precondition(dial.tracking(after, from: end) == dial.clamp(end - Int(direction)))
                }
            }
            // Interrupt a fling, reverse across a half-notch, and traverse
            // several stops in a frame. Exactly one mark must be tallest,
            // regardless of the previous mark's magnitude or direction.
            let samples: [CGFloat] = [0, 0.25, 0.55, 0.58, 0.51, 0.39, 0, 4, 16, 7, 6.4, 6.6, 6.1,
                                      CGFloat(last) + 2, CGFloat(last), CGFloat(last) - 0.7, -1]
            for tall: CGFloat in [22, 28] {
                var selected = last
                for notch in samples {
                    let x = notch * dial.pitch
                    selected = dial.tracking(x, from: selected)
                    let adjusted = max(0, min(dial.extent, x))
                    precondition(abs(adjusted - dial.position(selected)) <= dial.pitch * 0.56)
                    for i in 0..<count {
                        let level: CGFloat = i == selected ? 0 : 1
                        let h = dial.tickHeight(i, level: level, offset: x, selected: selected, tall: tall)
                        if i == selected {
                            precondition(h > 18 && h <= tall)
                            if adjusted == dial.position(selected) { precondition(h == tall) }
                        } else { precondition(h <= 18) }
                    }
                }
            }
        }
        // TextKit returns content coordinates. The history ruler can hide
        // the tail of the text view even though the line is laid out.
        func target(_ y: CGFloat) -> CGFloat? {
            HistoryViewport.destination(line: CGRect(x: 22, y: y, width: 1, height: 22),
                                        start: 500, height: 600, limit: 2400)
        }
        precondition(target(500) == nil && target(1078) == nil)
        precondition(target(1079) == 862 && target(499) == 282)
        // A nearly fitting note may need its last few points of travel.
        precondition(HistoryViewport.destination(line: CGRect(x: 22, y: 570, width: 1, height: 20),
                                                 start: 0, height: 564, limit: 30) == 30)
        precondition(target(230) == 0 && target(272) == 55)
        precondition(target(30) == 0 && target(3000) == 2400)
        precondition(HistoryViewport.destination(line: .null, start: 0, height: 600, limit: 900) == nil)
        precondition(HistoryViewport.destination(line: .zero, start: 100, height: 600, limit: 900) == nil)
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

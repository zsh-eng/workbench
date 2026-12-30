import Foundation
import CoreGraphics

@main
enum JournalPagingTests {
    static func main() {
        // Visible bounds include the safe area, toolbar and composer. When
        // possible, retain the latest pin through both open and close.
        for foot: CGFloat in [320, 480, 724, 1190] {
            for h: CGFloat in [60, 140, 220, 600, 1500] {
                let bubble = CGRect(x: 0, y: 900, width: 300, height: h)
                for latest: CGFloat? in [nil, bubble.maxY + 120 - foot] {
                    for old: CGFloat in [10, 120, 170, foot - 30] {
                        let offset = JournalViewport.transcriptOffset(
                            bubble: bubble, wasAt: old, latest: latest, top: 110, foot: foot)
                        if let latest, bubble.minY - latest >= 110 { precondition(offset == latest) }
                        precondition(bubble.minY - offset >= 110)
                        if h <= foot - 110 { precondition(bubble.maxY - offset <= foot) }
                        else { precondition(bubble.minY - offset == 110) }
                    }
                }
            }
        }

        // Suspend a request throughout the gesture. Returning from a bounce
        // must leave it in place, but a flick to the other edge can replace it.
        func requests(_ points: [CGFloat], span: CGFloat = 803, ahead: CGFloat = 1311,
                      top: Bool = true, bottom: Bool = true) -> [JournalPageEdge] {
            var result = [JournalPageEdge]()
            for (start, end) in zip(points, points.dropFirst()) where start != end {
                if let edge = JournalPageEdge.approaching(
                    up: end < start, above: end, below: span - end,
                    moreAbove: top, moreBelow: bottom, ahead: ahead
                ), edge != result.last {
                    result.append(edge)
                }
            }
            return result
        }
        precondition(requests([2, -24, 0], bottom: false) == [.top])
        precondition(requests([801, 827, 803], top: false) == [.bottom])
        precondition(requests([2, -24, 0, 2, 400]) == [.top])
        precondition(requests([801, 827, 803, 801, 403]) == [.bottom])
        precondition(requests([3, 0, 803, 0]) == [.top, .bottom, .top])
        precondition(requests([803, 0, 410, 804], top: false, bottom: false).isEmpty)
        precondition(requests([24, 0, 4799, 4800, 4795], span: 4800) == [.top, .bottom])
        precondition(requests([550, 551, 1300], span: 1850, ahead: 550).isEmpty)
        precondition(requests([400, 0, 475], span: 475, ahead: 550) == [.top, .bottom])
        // Vary the height, the scroll buffer and the number of rows
        // offered by the store. The oldest measured row is the only one
        // that loses a neighbor. No partially loaded page skips history.
        for screen: CGFloat in [0, 320, 600, 874, 1024, 1366] {
            for count in [0, 1, 2, 8, 39, 40, 41] {
                for size: CGFloat in [42, 190, 780, 4000] {
                    let all = Array(0..<count)
                    var measured = [Int]()
                    let rows = JournalViewport.opening(all, height: screen) { item, before, after in
                        precondition(after == (item + 1 == count ? nil : item + 1))
                        if let before { precondition(before == item - 1) }
                        measured.append(item)
                        return ((item, before), size)
                    }
                    let ids = rows.map { $0.0 }
                    precondition(measured == Array(ids.reversed()))
                    precondition(ids == Array(all.suffix(ids.count)) && ids.count <= 40)
                    precondition(rows.first?.1 == nil && rows.dropFirst().allSatisfy { $0.1 != nil })
                    if ids.count < min(count, 40) {
                        precondition(screen > 0 && CGFloat(ids.count - 1) * size >= screen * 3)
                        precondition(CGFloat(ids.count - 1) * size > JournalViewport.ahead(screen))
                    }
                    if count >= 8 && screen == 874 && size == 780 { precondition(ids.count == 5) }
                    if count >= 40 && size == 42 { precondition(ids.count == 40) }
                    if screen == 0 { precondition(ids.count == min(40, count)) }
                }
            }
        }
        print("Journal paging passed")
    }
}

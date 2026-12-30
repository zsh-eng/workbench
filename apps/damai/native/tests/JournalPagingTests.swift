import Foundation

@main
enum JournalPagingTests {
    static func main() {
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
        print("Journal paging passed")
    }
}

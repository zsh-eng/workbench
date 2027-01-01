import Foundation
import CoreGraphics

@main
enum JournalPagingTests {
    private static func bubbleSizing() {
        typealias Text = JournalBubbleText
        func line(_ width: CGFloat, _ last: CGFloat, _ rows: Int = 2, rtl: Bool = false,
                  tail: NSRange = NSRange()) -> Text {
            Text(widest: width, trailing: last, height: CGFloat(rows) * 22, lines: rows, rtl: rtl, last: tail)
        }
        // Width changes are monotone across phone, split view and tablet.
        precondition(Text.bubbleLimit(402) == 351)
        for w in 195...1024 {
            let width = CGFloat(w)
            let limit = Text.bubbleLimit(width)
            precondition(limit <= 530 && limit < width && limit <= Text.bubbleLimit(width + 1))
        }

        // A short message needs one measurement, including emoji glyphs.
        var visits = [CGFloat]()
        let brief = Text.fit(limit: 329, minimum: 0, stamp: 44, prose: "⛵️") { width in
            visits.append(width)
            return line(21, 21, 1)
        }
        precondition(visits == [329] && brief.width == 70 && !brief.below)

        // The clock clears the actual last line, including manual list items.
        let list = "A list for the weekend\n• Water plants\n• Pack a book\n• Check the weather"
        for stamp: CGFloat in [42, 44, 115, 172] {
            let message = Text.fit(limit: 329, minimum: 0, stamp: stamp, prose: list) { _ in
                line(164, 154, 4)
            }
            let needed = 154 + stamp + Text.gap
            precondition(message.below == (needed > 329))
            precondition(message.below || message.width >= needed)
        }
        let fits = Text.fit(limit: 250, minimum: 0, stamp: 75, prose: nil) { _ in line(170, 170) }
        let crowded = Text.fit(limit: 249, minimum: 0, stamp: 75, prose: nil) { _ in line(170, 170) }
        precondition(fits.width == 250 && !fits.below && crowded.below && crowded.width < 249)

        // A two-line orphan can gain words. Do not rebalance a forced
        // break, an unbroken URL, a link preview or a photo's fixed width.
        let sentence = "Come back on Sunday, before the boats go out."
        let last = (sentence as NSString).range(of: "out.")
        let initial = line(320, 31, tail: last)
        visits.removeAll()
        let result = Text.fit(limit: 329, minimum: 0, stamp: 44, prose: sentence) { width in
            visits.append(width)
            return width == 329 ? initial : line(237, 116)
        }
        precondition(visits == [329, result.width] && result.width == 240 && !result.below)
        for text in [sentence.replacingOccurrences(of: "go out", with: "go\nout"),
                     sentence.replacingOccurrences(of: "go out", with: "go-out")] {
            let fixed = Text.fit(limit: 329, minimum: 0, stamp: 44, prose: text) { _ in initial }
            precondition(fixed.width > 320 && fixed.width < 329)
        }
        let linked = Text.fit(limit: 329, minimum: 274, stamp: 44, prose: nil) { _ in line(82, 35) }
        let caption = Text.fit(limit: 270, minimum: 270, stamp: 44, prose: sentence) { _ in line(242, 80) }
        precondition(linked.width == 274 && caption.width == 270)
        let rtl = Text.fit(limit: 329, minimum: 0, stamp: 44, prose: nil) { _ in line(164, 329, 1, rtl: true) }
        precondition(rtl.width < 329 && rtl.below)

        // Dynamic type can move words or change the trailing font on the
        // second layout. Never accept an extra wrap or overlap the time.
        for reflow in [line(236, 10, 3), line(232, 196), line(220, 120, rtl: true)] {
            visits.removeAll()
            let fallback = Text.fit(limit: 329, minimum: 0, stamp: 44, prose: sentence) { width in
                visits.append(width)
                return width == 329 ? initial : reflow
            }
            precondition(visits == [329, 240] && fallback.width == 329 && fallback.height == 44 && !fallback.below)
        }
    }

    private static func travel() {
        for shift: CGFloat in [-620, -250, 250, 620] {
            let end: CGFloat = 830
            for step in -2...102 {
                let displacement = shift * CGFloat(step) / 100
                let y = JournalViewport.interruptedOffset(target: end, translation: displacement, shift: shift)
                let clamped = min(100, max(0, step))
                precondition(abs(y - (end - shift * CGFloat(clamped) / 100)) < 0.001)
            }
        }
        // The status area and composer stay still while partial rows join.
        // Test both directions with one-line rows, short lists, fractional
        // offsets and messages many screens tall (bounded outgoing snapshots).
        for height: CGFloat in [180, 328.5, 601, 874, 1180] {
            let overhangs: [CGFloat] = [-38, 0, 0.5, 17, 102, height / 2, 4 * height]
            for a in overhangs {
                for b in overhangs {
                    let first = CGRect(x: 0, y: -a, width: 300, height: height + 2 * a)
                    let second = CGRect(x: 0, y: -b, width: 300, height: height + 2 * b)
                    for forward in [false, true] {
                        for overlap: CGFloat? in [nil, -height * 2, -height, -53.25, -1, 0, 1, 87.5, height, height * 2] {
                            let plan = JournalViewport.travel(height: height, before: first, after: second,
                                                              forward: forward, overlap: overlap)
                            if let overlap, abs(overlap) <= 2 { precondition(plan == nil); continue }
                            guard let plan else { preconditionFailure("Missing scroll") }
                            let s = plan.shift
                            precondition(abs(s) <= 1.5 * height)
                            if let overlap, abs(overlap) <= height { precondition(s == overlap) }
                            else if let overlap { precondition(s * overlap > 0 && abs(s) >= height) }
                            else { precondition((s > 0) == forward && abs(s) >= height) }
                            // The destination is untouched on screen. The mask,
                            // if needed, crops only the overhang off the edge.
                            precondition(plan.incoming.lowerBound <= max(0, second.minY))
                            precondition(plan.incoming.upperBound >= min(height, second.maxY))
                            let old = plan.outgoing
                            precondition(old.lowerBound >= -height / 4 && old.upperBound <= height * 1.25)
                            if s > 0 {
                                precondition(old.upperBound - s <= 0)
                                if !old.isEmpty { precondition(old.upperBound <= plan.incoming.lowerBound + s) }
                            } else {
                                precondition(old.lowerBound - s >= height)
                                if !old.isEmpty { precondition(old.lowerBound >= plan.incoming.upperBound + s) }
                            }
                        }
                    }
                }
            }
        }
    }

    private static func messageMenu() {
        // A full menu would land on Copy here, while the left side of a
        // wide message would miss the trailing edge of the menu entirely.
        let phone = CGRect(x: 12, y: 72, width: 378, height: 462)
        let bubble = CGRect(x: 38, y: 425, width: 345, height: 56)
        let four = CGSize(width: 204, height: 196)
        for x: CGFloat in [75, 300] {
            let point = CGPoint(x: x, y: 450)
            let menu = JournalMenuPlacement(safe: phone, bubble: bubble, size: four, row: 46, press: point)
            precondition(menu.held.contains(point) && menu.held.minY + 29 == point.y)
            precondition(menu.held.height == 104 && menu.resting.height == 196)
            precondition(menu.resting.maxY == phone.maxY)
        }
        let click = JournalMenuPlacement(safe: phone, bubble: bubble, size: four, row: 46, press: nil)
        precondition(click.held == click.resting && click.held.maxX == bubble.maxX)
        for width: CGFloat in [320, 402, 744] {
            for keypad: CGFloat in [0, 320, 420] {
                let safe = CGRect(x: 12, y: 69, width: width - 24, height: 764 - keypad)
                for row: CGFloat in [46, 52] {
                    for count in 1...5 {
                        let size = CGSize(width: 204, height: row * CGFloat(count) + 12)
                        for y in stride(from: safe.minY + 94, through: safe.maxY - 36, by: 3) {
                            let rect = CGRect(x: 32, y: y - 30, width: width - 50, height: 54)
                            for x in [rect.minX + 1, rect.midX, rect.maxX - 1] {
                                let p = CGPoint(x: x, y: y)
                                let m = JournalMenuPlacement(safe: safe, bubble: rect, size: size, row: row, press: p)
                                precondition(safe.contains(m.held) && safe.contains(m.resting))
                                precondition(m.resting.minY - rect.height - JournalMenuPlacement.gap >= safe.minY)
                                precondition(m.held.minX == m.resting.minX && m.held.minY >= m.resting.minY)
                                precondition(m.held.height <= size.height && (m.held.height - 12).truncatingRemainder(dividingBy: row) == 0)
                                precondition(m.held.contains(p) && y >= m.held.minY + 6 && y < m.held.minY + 6 + row)
                            }
                        }
                    }
                }
            }
        }
    }

    private static func paging() {
        for count in [1, 2, 10, 39, 40, 121, 159, 160] {
            for added in 0...40 {
                let old = Array(0..<count)
                for newer in [false, true] {
                    let combined = newer ? Array(0..<(count + added)) : Array(-added..<count)
                    let next = Array(newer ? combined.suffix(160) : combined.prefix(160))
                    for reversed in [false, true] {
                        let change = JournalPageChange(count: count, adding: added, dropping: combined.count - next.count,
                                                       atTop: newer == reversed)
                        let shown = reversed ? Array(old.reversed()) : old
                        let target = reversed ? Array(next.reversed()) : next
                        var result = shown
                        result.removeSubrange(change.deleted)
                        result.insert(contentsOf: target[change.inserted], at: change.inserted.lowerBound)
                        precondition(result == target && result.count <= 160)
                        for i in target.indices {
                            if let source = change.unchangedLayout(at: i) {
                                precondition(shown[source-1...source+1].elementsEqual(target[i-1...i+1]))
                            } else if change.retained.contains(i) {
                                precondition(i == change.retained.first || i == change.retained.last)
                            }
                        }
                    }
                }
            }
        }
    }

    private static func scrollOrigin() {
        let base = JournalViewport.reserve
        for shift in stride(from: -32000, through: 32000, by: 137) {
            let top = CGFloat(32000 + shift)
            let leading = JournalViewport.origin(before: base + 32015, contentTop: top, screenY: -15)
            precondition(leading + top == base + 32000)
        }
        precondition(!JournalViewport.needsIdle(leading: base, oldHeight: 9500, newHeight: 9700))
        precondition(JournalViewport.needsIdle(leading: base, oldHeight: 9500, newHeight: 40 * 2200))
        precondition(JournalViewport.needsIdle(leading: base, oldHeight: 40 * 2200, newHeight: 9500))
        precondition(JournalViewport.needsIdle(leading: 1200, oldHeight: 9500, newHeight: 9700))
        precondition(JournalViewport.origin(before: base, contentTop: 88000, screenY: 0) == base)
    }

    static func main() {
        scrollOrigin()
        paging()
        messageMenu()
        bubbleSizing()
        travel()
        // The table keeps vertical and ambiguous touches. After arming,
        // travel compresses continuously. Retreat below threshold disarms.
        precondition(JournalReplyMotion.direction(dx: 0, dy: -1) == nil)
        precondition(JournalReplyMotion.direction(dx: -2, dy: 0) == nil)
        for x in stride(from: -120, through: 120, by: 2) {
            for y in stride(from: -60, through: 60, by: 2) {
                let result = JournalReplyMotion.direction(dx: CGFloat(x), dy: CGFloat(y))
                let seek = JournalDrag.isHorizontal(CGPoint(x: x, y: y))
                precondition(seek == (abs(x) > 2 * abs(y)))
                if max(abs(x), abs(y)) < 6 { precondition(result == nil) }
                else { precondition(result == (x < 0 && seek)) }
            }
        }
        var last: CGFloat = 0
        for i in -40...2_000 {
            let x = CGFloat(i) / 2
            let position = JournalReplyMotion(distance: x)
            precondition(position.offset >= last && position.offset < 160)
            if x <= 60 { precondition(position.offset == max(0, x)) }
            else { precondition(position.offset < x) }
            precondition((0...1).contains(position.progress) && position.armed == (x >= 60))
            last = position.offset
        }
        // Every accessory keeps its own hit area above the keyboard. In
        // landscape an album, quotation and several lines of caption must
        // also fit the same sliver between title and keyboard.
        for width: CGFloat in [196, 240, 300, 375, 484, 584, 650] {
            let rooms: [CGFloat] = width >= 464 ? [85, 107, 126, 180, 280, 410] :
                (width >= 312 ? [130, 165, 221, 500] : [208, 284, 530])
            for room in rooms {
                for quote: CGFloat in [0, 48, 64] {
                    for media: CGFloat in [0, 42, 48, 78] {
                        let plan = JournalComposerBands(width: width, room: room, quote: quote,
                                                        media: media, compact: room < 300)
                        let height = plan.height(text: max(44, plan.textLimit + 20))
                        precondition(height <= room && height >= 44)
                        precondition(quote == 0 || plan.quoteWidth >= 122)
                        precondition(media == 0 || plan.attachmentWidth >= 140)
                        precondition(plan.attachmentX + plan.attachmentWidth <= width)
                        precondition(plan.attachmentY + media <= height)
                        precondition(quote <= height && plan.textX + 142 <= width)
                        if quote > 0 && media > 0 {
                            precondition(plan.attachmentX >= plan.quoteWidth || plan.attachmentY >= quote)
                        }
                        if media > 0 {
                            precondition(plan.textX >= plan.attachmentX + plan.attachmentWidth ||
                                         plan.textY >= plan.attachmentY + media)
                        }
                        if quote > 0 { precondition(plan.textX >= plan.quoteWidth || plan.textY >= quote) }
                    }
                }
            }
        }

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
        // On short timelines the entire viewport fits inside the prefetch
        // distance. A spring back to the live edge must not reload the list.
        // The document index has the opposite physical order.
        for span: CGFloat in [0, 10, 803, 1950] {
            let spring: [CGFloat] = [0, 24, 96, 123, 83, 30, 8, 1, 0.25, 0, -0.33]
            let down = spring.map { span + $0 }
            let up = spring.map { -$0 }
            precondition(requests(down, span: span, ahead: 2300, bottom: false).isEmpty)
            precondition(requests(up, span: span, ahead: 2300, top: false).isEmpty)
            precondition(requests(down + [span - 8], span: span, ahead: 2300, bottom: false) == [.top])
            precondition(requests(up + [8], span: span, ahead: 2300, top: false) == [.bottom])
            for y in down + up {
                // UIKit owns every sample, even if the keyboard changes
                // height mid-gesture or the last layout follows release.
                for resized in [true, false] {
                    precondition(JournalViewport.layoutOffset(previous: y, latest: span, reflow: false,
                                                              resized: resized, moving: true) == nil)
                }
                precondition(JournalViewport.layoutOffset(previous: y, latest: span, reflow: false,
                                                          resized: false, moving: false) == nil)
            }
        }
        // Real keyboard resizes while stationary and rotation (fresh
        // measurements) must still pin or preserve a reading position.
        for pin: CGFloat? in [nil, 240] {
            precondition(JournalViewport.layoutOffset(previous: 123, latest: pin, reflow: false,
                                                      resized: true, moving: false) == (pin ?? 123))
            precondition(JournalViewport.layoutOffset(previous: 123, latest: pin, reflow: true,
                                                      resized: false, moving: true) == (pin ?? 123))
        }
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

import Foundation
import Loro

@main
enum NoteHistoryTests {
    typealias H = NoteHistory

    private static func rows(_ id: String, _ text: String, _ snapshot: String) throws -> [String] {
        try H.points(id: id, text: text, snapshot: snapshot, createdAt: 800).map {
            try H.preview(snapshot: snapshot, point: $0)
        }
    }

    private static func rejected(_ attempt: () throws -> Void) {
        do { try attempt(); preconditionFailure("Accepted invalid history") }
        catch {}
    }

    private static func scrubbing() {
        var scrub = NoteScrub(latest: 511)
        precondition(scrub.request(510) == 510)
        for i in (0...509).reversed() { precondition(scrub.request(i) == nil) }
        precondition(scrub.request(128) == nil)
        precondition(!scrub.finish(510) && scrub.showing == 511)
        precondition(scrub.request(scrub.requested) == 128)
        precondition(scrub.request(511) == nil)
        precondition(!scrub.finish(128) && scrub.request(scrub.requested) == nil)
        precondition(scrub.request(510) == 510)
        precondition(scrub.request(509) == nil && scrub.request(510) == nil)
        precondition(scrub.finish(510) && scrub.showing == 510 && scrub.loading == nil)
    }

    static func main() throws {
        scrubbing()
        precondition(H.editOffset(before: "river", after: "river") == nil)
        precondition(H.editOffset(before: "river", after: "riv") == 3)
        precondition(H.editOffset(before: "a😃", after: "a😄") == 1)
        precondition(H.editOffset(before: "ée\u{301}", after: "ée\u{300}") == 1)
        precondition(H.editOffset(before: "🌿🌿\t", after: "🌿🌿\tx") == 5)
        precondition(H.editOffset(before: "", after: "🌿") == 0)
        precondition(H.editOffset(before: "🌿", after: "") == 0)
        let id = "0b08b58f-59c8-4423-9291-9cc20fb45cb5"
        let bodies = ["", "雪😃", "雪😄", "e\u{301}", "é", "", "👩🏽‍💻\n終"]
        var previous: String?
        for i in 1..<bodies.count {
            previous = try H.edit(id: id, before: bodies[i - 1], snapshot: previous,
                                  after: bodies[i], at: 8_123 - Int64(i))
        }
        let snapshot = previous!
        let points = try H.points(id: id, text: bodies.last!, snapshot: snapshot, createdAt: 7)
        precondition(points.map(\.at) == [7, 8122, 8121, 8120, 8119, 8118, 8117])
        for i in [0, 4, 6, 5, 1, 3, 2, 1, 0] {
            let preview = try H.preview(snapshot: snapshot, point: points[i])
            precondition(preview.utf8.elementsEqual(bodies[i].utf8))
        }
        // Rapid reversals can overlap background handoff and cancellation.
        // A checkout must not move the document under another preview read.
        DispatchQueue.concurrentPerform(iterations: 128) { n in
            let i = (n * 5) % points.count
            let preview = try? H.preview(snapshot: snapshot, point: points[i])
            precondition(preview?.utf8.elementsEqual(bodies[i].utf8) == true)
        }
        let root = "XabcY"
        let left = try H.edit(id: id, before: root, snapshot: nil, after: "ZabcW", at: 9_002)
        let right = try H.edit(id: id, before: root, snapshot: nil, after: "Xab*cY", at: 9_003)
        for order in [[left, right], [right, left]] {
            let doc = LoroDoc()
            for entry in order { _ = try doc.import(bytes: Data(base64Encoded: entry)!) }
            let body = doc.getText(id: "markdown").toString()
            precondition(body == "Zab*cW")
            let merge = try doc.exportSnapshot().base64EncodedString()
            let saved = try H.edit(id: id, before: body, snapshot: merge, after: "Done", at: 9004)
            let history = try rows(id, "Done", saved)
            precondition(history == [root, "ZabcW", "Xab*cY", body, "Done"])
            // The second writer inserted at position 3. A chronological
            // comparison with the first writer would incorrectly return 0.
            let stops = try H.points(id: id, text: "Done", snapshot: saved, createdAt: 800)
            let offset = try H.editOffset(point: stops[2], text: history[2])
            let composite = try H.editOffset(point: stops[3], text: history[3])
            let latest = try H.preview(snapshot: saved, point: stops[4])
            precondition(offset == 3 && composite == nil && latest == "Done")
        }
        rejected { _ = try H.preview(snapshot: right, point: points[0]) }
        rejected { _ = try H.edit(id: id, before: root, snapshot: left, after: "", at: 2) }
        rejected { _ = try rows(id, "", "broken") }
        rejected { _ = try rows(id, "", "YWJj") }
        let decomposed = try H.edit(id: id, before: "", snapshot: nil, after: "e\u{301}", at: 4)
        rejected { _ = try rows(id, "é", decomposed) }

        let log = LoroDoc()
        let text = log.getText(id: "markdown")
        for peer in 1...560 {
            try log.setPeerId(peer: UInt64(peer))
            try text.pushStr(s: "x")
            log.commit()
        }
        let long = try log.exportSnapshot().base64EncodedString()
        let limited = try H.points(id: id, text: text.toString(), snapshot: long, createdAt: 7)
        precondition(limited.count == 512 && limited[0].limited)
        let oldest = try H.preview(snapshot: long, point: limited[0])
        precondition(oldest.count == 49)
        print("Native note history passed")
    }
}

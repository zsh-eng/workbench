import Foundation

@main
struct WritingEditsTests {
    static func main() {
        for (range, replacement) in [(NSRange(location: 1, length: 1), "🈀"),
                                      (NSRange(location: 2, length: 1), "😁")] {
            let queue = WritingEdits("A😀B")
            queue.record(range, delta: 0, text: "A\(replacement)B" as NSString)
            let items = queue.take()
            precondition(items.count == 1 && queue.pending.isEmpty)
            let change = items[0]
            precondition(change.from == 1 && change.removed == "😀" && change.inserted == replacement)
        }
        let stale = WritingEdits("Tide")
        stale.record(NSRange(location: NSNotFound, length: 0), delta: 0, text: "Tide")
        precondition(!stale.valid && stale.pending.isEmpty)
        let composed = WritingEdits("é")
        composed.record(NSRange(location: 0, length: 2), delta: 1, text: "e\u{301}")
        precondition(composed.pending.count == 1 && composed.agrees(with: "e\u{301}"))
        precondition(!composed.agrees(with: "é"))

        // Compute normalized lengths independently, including positions
        // inside a pair. UIKit and the shared editor count UTF-16 units.
        func projected(_ text: String) -> [UInt16] {
            var codes: [UInt16] = []
            var cr = false
            for code in text.utf16 {
                if code != 10 || !cr { codes.append(code == 13 ? 10 : code) }
                cr = code == 13
            }
            return codes
        }
        for seed in 0..<128 {
            var state = UInt32(seed)
            func pick(_ n: Int) -> Int {
                state = state &* 1664525 &+ 1013904223
                return Int(state) % n
            }
            var model = ["前", "🐚", " ", "潮", "\n"]
            var values = ["\n", "水", "🌊", "雨", "e\u{301}", "🇸🇬", "🧑🏽‍💻", "𠮷", "[[A]]"]
            if seed >= 64 {
                values += ["\r", "\n", "\r\n", "白\r\n石", "\r\r", "\n\n", "a\r", "\nb"]
            }
            let queue = WritingEdits(model.joined())
            let replica = NSMutableString(string: model.joined())
            for step in 0..<128 {
                let start = pick(model.count + 1)
                let end = start + pick(min(4, model.count - start) + 1)
                let piece = (0..<pick(4)).map { _ in values[pick(values.count)] }
                let range = NSRange(location: model.prefix(start).joined().utf16.count,
                                    length: piece.joined().utf16.count)
                let delta = range.length - model[start..<end].joined().utf16.count
                model.replaceSubrange(start..<end, with: piece)
                queue.record(range, delta: delta, text: model.joined() as NSString)
                let trace = "seed \(seed) step \(step)"
                precondition(queue.agrees(with: model.joined()), trace)
                let expected = projected(model.joined())
                precondition(queue.length == expected.count, trace)
                if seed >= 64 {
                    var units = 0
                    var priorCR = false
                    for (i, code) in model.joined().utf16.enumerated() {
                        precondition(queue.offset(i) == units, trace)
                        if code != 10 || !priorCR { units += 1 }
                        priorCR = code == 13
                    }
                    precondition(queue.offset(model.joined().utf16.count) == units, trace)
                }
                if step % 7 == 0 || step == 127 {
                    for e in queue.take() {
                        let selection = NSRange(location: e.from, length: e.removed.utf16.count)
                        precondition(replica.substring(with: selection).utf16.elementsEqual(e.removed.utf16), trace)
                        replica.replaceCharacters(in: selection, with: e.inserted)
                    }
                    precondition((replica as String).utf16.elementsEqual(expected), trace)
                }
            }
        }
        print("Writing edits passed 128 schedules with 16,384 Unicode and line-ending replacements")
    }
}

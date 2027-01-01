import Foundation

@main
enum NoteTableTests {
    static func main() {
        diagramFences()
        offsets()
        boundaries()
        limits()
        randomized()
        incremental()
        print("Native tables passed alignment, escaped pipes, block boundaries and UTF-16 source checks")
    }

    private static func diagramFences() {
        let code = "flowchart LR\r\nA -->|🪶| B"
        for fence in ["```", "~~~"] {
            let block = "  \(fence) MeRmAiD example\r\n\(code)\r\n\(fence)\(fence)\r\n"
            let note = "🌱\n" + block + "a|b\n-|-\nc|d\n"
            let blocks = NoteTable.blocks(note as NSString)
            guard blocks.count == 2, case .diagram(let range, let body) = blocks[0],
                  case .table = blocks[1] else { fatalError("Unexpected diagram boundaries") }
            precondition((note as NSString).substring(with: range) == block)
            precondition((note as NSString).substring(with: body) == code)
        }
        precondition(NoteTable.blocks("```pele\ngraph TD\nA --> B\n```").count == 1)
        for invalid in ["````md\n```mermaid\nx\n```\n````", "```mermaid\nx\n~~~", "```mermaid\nx",
                        "```mermaids\nx\n```", "    ```pele\nx\n```", "~~~pele\n" + String(repeating: "x", count: 20001) + "\n~~~"] {
            precondition(NoteTable.blocks(invalid as NSString).isEmpty)
        }
    }

    private static func incremental() {
        let grid = "A | B\n---|---\na | b\n"
        let large = String(repeating: "An ordinary line of prose.\n", count: 12_000)
        for suffix in ["[[note|alias]]", grid] {
            var changes = NoteTableChanges()
            let text = NSMutableString(string: large + "\n" + suffix)
            changes.reset(text)
            let boundary = large.utf16.count
            let now = Date()
            for i in 0..<200 {
                let offset = 11 + i
                text.insert("a", at: offset)
                precondition(changes.canShift(text, edit: NSRange(location: offset, length: 1), delta: 1,
                                               touching: { NSMaxRange($0) >= boundary }))
            }
            print("Table invalidation, 200 plain edits, ms", Date().timeIntervalSince(now) * 1000)
        }
        for (prefix, suffix) in [("# ", grid), ("prefix", "```md\n" + grid)] {
            var index = NoteTableChanges()
            index.reset((prefix + suffix) as NSString)
            let split = (prefix + "\n" + suffix) as NSString
            let edit = NSRange(location: prefix.utf16.count, length: 1)
            precondition(!index.canShift(split, edit: edit, delta: 1, touching: { _ in false }))
        }
        let fenced = "x\n\n```\n" + grid + "```"
        var changes = NoteTableChanges()
        changes.reset(fenced as NSString)
        let shifted = ("🎉" + fenced) as NSString
        precondition(changes.canShift(shifted, edit: NSRange(location: 0, length: 2), delta: 2, touching: { _ in false }))
        let marker = shifted.range(of: "```")
        let opened = shifted.replacingCharacters(in: marker, with: "") as NSString
        precondition(!changes.canShift(opened, edit: NSRange(location: marker.location, length: 0), delta: -3, touching: { _ in false }))
        precondition(!changes.canShift(grid as NSString, edit: NSRange(location: 2, length: 1), delta: 1, touching: { _ in false }))
        precondition(!changes.canShift("a" as NSString, edit: NSRange(location: 0, length: 1), delta: 1, touching: { _ in true }))
    }

    private static func only(_ value: String) -> NoteTable {
        let tables = NoteTable.parse(value as NSString)
        precondition(tables.count == 1)
        return tables[0]
    }

    // Same short rows and escapes as apps/papers/tests/tables.test.ts, with
    // a non-BMP prefix to distinguish UTF-16 offsets from character indices.
    private static func offsets() {
        let prefix = "📗 Review\r\n\r\n"
        let lines = [
            "  First | Second | Third",
            " --- | :---: | ---:",
            #"| 🌊 \| west | 5 ms | 5 ms |"#,
            #"  first \\|  second | last"#,
            "short | row",
        ]
        let value = prefix + lines.joined(separator: "\r\n")
        let source = value as NSString
        let table = only(value)
        precondition(table.range == NSRange(location: prefix.utf16.count, length: source.length - prefix.utf16.count))
        precondition(table.alignments == [.automatic, .center, .right])
        precondition(table.rows.count == 4 && table.rows.allSatisfy { $0.count == 3 })
        let rows = table.rows
        precondition(rows[0][0].range == source.range(of: "First"))
        precondition(rows[1][0].text == "🌊 | west")
        precondition(rows[1][0].range == source.range(of: #"🌊 \| west"#))
        precondition(rows[1][2].range == source.range(of: "5 ms", options: .backwards))
        precondition(rows[2][0].text == #"first \\"#)
        precondition(rows[2][1].range == source.range(of: "second"))
        precondition(rows[3][2].range == NSRange(location: source.range(of: "short").location, length: 0))
        precondition(only(value + " | ").rows[3][2].range == NSRange(location: source.length + 3, length: 0))
        let more = only(value + "\n| a || b | ignored |")
        precondition(more.rows[4].map(\.text) == ["a", "", "b"])
        precondition(more.rows[4][1].range == NSRange(location: source.length + 6, length: 0))
        let markup = only("| Mark | Sample |\n| :- | - |\n| **H** | `a \\| b` |")
        precondition(markup.rows[1].map(\.text) == ["**H**", "`a | b`"])
        precondition(markup.alignments == [.left, .automatic])
    }

    private static func boundaries() {
        let grid = "A | B\n-|-\none | two\n"
        let single = "| Label |\n| :---: |\n"
        let notes = "🫧\n" + grid + "\n" + single + "# Next\nParagraph"
        let tables = NoteTable.parse(notes as NSString)
        precondition(tables.map(\.range) == [grid, single].map { (notes as NSString).range(of: $0) })
        precondition(tables[1].rows.count == 1 && tables[1].alignments == [.center])
        precondition(only(grid + "unadorned\n\nnext").rows[2].map(\.text) == ["unadorned", ""])
        for next in ["\n", "   \t\n", "### Heading", "> quote", "- new", "1. first", "---", "***",
                     "_ _ _", "    A | B", "```md", "~~~"] {
            precondition(only(grid + next).range.length == grid.utf16.count)
        }
        for invalid in ["", "|", "Title\n---", "A|B\n---", "A|B\n-|--|-", "A|B\n-|::", "A|B\n-|- -",
                        "A|B\n-|- text", "A|B\n\n-|-", "    A|B\n-|-", "# A|B\n-|-", "> A|B\n-|-",
                        "A \\| B\n|-|", "```\n" + grid, "   ~~~~test\n~~~\n" + grid] {
            precondition(NoteTable.parse(invalid as NSString).isEmpty)
        }
        for fence in ["```", "~~~"] {
            let text = "   " + fence + "md\n" + grid + fence + " nope\n" + grid + "  " + fence + fence + "\n" + single
            precondition(only(text).range == (text as NSString).range(of: single))
        }
    }

    private static func limits() {
        let many = Array(repeating: "a", count: 65).joined(separator: "|")
        let sparse = String(repeating: "x\n", count: 2048)
        for huge in [many + "\n" + many.replacingOccurrences(of: "a", with: "-"),
                     "a|b\n-|-" + "\n" + sparse,
                     "a|b\n-|-\n" + String(repeating: "z", count: 65_536)] {
            let text = huge + "\n\nOk|Fine\n-|-"
            precondition(only(text).range == (text as NSString).range(of: "Ok|Fine\n-|-"))
        }
    }

    private static func randomized() {
        var seed: UInt64 = 4271
        func pick<T>(_ values: [T]) -> T {
            seed = seed &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
            return values[Int((seed >> 32) % UInt64(values.count))]
        }

        for _ in 0..<300 {
            let width = pick([1, 2, 3, 4, 8])
            let newline = pick(["\n", "\r", "\r\n"])
            let title = String(repeating: "| 標題 ", count: width) + "|" + newline
            let separator = String(repeating: "| :-: ", count: width) + "|" + newline
            let values = (0..<width).map { _ in pick(["", "✈️", "cafe\u{301}", "🧑🏻‍💻", "صباح", #"a\|b"#, #"x\\\|y"#]) }
            let row = "|" + values.map { "\t" + $0 + " |" }.joined()
            let block = title + separator + row + newline
            let text = "📘" + newline + block + newline + "end"
            let table = only(text)
            precondition(table.range == (text as NSString).range(of: block))
            precondition(table.rows.count == 2 && table.rows[1].count == width)
            for (cell, raw) in zip(table.rows[1], values) {
                precondition((text as NSString).substring(with: cell.range) == raw)
                precondition(cell.text == raw.replacingOccurrences(of: #"\|"#, with: "|"))
            }
        }
    }
}

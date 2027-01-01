import Foundation

/// Native counterpart to packages/markdown-editor/tables.ts. Measure the
/// displayed values once. A resize only has to redistribute the space.
enum NoteTableSizing {
    struct Column {
        let ideal: CGFloat
        let minimum: CGFloat
        let numeric: Bool
    }

    // Accept a quantity, uncertainty, range or paired change. Restrict this
    // classification to short strings and leave the displayed text untouched.
    private static let quantity: NSRegularExpression = {
        let number = #"""
            (?:[<>≈≤≥~]\s*)?[+−±-]?\s*[$€£¥₹]?
            (?:[0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]+)?|[0-9]+(?:[.,][0-9]+)?|\.[0-9]+)
            (?:e[+−-]?[0-9]+)?
            (?:\s*(?:[%‰×°]|[a-zµμ°]{1,4}[²³]?|tokens?)(?:/[a-z]+)?)?
            """#
        let pair = #"\s*(?:±|–|/(?=\s*[+−-]?[0-9]))\s*"#
        return try! NSRegularExpression(pattern: "^\(number)(?:\(pair)\(number))?$",
                                        options: [.caseInsensitive, .allowCommentsAndWhitespace])
    }()

    static func isQuantity(_ text: String) -> Bool {
        let length = text.utf16.count
        return length <= 60 && quantity.firstMatch(in: text, range: NSRange(location: 0, length: length)) != nil
    }

    // Estimate a balanced two-line heading from its measured width and
    // nearest word break, without shaping every prefix and suffix.
    private static func heading(_ text: String, width: CGFloat, em: CGFloat) -> CGFloat {
        guard width > 6 * em else { return width }
        let length = text.count
        var longest = length
        for (offset, character) in text.enumerated() where character.isWhitespace {
            longest = min(longest, max(offset, length - offset - 1))
        }
        return min(16 * em, width * CGFloat(longest) / CGFloat(max(1, length)))
    }

    /// Column metrics exclude horizontal padding. Row zero is the heading.
    static func columns(rows: [[String]], em: CGFloat, measure: (_ row: Int, _ column: Int) -> CGFloat) -> [Column] {
        guard let titles = rows.first else { return [] }
        let count = min(32, rows.count - 1)
        let sample = (0..<count).map { i in
            1 + Int((Double(i * (rows.count - 2)) / Double(max(1, count - 1))).rounded())
        }
        var result = titles.indices.map { column in
            var widths = [CGFloat]()
            var numeric = true
            for row in sample where rows[row].indices.contains(column) {
                let value = rows[row][column].trimmingCharacters(in: .whitespacesAndNewlines)
                if value.utf8.count <= 3 {
                    switch value.lowercased() {
                    case "", "-", "–", "—", "na", "n/a": continue
                    default: break
                    }
                }
                numeric = numeric && isQuantity(value)
                widths.append(measure(row, column))
            }
            widths.sort()
            numeric = numeric && !widths.isEmpty
            let widest = widths.last ?? 0
            let typical = widths.isEmpty ? 0 : widths[widths.count * 9 / 10]
            let body = numeric ? widest : min(24 * em, typical + 2 * em, widest)
            let title = heading(titles[column], width: measure(0, column), em: em)
            let ideal = max(2 * em, title, body)
            let limit: CGFloat = numeric ? 11 : (column > 0 && titles.count >= 5 ? 12 : 8)
            let minimum = max(numeric ? widest : 0, min(ideal, em * limit))
            return Column(ideal: ideal, minimum: minimum, numeric: numeric)
        }

        // Keep comparable measurements (p50, p95, p99) equal even under pressure.
        var start = 0
        while start < result.count {
            var group = result[start]
            var end = start + 1
            let reference = group.ideal
            while group.numeric, end < result.count, result[end].numeric,
                  abs(reference - result[end].ideal) <= 2 * em {
                group = Column(ideal: max(group.ideal, result[end].ideal),
                               minimum: max(group.minimum, result[end].minimum), numeric: true)
                end += 1
            }
            for index in start..<end { result[index] = group }
            start = end
        }
        return result
    }

    /// Widths include padding. Only flexible columns give up space, in
    /// proportion to their slack. Beyond that point the table itself scrolls.
    static func fit(ideal: [CGFloat], minimum: [CGFloat], available: CGFloat) -> [CGFloat] {
        precondition(ideal.count == minimum.count)
        let preferred = ideal.reduce(0, +)
        guard available < preferred else { return ideal }
        let floor = minimum.reduce(0, +)
        guard available > floor else { return minimum }
        let share = (available - floor) / (preferred - floor)
        return ideal.indices.map { minimum[$0] + (ideal[$0] - minimum[$0]) * share }
    }
}

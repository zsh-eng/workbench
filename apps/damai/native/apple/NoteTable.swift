import Foundation

/// A projection of the original Markdown. All ranges are absolute UTF-16
/// offsets, including the original escape characters in a cell's range.
struct NoteTable: Equatable {
    enum Alignment: Equatable { case automatic, left, center, right }

    struct Cell: Equatable {
        let text: String
        let range: NSRange
    }

    let range: NSRange
    let rows: [[Cell]]
    let alignments: [Alignment]

    static func parse(_ source: NSString) -> [NoteTable] {
        guard source.range(of: "|", options: .literal).location != NSNotFound else { return [] }
        return blocks(source).compactMap { if case .table(let table) = $0 { return table }; return nil }
    }

    enum Block {
        case table(NoteTable)
        case diagram(range: NSRange, body: NSRange)
        var range: NSRange {
            switch self {
            case .table(let table): return table.range
            case .diagram(let range, _): return range
            }
        }
    }

    // Tables and diagrams must agree about fence boundaries. One scan
    // also handles longer outer fences used to document Markdown examples.
    static func blocks(_ source: NSString) -> [Block] {
        Scanner(source: source).blocks()
    }
}

private extension NoteTable {
    struct Line {
        let start: Int
        let first: Int
        let end: Int
        let next: Int
    }

    struct Scanner {
        let source: NSString

        // Match the web live preview's block and column limits. Also bound
        // sparse rows: a two-character row can imply 64 cells of UI.
        static let maxLength = 65_536
        static let maxColumns = 64
        static let maxCells = 4096

        func line(at start: Int) -> Line {
            var next = 0, end = 0
            source.getLineStart(nil, end: &next, contentsEnd: &end, for: NSRange(location: start, length: 0))
            var first = start
            while first < end && first - start < 4 && source.character(at: first) == 32 { first += 1 }
            return Line(start: start, first: first, end: end, next: next)
        }

        func blocks() -> [Block] {
            var result = [Block]()
            var previous: Line?
            var fence: (marker: unichar, length: Int, diagram: Line?)?
            var offset = 0
            while offset < source.length {
                let line = line(at: offset)
                offset = line.next
                guard line.first < line.end, line.first - line.start < 4 else { previous = nil; continue }
                let first = source.character(at: line.first)
                if first == 96 || first == 126 {
                    var end = line.first + 1
                    while end < line.end && source.character(at: end) == first { end += 1 }
                    let count = end - line.first
                    if let active = fence {
                        if first == active.marker, count >= active.length, skipSpace(end, line.end) == line.end {
                            if let open = active.diagram, line.start > open.next {
                                var last = 0
                                source.getLineStart(nil, end: nil, contentsEnd: &last,
                                                    for: NSRange(location: line.start - 1, length: 0))
                                let body = NSRange(location: open.next, length: last - open.next)
                                if (1...20_000).contains(body.length) {
                                    result.append(.diagram(range: NSRange(location: open.start, length: line.next - open.start),
                                                           body: body))
                                }
                            }
                            fence = nil
                        }
                        continue
                    }
                    if count >= 3, first == 126 || source.range(of: "`", options: .literal,
                        range: NSRange(location: end, length: line.end - end)).location == NSNotFound {
                        let info = skipSpace(end, line.end)
                        var stop = info
                        while stop < line.end && stop - info < 8 && ![9, 32].contains(source.character(at: stop)) {
                            stop += 1
                        }
                        let lang = source.substring(with: NSRange(location: info, length: stop - info)).lowercased()
                        fence = (first, count, lang == "mermaid" || lang == "pele" ? line : nil)
                        previous = nil
                        continue
                    }
                }
                guard fence == nil else { continue }
                // Most lines are prose. Wait for a delimiter candidate before
                // splitting the previous line or allocating any cell strings.
                if let header = previous, first == 124 || first == 58 || first == 45,
                   line.end - header.start <= Self.maxLength,
                   let columns = alignments(line), let titles = fields(header), titles.count == columns.count {
                    if let table = table(header, titles, columns, end: &offset) { result.append(.table(table)) }
                    previous = nil
                } else {
                    previous = interrupts(line) ? nil : line
                }
            }
            return result
        }

        private func table(_ header: Line, _ titles: [NSRange], _ columns: [Alignment], end: inout Int) -> NoteTable? {
            var rows = [titles.map(cell)]
            var oversized = false
            while end < source.length {
                let row = line(at: end)
                if interrupts(row) { break }
                end = row.next
                // Consume an oversized block as a whole. Never render a
                // truncated prefix or start a second table in the middle.
                if row.end - header.start > Self.maxLength || (rows.count + 1) * columns.count > Self.maxCells {
                    oversized = true
                }
                if !oversized, let values = fields(row, width: columns.count) { rows.append(values.map(cell)) }
            }
            guard !oversized else { return nil }
            return NoteTable(range: NSRange(location: header.start, length: end - header.start),
                             rows: rows, alignments: columns)
        }

        private func cell(_ range: NSRange) -> Cell {
            let raw = source.substring(with: range)
            let value = raw.utf8.contains(92) ? raw.replacingOccurrences(of: #"\|"#, with: "|") : raw
            return Cell(text: value, range: range)
        }

        private func alignments(_ line: Line) -> [Alignment]? {
            guard let fields = fields(line) else { return nil }
            var result = [Alignment]()
            for field in fields {
                var start = field.location, end = NSMaxRange(field)
                let left = start < end && source.character(at: start) == 58
                if left { start += 1 }
                let right = start < end && source.character(at: end - 1) == 58
                if right { end -= 1 }
                guard start < end else { return nil }
                for i in start..<end where source.character(at: i) != 45 { return nil }
                result.append(left ? (right ? .center : .left) : (right ? .right : .automatic))
            }
            return result
        }

        // Header and delimiter require an unescaped pipe. Body rows can be
        // short or long. Mirror the browser's padding and source click rules.
        private func fields(_ line: Line, width: Int? = nil) -> [NSRange]? {
            var start = line.first
            var pipe = start < line.end && source.character(at: start) == 124
            if pipe { start += 1 }
            var ranges = [NSRange]()
            let limit = width ?? Self.maxColumns
            var i = start
            while i < line.end {
                let code = source.character(at: i)
                // Each backslash quotes exactly one following character, so
                // a pair of backslashes does not suppress a separator.
                if code == 92 { i += 2; continue }
                if code == 124 {
                    pipe = true
                    ranges.append(trim(start, i))
                    if ranges.count == limit, width != nil { return ranges }
                    if ranges.count > limit { return nil }
                    start = i + 1
                }
                i += 1
            }
            let last = trim(start, line.end)
            if last.length > 0 { ranges.append(last) }
            if let width {
                // A trailing separator provides a real caret position. With
                // no separator, opening the row at its start avoids silently
                // appending to its previous cell.
                if last.length == 0 && ranges.count < width { ranges.append(last) }
                while ranges.count < width { ranges.append(NSRange(location: line.start, length: 0)) }
            } else if !pipe || ranges.isEmpty || ranges.count > limit {
                return nil
            }
            return ranges
        }

        private func space(_ i: Int) -> Bool {
            let code = source.character(at: i)
            return code == 32 || code == 9
        }

        private func skipSpace(_ start: Int, _ end: Int) -> Int {
            var i = start
            while i < end && space(i) { i += 1 }
            return i
        }

        private func trim(_ start: Int, _ end: Int) -> NSRange {
            let first = skipSpace(start, end)
            var last = end
            while last > first && space(last - 1) { last -= 1 }
            return NSRange(location: first, length: last - first)
        }

        // An unadorned single cell is still a GFM row. Stop at blank lines,
        // indented code, headings, quotes, rules, fences and list markers.
        private func interrupts(_ line: Line) -> Bool {
            let i = line.first, end = line.end
            guard i < end, i - line.start < 4 else { return true }
            let code = source.character(at: i)
            var j = i + 1
            switch code {
            case 9, 62: return true
            case 96, 126:
                return j + 1 < end && source.character(at: j) == code && source.character(at: j + 1) == code
            case 35:
                while j < end && j - i < 6 && source.character(at: j) == code { j += 1 }
                return j == end || space(j)
            case 42, 43, 45, 95:
                if code != 95 && (j == end || space(j)) { return true }
                if code == 43 { return false }
                var count = 1
                while j < end {
                    if source.character(at: j) == code { count += 1 }
                    else if !space(j) { return false }
                    j += 1
                }
                return count >= 3
            case 49:
                return j < end && [41, 46].contains(source.character(at: j)) && (j + 1 == end || space(j + 1))
            default: return false
            }
        }
    }
}

// Keep the common prose edit proportional to the touched lines. A deletion
// can remove a fence without leaving any marker behind, so remember where
// potential openers and closers lived in the previous version as well.
struct NoteTableChanges {
    private var fences = IndexSet()
    private static let markers = CharacterSet(charactersIn: "|`~")
    private static let fence = try! NSRegularExpression(pattern: "(?:`{3,}|~{3,})")

    mutating func reset(_ text: NSString) {
        fences.removeAll()
        var marks = IndexSet()
        Self.fence.enumerateMatches(in: text as String, range: NSRange(location: 0, length: text.length)) { match, _, _ in
            if let range = match?.range { marks.insert(integersIn: range.location..<NSMaxRange(range)) }
        }
        fences = marks
    }

    mutating func canShift(_ text: NSString, edit: NSRange, delta: Int, touching: (NSRange) -> Bool) -> Bool {
        let oldEnd = NSMaxRange(edit) - delta
        guard oldEnd >= edit.location, NSMaxRange(edit) <= text.length,
              !fences.intersects(integersIn: edit.location..<oldEnd) else { return false }
        // After Return, the suffix of the split line can become a table
        // header or fence even though the inserted newline has no marker.
        var lines = text.lineRange(for: edit)
        if NSMaxRange(edit) == NSMaxRange(lines), NSMaxRange(lines) < text.length {
            lines = NSUnionRange(lines, text.lineRange(for: NSRange(location: NSMaxRange(lines), length: 0)))
        }
        let previous = NSRange(location: lines.location, length: lines.length - delta)
        guard !touching(previous),
              text.rangeOfCharacter(from: Self.markers, options: [], range: lines).location == NSNotFound else { return false }
        if delta != 0 { fences.shift(startingAt: oldEnd, by: delta) }
        return true
    }
}

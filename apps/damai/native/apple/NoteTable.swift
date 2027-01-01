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
        case math(range: NSRange, body: NSRange)
        case fence(range: NSRange)
        var range: NSRange {
            switch self {
            case .table(let table): return table.range
            case .diagram(let range, _), .math(let range, _), .fence(let range): return range
            }
        }
    }

    // Tables and diagrams must agree about fence boundaries. One scan
    // also handles longer outer fences used to document Markdown examples.
    static func blocks(_ source: NSString, includeFences: Bool = false) -> [Block] {
        Scanner(source: source).blocks(includeFences: includeFences)
    }

    // Keep the web editor's dollar, trailing digit and backslash rules.
    // Regex ranges are UTF-16, exactly the coordinate space of TextKit.
    private static let inlineMath = try! NSRegularExpression(pattern:
        #"(?<!\$)\$(?![\s$])((?:\\.|[^$\\\n])+?)(?<!\s)\$(?![$0-9])|\\\((.+?)\\\)"#)
    private static let inlineCode = try! NSRegularExpression(pattern: #"(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)"#)

    static func formulas(_ text: String) -> [(range: NSRange, body: NSRange)] {
        guard !text.hasPrefix("    "), !text.hasPrefix("\t") else { return [] }
        guard text.utf8.contains(36) || text.contains(#"\("#) else { return [] }
        let source = text as NSString
        guard source.length <= 16_384 else { return [] }
        let all = NSRange(location: 0, length: source.length)
        func escaped(_ i: Int) -> Bool {
            var start = i
            while start > 0 && source.character(at: start - 1) == 92 { start -= 1 }
            return (i - start) % 2 == 1
        }
        var result = [(NSRange, NSRange)]()
        func collect(_ start: Int, _ end: Int) {
            guard end > start else { return }
            for match in inlineMath.matches(in: text, range: NSRange(location: start, length: end - start)) {
                guard !escaped(match.range.location) else { continue }
                let dollar = match.range(at: 1)
                result.append((match.range, dollar.location == NSNotFound ? match.range(at: 2) : dollar))
            }
        }
        var start = 0
        if text.utf8.contains(96) {
            for code in inlineCode.matches(in: text, range: all) where !escaped(code.range.location) {
                collect(start, code.range.location)
                start = NSMaxRange(code.range)
            }
        }
        collect(start, source.length)
        return result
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

        func blocks(includeFences: Bool) -> [Block] {
            var result = [Block]()
            var previous: Line?
            var fence: (marker: unichar, length: Int, open: Line, diagram: Bool)?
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
                            let open = active.open
                            let span = NSRange(location: open.start, length: line.next - open.start)
                            var block: Block?
                            if active.diagram, line.start > open.next {
                                var last = 0
                                source.getLineStart(nil, end: nil, contentsEnd: &last,
                                                    for: NSRange(location: line.start - 1, length: 0))
                                let body = NSRange(location: open.next, length: last - open.next)
                                if (1...20_000).contains(body.length) {
                                    block = .diagram(range: span, body: body)
                                }
                            }
                            if let block { result.append(block) }
                            else if includeFences { result.append(.fence(range: span)) }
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
                        fence = (first, count, line, lang == "mermaid" || lang == "pele")
                        previous = nil
                        continue
                    }
                }
                guard fence == nil else { continue }
                if first == 36 || first == 92, let block = displayMath(line) {
                    result.append(block)
                    offset = NSMaxRange(block.range)
                    previous = nil
                    continue
                }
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
            if includeFences, let open = fence?.open {
                result.append(.fence(range: NSRange(location: open.start, length: source.length - open.start)))
            }
            return result
        }

        // Match rich/blocks.ts: same-line pair, or a standalone closer.
        // Do not swallow a table, fenced example or embedded image while
        // looking ahead for the end of an incomplete formula.
        private func displayMath(_ open: Line) -> Block? {
            guard open.first == open.start, open.end - open.start >= 2, open.end - open.start <= 8192 else { return nil }
            let token = source.substring(with: NSRange(location: open.start, length: 2))
            guard token == "$$" || token == #"\["# else { return nil }
            let close = token == "$$" ? "$$" : #"\]"#
            var current = open
            for i in 0...160 {
                let first = i == 0 ? open.start + 2 : current.start
                guard current.end - open.start <= 16_384 else { return nil }
                let span = NSRange(location: first, length: current.end - first)
                let marker = source.range(of: close, options: .literal, range: span)
                if marker.location != NSNotFound {
                    guard (i == 0 || marker.location == current.start),
                          skipSpace(NSMaxRange(marker), current.end) == current.end else { return nil }
                    let body = NSRange(location: open.start + 2, length: marker.location - open.start - 2)
                    let ink = CharacterSet.whitespacesAndNewlines.inverted
                    let start = source.rangeOfCharacter(from: ink, options: [], range: body).location
                    guard start != NSNotFound else { return nil }
                    let end = source.rangeOfCharacter(from: ink, options: .backwards, range: body)
                    return .math(range: NSRange(location: open.start, length: current.next - open.start),
                                 body: NSRange(location: start, length: NSMaxRange(end) - start))
                }
                guard current.next < source.length else { return nil }
                let next = line(at: current.next)
                if next.first < next.end {
                    let char = source.character(at: next.first)
                    if [96, 126].contains(char) && interrupts(next) { return nil }
                    if char == 33 && next.first + 1 < next.end && source.character(at: next.first + 1) == 91 { return nil }
                    if [124, 58, 45].contains(char), next.end - open.start <= 16_384,
                       let columns = alignments(next), fields(current)?.count == columns.count { return nil }
                }
                current = next
            }
            return nil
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
    private var mathMarkers = IndexSet()
    static let markers = CharacterSet(charactersIn: "|`~$\\")
    private static let structural = CharacterSet(charactersIn: "|`~")
    private static let fence = try! NSRegularExpression(pattern: #"(?:`{3,}|~{3,}|\$\$+|\\[\[\]])"#)

    mutating func reset(_ text: NSString) {
        fences.removeAll()
        var marks = IndexSet(), math = IndexSet()
        Self.fence.enumerateMatches(in: text as String, range: NSRange(location: 0, length: text.length)) { match, _, _ in
            guard let range = match?.range else { return }
            marks.insert(integersIn: range.location..<NSMaxRange(range))
            if [36, 92].contains(text.character(at: range.location)) { math.insert(range.location) }
        }
        fences = marks
        mathMarkers = math
    }

    mutating func canShift(_ text: NSString, edit: NSRange, delta: Int, touching: (NSRange) -> Bool) -> Bool {
        let oldEnd = NSMaxRange(edit) - delta
        guard oldEnd >= edit.location, NSMaxRange(edit) <= text.length,
              !fences.intersects(integersIn: edit.location..<oldEnd) else { return false }
        // A blank or previously invalid equation can become valid by
        // changing just its body, without touching either delimiter.
        if let left = mathMarkers.integerLessThan(edit.location),
           let right = mathMarkers.integerGreaterThanOrEqualTo(oldEnd), right + delta - left <= 16_384 {
            return false
        }
        // After Return, the suffix of the split line can become a table
        // header or fence even though the inserted newline has no marker.
        var lines = text.lineRange(for: edit)
        if NSMaxRange(edit) == NSMaxRange(lines), NSMaxRange(lines) < text.length {
            lines = NSUnionRange(lines, text.lineRange(for: NSRange(location: NSMaxRange(lines), length: 0)))
        }
        let previous = NSRange(location: lines.location, length: lines.length - delta)
        guard !touching(previous),
              text.rangeOfCharacter(from: Self.structural, options: [], range: lines).location == NSNotFound,
              text.range(of: "$$", options: .literal, range: lines).location == NSNotFound,
              text.range(of: #"\["#, options: .literal, range: lines).location == NSNotFound,
              text.range(of: #"\]"#, options: .literal, range: lines).location == NSNotFound else { return false }
        if delta != 0 {
            fences.shift(startingAt: oldEnd, by: delta)
            mathMarkers.shift(startingAt: oldEnd, by: delta)
        }
        return true
    }
}

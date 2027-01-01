#if os(iOS)
import UIKit

private extension NSAttributedString.Key {
    static let tableLink = Self("dev.damai.table.link")
}

struct NoteTableHit {
    let range: NSRange
    let link: NoteLine.Link?
}

// TextKit owns the original UTF-16 range, including every pipe and newline.
// Each paragraph reserves just its own row. A cold jump into a tall table
// therefore needs neither the header fragment nor a full-height bitmap.
@MainActor
final class NoteTableLayout {
    struct Row {
        let cells: [NSAttributedString]
        let height: CGFloat
        let ranges: [NSRange]
    }

    private let table: NoteTable
    private let em: CGFloat
    private let numeric: [Bool]
    private var cache = [Int: Row]()
    let edges: [CGFloat]
    let padding: CGFloat
    let verticalPadding: CGFloat
    let pinned: Bool
    let width: CGFloat
    let lineStarts: [Int: Int]
    var scroll: CGFloat = 0

    init(_ table: NoteTable, range: NSRange, source: NSString, width: CGFloat, size: CGFloat) {
        let em = size * 0.90
        self.table = table
        self.em = em
        let strings = table.rows.map { $0.map(\.text) }
        let columns = NoteTableSizing.columns(rows: strings, em: em) { row, col in
            ceil(Self.styled(strings[row][col], em: em, heading: row == 0).size().width)
        }
        numeric = columns.map(\.numeric)
        let n = columns.count
        let ideal = columns.enumerated().map { col, metric in
            // Even unsampled quantities set the minimum width. Reuse
            // measured widths of repeated values in a long numeric column.
            guard metric.numeric else { return metric.ideal }
            let font = UIFont.monospacedDigitSystemFont(ofSize: em, weight: .regular)
            let values = Set(strings.dropFirst().map { $0[col] })
            return values.reduce(metric.ideal) { best, value in
                guard NoteTableSizing.isQuantity(value) else { return best }
                return max(best, ceil((value as NSString).size(withAttributes: [.font: font]).width))
            }
        }
        let pad = min(0.8 * em, max(0.5 * em, (width - ideal.reduce(0, +) - em) / CGFloat(2 * n)))
        let minima = columns.indices.map { (columns[$0].numeric ? ideal[$0] : columns[$0].minimum) + 2 * pad }
        let widths = NoteTableSizing.fit(ideal: ideal.map { $0 + 2 * pad }, minimum: minima, available: width)
        var x: [CGFloat] = [0]
        for value in widths { x.append(x.last! + value) }
        edges = x
        padding = pad
        verticalPadding = floor(em * 0.54)
        self.width = min(width, x[n])
        pinned = x[n] > width && width >= 17 * em && ideal[0] <= 11 * em && x[1] <= 0.45 * width
        var starts = [Int: Int]()
        var line = range.location
        // Index -1 is the alignment delimiter, folded to the header rule.
        for i in 0...table.rows.count where line < NSMaxRange(range) {
            starts[line - range.location] = i == 0 ? 0 : i == 1 ? -1 : i - 1
            line = NSMaxRange(source.lineRange(for: NSRange(location: line, length: 0)))
        }
        lineStarts = starts
    }

    // Only shape the paragraphs in TextKit's painting window. A table
    // several screens long should not block the first keystroke.
    func row(_ index: Int) -> Row {
        if let ready = cache[index] { return ready }
        let cells = table.rows[index]
        let values = cells.map { Self.styled($0.text, em: em, heading: index == 0) }
        var height = em * 1.45
        for (col, value) in values.enumerated() {
            let paragraph = NSMutableParagraphStyle()
            paragraph.minimumLineHeight = em * 1.45
            switch table.alignments[col] {
            case .automatic: paragraph.alignment = numeric[col] ? .right : .natural
            case .left: paragraph.alignment = .left
            case .right: paragraph.alignment = .right
            case .center: paragraph.alignment = .center
            }
            value.addAttribute(.paragraphStyle, value: paragraph, range: NSRange(location: 0, length: value.length))
            let width = max(1, edges[col+1] - edges[col] - 2 * padding)
            let box = CGSize(width: width, height: CGFloat.greatestFiniteMagnitude)
            height = max(height, value.boundingRect(with: box, options: [.usesLineFragmentOrigin, .usesFontLeading], context: nil).height)
        }
        let result = Row(cells: values, height: ceil(height + em * 1.08),
                         ranges: cells.map { NSRange(location: $0.range.location - table.range.location, length: $0.range.length) })
        cache[index] = result
        return result
    }

    private static func styled(_ value: String, em: CGFloat, heading: Bool) -> NSMutableAttributedString {
        let weight: UIFont.Weight = heading ? .medium : .regular
        let font = UIFont.monospacedDigitSystemFont(ofSize: em, weight: weight)
        let text = NSMutableAttributedString(string: value, attributes: [
            .font: font, .foregroundColor: heading ? NoteTypography.muted : NoteTypography.prose
        ])
        let line = NoteLine(value, inlineOnly: true)
        for (span, intent) in line.inline {
            var face = UIFont.monospacedDigitSystemFont(ofSize: em, weight: intent.contains(.stronglyEmphasized) ? .semibold : weight)
            if intent.contains(.emphasized), let italic = face.fontDescriptor.withSymbolicTraits(.traitItalic) {
                face = UIFont(descriptor: italic, size: em)
            }
            if intent.contains(.code) {
                face = .monospacedSystemFont(ofSize: 0.90 * em, weight: weight)
                text.addAttribute(.backgroundColor, value: NoteTypography.code, range: span)
            }
            if intent.contains(.strikethrough) {
                text.addAttribute(.strikethroughStyle, value: NSUnderlineStyle.single.rawValue, range: span)
            }
            text.addAttribute(.font, value: face, range: span)
        }
        for link in line.links where link.followable {
            text.addAttributes([.foregroundColor: NoteTypography.accent, .tableLink: link], range: link.label)
        }
        var hidden = IndexSet()
        for (range, _) in line.markers { hidden.insert(integersIn: range.location..<NSMaxRange(range)) }
        for span in hidden.rangeView.reversed() { text.deleteCharacters(in: NSRange(span)) }
        return text
    }
}

@MainActor
final class NoteTableMark: NSObject {
    let layout: NoteTableLayout
    let row: Int
    let offset: Int

    init(_ layout: NoteTableLayout, row: Int, offset: Int) {
        self.layout = layout
        self.row = row
        self.offset = offset
    }
}

struct NoteTableBand {
    let mark: NoteTableMark
    let frame: CGRect
    let start: Int
}

// A single native horizontal scroller per visible table. Keep just the rows
// that TextKit currently lays out. Scrolling never remeasures Markdown.
@MainActor
final class NoteTableView: UIScrollView {
    private let metrics: NoteTableLayout
    private var rendered = [Int: TableRow]()
    private let edge = CAGradientLayer()
    private var start = 0

    init(_ layout: NoteTableLayout) {
        metrics = layout
        super.init(frame: .zero)
        accessibilityIdentifier = "note.table"
        contentInsetAdjustmentBehavior = .never
        scrollsToTop = false
        showsHorizontalScrollIndicator = false
        showsVerticalScrollIndicator = false
        alwaysBounceVertical = false
        isDirectionalLockEnabled = true
        delaysContentTouches = false
        edge.startPoint = CGPoint(x: 0, y: 0.5)
        edge.endPoint = CGPoint(x: 1, y: 0.5)
        edge.colors = [UIColor.black.cgColor, UIColor.black.cgColor, UIColor.clear.cgColor]
        if metrics.width < metrics.edges.last! { layer.mask = edge }
    }
    required init?(coder: NSCoder) { fatalError() }

    func display(_ bands: [NoteTableBand]) {
        guard let first = bands.first, let last = bands.last else { return }
        start = first.start
        let region = first.frame.union(last.frame)
        let initial = bounds.width == 0
        if frame != region { frame = region }
        let size = CGSize(width: metrics.edges.last!, height: region.height)
        if contentSize != size { contentSize = size }
        if initial { contentOffset.x = metrics.scroll }
        let indices = Set(bands.map { $0.mark.row })
        for (i, row) in rendered where !indices.contains(i) {
            row.removeFromSuperview()
            rendered[i] = nil
        }
        for band in bands {
            let i = band.mark.row
            let row = rendered[i] ?? TableRow(layout: metrics, index: i)
            if row.superview == nil { addSubview(row); rendered[i] = row }
            row.frame = CGRect(x: 0, y: band.frame.minY - region.minY, width: size.width, height: band.frame.height)
        }
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let remaining = max(0, contentSize.width - bounds.width)
        metrics.scroll = min(remaining, max(0, bounds.minX))
        if metrics.pinned {
            for row in rendered.values { row.pin(at: max(0, bounds.minX)) }
        }
        guard layer.mask != nil else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        edge.frame = bounds
        let fade = min(26, max(0, remaining - bounds.minX))
        edge.locations = [0, NSNumber(value: Double(1 - fade / max(1, bounds.width))), 1]
        CATransaction.commit()
    }

    // A search result may be in a column beyond the trailing edge.
    func reveal(_ range: NSRange) -> CGRect? {
        let relative = NSRange(location: range.location - start, length: range.length)
        guard relative.location >= 0 else { return nil }
        for (index, row) in rendered {
            guard let col = metrics.row(index).ranges.firstIndex(where: { NSIntersectionRange(relative, $0).length > 0 }) else { continue }
            let frozen = metrics.pinned ? metrics.edges[1] : 0
            let left = metrics.edges[col]
            let right = metrics.edges[col + 1]
            if col > 0 || !metrics.pinned {
                let target = min(left - frozen, max(contentOffset.x, right - bounds.width + 26))
                contentOffset.x = max(0, min(target, contentSize.width - bounds.width))
                layoutIfNeeded()
            }
            let x = col == 0 && metrics.pinned ? contentOffset.x : left
            let rect = CGRect(x: x, y: row.frame.minY, width: right - left, height: row.frame.height)
            return rect.intersection(bounds).insetBy(dx: 3, dy: 3)
        }
        return nil
    }

    func cell(at point: CGPoint) -> NoteTableHit? {
        guard bounds.contains(point), let (index, row) = rendered.first(where: { $0.value.frame.contains(point) }) else { return nil }
        let column = metrics.pinned && point.x < metrics.scroll + metrics.edges[1] ? 0
            : metrics.edges.dropFirst().firstIndex(where: { point.x < $0 }).map { $0 - 1 }
        guard let column else { return nil }
        var range = metrics.row(index).ranges[column]
        range.location += start
        let link = row.link(at: row.convert(point, from: self), column: column)
        return NoteTableHit(range: range, link: link)
    }
}

private final class TableRow: UIView {
    private let leading = UIView()
    private let shadow = CAGradientLayer()
    private var labels = [UILabel]()
    private let rule = UIView()

    init(layout: NoteTableLayout, index: Int) {
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        let row = layout.row(index)
        for (i, value) in row.cells.enumerated() {
            let label = UILabel()
            labels.append(label)
            label.numberOfLines = 0
            label.attributedText = value
            label.accessibilityIdentifier = "note.table.\(index).\(i)"
            if index == 0 { label.accessibilityTraits.insert(.header) }
            let x = layout.edges[i]
            let cellWidth = layout.edges[i+1] - x
            let width = cellWidth - 2 * layout.padding
            let height = ceil(label.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height)
            let y = index == 0 ? row.height - layout.verticalPadding - height : layout.verticalPadding
            label.frame = CGRect(x: x + layout.padding, y: max(0, y), width: width, height: height)
            if i == 0 && layout.pinned {
                leading.frame = CGRect(x: 0, y: 0, width: cellWidth, height: row.height)
                leading.backgroundColor = .systemBackground
                leading.addSubview(label)
            } else { addSubview(label) }
        }
        if layout.pinned {
            addSubview(leading)
            shadow.startPoint = CGPoint(x: 0, y: 0.5)
            shadow.endPoint = CGPoint(x: 1, y: 0.5)
            shadow.frame = CGRect(x: leading.bounds.width, y: 0, width: layout.padding, height: row.height)
            leading.layer.addSublayer(shadow)
        }
        rule.backgroundColor = NoteTypography.ink.withAlphaComponent(index == 0 ? 0.22 : 0.13)
        addSubview(rule)
    }
    override func layoutSubviews() {
        super.layoutSubviews()
        let pixel = 1 / max(1, traitCollection.displayScale)
        rule.frame = CGRect(x: 0, y: bounds.height - pixel, width: bounds.width, height: pixel)
    }
    func pin(at x: CGFloat) {
        leading.frame.origin.x = x
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let color = UIColor.systemBackground.resolvedColor(with: traitCollection)
        shadow.colors = [color.cgColor, color.withAlphaComponent(0).cgColor]
        shadow.opacity = Float(min(1, x / 10))
        CATransaction.commit()
    }

    // Resolve just the touched label. The editor itself stays on TextKit 2.
    // Blank padding around a link still opens the Markdown for editing.
    func link(at point: CGPoint, column: Int) -> NoteLine.Link? {
        let label = labels[column]
        let local = label.convert(point, from: self)
        guard label.bounds.contains(local), let value = label.attributedText else { return nil }
        var hasLink = false
        value.enumerateAttribute(.tableLink, in: NSRange(location: 0, length: value.length)) { link, _, stop in
            if link != nil { hasLink = true; stop.pointee = true }
        }
        guard hasLink else { return nil }
        let storage = NSTextStorage(attributedString: value)
        let manager = NSLayoutManager()
        let container = NSTextContainer(size: label.bounds.size)
        container.lineFragmentPadding = 0
        storage.addLayoutManager(manager)
        manager.addTextContainer(container)
        let glyph = manager.glyphIndex(for: local, in: container)
        guard glyph < manager.numberOfGlyphs,
              manager.boundingRect(forGlyphRange: NSRange(location: glyph, length: 1), in: container).contains(local) else { return nil }
        return value.attribute(.tableLink, at: manager.characterIndexForGlyph(at: glyph), effectiveRange: nil) as? NoteLine.Link
    }
    required init?(coder: NSCoder) { fatalError() }
}

// Compare a new parse against transformed source positions. Inserting prose
// above a table need not rebuild a single label or change its scroll offset.
@MainActor
final class NoteBlockIndex {
    enum Line {
        case literal
        case code
        case table(CGFloat, NoteTableMark?)
        case diagram(CGFloat, NoteTypeset?)
    }
    var onChange: (() -> Void)?
    var search: NSRange? {
        didSet {
            guard search != oldValue else { return }
            if let oldValue { changedSearch.append(oldValue) }
            if let search { changedSearch.append(search) }
        }
    }
    private var changedSearch: [NSRange] = []
    private struct Pending {
        weak var preview: NoteTypeset?
        var position: Int
    }
    private var waiting = [ObjectIdentifier: Pending]()

    func watch(_ preview: NoteTypeset, at position: Int) {
        let key = ObjectIdentifier(preview)
        waiting[key] = Pending(preview: preview, position: position)
        preview.onChange = { [weak self] in
            self?.completed.insert(key)
            self?.onChange?()
        }
    }

    private var completed = Set<ObjectIdentifier>()
    private static let markers = NoteTableChanges.markers

    private struct Block {
        var content: NoteTable.Block
        var diagram: NoteTypeset?
        var range: NSRange
        var folded: Bool
        var layout: NoteTableLayout?
    }
    private var blocks = [Block]()
    private var length = 0
    private var changes = NoteTableChanges()
    private var hasMarkers = false

    func update(_ text: NSString, edit: NSRange?, selection: NSRange?, enabled: Bool,
                reset: Bool) -> [NSRange] {
        if edit != nil || selection != nil || !enabled { search = nil }
        let delta = text.length - length
        length = text.length
        if reset { blocks.removeAll(); waiting.removeAll() }
        guard enabled, length > 0 else { blocks.removeAll(); return [] }

        var repaint = changedSearch.filter { NSMaxRange($0) <= length }
        changedSearch.removeAll()
        for (key, pending) in waiting {
            if pending.preview == nil { waiting[key] = nil; continue }
            guard let edit, pending.position >= edit.location else { continue }
            if pending.position >= NSMaxRange(edit) - delta { waiting[key]?.position += delta }
            else { waiting[key] = nil }
        }
        for key in completed {
            if let position = waiting.removeValue(forKey: key)?.position, position >= 0 && position < length {
                repaint.append(text.lineRange(for: NSRange(location: position, length: 0)))
            }
        }
        if let edit, !reset, !hasMarkers, repaint.isEmpty, NSMaxRange(edit) <= length,
           text.rangeOfCharacter(from: Self.markers, options: [], range: edit).location == NSNotFound { return [] }
        var labelEdit: (Int, NSRange)?
        if let edit, !reset, changes.canShift(text, edit: edit, delta: delta, touching: { lines in
            guard let i = blocks.firstIndex(where: {
                $0.range.location <= NSMaxRange(lines) && NSMaxRange($0.range) >= lines.location
            }) else { return false }
            // canShift checks both the old and new fence markers. An
            // ordinary edit inside an open diagram changes only its body.
            guard !blocks[i].folded, case .diagram(let original, var body) = blocks[i].content,
                  (1...20_000).contains(body.length + delta) else { return true }
            body.location += blocks[i].range.location - original.location
            guard edit.location >= body.location, NSMaxRange(edit) - delta <= NSMaxRange(body) else { return true }
            body.length += delta
            labelEdit = (i, body)
            return false
        }) {
            if let (i, body) = labelEdit {
                blocks[i].range.length += delta
                blocks[i].content = .diagram(range: blocks[i].range, body: body)
                blocks[i].diagram = nil
            }
            if delta != 0 {
                for i in blocks.indices where blocks[i].range.location >= edit.location {
                    blocks[i].range.location += delta
                }
            }
        } else if reset || edit != nil {
            hasMarkers = text.rangeOfCharacter(from: Self.markers, options: []).location != NSNotFound
            if hasMarkers { changes.reset(text) }
            var old = [Int: Block]()
            if let edit {
                let end = NSMaxRange(edit) - delta
                for block in blocks {
                    let range = block.range
                    if NSMaxRange(range) <= edit.location {
                        old[range.location] = block
                    } else if range.location >= end {
                        old[range.location + delta] = block
                    } else {
                        let first = min(range.location, edit.location)
                        let last = min(length, max(NSMaxRange(edit), NSMaxRange(range) + delta))
                        if last > first { repaint.append(NSRange(location: first, length: last - first)) }
                    }
                }
            }
            let parsed = hasMarkers ? NoteTable.blocks(text, includeFences: true) : []
            blocks = parsed.map { content in
                // A matching, untouched block can reuse its relative cell
                // positions. Adjacent changes can still add or remove rows.
                if let prior = old.removeValue(forKey: content.range.location) {
                    if prior.range.length == content.range.length {
                        return Block(content: content, diagram: prior.diagram, range: content.range, folded: prior.folded, layout: prior.layout)
                    }
                    repaint.append(NSRange(location: content.range.location, length: prior.range.length))
                }
                if !reset { repaint.append(content.range) }
                return Block(content: content, range: content.range, folded: reset)
            }
            for (start, prior) in old {
                repaint.append(NSRange(location: start, length: prior.range.length))
            }
        }
        for i in blocks.indices {
            let range = blocks[i].range
            if let diagram = blocks[i].diagram, completed.contains(ObjectIdentifier(diagram)) {
                repaint.append(range)
            }
            let searching: Bool
            switch blocks[i].content {
            case .diagram, .math:
                searching = search.map { NSIntersectionRange(range, $0).length > 0 } ?? false
            case .table, .fence: searching = false
            }
            let editing = selection.map { cursor in
                if cursor.length > 0 { return NSIntersectionRange(range, cursor).length > 0 }
                if NSLocationInRange(cursor.location, range) { return true }
                return cursor.location == length && NSMaxRange(range) == length
                    && ![10, 13, 0x2028, 0x2029].contains(text.character(at: length - 1))
            } ?? searching
            if blocks[i].folded == editing {
                blocks[i].folded = !editing
                repaint.append(range)
            }
        }
        completed.removeAll()
        return repaint.map { text.lineRange(for: NSIntersectionRange($0, NSRange(location: 0, length: length))) }
    }

    // nil means prose. A block under the caret is editable literal Markdown.
    func line(_ source: NSString, at start: Int, width: CGFloat, size: CGFloat, dark: Bool) -> Line? {
        guard width > 0, !blocks.isEmpty else { return nil }
        var lo = 0, hi = blocks.count
        while lo < hi {
            let mid = (lo + hi) / 2
            if NSMaxRange(blocks[mid].range) <= start { lo = mid + 1 } else { hi = mid }
        }
        guard lo < blocks.count, start >= blocks[lo].range.location else { return nil }
        if !blocks[lo].folded {
            if case .table = blocks[lo].content { return .literal }
            return .code
        }
        switch blocks[lo].content {
        case .fence: return .code
        case .diagram(let original, let body), .math(let original, let body):
            let offset = body.location - original.location
            let first = blocks[lo].range.location
            if blocks[lo].diagram == nil {
                let code = source.substring(with: NSRange(location: first + offset, length: body.length))
                let kind: NoteTypeset.Kind
                if case .math = blocks[lo].content { kind = .formula(display: true, size: size * 1.1) }
                else { kind = .diagram }
                let diagram = NoteTypeset(source: code, offset: offset, width: width, dark: dark, kind: kind)
                diagram.onChange = { [weak self, weak diagram] in
                    guard let self, let diagram else { return }
                    self.completed.insert(ObjectIdentifier(diagram))
                    self.onChange?()
                }
                blocks[lo].diagram = diagram
            }
            guard let diagram = blocks[lo].diagram else { return .code }
            if diagram.size == .zero { _ = diagram.image() }
            guard diagram.size != .zero else { return .code }
            return start == first ? .diagram(diagram.size.height + 16, diagram) : .diagram(0.01, nil)
        case .table(let table):
            let layout = blocks[lo].layout ?? NoteTableLayout(table, range: blocks[lo].range, source: source, width: width, size: size)
            blocks[lo].layout = layout
            let offset = start - blocks[lo].range.location
            guard let row = layout.lineStarts[offset] else { return nil }
            if row < 0 { return .table(1, nil) }
            return .table(layout.row(row).height, NoteTableMark(layout, row: row, offset: offset))
        }
    }
}
#endif

#if os(iOS)
import UIKit

// Only the generated label and symbol need separate glyphs. Explicit titles
// and every body line remain real editable text in the text view.
private final class CalloutView: UIView {
    private let icon = UIImageView()
    private let label = UILabel()
    private var source: Int?
    private var kind = ""

    override init(frame: CGRect) {
        super.init(frame: frame)
        icon.contentMode = .scaleAspectFit
        icon.isAccessibilityElement = true
        icon.accessibilityTraits = .image
        label.isAccessibilityElement = false
        label.textColor = NoteTypography.ink
        addSubview(icon)
        addSubview(label)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    func display(_ box: NoteTypography.CalloutBox) {
        let size = box.size
        if kind != box.row.kind || label.font.pointSize != size {
            kind = box.row.kind
            let style = NoteTypography.calloutStyle(kind)
            let config = UIImage.SymbolConfiguration(pointSize: size * 1.2, weight: .regular)
            icon.image = UIImage(systemName: style.symbol, withConfiguration: config)
            icon.tintColor = style.tone
            icon.accessibilityLabel = box.row.label
            label.text = box.row.label
            label.font = .systemFont(ofSize: size, weight: .semibold)
            backgroundColor = style.tone.withAlphaComponent(0.06)
        }
        frame = box.frame
        var corners: CACornerMask = []
        if box.row.marker != nil { corners.formUnion([.layerMinXMinYCorner, .layerMaxXMinYCorner]) }
        if box.last { corners.formUnion([.layerMinXMaxYCorner, .layerMaxXMaxYCorner]) }
        layer.cornerRadius = corners.isEmpty ? 0 : 0.72 * size
        layer.maskedCorners = corners
        source = box.marker
        icon.isHidden = source == nil
        icon.accessibilityTraits = box.row.explicit ? .image : .header
        label.isHidden = icon.isHidden || box.row.explicit
        guard source != nil else { return }
        let x = 2.55 * size
        let baseline = box.baseline - frame.minY
        let center = baseline - label.font.capHeight / 2
        icon.frame = CGRect(x: x - 1.72 * size, y: center - 0.6 * size, width: 1.2 * size, height: 1.2 * size)
        if !label.isHidden {
            let width = min(max(0, bounds.width - x - size), label.intrinsicContentSize.width)
            label.frame = CGRect(x: x, y: baseline - label.font.ascender, width: width, height: label.font.lineHeight)
        }
    }

    func marker(at point: CGPoint) -> Int? {
        let local = CGPoint(x: point.x - frame.minX, y: point.y - frame.minY)
        if icon.frame.insetBy(dx: -4, dy: -6).contains(local) || (!label.isHidden && label.frame.contains(local)) {
            return source
        }
        return nil
    }
}

private final class TypesetPreview: UIImageView {
    var art: NoteTypeset?
}

// These marks live in the scrolling content, behind UIKit's caret and
// selection. Lay them out after UIKit updates this frame's text fragments.
private final class WritingMarks: UIView {
    override class var layerClass: AnyClass { CAShapeLayer.self }
    private var boxes: [CalloutView] = []
    var images: [NoteArtwork] = []
    private var previews: [NotePreview] = []
    private var tables = [ObjectIdentifier: NoteTableView]()
    private var diagrams = [TypesetPreview]()

    func diagram(at point: CGPoint) -> TypesetPreview? {
        diagrams.first { $0.frame.contains(point) }
    }

    func reveal(_ range: NSRange, in editor: UITextView) -> CGRect? {
        for table in tables.values {
            if let frame = table.reveal(range) { return table.convert(frame, to: editor) }
        }
        return nil
    }

    func cell(at point: CGPoint, in editor: UITextView) -> NoteTableHit? {
        for table in tables.values where table.frame.contains(point) {
            return table.cell(at: table.convert(point, from: editor))
        }
        return nil
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard let editor = superview as? UITextView, let dots = layer as? CAShapeLayer else { return }
        var count = 0
        var charts = 0
        var bands = [ObjectIdentifier: [NoteTableBand]]()
        let visible = NoteTypography.paintMarks(in: editor, on: dots, table: { band in
            bands[ObjectIdentifier(band.mark.layout), default: []].append(band)
        }, diagram: { [self] diagram, start, frame in
            guard let image = diagram.image() else { return }
            if charts == diagrams.count {
                let preview = TypesetPreview()
                preview.contentMode = .scaleAspectFit
                preview.isAccessibilityElement = true
                addSubview(preview)
                diagrams.append(preview)
            }
            let preview = diagrams[charts]
            preview.art = diagram
            preview.accessibilityIdentifier = diagram.math ? (diagram.inline ? "note.inlineMath" : "note.equation") : "note.diagram"
            preview.accessibilityLabel = diagram.math ? "Equation, " + diagram.source : "Mermaid diagram"
            preview.frame = frame
            preview.image = image
            preview.tag = start
            charts += 1
        }) { [self] index, start, frame in
            guard images.indices.contains(index) else { return }
            if count == previews.count {
                let image = NotePreview()
                image.contentMode = .scaleAspectFit
                image.clipsToBounds = true
                image.layer.cornerRadius = 7
                image.accessibilityIdentifier = "note.image"
                addSubview(image)
                previews.append(image)
            }
            let preview = previews[count]
            preview.show(images[index])
            preview.frame = frame
            preview.tag = start + 2
            count += 1
        }
        UIView.performWithoutAnimation {
            for (key, table) in tables where bands[key] == nil {
                table.removeFromSuperview()
                tables[key] = nil
            }
            for (key, visibleRows) in bands {
                let table = tables[key] ?? NoteTableView(visibleRows[0].mark.layout)
                if table.superview == nil {
                    editor.addSubview(table)
                    tables[key] = table
                }
                table.display(visibleRows)
            }
            while diagrams.count > charts { diagrams.removeLast().removeFromSuperview() }
            while previews.count > count { previews.removeLast().removeFromSuperview() }
            while boxes.count > visible.count { boxes.removeLast().removeFromSuperview() }
            for (index, box) in visible.enumerated() {
                if boxes.count == index {
                    let view = CalloutView(frame: .zero)
                    boxes.append(view)
                    addSubview(view)
                }
                boxes[index].display(box)
            }
        }
    }

    func image(at point: CGPoint) -> (UIImage, NativeNote)? {
        previews.first { $0.frame.contains(point) }?.loadedImage
    }

    func marker(at point: CGPoint) -> Int? {
        for image in previews where image.frame.contains(point) { return image.tag }
        for box in boxes {
            if let position = box.marker(at: point) { return position }
        }
        return nil
    }
}

/// Some input methods commit the displayed candidate without changing either
/// the characters or the selection. Neither delegate callback is then required.
private final class WritingTextView: UITextView {
    var onUnmark: (() -> Void)?
    var onViewport: (() -> Void)?
    let marks = WritingMarks()

    override func layoutSubviews() {
        super.layoutSubviews()
        if marks.superview == nil {
            marks.isUserInteractionEnabled = false
            marks.layer.zPosition = -1
            addSubview(marks)
        }
        marks.setNeedsLayout()
        onViewport?()
    }

    override func unmarkText() {
        let wasMarked = markedTextRange != nil
        super.unmarkText()
        if wasMarked { onUnmark?() }
    }

    override func setMarkedText(_ markedText: String?, selectedRange: NSRange) {
        let wasMarked = markedTextRange != nil
        super.setMarkedText(markedText, selectedRange: selectedRange)
        if wasMarked && markedTextRange == nil { onUnmark?() }
    }
}

/// The text view owns the Markdown source, selection and undo stack. Preview
/// changes paint attributes in place and never replace the backing string.
@MainActor
final class WritingSurface: UIView, UITextViewDelegate, UIGestureRecognizerDelegate {
    let textView: UITextView
    var onReplacement: ((NSRange, Int, NSString) -> Void)?
    var onEdit: (() -> Void)?
    var onScroll: ((CGFloat) -> Void)?
    var onLink: ((String, String, NSRange) -> Void)?

    var onImage: ((UIImage, NativeNote) -> Void)?

    private let reading: Bool
    private var typography: NoteTypography
    private let font: String
    private let size, lineHeight: CGFloat
    private var live: Bool
    private var dirty: NSRange?
    private var sourceVersion = 0
    private var scheduled = false
    private var openingInset: CGFloat = 0
    private enum Tap {
        case link(String, String, NSRange)
        case image(UIImage, NativeNote)
        case diagram(TypesetPreview)
        case caret(Int)
    }
    private var pendingTap: Tap?

    init(text: String, selection: NSRange, font: String, size: CGFloat, lineHeight: CGFloat, live: Bool,
         illustrations: [NoteTypography.Illustration] = [], reading: Bool = false) {
        // A nil container creates a TextKit 2 stack. Accessing layoutManager
        // anywhere on this view would switch it to TextKit 1.
        let editor = WritingTextView(frame: .zero, textContainer: nil)
        self.typography = NoteTypography(drawsBullets: true, illustrations: illustrations)
        editor.marks.images = illustrations.map(\.image)
        self.reading = reading
        self.textView = editor
        self.font = font
        self.size = size
        self.lineHeight = lineHeight
        self.live = live
        super.init(frame: .zero)

        editor.isEditable = !reading
        editor.accessibilityIdentifier = reading ? "history.preview" : "note.writing"
        editor.accessibilityLabel = reading ? "Read-only preview" : "Note"
        editor.backgroundColor = .clear
        editor.tintColor = UIColor { traits in
            traits.userInterfaceStyle == .dark
                ? UIColor(red: 117/255, green: 199/255, blue: 181/255, alpha: 1)
                : UIColor(red: 19/255, green: 108/255, blue: 101/255, alpha: 1)
        }
        editor.linkTextAttributes = [:]
        editor.contentInsetAdjustmentBehavior = .never
        editor.keyboardDismissMode = .interactive
        editor.alwaysBounceVertical = true
        editor.textContainer.lineFragmentPadding = 0
        editor.textContainerInset = UIEdgeInsets(top: 6, left: 22, bottom: 140, right: 22)

        // The workspace already specifies the effective point size and leading.
        editor.usesStandardTextScaling = false
        editor.adjustsFontForContentSizeCategory = false
        editor.font = .systemFont(ofSize: size)
        editor.allowsEditingTextAttributes = false
        editor.autocapitalizationType = .sentences
        editor.smartDashesType = .no
        editor.smartQuotesType = .no
        editor.spellCheckingType = .no
        editor.registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (editor: UITextView, _) in
            editor.setNeedsLayout()
        }

        editor.frame = bounds
        editor.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        addSubview(editor)

        // UITextView.text moves the selection to EOF and lays out that
        // paragraph at the unmounted view's zero width. Seed TextKit once
        // before observing changes, then let UIKit use the actual width.
        editor.textStorage.replaceCharacters(in: NSRange(), with: text)
        let requested = Self.selection(selection, in: editor.textStorage.mutableString)
        if editor.selectedRange != requested { editor.selectedRange = requested }
        refresh()
        editor.delegate = self
        let tap = UITapGestureRecognizer(target: self, action: #selector(activateTap))
        tap.delegate = self
        editor.addGestureRecognizer(tap)
        editor.onUnmark = { [weak self] in self?.scheduleRefresh() }
        editor.onViewport = { [weak self] in
            guard let self, self.live, !self.scheduled,
                  self.typography.needsViewport(in: self.textView) else { return }
            self.scheduleRefresh()
        }
        guard !reading else { return }
        NotificationCenter.default.addObserver(
            self, selector: #selector(storageChanged(_:)),
            name: NSTextStorage.didProcessEditingNotification, object: editor.textStorage
        )
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    // Only sanitize the incoming web selection. Once mounted, UIKit owns
    // every movement, including marked text and bidirectional selections.
    private static func selection(_ requested: NSRange, in text: NSString) -> NSRange {
        let start = min(max(0, requested.location), text.length)
        let count = min(max(0, requested.length), text.length - start)
        if count > 0 {
            return text.rangeOfComposedCharacterSequences(for: NSRange(location: start, length: count))
        }
        let caret = start < text.length ? text.rangeOfComposedCharacterSequence(at: start).location : start
        return NSRange(location: caret, length: 0)
    }

    // Keep the scroll view and TextKit stack alive while scrubbing. A
    // preview is not an edit and cannot enter the writer's undo or save path.
    func showPreview(_ text: String, illustrations: [NoteTypography.Illustration]) {
        guard reading else { return }
        pendingTap = nil
        let y = textView.contentOffset.y
        let storage = textView.textStorage
        typography = NoteTypography(drawsBullets: true, illustrations: illustrations)
        (textView as? WritingTextView)?.marks.images = illustrations.map(\.image)
        UIView.performWithoutAnimation {
            textView.selectedRange = NSRange()
            storage.replaceCharacters(in: NSRange(location: 0, length: storage.length), with: text)
            refresh()
            textView.layoutIfNeeded()
            let end = textView.contentSize.height - textView.bounds.height + textView.contentInset.bottom
            textView.contentOffset.y = max(-textView.contentInset.top, min(end, y))
        }
    }

    func revealDiagramSource(_ range: NSRange) {
        guard live, range.length > 0 else { return }
        typography.revealDiagramSource(range)
        refresh()
    }

    func tableHighlight(_ range: NSRange) -> CGRect? {
        guard live, range.length > 0, let editor = textView as? WritingTextView else { return nil }
        editor.layoutIfNeeded()
        if typography.needsViewport(in: editor) {
            refresh()
            editor.scrollRangeToVisible(range)
            editor.layoutIfNeeded()
        }
        editor.marks.layoutIfNeeded()
        return editor.marks.reveal(range, in: editor)
    }

    func setLive(_ enabled: Bool) {
        guard enabled != live else { return }
        pendingTap = nil
        live = enabled
        refresh()
    }

    func finishComposition() {
        if textView.markedTextRange != nil { textView.unmarkText() }
        refresh()
    }

    @objc private func storageChanged(_ notification: Notification) {
        guard let storage = notification.object as? NSTextStorage,
              storage.editedMask.contains(.editedCharacters) else { return }
        pendingTap = nil
        sourceVersion &+= 1
        let edit = storage.editedRange
        typography.shiftImages(edit, delta: storage.changeInLength)
        onReplacement?(edit, storage.changeInLength, storage.mutableString)
        // Accumulate post-edit UTF-16 offsets, including multiple replacements
        // from one paste, autocorrection, dictation, undo or input method.
        if let previous = dirty {
            let start = min(previous.location, edit.location)
            let end = max(NSMaxRange(edit), NSMaxRange(previous) + storage.changeInLength)
            dirty = NSRange(location: start, length: end - start)
        } else {
            dirty = edit
        }
        scheduleRefresh()
    }

    private func scheduleRefresh() {
        guard !scheduled else { return }
        scheduled = true
        // Leave TextKit's transaction before painting. The keyboard may set
        // the marked range *after* changing characters in the same event.
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.scheduled = false
            self.refresh()
        }
    }

    private func refresh() {
        guard textView.markedTextRange == nil else { return }
        let edit = dirty
        dirty = nil
        typography.onDiagramChange = { [weak self] in self?.scheduleRefresh() }
        typography.apply(to: textView, font: font, size: size, lineHeight: lineHeight,
                         live: live, reading: reading, editedRange: edit)
        if openingInset != typography.openingInset {
            textView.textContainerInset.top += typography.openingInset - openingInset
            openingInset = typography.openingInset
        }
        (textView as? WritingTextView)?.marks.setNeedsLayout()
        if edit != nil { onEdit?() }
    }

    // Let the focus tap establish its final insertion point before any hidden
    // syntax reappears. The incoming web selection may be on a different line.
    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        onScroll?(scrollView.contentOffset.y)
    }

    func textViewDidBeginEditing(_ textView: UITextView) { scheduleRefresh() }
    func textViewDidChangeSelection(_ textView: UITextView) { scheduleRefresh() }
    func textViewDidEndEditing(_ textView: UITextView) { finishComposition() }

    // Resolve only collapsed markup and actionable links before UIKit expands
    // an alias. Ordinary taps, long presses, selection and IME stay with UIKit.
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        pendingTap = nil
        guard live, dirty == nil, textView.markedTextRange == nil,
              textView.selectedRange.length == 0, !textView.isDecelerating, !textView.isDragging,
              !UIAccessibility.isVoiceOverRunning else { return false }
        let point = touch.location(in: textView)
        let marks = (textView as? WritingTextView)?.marks
        if let diagram = marks?.diagram(at: point), diagram.tag < textView.textStorage.length {
            let edit = !reading && (textView.isFirstResponder || diagram.art?.inline == true)
            pendingTap = edit ? .caret(diagram.tag) : .diagram(diagram)
            return true
        }
        if let cell = marks?.cell(at: point, in: textView) {
            guard cell.range.location >= 0, NSMaxRange(cell.range) <= textView.textStorage.length else { return false }
            if onLink != nil, let link = cell.link {
                pendingTap = .link(link.target, link.syntax, cell.range)
            } else if !reading && textView.isEditable {
                pendingTap = .caret(cell.range.location)
            }
            return pendingTap != nil
        }
        if onImage != nil, !textView.isFirstResponder, let (image, file) = marks?.image(at: point) {
            pendingTap = .image(image, file)
            return true
        }
        if !reading, let index = marks?.marker(at: point), index < textView.textStorage.length {
            pendingTap = .caret(index)
            return true
        }
        guard let hit = typography.tap(at: point, in: textView) else { return false }
        if onLink != nil, let link = typography.link(at: hit.index, in: textView) {
            pendingTap = .link(link.target, link.syntax, link.range)
        } else if !reading, let caret = hit.caret {
            pendingTap = .caret(caret)
        }
        return pendingTap != nil
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
        guard let tap = other as? UITapGestureRecognizer,
              tap.view?.isDescendant(of: textView) == true else { return false }
        return tap.numberOfTapsRequired == 1 && tap.numberOfTouchesRequired == 1
    }

    @objc private func activateTap() {
        defer { pendingTap = nil }
        guard let pendingTap, live, textView.markedTextRange == nil else { return }
        switch pendingTap {
        case .link(let target, let syntax, let range):
            onLink?(target, syntax, range)
        case .image(let image, let file):
            onImage?(image, file)
        case .diagram(let preview):
            guard let image = preview.image, preview.window != nil else { return }
            var responder: UIResponder? = self
            while let current = responder {
                if let host = current as? UIViewController {
                    let target = preview.tag
                    let version = sourceVersion
                    let edit: (() -> Void)? = reading ? nil : { [weak self] in
                        // Rotation or appearance changes can replace the preview
                        // while zoomed. Only changes to the source invalidate its anchor.
                        guard let self, self.window != nil, self.sourceVersion == version,
                              self.live, self.dirty == nil else { return }
                        self.placeCaret(target)
                    }
                    let math = preview.art?.math == true
                    NoteMedia.present(from: host, name: math ? "Equation" : "Diagram", image: image,
                                      source: preview, diagram: true, edit: edit)
                    return
                }
                responder = current.next
            }
        case .caret(let index):
            placeCaret(index)
        }
    }

    private func placeCaret(_ index: Int) {
        guard textView.isEditable, index <= textView.textStorage.length, textView.becomeFirstResponder() else { return }
        textView.selectedRange = NSRange(location: index, length: 0)
        refresh()
        textView.scrollRangeToVisible(textView.selectedRange)
    }

    func textView(_ textView: UITextView, primaryActionFor textItem: UITextItem,
                  defaultAction: UIAction) -> UIAction? {
        let index = textItem.range.location
        guard let original = typography.link(at: index, in: textView) else { return nil }
        return UIAction(title: "Open link") { [weak self] _ in
            guard let self, self.live, self.textView.markedTextRange == nil,
                  let link = self.typography.link(at: index, in: self.textView),
                  link == original else { return }
            self.onLink?(link.target, link.syntax, link.range)
        }
    }

    // UIKit's default link preview would show the synthetic routing URL.
    func textView(_ textView: UITextView, menuConfigurationFor textItem: UITextItem,
                  defaultMenu: UIMenu) -> UITextItem.MenuConfiguration? { nil }
}
#endif

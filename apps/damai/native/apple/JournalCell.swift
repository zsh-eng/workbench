#if os(iOS)
import UIKit

@MainActor
struct JournalLayout {
    let row: JournalEntry
    let day: String?
    let time: String
    let text: NSAttributedString
    let font: UIFont
    let clockFont: UIFont
    let bubbleFrame: CGRect
    let messageFrame: CGRect
    let stampFrame: CGRect
    let mediaFrame: CGRect
    let badge: String?
    let previous, next, overlay: Bool
    let height: CGFloat

    private static let links = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)

    static func group(_ a: JournalEntry?, _ b: JournalEntry?) -> Bool {
        guard let a, let b else { return false }
        return a.event.day == b.event.day && abs(a.event.createdAt - b.event.createdAt) <= 360_000
    }

    init(_ item: JournalEntry, before: JournalEntry?, after: JournalEntry?, width: CGFloat,
         traits: UITraitCollection, full: Bool = false) {
        row = item
        previous = Self.group(before, item)
        next = Self.group(item, after)
        day = before?.event.day == item.event.day ? nil : JournalChrome.dateText(item.event)
        let kind = item.body.kind
        let font = UIFont.preferredFont(forTextStyle: .body, compatibleWith: traits)
        self.font = font
        clockFont = UIFontMetrics(forTextStyle: .caption2).scaledFont(for: .systemFont(ofSize: 11.5), maximumPointSize: 18, compatibleWith: traits)
        let source = item.body.text
        let truncated = !full && source.utf16.count > 1800
        let content = truncated ? String(source.prefix(1350)) + "…" : source
        badge = truncated ? "Read more" : nil
        let maxBubble = max(80, floor(min(530, width - max(36, min(78, width * 0.135)))))
        let isMedia = kind == .photos || kind == .place
        let inset: CGFloat = 11
        let raw = NSMutableAttributedString(string: content, attributes: [.font: font, .foregroundColor: JournalChrome.ink])
        if content.contains(".") || content.contains(":") {
            for found in Self.links?.matches(in: content, range: NSRange(location: 0, length: raw.length)) ?? [] {
                if let url = found.url, Browser.webURL(url.absoluteString) != nil {
                    raw.addAttribute(.link, value: url, range: found.range)
                }
            }
        }
        text = raw
        var mediaSize = CGSize.zero
        switch kind {
        case .photos:
            if let photo = item.body.photos?.first {
                let multiple = (item.body.photos?.count ?? 0) > 1
                let ratio = multiple ? 1.27 : max(0.72, min(2.05, CGFloat(photo.width) / CGFloat(photo.height)))
                let w = min(maxBubble - 4, multiple ? 316 : (ratio < 0.9 ? 224 : 288))
                mediaSize = CGSize(width: floor(w), height: floor(w / ratio))
            }
        case .voice: mediaSize = CGSize(width: min(maxBubble - 2*inset, 226), height: 48)
        case .place: mediaSize = CGSize(width: min(286, maxBubble - 4), height: 178)
        case .document:
            let label = UIFont.preferredFont(forTextStyle: .headline, compatibleWith: traits)
            let w = min(maxBubble - 2*inset, 258)
            let title = item.body.title ?? ""
            let titleRect = (title as NSString).boundingRect(with: CGSize(width: max(30, w - 46), height: 1000),
                                                           options: [.usesLineFragmentOrigin, .usesFontLeading],
                                                           attributes: [.font: label], context: nil)
            mediaSize = CGSize(width: w, height: max(44, min(ceil(titleRect.height), ceil(label.lineHeight) * 2) + 20))
        case .text: break
        }
        let edited = item.count > 1 ? (item.conflict ? "Versions" : "edited") : ""
        let clock = JournalChrome.clock(item.event)
        time = edited.isEmpty ? clock : edited + "  " + clock
        overlay = isMedia && content.isEmpty
        let badgeSize = (time as NSString).size(withAttributes: [.font: clockFont])
        let stampWidth = ceil(badgeSize.width) + (overlay ? 11 : 0)
        let stampHeight = ceil(badgeSize.height) + (overlay ? 4 : 0)
        let maxText = isMedia ? mediaSize.width + 4 - inset * 2 : maxBubble - inset * 2
        let measured = Self.measure(raw, width: maxText)
        var bodyWidth = max(measured.width, mediaSize.width - (isMedia ? 2 * inset - 4 : 0))
        var bodyHeight: CGFloat = measured.height
        var y: CGFloat = isMedia ? 2 : 6
        if mediaSize.height > 0 {
            mediaFrame = CGRect(origin: CGPoint(x: isMedia ? 2 : inset, y: y), size: mediaSize)
            y += mediaSize.height
            if !content.isEmpty { y += isMedia ? 6 : 4 }
        } else {
            mediaFrame = .zero
        }
        let bottom: CGFloat = overlay ? 2 : 6
        // Reserve only the width actually needed at the end of the final
        // line. A bidi ending gets its own row so its trailing edge is safe.
        let needed = measured.trailing + 8 + stampWidth
        if !overlay && !content.isEmpty {
            if !measured.rtl && needed <= maxText && (needed <= bodyWidth + 46 || measured.height < font.lineHeight * 1.6) {
                bodyWidth = max(bodyWidth, needed)
            } else {
                bodyHeight += stampHeight + 1
            }
        }
        bodyWidth = ceil(max(bodyWidth, stampWidth))
        let w = max(40, bodyWidth + 2 * inset)
        let h = max(34, ceil(y + bodyHeight + bottom))
        messageFrame = CGRect(x: inset, y: y, width: bodyWidth, height: measured.height)
        stampFrame = CGRect(x: w - stampWidth - (overlay ? 8 : 9), y: h - stampHeight - (overlay ? 8 : 4.5),
                            width: stampWidth, height: stampHeight)
        let gap: CGFloat = day == nil ? (previous ? 2 : 7) : 39
        let right = max(11, (width - 700) / 2)
        bubbleFrame = CGRect(x: floor(width - right - w), y: gap, width: w, height: h)
        height = h + gap
    }

    private static func measure(_ string: NSAttributedString, width: CGFloat) -> (width: CGFloat, height: CGFloat, trailing: CGFloat, rtl: Bool) {
        guard string.length > 0 else { return (0, 0, 0, false) }
        let container = NSTextContainer(size: CGSize(width: width, height: .greatestFiniteMagnitude))
        container.lineFragmentPadding = 0
        let storage = NSTextStorage(attributedString: string)
        let layout = NSLayoutManager()
        storage.addLayoutManager(layout)
        layout.addTextContainer(container)
        layout.ensureLayout(for: container)
        let bounds = layout.usedRect(for: container)
        let last = layout.lineFragmentUsedRect(forGlyphAt: max(0, layout.numberOfGlyphs - 1), effectiveRange: nil)
        let emptyLast = layout.extraLineFragmentRect.height > 0
        return (min(width, ceil(bounds.maxX + 0.5)), ceil(bounds.height + layout.extraLineFragmentRect.height),
                emptyLast ? 0 : ceil(last.maxX), last.minX > 0.5)
    }

    // The tail is part of the same fill. Separate layers can show a seam
    // during a context menu lift or a fractional scroll.
    func outline() -> UIBezierPath {
        let w = bubbleFrame.width, h = bubbleFrame.height
        let radius = min(16, h / 2)
        let top = previous ? 7.5 : radius
        let path = UIBezierPath()
        path.move(to: CGPoint(x: radius, y: 0))
        path.addLine(to: CGPoint(x: w - top, y: 0))
        path.addArc(withCenter: CGPoint(x: w - top, y: top), radius: top, startAngle: -.pi/2, endAngle: 0, clockwise: true)
        if next {
            path.addLine(to: CGPoint(x: w, y: h - 7.5))
            path.addArc(withCenter: CGPoint(x: w - 7.5, y: h - 7.5), radius: 7.5, startAngle: 0, endAngle: .pi/2, clockwise: true)
        } else {
            path.addLine(to: CGPoint(x: w, y: h - 13))
            path.addCurve(to: CGPoint(x: w + 6.5, y: h), controlPoint1: CGPoint(x: w, y: h - 5.5), controlPoint2: CGPoint(x: w + 1, y: h - 2.5))
            path.addQuadCurve(to: CGPoint(x: w - 5, y: h - 3.5), controlPoint: CGPoint(x: w, y: h + 0.6))
            path.addQuadCurve(to: CGPoint(x: w - 16, y: h), controlPoint: CGPoint(x: w - 9, y: h))
        }
        path.addLine(to: CGPoint(x: radius, y: h))
        path.addArc(withCenter: CGPoint(x: radius, y: h-radius), radius: radius, startAngle: .pi/2, endAngle: .pi, clockwise: true)
        path.addLine(to: CGPoint(x: 0, y: radius))
        path.addArc(withCenter: CGPoint(x: radius, y: radius), radius: radius, startAngle: .pi, endAngle: 1.5 * .pi, clockwise: true)
        path.close()
        return path
    }
}

// Leave the pan and long press on the table except on a real link.
private final class JournalText: UITextView {
    var openLink: ((URL) -> Void)?
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        guard bounds.contains(point), let pos = closestPosition(to: point) else { return false }
        let offset = offset(from: beginningOfDocument, to: pos)
        guard offset < textStorage.length else { return false }
        return textStorage.attribute(.link, at: offset, effectiveRange: nil) != nil
    }
}

final class JournalCell: UITableViewCell, UITextViewDelegate {
    let bubble = UIView()
    private let shape = CAShapeLayer()
    private let day = UILabel()
    private let stamp = UILabel()
    private let label = JournalText(frame: .zero, textContainer: nil)
    private var media: UIView?
    private var layout: JournalLayout?
    var onOpen: ((JournalRecord) -> Void)?
    var onURL: ((URL) -> Void)?
    var onLongPress: ((JournalEntry) -> UIMenu?)?

    override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
        super.init(style: style, reuseIdentifier: reuseIdentifier)
        backgroundColor = .clear
        contentView.backgroundColor = .clear
        selectionStyle = .none
        day.backgroundColor = UIColor(white: 0.11, alpha: 0.23)
        day.layer.cornerRadius = 11
        day.clipsToBounds = true
        day.textColor = .white
        day.font = .systemFont(ofSize: 13, weight: .semibold)
        day.textAlignment = .center
        contentView.addSubview(day)
        contentView.addSubview(bubble)
        bubble.layer.addSublayer(shape)
        label.isEditable = false
        label.isSelectable = true
        label.isScrollEnabled = false
        label.backgroundColor = .clear
        label.contentInsetAdjustmentBehavior = .never
        label.textContainerInset = .zero
        label.textContainer.lineFragmentPadding = 0
        label.delegate = self
        label.linkTextAttributes = [.foregroundColor: JournalChrome.action, .underlineStyle: NSUnderlineStyle.single.rawValue]
        bubble.addSubview(label)
        bubble.addSubview(stamp)
        stamp.clipsToBounds = true
        stamp.textAlignment = .center
        bubble.addInteraction(UIContextMenuInteraction(delegate: self))
        let read = UITapGestureRecognizer(target: self, action: #selector(expand(_:)))
        read.cancelsTouchesInView = false
        bubble.addGestureRecognizer(read)
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (cell: JournalCell, _) in
            cell.shape.fillColor = JournalChrome.bubble.resolvedColor(with: cell.traitCollection).cgColor
        }
    }

    required init?(coder: NSCoder) { fatalError() }

    override func prepareForReuse() {
        super.prepareForReuse()
        layout = nil
        onOpen = nil
        onURL = nil
        onLongPress = nil
        releaseMedia()
    }

    @objc private func expand(_ gesture: UITapGestureRecognizer) {
        if let layout, layout.messageFrame.contains(gesture.location(in: bubble)), layout.badge != nil { onOpen?(layout.row.event) }
    }

    func textView(_ textView: UITextView, primaryActionFor textItem: UITextItem,
                  defaultAction: UIAction) -> UIAction? {
        guard case .link(let url) = textItem.content else { return defaultAction }
        return UIAction { [weak self] _ in self?.onURL?(url) }
    }

    private func releaseMedia() {
        (media as? JournalGallery)?.clear()
        (media as? JournalSound)?.stop()
        media?.removeFromSuperview()
        media = nil
    }

    func retryPhotos() { (media as? JournalGallery)?.retryPhotos() }
    func stopAudio() { (media as? JournalSound)?.stop() }

    func display(_ layout: JournalLayout, store: JournalLocal, host: UIViewController) {
        let event = layout.row.event
        let reuse = self.layout?.row.event.id == event.id
        self.layout = layout
        let body = event.body
        day.text = layout.day
        day.isHidden = layout.day == nil
        if layout.day != nil {
            let width = ceil(day.intrinsicContentSize.width + 21)
            day.frame = CGRect(x: floor((host.view.bounds.width - width) / 2), y: 8, width: width, height: 22)
        }
        bubble.frame = layout.bubbleFrame
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        shape.frame = bubble.bounds
        shape.path = layout.outline().cgPath
        shape.fillColor = JournalChrome.bubble.resolvedColor(with: traitCollection).cgColor
        CATransaction.commit()
        if !reuse || label.attributedText != layout.text { label.attributedText = layout.text }
        label.isHidden = layout.messageFrame.height == 0
        label.frame = layout.messageFrame
        stamp.font = layout.clockFont
        stamp.text = layout.time
        stamp.frame = layout.stampFrame
        stamp.textColor = layout.overlay ? .white : JournalChrome.time
        stamp.backgroundColor = layout.overlay ? UIColor.black.withAlphaComponent(0.49) : .clear
        stamp.layer.cornerRadius = layout.overlay ? layout.stampFrame.height / 2 : 0
        if !reuse {
            releaseMedia()
            switch body.kind {
            case .text: break
            case .photos, .place:
                let gallery = JournalGallery(frame: layout.mediaFrame)
                gallery.show(body, store: store, host: host)
                media = gallery
            case .voice:
                let player = JournalSound(frame: layout.mediaFrame)
                player.show(body, store: store)
                media = player
            case .document:
                let button = JournalDocumentButton(frame: layout.mediaFrame)
                button.show(body)
                button.addAction(UIAction { [weak self] _ in self?.onOpen?(event) }, for: .touchUpInside)
                media = button
            }
            if let media { bubble.insertSubview(media, belowSubview: stamp) }
        }
        media?.frame = layout.mediaFrame
        bubble.accessibilityIdentifier = "journal.bubble"
        bubble.accessibilityCustomActions = [UIAccessibilityCustomAction(name: "Entry actions") { [weak self] _ in
            self?.onOpen?(event)
            return true
        }]
    }
}

extension JournalCell: UIContextMenuInteractionDelegate {
    func contextMenuInteraction(_ interaction: UIContextMenuInteraction, configurationForMenuAtLocation location: CGPoint) -> UIContextMenuConfiguration? {
        guard let row = layout?.row else { return nil }
        return UIContextMenuConfiguration(identifier: row.event.id as NSString, previewProvider: nil) { [weak self] _ in
            self?.onLongPress?(row)
        }
    }
    private func preview(_ configuration: UIContextMenuConfiguration) -> UITargetedPreview? {
        guard let layout, layout.row.event.id == configuration.identifier as? String, bubble.window != nil else { return nil }
        let params = UIPreviewParameters()
        params.backgroundColor = .clear
        params.visiblePath = layout.outline()
        return UITargetedPreview(view: bubble, parameters: params)
    }
    func contextMenuInteraction(_ interaction: UIContextMenuInteraction, configuration: UIContextMenuConfiguration,
                                highlightPreviewForItemWithIdentifier identifier: NSCopying) -> UITargetedPreview? {
        preview(configuration)
    }
    func contextMenuInteraction(_ interaction: UIContextMenuInteraction, configuration: UIContextMenuConfiguration,
                                dismissalPreviewForItemWithIdentifier identifier: NSCopying) -> UITargetedPreview? {
        preview(configuration)
    }
}

private final class JournalDocumentButton: UIControl {
    private let icon = UIImageView(image: JournalChrome.symbol("doc.text.fill", size: 16, weight: .regular))
    private let name = UILabel()
    private let subtitle = UILabel()
    override init(frame: CGRect) {
        super.init(frame: frame)
        icon.contentMode = .center
        icon.tintColor = .white
        icon.backgroundColor = JournalChrome.send
        icon.layer.cornerRadius = 18
        icon.clipsToBounds = true
        name.numberOfLines = 2
        name.font = UIFont.preferredFont(forTextStyle: .headline)
        name.textColor = JournalChrome.action
        subtitle.font = .preferredFont(forTextStyle: .footnote)
        subtitle.textColor = .secondaryLabel
        for part in [icon, name, subtitle] { addSubview(part) }
        isAccessibilityElement = true
        accessibilityTraits = .button
        accessibilityIdentifier = "journal.openDocument"
    }
    required init?(coder: NSCoder) { fatalError() }
    func show(_ body: JournalBody) {
        name.text = body.title
        subtitle.text = "Markdown"
        accessibilityLabel = body.title
    }
    override var isHighlighted: Bool {
        didSet { alpha = isHighlighted ? 0.65 : 1 }
    }
    override func layoutSubviews() {
        super.layoutSubviews()
        let w = max(20, bounds.width - 46), h = min(21, subtitle.font.lineHeight.rounded(.up))
        icon.frame = CGRect(x: 0, y: floor((bounds.height-36)/2), width: 36, height: 36)
        name.frame = CGRect(x: 46, y: 0, width: w, height: bounds.height - h - 2)
        subtitle.frame = CGRect(x: 46, y: bounds.height - h - 2, width: w, height: h)
    }
}
#endif

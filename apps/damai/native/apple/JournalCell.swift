import Foundation
import CoreGraphics

// All widths here are inside the text insets, except the bubble limit.
// The stamp has no delivery ticks. Reserve its actual localized width.
struct JournalBubbleText {
    static let inset: CGFloat = 11
    static let gap: CGFloat = 5

    static func bubbleLimit(_ column: CGFloat) -> CGFloat {
        // Leave the outgoing tail and opposite gutter on a phone. Ease into
        // the wider column without narrowing at a size-class transition.
        if column <= 500 { return max(80, floor(column) - 51) }
        return min(530, max(449, floor(column * 0.85) - 15))
    }

    let widest, trailing, height: CGFloat
    let lines: Int
    let rtl: Bool
    var last = NSRange()

    struct Fit {
        let width, height: CGFloat
        let below: Bool
    }

    private func orphan(_ source: String?) -> Bool {
        guard lines == 2, !rtl, trailing * 4 <= widest, let source,
              !source.contains(where: \.isNewline), let tail = Range(last, in: source),
              tail.lowerBound > source.startIndex,
              source[source.index(before: tail.lowerBound)].isWhitespace else { return false }
        // Leave a deliberate line break, an unbroken token and pictographs
        // alone. A tiny final word or two can share a fuller second line.
        let rest = source[tail]
        return rest.contains(where: \.isLetter) && rest.split(whereSeparator: \.isWhitespace).count <= 2
    }

    static func fit(limit: CGFloat, minimum: CGFloat, stamp: CGFloat, prose: String?,
                    measure: (CGFloat) -> Self) -> Fit {
        let full = measure(limit)
        let clock = stamp + gap
        let inline = !full.rtl && full.trailing + clock <= limit
        let floorWidth = max(minimum, stamp)
        var width = max(floorWidth, ceil(full.widest + 0.5), inline ? ceil(full.trailing + clock) : 0)
        if inline && full.orphan(prose) {
            // Aim for at most a 60/40 split, counting the clock as part of
            // line two. Let the typesetter choose the actual word boundary.
            let balanced = ceil((full.widest + full.trailing + clock) * 0.6)
            width = min(width, max(floorWidth, balanced))
        }
        let original = Fit(width: limit, height: full.height, below: !inline)
        guard width < limit else { return original }
        // A one-line message with an inline clock has a full clock's
        // worth of slack. Most messages need only this one layout.
        if full.lines == 1 && inline {
            return Fit(width: width, height: full.height, below: false)
        }
        // TextKit can wrap differently once the frame contracts, especially
        // with fallback fonts and emoji. Check the exact proposed width once.
        let final = measure(width)
        let fits = !final.rtl && final.trailing + clock <= width
        guard final.lines <= full.lines, final.widest <= width, !inline || fits else { return original }
        return Fit(width: width, height: final.height, below: !fits)
    }
}

#if os(iOS)
import UIKit

@MainActor
struct JournalLayout {
    var row: JournalEntry
    let day: String?
    let time: String
    let text: NSAttributedString
    let linkRanges: [NSRange]
    fileprivate let prose: JournalProse?
    var usesTextView: Bool { prose == nil && text.length > 0 }
    let transcriptVisible: Bool
    let font: UIFont
    let clockFont: UIFont
    let bubbleFrame: CGRect
    let messageFrame: CGRect
    let stampFrame: CGRect
    let mediaFrame: CGRect
    let previewURL: URL?
    let quoteFrame: CGRect
    let badge: String?
    let previous, next, overlay: Bool
    let height: CGFloat
    let columnWidth: CGFloat

    private static let links = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)

    static func group(_ a: JournalEntry?, _ b: JournalEntry?) -> Bool {
        guard let a, let b else { return false }
        return a.event.day == b.event.day && abs(a.event.createdAt - b.event.createdAt) < 600_000
    }

    init(_ item: JournalEntry, before: JournalEntry?, after: JournalEntry?, width: CGFloat,
         traits: UITraitCollection, full: Bool = false, transcript: Bool = false) {
        #if DAMAI_JOURNAL_BENCHMARK && targetEnvironment(simulator)
        let start = CACurrentMediaTime()
        defer { JournalBenchmark.measurements.append(CACurrentMediaTime() - start) }
        #endif
        row = item
        columnWidth = width
        previous = Self.group(before, item)
        next = Self.group(item, after)
        day = before?.event.day == item.event.day ? nil : JournalChrome.dateText(item.event)
        let kind = item.body.kind
        previewURL = item.previewURL
        let font = UIFont.preferredFont(forTextStyle: .body, compatibleWith: traits)
        self.font = font
        clockFont = UIFontMetrics(forTextStyle: .caption2).scaledFont(for: .systemFont(ofSize: 11.5), maximumPointSize: 18, compatibleWith: traits)
        let speech = transcript ? item.transcript ?? "" : ""
        transcriptVisible = !speech.isEmpty
        let caption = kind == .document ? "" : item.body.text
        let source = transcriptVisible ? speech + (caption.isEmpty ? "" : "\n\n" + caption) : caption
        let truncated = !full && source.utf16.count > 1800
        var wholeTokens: Int?
        let content: String
        if truncated {
            // Keep the truncation point on a character boundary, including
            // composed emoji. The message itself is never shortened.
            var end = source.startIndex
            var length = 0
            while end < source.endIndex {
                length += source[end].utf16.count
                guard length <= 1350 else { break }
                end = source.index(after: end)
            }
            // Prefer a word boundary near the cutoff. Long unbroken text
            // and languages without spaces still have a safe fallback.
            if !source[end].isWhitespace, let last = source[..<end].suffix(60).lastIndex(where: { $0.isWhitespace }) {
                end = last
            }
            while end > source.startIndex && source[source.index(before: end)].isWhitespace {
                end = source.index(before: end)
            }
            content = String(source[..<end])
            if !source[end].isWhitespace {
                let stop = content.lastIndex(where: { $0.isWhitespace }) ?? content.startIndex
                wholeTokens = content[..<stop].utf16.count
            }
        } else { content = source }
        badge = truncated ? "Read more" : nil
        let maxBubble = JournalBubbleText.bubbleLimit(width)
        let isMedia = kind == .photos || kind == .place
        let inset = JournalBubbleText.inset
        let raw = NSMutableAttributedString(string: content, attributes: [.font: font, .foregroundColor: JournalChrome.ink])
        if transcriptVisible && !caption.isEmpty {
            raw.addAttribute(.foregroundColor, value: JournalChrome.ink.withAlphaComponent(0.83),
                             range: NSRange(location: 0, length: min(raw.length, speech.utf16.count)))
        }
        var links = [NSRange]()
        if content.contains(".") || content.contains(":") {
            for found in Self.links?.matches(in: content, range: NSRange(location: 0, length: raw.length)) ?? [] {
                // A URL crossing the cutoff must not open a partial destination.
                if let wholeTokens, NSMaxRange(found.range) > wholeTokens { continue }
                if let url = found.url, Browser.webURL(url.absoluteString) != nil {
                    links.append(found.range)
                    raw.addAttribute(.link, value: url, range: found.range)
                }
            }
        }
        linkRanges = links
        if let badge {
            raw.append(NSAttributedString(string: "…\u{a0}", attributes: [.font: font, .foregroundColor: JournalChrome.ink]))
            raw.append(NSAttributedString(string: badge.replacingOccurrences(of: " ", with: "\u{a0}"), attributes: [
                .font: UIFont.systemFont(ofSize: font.pointSize, weight: .medium), .foregroundColor: JournalChrome.action
            ]))
        }
        text = raw
        var mediaSize = CGSize.zero
        var footerWidth: CGFloat = 0
        switch kind {
        case .photos:
            if let photo = item.body.photos?.first {
                let multiple = (item.body.photos?.count ?? 0) > 1
                let ratio = multiple ? 1.27 : max(0.72, min(2.05, CGFloat(photo.width) / CGFloat(photo.height)))
                let w = min(maxBubble - 4, multiple ? 316 : (ratio < 0.9 ? 224 : 288))
                mediaSize = CGSize(width: floor(w), height: floor(w / ratio))
            }
        case .voice:
            mediaSize = CGSize(width: min(maxBubble - 2*inset, 256), height: 48)
            footerWidth = 49 + ((item.body.duration ?? 0) >= 3_600_000 ? 63 : 40)
        case .place:
            mediaSize = CGSize(width: min(286, maxBubble - 4), height: 178)
            if let lat = item.body.latitude, let lon = item.body.longitude {
                let coordinates = JournalGallery.coordinates(lat, lon) as NSString
                footerWidth = ceil(coordinates.size(withAttributes: [.font: JournalGallery.coordinateFont]).width)
            }
        case .document:
            let w = min(maxBubble - 2*inset, 274)
            let card = JournalPreviewCard.Metrics(traits, width: w, excerpt: item.body.text)
            mediaSize = CGSize(width: w, height: card.height)
            footerWidth = ceil(card.detail.pointSize + 4 + ("Document" as NSString).size(withAttributes: [.font: card.detail]).width)
        case .text:
            if previewURL != nil {
                let w = min(maxBubble - 2*inset, 274)
                let card = JournalPreviewCard.Metrics(traits, width: w, excerpt: "")
                mediaSize = CGSize(width: w, height: card.linkHeight)
            }
        }
        let edited = item.count > 1 ? (item.conflict ? "Versions" : "edited") : ""
        let clock = JournalChrome.clock(item.event)
        time = edited.isEmpty ? clock : edited + "  " + clock
        overlay = kind == .photos && raw.length == 0
        let badgeSize = (time as NSString).size(withAttributes: [.font: clockFont])
        let maxText = isMedia ? mediaSize.width + 4 - inset * 2 : maxBubble - inset * 2
        let stampWidth = min(maxText, ceil(badgeSize.width) + (overlay ? 11 : 0))
        let stampHeight = ceil(badgeSize.height) + (overlay ? 4 : 0)
        let quoteHeight = item.event.reply == nil ? 0 : JournalQuoteButton.height(traits)
        let contentY: CGFloat = quoteHeight > 0 ? 6 + quoteHeight + 5 : (isMedia ? 2 : 6)
        let mediaWidth = mediaSize.width - (isMedia ? 2 * inset - 4 : 0)
        let minimum = max(mediaWidth, quoteHeight > 0 ? min(maxText, 222) : 0)
        let measured: JournalBubbleText.Fit
        if links.isEmpty, badge == nil, JournalProse.supports(content),
           let plain = JournalProse(raw, width: maxText, minimum: minimum, stamp: stampWidth) {
            measured = plain.fit
            prose = plain
        } else {
            measured = Self.measure(raw, width: maxText, minimum: minimum, stamp: stampWidth,
                                    prose: badge == nil && links.isEmpty)
            prose = nil
        }
        let bodyWidth = measured.width
        var bodyHeight: CGFloat = measured.height
        var y = contentY
        if mediaSize.height > 0 {
            // Resolve the media width after the text has been measured.
            y += mediaSize.height
            if raw.length > 0 { y += isMedia ? 6 : 4 }
        }
        let bottom: CGFloat = isMedia && raw.length == 0 ? 2 : 6
        // A recording duration, coordinate or subtitle can share the clock
        // row until larger text or an edit marker uses the remaining room.
        let footerCrowded = raw.length == 0 && footerWidth > 0 && footerWidth + stampWidth + 8 > bodyWidth
        if measured.below || footerCrowded { bodyHeight += stampHeight + 1 }
        let w = max(40, bodyWidth + 2 * inset)
        let h = max(34, ceil(y + bodyHeight + bottom))
        if kind == .voice || previewURL != nil { mediaSize.width = bodyWidth }
        mediaFrame = mediaSize.height == 0 ? .zero : CGRect(
            origin: CGPoint(x: isMedia ? 2 : inset, y: contentY), size: mediaSize)
        quoteFrame = quoteHeight > 0 ? CGRect(x: 7, y: 6, width: w - 14, height: quoteHeight) : .zero
        messageFrame = CGRect(x: inset, y: y, width: bodyWidth, height: measured.height)
        let pinFooter = kind == .place && raw.length == 0 && !footerCrowded
        let stampY = pinFooter
            ? mediaFrame.maxY - JournalGallery.coordinatesFromBottom - stampHeight / 2
            : h - stampHeight - (overlay ? 8 : 4.5)
        stampFrame = CGRect(x: w - stampWidth - (overlay ? 8 : inset), y: stampY,
                            width: stampWidth, height: stampHeight)
        // The fill reaches the frame here. Include the visible padding of
        // both neighboring bubbles once, above the new message.
        let gap: CGFloat = day == nil ? (previous ? 2 : 7) : 41
        let right = max(11, (width - 700) / 2)
        bubbleFrame = CGRect(x: floor(width - right - w), y: gap, width: w, height: h)
        height = h + gap
    }

    // TextKit applies different fallback-font metrics when attached to a
    // text view. Size against the same surface, then drop the private text.
    private static let probe = JournalText.message()

    private static func measure(_ string: NSAttributedString, width: CGFloat, minimum: CGFloat,
                                stamp: CGFloat, prose: Bool) -> JournalBubbleText.Fit {
        guard string.length > 0 else {
            return .init(width: max(minimum, stamp), height: 0, below: false)
        }
        probe.bounds = CGRect(x: 0, y: 0, width: width, height: 44)
        probe.attributedText = string
        defer { probe.attributedText = nil }
        return JournalBubbleText.fit(limit: width, minimum: minimum, stamp: stamp,
                                     prose: prose ? string.string : nil) { width in
            if probe.bounds.width != width { probe.bounds.size.width = width }
            let fit = probe.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
            // A non-scrolling text view limits its text container to the
            // viewport. Include the entire message before reading its tail.
            probe.bounds.size.height = ceil(fit.height)
            guard let layout = probe.textLayoutManager else {
                return .init(widest: width, trailing: width, height: ceil(fit.height), lines: 1, rtl: true)
            }
            layout.ensureLayout(for: layout.documentRange)
            return JournalBubbleText.lines(in: layout, minimumHeight: fit.height,
                rightToLeft: probe.baseWritingDirection(for: probe.endOfDocument, in: .backward) == .rightToLeft)
        }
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

// Static prose uses one TextKit layout for sizing, display and search.
// Keep these in the loaded page only. No offscreen bitmaps or global text cache.
@MainActor
private final class JournalProse {
    private let storage = NSTextContentStorage()
    private let manager = NSTextLayoutManager()
    private let container = NSTextContainer(size: .zero)

    // Different fallback fonts can change line metrics on an attached
    // UITextView. Keep links, mixed scripts, emoji and long messages on
    // that path. Bound each backing surface even at accessibility sizes.
    static func supports(_ text: String) -> Bool {
        guard !text.isEmpty, text.utf8.count <= 480, text.last != "\n" else { return false }
        return text.unicodeScalars.allSatisfy {
            switch $0.value {
            case 10, 32...126, 0x00A0...0x00AC, 0x00AE...0x00FF,
                 0x2013...0x2014, 0x2018...0x2019, 0x201C...0x201D, 0x2026: return true
            default: return false
            }
        }
    }

    let fit: JournalBubbleText.Fit

    init?(_ string: NSAttributedString, width: CGFloat, minimum: CGFloat, stamp: CGFloat) {
        storage.textStorage = NSTextStorage(attributedString: string)
        container.lineFragmentPadding = 0
        manager.textContainer = container
        storage.addTextLayoutManager(manager)
        fit = JournalBubbleText.fit(limit: width, minimum: minimum, stamp: stamp, prose: string.string) {
            [manager, container] proposed in
            container.size.width = proposed
            return JournalBubbleText.lines(in: manager, minimumHeight: 0, rightToLeft: false)
        }
        // Cap each backing layer. A rejected narrower fit must be
        // restored before either painting or locating a search match.
        guard fit.height > 0, fit.height <= 640 else { return nil }
        if container.size.width != fit.width { container.size.width = fit.width }
    }

    func segments(_ match: NSRange, visit: (CGRect) -> Void) {
        guard let start = storage.location(storage.documentRange.location, offsetBy: match.location),
              let end = storage.location(start, offsetBy: match.length),
              let range = NSTextRange(location: start, end: end) else { return }
        manager.enumerateTextSegments(in: range, type: .selection, options: [.rangeNotRequired]) { _, rect, _, _ in
            if !rect.isEmpty { visit(rect) }
            return true
        }
    }

    func draw(in context: CGContext) {
        manager.enumerateTextLayoutFragments(from: nil, options: [.ensuresLayout]) { fragment in
            fragment.draw(at: fragment.layoutFragmentFrame.origin, in: context)
            return true
        }
    }
}

private final class JournalTextCanvas: UIView {
    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isOpaque = false
        accessibilityTraits = .staticText
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (view: JournalTextCanvas, _) in
            view.setNeedsDisplay()
        }
    }
    required init?(coder: NSCoder) { fatalError() }

    var prose: JournalProse? {
        didSet { if oldValue !== prose { setNeedsDisplay() } }
    }

    override func draw(_ rect: CGRect) {
        guard let context = UIGraphicsGetCurrentContext() else { return }
        prose?.draw(in: context)
    }
}

private extension JournalBubbleText {
    static func lines(in layout: NSTextLayoutManager, minimumHeight: CGFloat,
                      rightToLeft: @autoclosure () -> Bool) -> Self {
        var widest: CGFloat = 0, maxY: CGFloat = 0
        var count = 0, range = NSRange()
        var last = CGRect.zero
        layout.enumerateTextLayoutFragments(from: nil, options: [.ensuresLayout, .ensuresExtraLineFragment]) { fragment in
            let frame = fragment.layoutFragmentFrame
            maxY = max(maxY, frame.maxY)
            for line in fragment.textLineFragments {
                // TextKit may append an empty insertion line. It can
                // contribute height but never replace the last glyph.
                guard line.characterRange.length > 0, line.typographicBounds.width > 0 else { continue }
                count += 1
                range = line.characterRange
                last = line.typographicBounds.offsetBy(dx: frame.minX, dy: frame.minY)
                // A right-aligned paragraph's origin is not part of its intrinsic width.
                widest = max(widest, last.width)
                maxY = max(maxY, last.maxY)
            }
            return true
        }
        let rtl = last.isEmpty || last.minX > 0.5 || rightToLeft()
        return .init(widest: widest, trailing: ceil(last.maxX), height: ceil(max(maxY, minimumHeight)),
                     lines: count, rtl: rtl, last: range)
    }
}

// Leave the pan and long press on the table except on a real link.
private final class JournalText: UITextView {
    static func message() -> JournalText {
        #if DAMAI_JOURNAL_BENCHMARK && targetEnvironment(simulator)
        JournalBenchmark.textViews += 1
        #endif
        let label = JournalText(frame: .zero, textContainer: nil)
        label.isEditable = false
        label.isSelectable = true
        label.isScrollEnabled = false
        label.backgroundColor = .clear
        label.contentInsetAdjustmentBehavior = .never
        label.textContainerInset = .zero
        label.textContainer.lineFragmentPadding = 0
        label.linkTextAttributes = [.foregroundColor: JournalChrome.action, .underlineStyle: NSUnderlineStyle.single.rawValue]
        return label
    }
    var linkRanges = [NSRange]()

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        guard bounds.contains(point), !linkRanges.isEmpty else { return false }
        // Insertion positions snap to line ends and can redirect a tap on
        // whitespace to a URL. Only the link's actual line fragments count.
        guard let layout = textLayoutManager, let content = layout.textContentManager else { return false }
        for range in linkRanges {
            guard let start = content.location(content.documentRange.location, offsetBy: range.location),
                  let end = content.location(start, offsetBy: range.length),
                  let span = NSTextRange(location: start, end: end) else { continue }
            var found = false
            layout.enumerateTextSegments(in: span, type: .standard, options: [.rangeNotRequired]) { _, rect, _, _ in
                found = rect.contains(point)
                return !found
            }
            if found { return true }
        }
        return false
    }
}

// Keep the visible date compact. The surrounding air belongs to its
// button so a moving date is still easy to tap with a thumb.
final class JournalDatePill: UIControl {
    private let label = UILabel()
    var caption: String? {
        didSet {
            label.text = caption
            accessibilityLabel = caption
        }
    }

    init(floating: Bool = false) {
        super.init(frame: .zero)
        // Unlike an inline day, a pinned day must obscure the text moving below it.
        label.backgroundColor = floating ? JournalChrome.dayFill.withAlphaComponent(0.98) : JournalChrome.dayFill
        label.layer.cornerRadius = 11
        label.clipsToBounds = true
        label.textColor = JournalChrome.dayInk
        label.font = .systemFont(ofSize: 13, weight: .semibold)
        label.textAlignment = .center
        addSubview(label)
        isAccessibilityElement = true
        accessibilityTraits = .button
        accessibilityHint = "Jump to date"
        accessibilityIdentifier = "journal.day"
    }
    required init?(coder: NSCoder) { fatalError() }
    func position(center: CGFloat, top: CGFloat) {
        let width = ceil(label.intrinsicContentSize.width + 21)
        let target = CGRect(x: floor(center - width/2) - 6, y: top - 8, width: width + 12, height: 38)
        if frame != target { frame = target }
        label.frame = CGRect(x: 6, y: 8, width: width, height: 22)
    }
    override var isHighlighted: Bool {
        didSet { label.alpha = isHighlighted ? 0.55 : 1 }
    }
}

// React during the recognizer's possible phase, without claiming the touch
// from a scrolling list, a link or the horizontal reply gesture. Scaling a
// presentation layer leaves hit testing and the snapshot's geometry intact.
private final class JournalHold: UILongPressGestureRecognizer {
    private static let key = "journalPressure"

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        super.touchesBegan(touches, with: event)
        guard state == .possible, let view, JournalChrome.moving,
              !UIAccessibility.isVoiceOverRunning else { return }
        let layer = view.layer
        let extent = max(1, max(view.bounds.width, view.bounds.height))
        let down = CABasicAnimation(keyPath: "transform.scale")
        down.fromValue = 1
        down.toValue = 1 - min(0.055, 11 / extent)
        down.beginTime = layer.convertTime(CACurrentMediaTime(), from: nil) + 0.12
        down.duration = max(0.01, minimumPressDuration - 0.12)
        down.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        down.fillMode = .forwards
        down.isRemovedOnCompletion = false
        layer.add(down, forKey: Self.key)
    }

    static func takeScale(_ view: UIView) -> CGFloat {
        let layer = view.layer
        guard layer.animation(forKey: key) != nil else { return 1 }
        let scale = layer.presentation()?.transform.m11 ?? 1
        layer.removeAnimation(forKey: key)
        return max(0.9, min(1, scale))
    }

    override func reset() {
        super.reset()
        guard let view else { return }
        let scale = Self.takeScale(view)
        guard scale < 1, JournalChrome.moving, view.window != nil else { return }
        let release = CABasicAnimation(keyPath: "transform.scale")
        release.fromValue = scale
        release.toValue = 1
        release.duration = 0.15
        release.timingFunction = CAMediaTimingFunction(name: .easeOut)
        view.layer.add(release, forKey: Self.key)
    }
}

final class JournalCell: UITableViewCell, UITextViewDelegate {
    let bubble = UIView()
    private let shape = CAShapeLayer()
    private lazy var swipe = JournalSwipe(bubble)
    private var quote: JournalQuoteButton?
    private weak var mark: CAShapeLayer?
    let day = JournalDatePill()
    private weak var timeline: JournalView?
    private let stamp = UILabel()
    private final class StampButton: UIButton {
        weak var links: UITextView?
        weak var media: UIView?
        var stamp = CGRect.zero
        override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
            guard super.point(inside: point, with: event) else { return false }
            if stamp.contains(point) { return true }
            if let links, links.point(inside: convert(point, to: links), with: event) { return false }
            if let media, media.bounds.contains(convert(point, to: media)) { return false }
            return true
        }
    }
    private let stampButton = StampButton(type: .custom)
    private let canvas = JournalTextCanvas()
    private var rich: JournalText?
    private var label: UIView { rich ?? canvas }
    private var media: UIView?
    private var layout: JournalLayout?
    var onExpand: ((JournalRecord) -> Void)?
    var onOpen: ((JournalRecord) -> Void)?
    var onURL: ((URL) -> Void)?
    weak var menuHost: UIView?
    private weak var lifted: JournalMessageMenu?
    var onLongPress: ((JournalEntry) -> [JournalMessageAction]?)?

    override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
        super.init(style: style, reuseIdentifier: reuseIdentifier)
        backgroundColor = .clear
        contentView.backgroundColor = .clear
        selectionStyle = .none
        day.addAction(UIAction { [weak self] _ in
            guard let self, let event = layout?.row.event else { return }
            timeline?.jumpToDate(event)
        }, for: .touchUpInside)
        contentView.addSubview(day)
        contentView.addSubview(bubble)
        bubble.layer.addSublayer(shape)
        _ = swipe
        bubble.addSubview(canvas)
        bubble.addSubview(stamp)
        stamp.isAccessibilityElement = false
        bubble.addSubview(stampButton)
        stampButton.accessibilityIdentifier = "journal.entryActions"
        stampButton.addAction(UIAction { [weak self] _ in _ = self?.presentActions() }, for: .touchUpInside)
        stamp.clipsToBounds = true
        stamp.adjustsFontSizeToFitWidth = true
        stamp.textAlignment = .center
        let press = JournalHold(target: self, action: #selector(hold(_:)))
        press.minimumPressDuration = 0.36
        press.allowableMovement = 10
        bubble.addGestureRecognizer(press)
        let secondary = UITapGestureRecognizer(target: self, action: #selector(secondaryClick))
        secondary.buttonMaskRequired = .secondary
        bubble.addGestureRecognizer(secondary)
        let read = UITapGestureRecognizer(target: self, action: #selector(expand(_:)))
        read.cancelsTouchesInView = false
        bubble.addGestureRecognizer(read)
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (cell: JournalCell, _) in
            cell.shape.fillColor = JournalChrome.bubble.resolvedColor(with: cell.traitCollection).cgColor
        }
    }

    required init?(coder: NSCoder) { fatalError() }

    // Use TextKit's rendered line fragments so wrapped, bidirectional and
    // linked text keep the exact geometry used by the native text view.
    private func passage(_ result: JournalPassage) -> UIBezierPath? {
        let match = result.range
        guard !label.isHidden, let layout, layout.row.event.id == result.revision,
              layout.badge == nil, NSMaxRange(match) <= layout.text.length else { return nil }
        let path = UIBezierPath()
        func append(_ rect: CGRect) {
            let frame = self.label.convert(rect, to: bubble).insetBy(dx: -1.5, dy: 0)
            path.append(UIBezierPath(roundedRect: frame, cornerRadius: 3.5))
        }
        if let prose = layout.prose {
            prose.segments(match, visit: append)
            return path.isEmpty ? nil : path
        }
        guard let label = rich,
              let start = label.position(from: label.beginningOfDocument, offset: match.location),
              let end = label.position(from: start, offset: match.length),
              let range = label.textRange(from: start, to: end) else { return nil }
        label.layoutIfNeeded()
        for fragment in label.selectionRects(for: range) where !fragment.rect.isEmpty {
            append(fragment.rect)
        }
        return path.isEmpty ? nil : path
    }

    func passageCenter(_ result: JournalPassage) -> CGFloat? {
        guard let path = passage(result) else { return nil }
        return bubble.convert(path.bounds, to: self).midY
    }

    func indicate(_ result: JournalPassage? = nil) {
        guard let path = shape.path else { return }
        mark?.removeFromSuperlayer()
        let textAvailable = !label.isHidden && label.isAccessibilityElement
        let control = (media as? JournalSound)?.readingOrder.first ?? stamp
        let focus: UIView = textAvailable ? label : control
        if let result, let hit = passage(result) {
            mark = JournalChrome.indicate(in: bubble, path: hit.cgPath, focus: focus, above: shape)
        } else {
            mark = JournalChrome.indicate(in: bubble, path: path, focus: focus)
        }
    }

    override func prepareForReuse() {
        super.prepareForReuse()
        _ = JournalHold.takeScale(bubble)
        lifted?.cancel()
        day.alpha = 1
        menuHost = nil
        timeline = nil
        mark?.removeFromSuperlayer()
        layout = nil
        canvas.prose = nil
        swipe.clear()
        quote?.display(nil, host: nil)
        stampButton.accessibilityCustomActions = nil
        for target in [layer, bubble.layer, shape, stamp.layer, label.layer] {
            target.removeAnimation(forKey: "transcript")
        }
        label.layer.removeAnimation(forKey: "speechOpacity")
        onOpen = nil
        onExpand = nil
        label.accessibilityCustomActions = nil
        accessibilityElements = nil
        onURL = nil
        onLongPress = nil
        releaseMedia()
    }

    @objc private func expand(_ gesture: UITapGestureRecognizer) {
        guard let layout, layout.badge != nil, layout.messageFrame.contains(gesture.location(in: bubble)),
              !label.point(inside: gesture.location(in: label), with: nil) else { return }
        onExpand?(layout.row.event)
    }

    func textView(_ textView: UITextView, primaryActionFor textItem: UITextItem,
                  defaultAction: UIAction) -> UIAction? {
        guard case .link(let url) = textItem.content else { return defaultAction }
        return UIAction { [weak self] _ in self?.onURL?(url) }
    }

    private func releaseMedia() {
        (media as? JournalGallery)?.clear()
        media?.removeFromSuperview()
        media = nil
    }

    // Commit the new layout once, then let Core Animation move the visible
    // rows together. No height measurements on animation frames.
    func animateTranscript(from previous: JournalLayout?, shift: CGFloat) {
        func slide(_ layer: CALayer, _ x: CGFloat, _ y: CGFloat) {
            let motion = CABasicAnimation(keyPath: "position")
            motion.fromValue = CGPoint(x: x, y: y)
            motion.toValue = CGPoint.zero
            motion.isAdditive = true
            motion.duration = 0.24
            motion.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.8, 0.2, 1)
            layer.add(motion, forKey: "transcript")
        }
        slide(layer, 0, shift)
        guard let previous, let layout else { return }
        slide(bubble.layer, previous.bubbleFrame.minX - layout.bubbleFrame.minX, 0)
        let outline = CABasicAnimation(keyPath: "path")
        outline.fromValue = previous.outline().cgPath
        outline.toValue = shape.path
        outline.duration = 0.24
        outline.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.8, 0.2, 1)
        shape.add(outline, forKey: "transcript")
        slide(stamp.layer, previous.stampFrame.midX - layout.stampFrame.midX,
              previous.stampFrame.midY - layout.stampFrame.midY)
        guard !label.isHidden else { return }
        slide(label.layer, 0, layout.transcriptVisible ? 7 : -5)
        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = 0
        fade.toValue = 1
        fade.duration = 0.16
        label.layer.add(fade, forKey: "speechOpacity")
    }

    func retryMissingContent() {
        (media as? JournalGallery)?.retryPhotos()
        quote?.retry()
    }

    func display(_ layout: JournalLayout, store: JournalLocal, host: JournalView) {
        #if DAMAI_JOURNAL_BENCHMARK && targetEnvironment(simulator)
        JournalBenchmark.displays += 1
        #endif
        let event = layout.row.event
        let prior = self.layout?.row.event
        let reuse = prior?.id == event.id && self.layout?.previewURL == layout.previewURL
        if !reuse {
            _ = JournalHold.takeScale(bubble)
            lifted?.cancel()
        }
        let sameRecording = event.body.kind == .voice && prior?.message == event.message &&
            prior?.body.kind == .voice && prior?.body.file == event.body.file &&
            prior?.body.duration == event.body.duration && prior?.body.peaks == event.body.peaks
        if !reuse || layout.bubbleFrame != self.layout?.bubbleFrame { mark?.removeFromSuperlayer() }
        self.layout = layout
        let body = event.body
        timeline = host
        day.caption = layout.day
        day.isHidden = layout.day == nil
        if layout.day != nil {
            day.position(center: layout.columnWidth/2, top: 8)
        }
        swipe.bind(event, to: host)
        bubble.bounds = CGRect(origin: .zero, size: layout.bubbleFrame.size)
        bubble.center = CGPoint(x: layout.bubbleFrame.midX, y: layout.bubbleFrame.midY)
        if let reply = event.reply {
            let target = quote ?? JournalQuoteButton(composer: false)
            if quote == nil { bubble.addSubview(target); quote = target }
            target.frame = layout.quoteFrame
            target.display(reply, host: host)
        } else { quote?.display(nil, host: nil) }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        shape.frame = bubble.bounds
        shape.path = layout.outline().cgPath
        shape.fillColor = JournalChrome.bubble.resolvedColor(with: traitCollection).cgColor
        CATransaction.commit()
        canvas.prose = layout.prose
        if !layout.usesTextView {
            rich?.removeFromSuperview()
            rich = nil
            canvas.isHidden = layout.text.length == 0
            canvas.frame = layout.messageFrame
        } else {
            canvas.isHidden = true
            let text = rich ?? JournalText.message()
            if rich == nil {
                rich = text
                text.delegate = self
                bubble.insertSubview(text, belowSubview: stamp)
            }
            if !reuse || text.attributedText != layout.text { text.attributedText = layout.text }
            text.frame = layout.messageFrame
            text.linkRanges = layout.linkRanges
        }
        let label = self.label
        // A non-scrolling UITextView that delegates all its hit testing to
        // the bubble may disappear from the accessibility tree. Keep actual
        // links exposed as separate system text items.
        label.accessibilityIdentifier = "journal.text"
        label.isAccessibilityElement = layout.linkRanges.isEmpty
        label.accessibilityLabel = layout.linkRanges.isEmpty ? layout.text.string : nil
        if let badge = layout.badge {
            label.accessibilityCustomActions = [UIAccessibilityCustomAction(name: badge) { [weak self] _ in
                guard let self, event.id == self.layout?.row.event.id, let onExpand else { return false }
                onExpand(event)
                return true
            }]
        } else { label.accessibilityCustomActions = nil }
        stamp.font = layout.clockFont
        stamp.text = layout.time
        stamp.frame = layout.stampFrame
        stampButton.accessibilityLabel = "Entry actions, " + layout.time
        // Expand into the trailing inset, never over a live link or media control.
        let target = layout.stampFrame
        stampButton.frame = CGRect(x: target.minX, y: max(0, target.maxY - 39),
                                   width: max(44, target.width + 8), height: 44)
        stampButton.stamp = target.offsetBy(dx: -stampButton.frame.minX, dy: -stampButton.frame.minY).insetBy(dx: -4, dy: -4)
        stamp.textColor = layout.overlay ? .white : JournalChrome.time
        stamp.backgroundColor = layout.overlay ? UIColor.black.withAlphaComponent(0.58) : .clear
        stamp.layer.cornerRadius = layout.overlay ? layout.stampFrame.height / 2 : 0
        if !reuse && !sameRecording {
            releaseMedia()
            switch body.kind {
            case .text:
                if let url = layout.previewURL {
                    let card = JournalPreviewCard(frame: layout.mediaFrame)
                    card.showLink(url, session: host.webPreviews)
                    card.addAction(UIAction { [weak self, weak card] _ in
                        guard let self, let card, let current = self.layout, self.media === card,
                              current.previewURL == url else { return }
                        if card.ready { onURL?(url) }
                        else { timeline?.offerPreview(for: current.row, urls: [url]) }
                    }, for: .touchUpInside)
                    media = card
                }
            case .photos, .place:
                let gallery = JournalGallery(frame: layout.mediaFrame)
                gallery.show(body, store: store, host: host, previewPin: host.previewsPin(event))
                media = gallery
            case .voice:
                let player = JournalSound(frame: layout.mediaFrame)
                player.show(event, store: store, playback: host.playback)
                media = player
            case .document:
                let button = JournalPreviewCard(frame: layout.mediaFrame)
                button.addAction(UIAction { [weak self] _ in self?.onOpen?(event) }, for: .touchUpInside)
                media = button
            }
            if let media { bubble.insertSubview(media, belowSubview: stamp) }
        }
        media?.frame = layout.mediaFrame
        stampButton.media = media
        stampButton.links = rich
        if body.kind == .document { (media as? JournalPreviewCard)?.show(body, traits: traitCollection) }
        let replyAction = UIAccessibilityCustomAction(name: "Reply") { [weak host, weak self] _ in
            guard let host, host.canReply, self?.layout?.row.event.id == event.id else { return false }
            host.reply(to: event)
            return true
        }
        let focus: UIView = label.isHidden || !label.isAccessibilityElement ? stampButton : label
        stampButton.accessibilityCustomActions = nil
        let actions = UIAccessibilityCustomAction(name: "Entry actions") { [weak self] _ in
            self?.presentActions() ?? false
        }
        focus.accessibilityCustomActions = (focus.accessibilityCustomActions ?? []) + [replyAction, actions]
        if let player = media as? JournalSound {
            player.setTranscription(layout.row, host: host, expanded: layout.transcriptVisible)
            // UITableView caches the controls of a captionless recording.
            // Rebuild the VoiceOver order when its transcript appears.
            var reading: [UIView] = day.isHidden ? [] : [day]
            if let quote, !quote.isHidden { reading.append(quote) }
            reading.append(contentsOf: player.readingOrder)
            if !label.isHidden { reading.append(label) }
            reading.append(stampButton)
            accessibilityElements = reading
        } else { accessibilityElements = nil }
        bubble.accessibilityIdentifier = "journal.bubble"
        bubble.accessibilityCustomActions = [replyAction, actions]
    }
}

extension JournalCell {
    @objc private func hold(_ gesture: UILongPressGestureRecognizer) {
        guard let window = bubble.window else { return }
        switch gesture.state {
        case .began:
            let point = gesture.location(in: window)
            if presentActions(at: point) { lifted?.startTracking(point) }
        case .changed: lifted?.track(gesture.location(in: window))
        case .ended: lifted?.release()
        case .failed, .cancelled: lifted?.close()
        default: break
        }
    }

    @objc private func secondaryClick() { _ = presentActions() }

    private func presentActions(at point: CGPoint? = nil) -> Bool {
        guard let layout, let menuHost, let window = bubble.window, lifted == nil,
              let actions = onLongPress?(layout.row), !actions.isEmpty else { return false }
        let menu = JournalMessageMenu(source: bubble, host: menuHost, actions: actions)
        lifted = menu
        return menu.open(in: window, press: point, scale: JournalHold.takeScale(bubble))
    }
}

// A fixed reading order and one left edge for both a notebook entry and
// a web preview. The complete document stays in its editor and VoiceOver.
final class JournalPreviewCard: UIButton {
    struct Metrics {
        let title: UIFont
        let text: UIFont
        let detail: UIFont
        let titleHeight: CGFloat
        let excerptHeight: CGFloat
        let footerHeight: CGFloat
        let bodyHeight: CGFloat
        var height: CGFloat { bodyHeight + 5 + footerHeight }
        var linkHeight: CGFloat { 16 + 2 * titleHeight + footerHeight }
        var compactHeight: CGFloat { max(48, 14 + titleHeight + footerHeight) }

        init(_ traits: UITraitCollection, width: CGFloat, excerpt: String) {
            func scaled(_ size: CGFloat, _ weight: UIFont.Weight) -> UIFont {
                UIFontMetrics(forTextStyle: .body).scaledFont(for: .systemFont(ofSize: size, weight: weight),
                    maximumPointSize: size * 1.48, compatibleWith: traits)
            }
            let heading = scaled(15.5, .semibold), body = scaled(14.5, .regular), label = scaled(12, .medium)
            title = heading
            text = body
            detail = label
            titleHeight = ceil(heading.lineHeight)
            footerHeight = ceil(label.lineHeight)
            let measured = (excerpt as NSString).boundingRect(
                with: CGSize(width: max(1, width - 22), height: .greatestFiniteMagnitude),
                options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: [.font: body], context: nil)
            excerptHeight = excerpt.isEmpty ? 0 : min(ceil(measured.height), ceil(body.lineHeight) * 2)
            bodyHeight = 14 + titleHeight + (excerptHeight > 0 ? 2 + excerptHeight : 0)
        }
    }

    private let background = UIView()
    private let rule = UIView()
    private let name = UILabel(), excerpt = UILabel(), detail = UILabel()
    private let icon = UIImageView()
    private var metrics: Metrics?
    private var lookup: Task<Void, Never>?
    private(set) var link: URL?
    private var offer = false
    private var compact = false
    private(set) var ready = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        isAccessibilityElement = true
        accessibilityTraits = .button
        accessibilityIdentifier = "journal.openDocument"
        background.backgroundColor = JournalChrome.action.withAlphaComponent(0.065)
        background.layer.cornerRadius = 8
        background.layer.cornerCurve = .continuous
        rule.backgroundColor = JournalChrome.action.withAlphaComponent(0.72)
        rule.layer.cornerRadius = 1.5
        name.textColor = JournalChrome.ink
        name.lineBreakMode = .byTruncatingTail
        excerpt.numberOfLines = 2
        excerpt.textColor = JournalChrome.ink.withAlphaComponent(0.78)
        excerpt.lineBreakMode = .byTruncatingTail
        detail.textColor = JournalChrome.secondary
        icon.contentMode = .scaleAspectFit
        icon.tintColor = JournalChrome.secondary
        for part in [background, rule, name, excerpt, icon, detail] {
            part.isUserInteractionEnabled = false
            addSubview(part)
        }
    }
    required init?(coder: NSCoder) { fatalError() }

    func show(_ body: JournalBody, traits: UITraitCollection) {
        let m = Metrics(traits, width: bounds.width, excerpt: body.text)
        metrics = m
        name.text = body.title
        name.font = m.title
        excerpt.text = body.text
        excerpt.font = m.text
        icon.image = JournalChrome.symbol("doc.text", size: 11.5, weight: .medium)
        detail.font = m.detail
        detail.text = "Document"
        accessibilityLabel = body.title
        accessibilityValue = body.text
        accessibilityHint = "Open document"
        setNeedsLayout()
    }

    deinit { lookup?.cancel() }

    func clearLink() {
        lookup?.cancel()
        lookup = nil
        menu = nil
        link = nil
        ready = false
        icon.image = nil
    }

    func showLink(_ url: URL, session: JournalPreviewSession, compact: Bool = false, offer: Bool = false) {
        guard url != link || self.offer != offer || self.compact != compact else { return }
        clearLink()
        link = url
        self.offer = offer
        self.compact = compact
        accessibilityIdentifier = compact ? "journal.composePreview" : "journal.linkPreview"
        name.numberOfLines = compact ? 1 : 2
        detail.text = url.host?.lowercased()
        detail.lineBreakMode = .byTruncatingHead
        excerpt.isHidden = true
        if offer { showTitle("Add preview", image: nil) }
        else { lookup = session.observe(self, url: url) }
    }

    func resolve(_ url: URL, preview: JournalLinkPreview?, loading: Bool) {
        guard link == url, !offer else { return }
        lookup?.cancel()
        lookup = nil
        ready = preview != nil
        showTitle(preview?.title ?? (loading ? "Loading preview…" : "Load preview"),
                  image: preview?.thumbnail.flatMap { UIImage(data: $0) })
        if !compact { isEnabled = !loading }
    }

    private func showTitle(_ title: String, image: UIImage?) {
        name.text = title
        icon.image = image
        icon.layer.cornerRadius = 6
        icon.clipsToBounds = true
        icon.contentMode = .scaleAspectFill
        accessibilityLabel = title
        accessibilityValue = detail.text
        accessibilityHint = compact ? "Choose a link to preview" : ready ? "Open link" : "Choose whether to contact this site"
        setNeedsLayout()
    }

    private func layoutLink() {
        let m = Metrics(traitCollection, width: bounds.width, excerpt: "")
        let w = bounds.width, h = bounds.height
        background.frame = bounds
        rule.frame = CGRect(x: 0, y: 0, width: 3, height: h)
        let side = icon.image == nil || w < 176 ? 0 : min(52, max(0, h - 12))
        icon.frame = CGRect(x: w - side - 6, y: (h - side)/2, width: side, height: side)
        let width = max(1, w - 22 - (side > 0 ? side + 4 : 0))
        name.font = m.title
        detail.font = m.detail
        let measured = name.sizeThatFits(CGSize(width: width, height: m.titleHeight * 2)).height
        let height = compact ? m.titleHeight : min(m.titleHeight * 2, max(m.titleHeight, ceil(measured)))
        let top = floor((h - height - 2 - m.footerHeight)/2)
        name.frame = CGRect(x: 12, y: top, width: width, height: height)
        detail.frame = CGRect(x: 12, y: name.frame.maxY + 2, width: width, height: m.footerHeight)
    }

    override var isHighlighted: Bool {
        didSet { background.backgroundColor = JournalChrome.action.withAlphaComponent(isHighlighted ? 0.14 : 0.065) }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        if link != nil { layoutLink(); return }
        guard let m = metrics else { return }
        let w = bounds.width
        background.frame = CGRect(x: 0, y: 0, width: w, height: m.bodyHeight)
        rule.frame = CGRect(x: 0, y: 0, width: 3, height: m.bodyHeight)
        name.frame = CGRect(x: 12, y: 7, width: max(1, w - 22), height: m.titleHeight)
        excerpt.frame = CGRect(x: 12, y: name.frame.maxY + 2, width: name.frame.width, height: m.excerptHeight)
        let size = ceil(m.detail.pointSize)
        icon.frame = CGRect(x: 0, y: bounds.height - m.footerHeight, width: size, height: m.footerHeight)
        detail.frame = CGRect(x: size + 4, y: icon.frame.minY, width: max(0, w - size - 4), height: m.footerHeight)
    }
}
#endif

import Foundation

// In a short landscape viewport, stacking a quotation, an album and a
// multiline caption can put Cancel above the top of the screen. Use the
// spare width first, then scroll only the editable text within its budget.
struct JournalComposerBands {
    var quoteWidth: CGFloat = 0
    var attachmentX: CGFloat = 0
    var attachmentY: CGFloat = 0
    var attachmentWidth: CGFloat = 0
    var textX: CGFloat = 0
    var textY: CGFloat = 0
    var minimumHeight: CGFloat = 0
    var textLimit: CGFloat = 120

    init(width: CGFloat, room: CGFloat, quote: CGFloat, media: CGFloat, compact: Bool) {
        let pair = quote > 0 && media > 0
        let parallel = pair && width >= 312 && room < quote + media + 64
        let above = parallel ? max(quote, media) : quote + media
        let inline = above > 0 && width >= (pair ? 464 : 338) && room < above + 44
        let band = inline ? min(width - 160, pair ? 390 : 222) : width
        quoteWidth = parallel ? floor(band * 0.46) : band
        attachmentX = parallel ? quoteWidth : 0
        attachmentWidth = band - attachmentX
        attachmentY = parallel ? 0 : quote
        textX = inline ? band : 0
        textY = inline ? 0 : above
        minimumHeight = above
        textLimit = max(24, min(compact ? 70 : 120, room - textY - 20))
    }

    func height(text: CGFloat) -> CGFloat { max(minimumHeight, textY + text) }
}

#if os(iOS)
import UIKit

// Audio buffers may arrive in bursts. Anchor the path to sample time, then
// move a single layer at display cadence under a stationary recording head.
private final class JournalLiveWave: UIView {
    private final class Driver: NSObject {
        weak var wave: JournalLiveWave?
        @MainActor @objc func frame(_ link: CADisplayLink) {
            guard let wave else { link.invalidate(); return }
            wave.drawFrame(link.targetTimestamp)
        }
    }
    private let ink = CAShapeLayer()
    private let head = CALayer()
    private let trace = MotionTrace("Recording")
    private var link: CADisplayLink?
    private var values = [Double]()
    private var clock = JournalWaveClock()
    private let pitch: CGFloat = 3.25

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        clipsToBounds = true
        ink.anchorPoint = .zero
        layer.addSublayer(ink)
        layer.addSublayer(head)
        registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitAccessibilityContrast.self]) {
            (view: JournalLiveWave, _) in view.setNeedsLayout()
        }
    }
    required init?(coder: NSCoder) { fatalError() }

    func append(_ points: [Double]) {
        guard !points.isEmpty else { return }
        clock.append(points.count, at: CACurrentMediaTime())
        values += points
        if values.count > 400 { values.removeFirst(values.count - 400) }
        start()
        setNeedsLayout()
    }

    private func start() {
        guard link == nil, window != nil, !values.isEmpty else { return }
        trace.begin(in: self)
        let driver = Driver()
        driver.wave = self
        let display = CADisplayLink(target: driver, selector: #selector(Driver.frame(_:)))
        let hz = Float(window?.windowScene?.screen.maximumFramesPerSecond ?? 60)
        display.preferredFrameRateRange = CAFrameRateRange(minimum: min(60, hz), maximum: hz, preferred: hz)
        display.add(to: .main, forMode: .common)
        link = display
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window != nil { start() } else { stop() }
    }

    func stop() {
        trace.end()
        link?.invalidate()
        link = nil
    }

    func reset() {
        stop()
        clock = JournalWaveClock()
        values.removeAll(keepingCapacity: true)
        ink.path = nil
    }

    private func drawFrame(_ time: Double) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        ink.position = CGPoint(x: bounds.width - ink.bounds.width + pitch * clock.offset(at: time), y: 0)
        CATransaction.commit()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard !bounds.isEmpty else { return }
        let scale = max(1, traitCollection.displayScale)
        let stroke = (1.5 * scale).rounded() / scale
        let span = min(values.count, Int(ceil(bounds.width / pitch)) + 12)
        let path = CGMutablePath()
        for (index, point) in values.suffix(span).enumerated() {
            let h = max(stroke, ((bounds.height - 4) * point * scale).rounded() / scale)
            let rect = CGRect(x: CGFloat(index) * pitch, y: bounds.midY - h / 2, width: stroke, height: h)
            path.addRoundedRect(in: rect, cornerWidth: stroke / 2, cornerHeight: stroke / 2)
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        ink.contentsScale = scale
        ink.path = path
        ink.bounds = CGRect(x: 0, y: 0, width: CGFloat(span) * pitch, height: bounds.height)
        ink.fillColor = UIColor.systemRed.resolvedColor(with: traitCollection).cgColor
        head.backgroundColor = ink.fillColor
        head.frame = CGRect(x: bounds.width - stroke, y: 0, width: stroke, height: bounds.height)
        head.cornerRadius = stroke / 2
        drawFrame(link?.targetTimestamp ?? CACurrentMediaTime())
        CATransaction.commit()
    }
}


enum JournalAction {
    case photos, camera, location, document
}

final class JournalComposer: UIView, UITextViewDelegate, UITextFieldDelegate {
    let attachment = JournalChrome.button("paperclip", "Add to Journal", "journal.add", size: 17, glass: false, weight: .regular)
    private let voice = JournalChrome.button("mic", "Record voice message", "journal.mic", size: 18, glass: false, weight: .regular)
    let field = UITextView(frame: .zero, textContainer: nil)
    private let placeholder = UILabel()
    // Let UIKit blend the three surfaces. Plain buttons inside each
    // surface avoid layering a second material over the first.
    private let glass: UIVisualEffectView = {
        if #available(iOS 26, *) {
            let group = UIGlassContainerEffect()
            group.spacing = 7
            return UIVisualEffectView(effect: group)
        }
        return UIVisualEffectView(effect: nil)
    }()
    private let addSurface = JournalChrome.glass(true)
    private let surface = JournalChrome.glass(true)
    private let micSurface = JournalChrome.glass(true)
    private var micOffset = CGPoint.zero
    private let send = JournalChrome.button("arrow.up", "Send", "journal.send", size: 17, glass: false, weight: .semibold)
    let quote = JournalQuoteButton(composer: true)
    private let unquote = JournalChrome.button("xmark.circle.fill", "Cancel reply", "journal.reply.cancel", size: 16, glass: false)
    private var quoteHeight: CGFloat = 0
    private let linkCard = JournalPreviewCard(frame: .zero)
    private let hideLink = JournalChrome.button("xmark.circle.fill", "Hide link preview", "journal.hidePreview", size: 16, glass: false)
    private var linkScan: Task<Void, Never>?
    private var linkHeight: CGFloat = 0
    private weak var linkOwner: JournalWriter?
    private var bands = JournalComposerBands(width: 0, room: 0, quote: 0, media: 0, compact: false)
    private let preview = UILabel()
    private let place = UITextField()
    private let pin = JournalChrome.button("mappin.circle.fill", "Move pin", "journal.movePin", size: 23, glass: false)
    var labelChanged: ((String?) -> Void)?
    private let previewIcon = UIImageView()
    private let cancel = JournalChrome.button("xmark.circle.fill", "Remove attachment", "journal.remove", size: 16, glass: false)
    private let playback = JournalSound(frame: .zero)
    let album = JournalAlbum(frame: .zero)
    weak var host: JournalView?
    var activeWriter: (() -> JournalWriter?)?
    private let loading = JournalImportStop(type: .system)
    var stopImport: (() -> Void)?
    private var showProgress: Task<Void, Never>?
    private let voiceLabel = UILabel()
    private let wave = JournalLiveWave()
    private let words = UILabel()
    private let textClip = UIView()
    private var ticks = 0
    private var lastSecond = 0
    private let cancelVoice = JournalChrome.button("trash", "Discard recording", "journal.discard", size: 17, glass: false)
    private var outgoing = false
    private var pending = false
    private var acceptsTyping = false
    private var editing = false
    private var media = false
    private var previewHeight: CGFloat = 0
    private var textHeight: CGFloat = 44
    private var hold: UILongPressGestureRecognizer!
    private var origin = CGPoint.zero
    private var locked = false
    private var discarding = false {
        didSet {
            guard oldValue != discarding else { return }
            cancelVoice.configuration?.image = JournalChrome.symbol(discarding ? "trash.fill" : "trash", size: 17)
        }
    }
    private(set) var isRecording = false
    private var fieldWidth: CGFloat = 0
    private var limit: CGFloat = 140
    private var fieldSize: CGSize { CGSize(width: fieldWidth, height: textHeight) }
    private var lastFit: (width: CGFloat, font: UIFont?, height: CGFloat)?
    private var inset: CGFloat = 12
    var changed: ((String) -> Void)?
    var resized: (() -> Void)?
    var onSend: (() -> Void)?
    var openTray: (() -> Void)?
    var picked: ((JournalAction) -> Void)?
    var remove: (() -> Void)?
    var voiceStart: (() -> Void)?
    var voiceEnd: ((Bool) -> Void)?
    var onFocus: (() -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        addSubview(glass)
        for part in [addSurface, surface, micSurface] { glass.contentView.addSubview(part) }
        addSurface.contentView.addSubview(attachment)
        addSurface.contentView.addSubview(cancelVoice)
        micSurface.contentView.addSubview(voice)
        playback.isHidden = true
        album.isHidden = true
        loading.configure()
        loading.addAction(UIAction { [weak self] _ in
            guard let self, !loading.isHidden, showProgress != nil else { return }
            stopImport?()
        }, for: .touchUpInside)
        linkCard.showsMenuAsPrimaryAction = true
        hideLink.configuration?.baseForegroundColor = .secondaryLabel
        hideLink.addAction(UIAction { [weak self] _ in
            guard let self, let linkOwner else { return }
            host?.choosePreview(nil, owner: linkOwner)
        }, for: .touchUpInside)
        unquote.isHidden = true
        unquote.configuration?.baseForegroundColor = .secondaryLabel
        unquote.addAction(UIAction { [weak self] _ in self?.host?.cancelReply() }, for: .touchUpInside)
        for part in [field, placeholder, send, previewIcon, preview, playback, album, place, cancel, voiceLabel, loading] {
            surface.contentView.addSubview(part)
        }
        surface.contentView.addSubview(wave)
        surface.contentView.addSubview(textClip)
        textClip.clipsToBounds = true
        textClip.isUserInteractionEnabled = false
        textClip.addSubview(words)
        words.numberOfLines = 0
        words.font = .preferredFont(forTextStyle: .subheadline)
        words.adjustsFontForContentSizeCategory = true
        words.accessibilityIdentifier = "journal.liveWords"
        words.accessibilityLabel = "Live English transcript"
        wave.isHidden = true
        voiceLabel.font = UIFont.monospacedDigitSystemFont(ofSize: 15, weight: .medium)
        voiceLabel.adjustsFontSizeToFitWidth = true
        voiceLabel.textColor = .label
        voiceLabel.isHidden = true
        cancelVoice.isHidden = true

        field.delegate = self
        field.accessibilityLabel = "Message"
        field.accessibilityIdentifier = "journal.input"
        field.backgroundColor = .clear
        field.font = .preferredFont(forTextStyle: .body)
        field.adjustsFontForContentSizeCategory = true
        field.textContainer.lineFragmentPadding = 0
        // Keep the caret inside the glass. Let TextKit include the same
        // padding in its wrapped fit and in the final scrolling viewport.
        field.textContainerInset = UIEdgeInsets(top: 11, left: 2, bottom: 9, right: 2)
        field.contentInsetAdjustmentBehavior = .never
        field.isScrollEnabled = false
        field.scrollsToTop = false
        field.returnKeyType = .default
        field.autocapitalizationType = .sentences
        field.keyboardAppearance = .default
        field.enablesReturnKeyAutomatically = false
        field.allowsEditingTextAttributes = false
        placeholder.font = field.font
        placeholder.adjustsFontForContentSizeCategory = true
        placeholder.text = "Message"
        placeholder.textColor = .secondaryLabel
        placeholder.isUserInteractionEnabled = false
        place.delegate = self
        place.isHidden = true
        place.font = .preferredFont(forTextStyle: .body)
        place.adjustsFontForContentSizeCategory = true
        place.accessibilityIdentifier = "journal.placeName"
        place.accessibilityLabel = "Place name"
        place.placeholder = "Name this place"
        place.returnKeyType = .next
        place.autocapitalizationType = .words
        pin.configuration?.baseForegroundColor = JournalChrome.action
        pin.frame = CGRect(x: 0, y: 0, width: 44, height: 44)
        pin.addAction(UIAction { [weak self] _ in self?.picked?(.location) }, for: .touchUpInside)
        place.leftView = pin
        place.leftViewMode = .always
        place.addAction(UIAction { [weak self] _ in self?.field.becomeFirstResponder() }, for: .editingDidEndOnExit)
        place.addAction(UIAction { [weak self] _ in
            guard let self, place.markedTextRange == nil else { return }
            let name = place.text?.trimmingCharacters(in: .journalSpaces) ?? ""
            labelChanged?(name.isEmpty ? nil : name)
        }, for: [.editingChanged, .editingDidEnd])
        preview.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(reviewVersion)))
        preview.textColor = JournalChrome.action
        preview.font = .preferredFont(forTextStyle: .subheadline)
        previewIcon.contentMode = .scaleAspectFit
        previewIcon.tintColor = JournalChrome.action
        previewIcon.clipsToBounds = true
        previewIcon.layer.cornerRadius = 5
        cancel.configuration?.baseForegroundColor = .tertiaryLabel
        cancel.addAction(UIAction { [weak self] _ in self?.remove?() }, for: .touchUpInside)
        cancelVoice.configuration?.baseForegroundColor = .systemRed
        cancelVoice.addAction(UIAction { [weak self] _ in self?.voiceEnd?(true) }, for: .touchUpInside)
        send.configuration?.baseForegroundColor = .white
        send.configuration?.baseBackgroundColor = JournalChrome.send
        send.configuration?.background.backgroundColor = JournalChrome.send
        send.configuration?.background.backgroundInsets = NSDirectionalEdgeInsets(top: 4, leading: 4, bottom: 4, trailing: 4)
        send.addAction(UIAction { [weak self] _ in self?.submit() }, for: .touchUpInside)
        attachment.addAction(UIAction { [weak self] _ in self?.openTray?() }, for: .touchUpInside)
        voice.addAction(UIAction { [weak self] _ in self?.tapMic() }, for: .touchUpInside)
        hold = UILongPressGestureRecognizer(target: self, action: #selector(pressed(_:)))
        hold.minimumPressDuration = 0.19
        hold.allowableMovement = 32
        voice.addGestureRecognizer(hold)
        let tap = UITapGestureRecognizer(target: self, action: #selector(activate(_:)))
        tap.cancelsTouchesInView = false
        surface.contentView.addGestureRecognizer(tap)
        update(animated: false)
    }
    required init?(coder: NSCoder) { fatalError() }

    @objc private func activate(_ tap: UITapGestureRecognizer) {
        let point = tap.location(in: surface.contentView)
        guard !isRecording, !pending || acceptsTyping, !field.frame.contains(point),
              quote.isHidden || point.y >= quoteHeight || point.x >= bands.quoteWidth,
              linkCard.superview == nil || linkCard.isHidden || (!linkCard.frame.contains(point) && !hideLink.frame.contains(point)),
              album.isHidden || !album.frame.contains(point), place.isHidden || !place.frame.contains(point),
              playback.isHidden || !playback.frame.contains(point), !send.isUserInteractionEnabled || !send.frame.contains(point),
              loading.isHidden || !loading.frame.contains(point),
              cancel.isHidden || !cancel.frame.contains(point) else { return }
        field.becomeFirstResponder()
    }

    var composing: Bool { field.markedTextRange != nil || place.markedTextRange != nil }

    func suggestPlace(_ name: String) -> Bool {
        guard !place.isHidden, !place.isFirstResponder, place.markedTextRange == nil,
              place.text?.isEmpty != false else { return false }
        place.text = name
        return true
    }

    func finishComposition() {
        if field.markedTextRange != nil { field.unmarkText() }
        if place.markedTextRange != nil {
            place.unmarkText()
            place.sendActions(for: .editingChanged)
        }
    }

    private func submit() {
        guard !pending, !isRecording, !composing else { return }
        if place.isFirstResponder { field.becomeFirstResponder() }
        onSend?()
    }

    override var keyCommands: [UIKeyCommand]? {
        [UIKeyCommand(input: "\r", modifierFlags: [.command], action: #selector(sendShortcut))]
    }
    @objc private func sendShortcut() { submit() }

    private func tapMic() {
        if isRecording { voiceEnd?(false) }
        else if canRecord { locked = true; voiceStart?() }
    }

    @objc private func pressed(_ press: UILongPressGestureRecognizer) {
        // The keyboard can leave while the finger stays down. Measure in
        // the window so the moving composer cannot accidentally lock a take.
        let p = press.location(in: nil)
        switch press.state {
        case .began:
            guard canRecord else { return }
            origin = p
            locked = false
            discarding = false
            voiceStart?()
        case .changed:
            guard isRecording, !locked else { return }
            let slide = max(0, origin.x - p.x)
            let lift = max(0, origin.y - p.y)
            if lift > 74 && slide < 64 {
                locked = true
                discarding = false
                UISelectionFeedbackGenerator().selectionChanged()
                JournalChrome.animate({ self.moveMic(.zero) }, duration: 0.22)
                voice.accessibilityHint = "Tap to stop"
                return
            }
            if discarding != (slide > 82) {
                discarding = slide > 82
                UISelectionFeedbackGenerator().selectionChanged()
            }
            moveMic(JournalChrome.moving
                ? CGPoint(x: -min(64, slide * 0.55), y: -min(64, lift * 0.75)) : .zero)
        case .ended, .cancelled, .failed:
            if isRecording && !locked { voiceEnd?(discarding || press.state != .ended) }
        default: break
        }
    }

    // Keep UIKit in charge of the interactive scale. A recording drag
    // moves the whole glass control, including the long-press recognizer.
    private func moveMic(_ offset: CGPoint) {
        micOffset = offset
        micSurface.center = CGPoint(x: bounds.width - inset - 22 + offset.x,
                                    y: bounds.height - 22 + offset.y)
    }

    func recording(_ active: Bool, preview: JournalDraft? = nil) {
        isRecording = active
        ticks = 0
        lastSecond = 0
        wave.reset()
        wave.isHidden = !active
        words.layer.removeAllAnimations()
        words.accessibilityValue = nil
        words.text = nil
        textClip.isHidden = true
        micOffset = .zero
        discarding = false
        voiceLabel.text = "0:00"
        voiceLabel.isHidden = !active
        voice.configuration?.image = JournalChrome.symbol(active ? "stop.fill" : "mic", size: active ? 15 : 18)
        voice.configuration?.baseForegroundColor = active ? .systemRed : .label
        voice.accessibilityLabel = active ? "Stop recording" : "Record voice message"
        voice.accessibilityHint = active ? (locked ? "Tap to stop" : "Slide up to lock, left to cancel") : "Hold to record"
        if let preview { configure(preview) }
        else { update(animated: true) }
    }

    func meter(_ points: [Double]) {
        guard isRecording else { return }
        ticks += points.count
        let second = ticks / 25
        if second != lastSecond {
            lastSecond = second
            voiceLabel.text = second >= 3600
                ? String(format: "%d:%02d:%02d", second / 3600, second / 60 % 60, second % 60)
                : String(format: "%d:%02d", second / 60, second % 60)
        }
        wave.append(points)
    }

    func liveWords(_ value: String) {
        guard isRecording, words.text != value else { return }
        let first = words.text == nil
        guard !first || !value.isEmpty else { return }
        words.text = value
        words.accessibilityValue = value
        if first {
            // Reserve two lines once. Recognition may revise the end of a
            // phrase many times without disturbing the glass or timeline.
            textClip.alpha = 0
            textClip.isHidden = false
            JournalChrome.animate({
                self.resized?()
                self.layoutIfNeeded()
                self.textClip.alpha = 1
            }, duration: 0.24, bounce: 0.95)
        }
        layoutWords(animated: !first)
    }

    private func layoutWords(animated: Bool = false) {
        let width = textClip.bounds.width
        guard width > 0, let text = words.text, !text.isEmpty else { return }
        let height = ceil(words.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height)
        let y = min(0, textClip.bounds.height - height)
        let dy = words.frame.minY - y
        words.frame = CGRect(x: 0, y: y, width: width, height: height)
        // Slide a wrapped line under the clip. A speculative correction
        // within the line should not restart the animation.
        if animated, JournalChrome.moving, dy > 0, dy <= ceil(words.font.lineHeight) + 1 {
            let slide = CABasicAnimation(keyPath: "transform.translation.y")
            slide.fromValue = dy
            slide.toValue = 0
            slide.timingFunction = CAMediaTimingFunction(name: .easeOut)
            slide.duration = 0.15
            words.layer.add(slide, forKey: "wrap")
        }
    }

    func configure(_ value: JournalDraft, animated: Bool = true, preservingInput: Bool = false) {
        let owner = activeWriter?()
        presentReply(value.base == nil ? value.reply : nil)
        playback.showDraft(value.body.kind == .voice ? owner : nil)
        album.isHidden = value.body.kind != .photos || value.base != nil
        if let host { album.display(album.isHidden ? nil : owner, host: host) }
        if value.body.kind != .place && place.isFirstResponder { place.resignFirstResponder() }
        place.isHidden = value.body.kind != .place
        // Stored coordinates are immutable. Only a new pin can be moved.
        pin.isEnabled = value.base == nil
        if !journalSameText(place.text, value.body.label) { place.text = value.body.label }
        editing = value.base != nil
        media = value.body.kind != .text
        if !preservingInput && !journalSameText(field.text, value.body.text) {
            lastFit = nil
            field.text = value.body.text
            field.undoManager?.removeAllActions()
            field.setContentOffset(.zero, animated: false)
        }
        if linkOwner !== owner || media { removeLink() }
        scanLinks()
        placeholder.text = media ? "Add a caption" : "Message"
        let detail: (String, String)
        switch value.body.kind {
        case .photos:
            let count = value.body.photos?.count ?? 0
            detail = ("photo", count == 1 ? "Photo" : "\(count) photos")
        case .voice:
            let secs = (value.body.duration ?? 0) / 1000
            detail = ("waveform", String(format: "Voice message   %d:%02d", secs/60, secs%60))
        case .place: detail = ("mappin.and.ellipse", value.body.label ?? "Location")
        default: detail = ("pencil", "Edit message")
        }
        let earlier = owner?.earlierDraft
        preview.isUserInteractionEnabled = owner?.review != nil
        preview.accessibilityTraits = owner?.review == nil ? .staticText : .button
        if earlier != nil {
            preview.text = "Draft · Review version"
        } else { preview.text = editing ? "Edit message" : detail.1 }
        previewIcon.image = JournalChrome.symbol(detail.0, size: 17)
        cancel.accessibilityLabel = earlier != nil ? "Close and keep draft" : editing ? "Cancel edit" : "Remove attachment"
        cancel.configuration?.image = JournalChrome.symbol(earlier == nil ? "xmark.circle.fill" : "chevron.down.circle.fill", size: 16, weight: .medium)
        send.configuration?.image = JournalChrome.symbol(editing ? "checkmark" : "arrow.up", size: 17, weight: .semibold)
        send.accessibilityLabel = editing ? "Save edit" : "Send"
        update(animated: animated)
    }

    @objc private func reviewVersion() {
        guard !pending, !composing else { return }
        activeWriter?()?.review?()
    }

    private func removeLink() {
        linkCard.clearLink()
        linkCard.removeFromSuperview()
        hideLink.removeFromSuperview()
        linkOwner = nil
    }

    // Scanning never fetches metadata. Keep candidate parsing off the typing
    // path and leave the keyboard, marked text and edit selection alone.
    func scanLinks(typing: Bool = false) {
        linkScan?.cancel()
        guard let owner = activeWriter?(), let host, owner.draft.body.kind == .text else {
            self.host?.webPreviews.abandonDraft()
            return
        }
        let text = owner.draft.body.text
        let choice = owner.draft.preview ?? host.savedPreview(for: owner.draft.base)
        let service = host.webPreviews.service
        guard choice != .hidden, text.utf8.prefix(32_768).contains(58) else {
            host.webPreviews.abandonDraft()
            if linkOwner != nil { removeLink(); update(animated: typing) }
            return
        }
        linkScan = Task { [weak self, weak owner] in
            if typing {
                do { try await Task.sleep(for: .milliseconds(260)) } catch { return }
            }
            guard !Task.isCancelled else { return }
            let urls = await service.scan(text)
            guard !Task.isCancelled, let self, let owner, let host = self.host, owner === activeWriter?(),
                  !composing, owner.draft.body.kind == .text, journalSameText(text, owner.draft.body.text) else { return }
            host.webPreviews.abandonDraft(unless: urls)
            guard let first = urls.first else {
                if linkOwner != nil { removeLink(); update(animated: true) }
                return
            }
            let chosen = choice?.selected(in: urls)
            let adding = linkCard.superview == nil
            if adding {
                surface.contentView.addSubview(linkCard)
                surface.contentView.addSubview(hideLink)
            }
            linkOwner = owner
            linkCard.showLink(chosen ?? first, session: host.webPreviews, compact: true, offer: chosen == nil)
            linkCard.menu = UIMenu(title: JournalPreviewSession.disclosure, children: urls.map { url in
                UIAction(title: url.host ?? "", subtitle: url.path, image: UIImage(systemName: "link"),
                         state: chosen == url ? .on : .off) { [weak self, weak owner] _ in
                    guard let owner else { return }
                    self?.host?.choosePreview(url, owner: owner)
                }
            })
            if adding { update(animated: true) }
        }
    }

    private func presentReply(_ reply: JournalReply?) {
        // Glass can keep zero-sized hidden controls in its accessibility
        // group. Remove the whole strip when the reply is cancelled or sent.
        if reply == nil {
            quote.removeFromSuperview()
            unquote.removeFromSuperview()
        } else if quote.superview == nil {
            surface.contentView.addSubview(quote)
            surface.contentView.addSubview(unquote)
        }
        quote.display(reply, host: host)
    }

    func setReply(_ reply: JournalReply?) {
        presentReply(reply)
        update(animated: true)
    }

    func loadingPhotos(_ index: Int, count: Int) {
        loading.step(index, of: count)
        guard showProgress == nil else { return }
        showProgress = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(220))
            if !Task.isCancelled { self?.loading.show(); self?.update(animated: false) }
        }
    }

    func busy(_ saving: Bool, allowTyping: Bool = false) {
        pending = saving
        acceptsTyping = allowTyping
        album.isEnabled = !saving
        place.isEnabled = !saving
        if !saving {
            showProgress?.cancel()
            showProgress = nil
            if !loading.isHidden { loading.hide(); update(animated: false) }
        }
        // Never resign the first responder just to append a message.
        attachment.isEnabled = !saving
        send.isEnabled = !saving
        voice.isEnabled = !saving
        cancelVoice.isEnabled = !saving
        cancel.isEnabled = !saving
        unquote.isEnabled = !saving
        linkCard.isEnabled = !saving
        hideLink.isEnabled = !saving
        quote.isUserInteractionEnabled = !saving
    }

    func textField(_ textField: UITextField, shouldChangeCharactersIn range: NSRange, replacementString string: String) -> Bool {
        (textField.text?.utf16.count ?? 0) - range.length + string.utf16.count <= 512
    }

    func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
        !isRecording && (!pending || acceptsTyping)
    }
    // Dismissing the strip never opts a draft back in. The standard text
    // menu can restore it after more links are pasted or the draft reopens.
    func textView(_ textView: UITextView, editMenuForTextIn range: NSRange,
                  suggestedActions: [UIMenuElement]) -> UIMenu? {
        guard textView === field, !pending, !composing, !isRecording, !media,
              let owner = activeWriter?(), let host,
              (owner.draft.preview ?? host.savedPreview(for: owner.draft.base)) == .hidden,
              !JournalLinkPreviews.candidates(in: owner.draft.body.text).isEmpty else { return nil }
        let links = JournalLinkPreviews.candidates(in: owner.draft.body.text)
        let add = UIMenu(title: "Show Preview", image: UIImage(systemName: "link"), children: [
            UIMenu(title: JournalPreviewSession.disclosure, options: .displayInline, children: links.map { url in
                UIAction(title: url.host ?? "", subtitle: url.path) { [weak host, weak owner] _ in
                    if let owner { host?.choosePreview(url, owner: owner) }
                }
            })
        ])
        return UIMenu(children: suggestedActions + [add])
    }

    // UIKit can scroll to the insertion point against the old, shorter
    // bounds before a wrap or paste grows the field.
    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        if scrollView === field, !field.isScrollEnabled, field.contentOffset != .zero {
            field.setContentOffset(.zero, animated: false)
        }
    }

    func textViewDidBeginEditing(_ textView: UITextView) { onFocus?() }
    func textViewDidChange(_ textView: UITextView) {
        // A composition or undo may bypass shouldChangeTextIn. Recording can
        // only start from an empty field. Never append an invisible caption.
        if isRecording {
            if textView.hasText { textView.text = "" }
            return
        }
        lastFit = nil
        if field.markedTextRange == nil {
            changed?(field.text)
            scanLinks(typing: true)
        }
        update(animated: true, typing: true)
    }
    func textViewDidEndEditing(_ textView: UITextView) {
        if !pending || acceptsTyping { changed?(field.text) }
    }

    // Marked text also owns the composer. Stop accepting a mic gesture
    // immediately, even while the old glass is still dissolving.
    var canRecord: Bool { !pending && !isRecording && !composing && showsMic }
    private var showsMic: Bool { isRecording || (!media && !editing && loading.isHidden && !field.hasText) }

    private func update(animated: Bool, typing: Bool = false) {
        let was = outgoing
        outgoing = !isRecording && (!loading.isHidden || media || !field.text.trimmingCharacters(in: .journalSpaces).isEmpty)
        placeholder.isHidden = !field.text.isEmpty || isRecording
        // Same-line typing, including marked text, doesn't move the
        // composer. Avoid a new spring and a parent layout per keystroke.
        if typing && was == outgoing && voice.isUserInteractionEnabled == showsMic && !isRecording && fieldWidth > 0 {
            let height = fit()
            if textHeight == clamped(height), field.isScrollEnabled == (height > limit) { return }
        }
        // Keep the keyboard where it was at touch-down. The empty field
        // remains first responder behind the meter, with editing suspended.
        field.alpha = isRecording ? 0 : 1
        field.accessibilityElementsHidden = isRecording
        preview.isHidden = (!editing && !media) || !playback.isHidden || !album.isHidden || !place.isHidden
        previewIcon.isHidden = preview.isHidden
        cancel.isHidden = (!editing && !media) || !album.isHidden
        linkCard.isHidden = isRecording || media || !loading.isHidden
        hideLink.isHidden = linkCard.isHidden
        unquote.isHidden = quote.isHidden || isRecording
        unquote.accessibilityElementsHidden = unquote.isHidden
        if !album.isHidden { previewHeight = 78 }
        else if !place.isHidden || !playback.isHidden { previewHeight = 48 }
        else { previewHeight = preview.isHidden ? 0 : 42 }
        let showAdd = !editing && !media
        let buttons = [(attachment, showAdd && !isRecording), (cancelVoice, isRecording),
                       (voice, showsMic), (send, outgoing && loading.isHidden)]
        let changes = buttons.filter { $0.0.isUserInteractionEnabled != $0.1 }
        for (button, visible) in changes {
            button.isUserInteractionEnabled = visible
            button.isAccessibilityElement = visible
            if visible { button.isHidden = false }
            // Keep the touch geometry at 44pt. Send grows out of the
            // disappearing microphone as the text surface reaches its edge.
            button.layer.removeAnimation(forKey: "introduce")
            if visible && animated && JournalChrome.moving && (button === self.send || button === self.voice) {
                let spring = CASpringAnimation(keyPath: "transform.scale")
                spring.fromValue = button === self.send ? 0.32 : 0.58
                spring.toValue = 1
                spring.mass = 1
                spring.stiffness = 490
                spring.damping = 30
                spring.duration = min(0.46, spring.settlingDuration)
                button.layer.add(spring, forKey: "introduce")
            }
        }

        // Change the material, icons and field geometry on one interruptible
        // spring. Only the icons fade. Glass materializes via its effect.
        let resize = {
            self.show(self.addSurface, showAdd)
            self.show(self.micSurface, self.showsMic)
            for (button, visible) in changes {
                button.alpha = visible ? 1 : 0
            }
            self.setNeedsLayout()
            self.resized?()
            self.layoutIfNeeded()
        }
        let finish: (Bool) -> Void = { _ in
            for (button, _) in changes where !button.isUserInteractionEnabled { button.isHidden = true }
        }
        if animated { JournalChrome.animate(resize, duration: 0.28, bounce: 0.93, done: finish) }
        else { resize(); finish(true) }
    }

    private func show(_ part: UIVisualEffectView, _ visible: Bool) {
        guard part.isUserInteractionEnabled != visible else { return }
        part.isUserInteractionEnabled = visible
        part.accessibilityElementsHidden = !visible
        part.effect = visible ? surface.effect : nil
    }

    private func fit() -> CGFloat {
        if let lastFit, lastFit.width == fieldWidth, lastFit.font == field.font { return lastFit.height }
        let height = ceil(field.sizeThatFits(CGSize(width: fieldWidth, height: .greatestFiniteMagnitude)).height)
        lastFit = (fieldWidth, field.font, height)
        return height
    }

    private func clamped(_ height: CGFloat) -> CGFloat {
        isRecording ? 44 : max(44, min(limit, height))
    }

    func measure(width: CGFloat, inset: CGFloat, compact: Bool, room: CGFloat = .infinity) -> CGFloat {
        self.inset = inset
        let start = (editing || media) ? inset : inset + 50
        let end = showsMic ? inset + 50 : inset
        quoteHeight = quote.isHidden ? 0 : JournalQuoteButton.height(traitCollection) + 4
        linkHeight = linkCard.superview == nil || linkCard.isHidden ? 0 :
            JournalPreviewCard.Metrics(traitCollection, width: width, excerpt: "").compactHeight + 6
        // Text edits already use the attachment band for Cancel. An edit
        // never has a composer quote, so it can use the other band instead.
        bands = JournalComposerBands(width: width - start - end, room: room,
                                     quote: editing ? linkHeight : quoteHeight,
                                     media: editing ? previewHeight : max(previewHeight, linkHeight), compact: compact)
        // An empty field gives the trailing 44pt back to the microphone.
        // Once occupied, the field expands 50pt and Send sits inside it.
        fieldWidth = max(44, width - start - end - bands.textX - 12 - (showsMic ? 12 : 44))
        limit = bands.textLimit + field.textContainerInset.top + field.textContainerInset.bottom
        let fit = fit()
        textHeight = clamped(fit)
        if isRecording {
            let available = max(44, room - bands.textY)
            let expanded: CGFloat = words.text == nil ? 0 : ceil(words.font.lineHeight * 2) + 10
            textHeight = min(available, 62 + expanded)
        }
        if field.bounds.size != fieldSize || field.isScrollEnabled != (fit > limit) { setNeedsLayout() }
        return bands.height(text: textHeight)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let w = bounds.width, h = bounds.height
        let start = (editing || media) ? inset : inset + 50
        let end = showsMic ? inset + 50 : inset
        glass.frame = bounds
        // Interactive glass can be stretched by UIKit while the keyboard
        // moves. Never assign a frame to a transformed view.
        let button = CGRect(x: 0, y: 0, width: 44, height: 44)
        for part in [addSurface, micSurface] { part.bounds = button }
        addSurface.center = CGPoint(x: inset + 22, y: h - 22)
        moveMic(micOffset)
        for part in [attachment, cancelVoice, voice] {
            part.bounds = button
            part.center = CGPoint(x: 22, y: 22)
        }
        surface.bounds = CGRect(x: 0, y: 0, width: max(1, w - start - end), height: h)
        surface.center = CGPoint(x: start + surface.bounds.midX, y: h / 2)
        let sw = surface.bounds.width
        let x = bands.attachmentX, y = bands.attachmentY, span = bands.attachmentWidth
        let leading = bands.textX
        let textY = leading > 0 ? floor((h - textHeight) / 2) : bands.textY
        if !quote.isHidden {
            quote.frame = CGRect(x: 14, y: 4, width: max(1, bands.quoteWidth - 58), height: quoteHeight - 4)
            unquote.frame = CGRect(x: bands.quoteWidth - 44, y: floor((quoteHeight - 40) / 2), width: 44, height: 44)
        }
        if linkHeight > 0 {
            let left = editing ? 0 : x, top = editing ? 0 : y, width = editing ? bands.quoteWidth : span
            linkCard.frame = CGRect(x: left + 12, y: top + 4, width: max(1, width - 56), height: linkHeight - 6)
            hideLink.frame = CGRect(x: left + width - 44, y: top + floor((linkHeight - 44)/2), width: 44, height: 44)
        }
        let scroll = (lastFit?.height ?? 0) > limit
        if field.bounds.size != fieldSize || field.isScrollEnabled != scroll {
            // Reflow once at the destination size, outside the glass spring.
            // Leave normal typing, marked text and range selection to UIKit.
            UIView.performWithoutAnimation {
                field.frame.size = fieldSize
                if field.isScrollEnabled != scroll { field.isScrollEnabled = scroll }
                field.layoutIfNeeded()
                if !scroll {
                    field.setContentOffset(.zero, animated: false)
                } else if field.isFirstResponder, !field.isTracking, !field.isDecelerating,
                          field.markedTextRange == nil, let selection = field.selectedTextRange, selection.isEmpty {
                    let caret = field.caretRect(for: selection.end)
                    if !caret.isEmpty {
                        field.scrollRectToVisible(caret.insetBy(dx: 0, dy: -4), animated: false)
                    }
                }
            }
        }
        field.frame.origin = CGPoint(x: leading + 12, y: textY)
        placeholder.frame = CGRect(x: leading + 14, y: textY, width: max(1, sw - leading - 34), height: textHeight)
        send.bounds = button
        send.center = CGPoint(x: sw - 22, y: leading > 0 ? h / 2 : h - 22)
        previewIcon.frame = CGRect(x: x + 14, y: y + 9, width: 28, height: 28)
        preview.frame = CGRect(x: x + 50, y: y + 6, width: max(5, span - 100), height: 33)
        cancel.frame = CGRect(x: x + span - 44, y: y + 2, width: 44, height: 44)
        place.frame = CGRect(x: x + 4, y: y + 2, width: max(1, span - 52), height: 44)
        album.frame = CGRect(x: x, y: y, width: span, height: 78)
        loading.frame = CGRect(x: sw - 44, y: h - 44, width: 44, height: 44)
        playback.frame = CGRect(x: x + 6, y: y + 3, width: max(1, span - 54), height: 44)
        if isRecording {
            let left = leading + 16
            let top = textY + max(0, textHeight - 62)
            let timerWidth: CGFloat = 54
            let height = min(62, textHeight)
            voiceLabel.frame = CGRect(x: left, y: top, width: timerWidth, height: height)
            let waveX = left + timerWidth + 4
            wave.frame = CGRect(x: waveX, y: top + 11, width: max(1, sw - waveX - 17), height: height - 22)
            let line = words.font.lineHeight
            let lines = min(2, max(0, floor((textHeight - 72) / line)))
            textClip.frame = CGRect(x: left, y: textY + 11, width: max(1, sw - left - 16), height: ceil(lines * line))
            layoutWords()
        }
    }
}

// This occupies the existing Send target. Never disable the whole composer
// for a photo that may still be downloading from the user's iCloud library.
private final class JournalImportStop: UIButton {
    private var waiting = false
    private let track = CAShapeLayer()
    private let progress = CAShapeLayer()

    func configure() {
        isHidden = true
        accessibilityIdentifier = "journal.stopImport"
        accessibilityLabel = "Stop adding photos"
        accessibilityHint = "Keeps the caption and photos already added."
        var style = UIButton.Configuration.plain()
        style.contentInsets = .zero
        style.image = JournalChrome.symbol("xmark", size: 10, weight: .bold)
        style.baseForegroundColor = .label
        configuration = style
        for line in [track, progress] {
            line.frame = CGRect(x: 0, y: 0, width: 44, height: 44)
            line.path = UIBezierPath(arcCenter: CGPoint(x: 22, y: 22), radius: 12.5, startAngle: -.pi/2,
                                     endAngle: 1.5 * .pi, clockwise: true).cgPath
            line.fillColor = nil
            line.lineWidth = 1.8
            line.lineCap = .round
            line.strokeColor = JournalChrome.action.resolvedColor(with: traitCollection).cgColor
            layer.addSublayer(line)
        }
        track.opacity = 0.23
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (button: JournalImportStop, _) in
            let color = JournalChrome.action.resolvedColor(with: button.traitCollection).cgColor
            button.track.strokeColor = color
            button.progress.strokeColor = color
        }
    }

    func step(_ index: Int, of count: Int) {
        accessibilityValue = "Preparing photo \(index) of \(count)"
        waiting = index == 1
        let done = CGFloat(index - 1) / CGFloat(count)
        CATransaction.begin()
        CATransaction.setDisableActions(isHidden || !JournalChrome.moving)
        progress.strokeEnd = done > 0 ? done : 0.24
        CATransaction.commit()
        if index > 1 { progress.removeAnimation(forKey: "waiting") }
    }

    func show() {
        isHidden = false
        guard JournalChrome.moving, waiting else { return }
        let spin = CABasicAnimation(keyPath: "transform.rotation")
        spin.byValue = 2 * CGFloat.pi
        spin.duration = 1
        spin.repeatCount = .infinity
        progress.add(spin, forKey: "waiting")
    }

    func hide() {
        isHidden = true
        progress.removeAllAnimations()
    }
}
#endif

#if os(iOS)
import AVFoundation
import UIKit
import ImageIO

// Drawing the envelope and clipping the played part are separate operations.
// Only the clip width changes during playback. Seeking never starts audio.
private final class JournalWave: UIView {
    private let track = CAShapeLayer()
    private let fill = CAShapeLayer()
    private let cursor = CALayer()
    private var progress: CGFloat = 0
    var peaks: [UInt8] = [] { didSet { setNeedsLayout() } }
    var compact = false { didSet { setNeedsLayout() } }
    var step: CGFloat = 0.1
    var seek: ((CGFloat, UIGestureRecognizer.State) -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        for part in [track, fill, cursor] {
            part.anchorPoint = .zero
            layer.addSublayer(part)
        }
        fill.masksToBounds = true
        cursor.cornerRadius = 1.5
        cursor.isHidden = true
        isAccessibilityElement = true
        accessibilityLabel = "Playback position"
        accessibilityTraits = .adjustable
        addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(scrub(_:))))
        addGestureRecognizer(UIPanGestureRecognizer(target: self, action: #selector(scrub(_:))))
        registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitAccessibilityContrast.self]) {
            (view: JournalWave, _) in view.setNeedsLayout()
        }
    }
    required init?(coder: NSCoder) { fatalError() }

    override func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        guard let pan = gesture as? UIPanGestureRecognizer else { return true }
        let velocity = pan.velocity(in: self)
        return abs(velocity.x) > abs(velocity.y)
    }
    @objc private func scrub(_ gesture: UIGestureRecognizer) {
        seek?(min(1, max(0, gesture.location(in: self).x / max(1, bounds.width))), gesture.state)
    }
    override func accessibilityIncrement() { seek?(min(1, progress + step), .ended) }
    override func accessibilityDecrement() { seek?(max(0, progress - step), .ended) }

    private var centerY: CGFloat { compact ? bounds.midY : bounds.midY - 8 }

    override func layoutSubviews() {
        super.layoutSubviews()
        let count = max(1, Int(bounds.width / 4))
        let pitch = bounds.width / CGFloat(count)
        let scale = CGFloat(max(128, peaks.max() ?? 0))
        let bars = UIBezierPath()
        for i in 0..<count {
            // Pool adjacent samples so brief peaks survive in a narrow bubble.
            let first = i * peaks.count / count
            let end = min(peaks.count, max(first + 1, (i + 1) * peaks.count / count))
            let peak = CGFloat(peaks[first..<end].max() ?? 0) / scale
            let height = 3 + 20 * sqrt(peak)
            bars.append(UIBezierPath(roundedRect: CGRect(x: (CGFloat(i) + 0.5) * pitch - 1.25,
                y: centerY - height / 2, width: 2.5, height: height), cornerRadius: 1.25))
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let tint = JournalChrome.action.resolvedColor(with: traitCollection)
        track.fillColor = tint.withAlphaComponent(traitCollection.accessibilityContrast == .high ? 0.56 : 0.32).cgColor
        fill.fillColor = tint.cgColor
        cursor.backgroundColor = tint.cgColor
        track.bounds = bounds
        track.path = bars.cgPath
        fill.path = bars.cgPath
        placeCursor()
        CATransaction.commit()
    }

    private func placeCursor() {
        let x = bounds.width * progress
        fill.bounds = CGRect(x: 0, y: 0, width: x, height: bounds.height)
        cursor.frame = CGRect(x: max(0, min(bounds.width - 3, x - 1.5)), y: centerY - 14, width: 3, height: 28)
    }

    func display(_ fraction: CGFloat, dragging: Bool) {
        progress = fraction
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        cursor.isHidden = !dragging
        placeCursor()
        CATransaction.commit()
    }
}

// AVAudioSession is process-wide. Reserve the microphone before requesting
// permission, even if a different scene is still loading an audio attachment.
final class JournalSound: UIView, AVAudioPlayerDelegate {
    private static weak var current: JournalSound?
    private static let controls = NSHashTable<JournalSound>.weakObjects()
    private static weak var capture: JournalSession? {
        didSet { for sound in controls.allObjects { sound.availability() } }
    }

    static func beginCapture(_ session: JournalSession) -> Bool {
        guard capture == nil else { return false }
        capture = session
        stopPlayback()
        return true
    }

    // Call after session.cancel(). Discard can still be stopping AVAudioRecorder
    // and restoring the previous category on the recording actor.
    static func endCapture(_ session: JournalSession) {
        guard capture === session else { return }
        guard let cleanup = JournalSession.releasingAudio else { capture = nil; return }
        Task {
            await cleanup.value
            if capture === session { capture = nil }
        }
    }

    static func stopPlayback() { current?.stop() }

    private let button = JournalChrome.button("play.fill", "Play recording", "journal.play", size: 15, glass: false)
    private let wave = JournalWave(frame: .zero)
    private let time = UILabel()
    private weak var store: JournalLocal?
    private weak var writer: JournalWriter?
    private var source: JournalFile?
    private var duration: TimeInterval = 0
    private var position: CGFloat = 0
    private var dragging: CGFloat?
    private var player: AVAudioPlayer?
    private var restore: (() -> Void)?
    private var loading: Task<Void, Never>?
    private var timer: Timer?
    private var failed = false
    private var displayedSecond: Int?

    override init(frame: CGRect) {
        super.init(frame: frame)
        addSubview(button)
        addSubview(wave)
        addSubview(time)
        // Keep a full 44pt target around the 36pt disk.
        button.configuration?.background.backgroundInsets = .init(top: 4, leading: 4, bottom: 4, trailing: 4)
        button.configuration?.background.backgroundColor = JournalChrome.send
        button.configuration?.baseForegroundColor = .white
        button.accessibilityTraits.insert(.startsMediaSession)
        button.addAction(UIAction { [weak self] _ in self?.play() }, for: .touchUpInside)
        wave.seek = { [weak self] fraction, state in self?.seek(fraction, state) }
        time.isAccessibilityElement = false
        time.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        Self.controls.add(self)
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(stop), name: UIApplication.willResignActiveNotification, object: nil)
        for event in [AVAudioSession.interruptionNotification, AVAudioSession.routeChangeNotification,
                      AVAudioSession.mediaServicesWereResetNotification] {
            center.addObserver(self, selector: #selector(audioChanged(_:)), name: event, object: nil)
        }
    }
    required init?(coder: NSCoder) { fatalError() }

    func show(_ body: JournalBody, store: JournalLocal) {
        configure(body, store: store, draft: nil)
    }

    // The writer may have flushed its staged bytes by the time Play is tapped.
    // Keep only a weak reference, never a second long-lived copy of the clip.
    func showDraft(_ writer: JournalWriter?) {
        guard let writer, writer.draft.body.kind == .voice, let file = writer.draft.body.file else {
            stop()
            self.writer = nil
            store = nil
            source = nil
            isHidden = true
            return
        }
        guard self.writer !== writer || file != source else { return }
        configure(writer.draft.body, store: writer.store, draft: writer)
    }

    private func configure(_ body: JournalBody, store: JournalLocal, draft: JournalWriter?) {
        stop()
        self.store = store
        writer = draft
        source = body.file
        duration = Double(body.duration ?? 0) / 1000
        wave.peaks = body.peaks ?? []
        wave.compact = draft != nil
        wave.accessibilityIdentifier = draft == nil ? "journal.seek" : "journal.previewSeek"
        button.accessibilityIdentifier = draft == nil ? "journal.play" : "journal.previewPlay"
        time.textColor = draft == nil ? JournalChrome.time : .secondaryLabel
        isHidden = false
        controlsChanged()
        setNeedsLayout()
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil { stop() } else { availability() }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        button.frame = CGRect(x: 0, y: bounds.midY - 22, width: 44, height: 44)
        let left: CGFloat = 49
        if wave.compact {
            let trailing: CGFloat = duration >= 3600 ? 63 : 48
            time.textAlignment = .right
            time.frame = CGRect(x: bounds.width - trailing, y: 0, width: trailing, height: bounds.height)
            wave.frame = CGRect(x: left, y: 0, width: max(0, bounds.width - left - 4 - trailing), height: bounds.height)
        } else {
            time.textAlignment = .left
            time.frame = CGRect(x: left, y: 29, width: max(1, bounds.width - left), height: 16)
            wave.frame = CGRect(x: left, y: 0, width: max(0, bounds.width - left), height: bounds.height)
        }
    }

    private func availability() {
        button.isEnabled = Self.capture == nil && source != nil
        wave.isUserInteractionEnabled = button.isEnabled && loading == nil
        wave.accessibilityTraits = wave.isUserInteractionEnabled ? .adjustable : [.adjustable, .notEnabled]
    }

    private var canPlay: Bool {
        Self.capture == nil && !isHidden && window?.windowScene?.activationState == .foregroundActive
    }

    private func play() {
        guard canPlay, dragging == nil else { return }
        if loading != nil { stop(); return }
        if let player, player.isPlaying {
            player.pause()
            restore?()
            restore = nil
            controlsChanged()
            return
        }
        guard let source, let store else { return }
        if let other = Self.current, other !== self { other.stop() }
        Self.current = self
        failed = false
        let staged = writer?.files[source.digest]
        loading = Task { [weak self] in
            do {
                if self?.player == nil {
                    let data = try await store.audioBytes(source, staged: staged)
                    guard !Task.isCancelled, let self, Self.current === self else { return }
                    guard canPlay else { stop(); return }
                    let item = try AVAudioPlayer(data: data)
                    guard (0...86_401).contains(item.duration), item.duration > 0 else { throw JournalProblem.corrupt }
                    duration = item.duration
                    if position < 1 { item.currentTime = position * duration }
                    item.delegate = self
                    player = item
                    setNeedsLayout()
                }
                guard !Task.isCancelled, let self, Self.current === self else { return }
                guard canPlay else { stop(); return }
                loading = nil
                try startPlayback()
                controlsChanged()
            } catch {
                guard !Task.isCancelled, let self, Self.current === self else { return }
                stop()
                failed = true
                controlsChanged()
            }
        }
        controlsChanged()
    }

    private func startPlayback() throws {
        let session = AVAudioSession.sharedInstance()
        let prior = (session.category, session.mode, session.categoryOptions)
        try session.setCategory(.playback, mode: .spokenAudio)
        restore = {
            guard session.category == .playback && session.mode == .spokenAudio else { return }
            try? session.setActive(false, options: .notifyOthersOnDeactivation)
            try? session.setCategory(prior.0, mode: prior.1, options: prior.2)
        }
        try session.setActive(true)
        guard player?.play() == true else { throw JournalProblem.corrupt }
    }

    private func controlsChanged() {
        let active = player?.isPlaying == true
        let name = wave.compact ? "voice preview" : "recording"
        var config = button.configuration
        config?.showsActivityIndicator = loading != nil
        config?.image = JournalChrome.symbol(active ? "pause.fill" : "play.fill", size: 15, weight: .medium)
        config?.contentInsets = .init(top: 0, leading: active || loading != nil ? 0 : 2, bottom: 0, trailing: 0)
        button.configuration = config
        button.accessibilityLabel = loading != nil ? "Cancel loading" : (active ? "Pause " : "Play ") + name
        button.accessibilityHint = failed ? "Couldn’t play the recording. Tap to retry." : nil
        timer?.invalidate()
        timer = nil
        if active {
            let tick = Timer(timeInterval: 1.0 / 24, repeats: true) { [weak self] _ in
                MainActor.assumeIsolated { self?.update() }
            }
            tick.tolerance = 0.008
            timer = tick
            RunLoop.main.add(tick, forMode: .common)
        }
        availability()
        displayedSecond = nil
        update()
    }

    private func clock(_ seconds: Int) -> String {
        if seconds >= 3600 { return String(format: "%d:%02d:%02d", seconds / 3600, seconds / 60 % 60, seconds % 60) }
        return String(format: "%d:%02d", seconds / 60, seconds % 60)
    }

    private func update() {
        if let player, duration > 0 { position = max(0, min(1, player.currentTime / duration)) }
        let fraction = dragging ?? position
        wave.display(fraction, dragging: dragging != nil)
        let second = Int(fraction * duration)
        guard displayedSecond != second else { return }
        displayedSecond = second
        let elapsed = clock(second)
        let total = clock(Int(duration.rounded()))
        let label = failed ? "Retry" : (player != nil || fraction > 0 || dragging != nil ? elapsed : total)
        if time.text != label { time.text = label }
        wave.step = min(0.2, 5 / max(1, duration))
        wave.accessibilityValue = "\(elapsed) of \(total)"
    }

    // Preview while dragging, seek once at release. A vertical pan remains a
    // scroll. A paused or unopened message stays silent, including VoiceOver.
    private func seek(_ fraction: CGFloat, _ state: UIGestureRecognizer.State) {
        guard canPlay, loading == nil, duration > 0 else { return }
        switch state {
        case .began, .changed:
            if state == .began { player?.pause() }
            dragging = fraction
        case .ended, .cancelled, .failed:
            if state == .ended {
                position = fraction
                player?.currentTime = duration * fraction
            }
            if dragging != nil, timer != nil, player?.play() != true { stop(); return }
            dragging = nil
        default: return
        }
        displayedSecond = nil
        update()
    }

    @objc func stop() {
        loading?.cancel()
        loading = nil
        player?.delegate = nil
        player?.stop()
        player = nil
        position = 0
        dragging = nil
        failed = false
        restore?()
        restore = nil
        if Self.current === self { Self.current = nil }
        controlsChanged()
    }

    @objc nonisolated private func audioChanged(_ event: Notification) {
        if event.name == AVAudioSession.interruptionNotification,
           event.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt != AVAudioSession.InterruptionType.began.rawValue { return }
        if event.name == AVAudioSession.routeChangeNotification,
           event.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt != AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue { return }
        Task { @MainActor [weak self] in
            if let self, Self.current === self { stop() }
        }
    }

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        finished(player, failed: !flag)
    }

    nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        finished(player, failed: true)
    }

    nonisolated private func finished(_ player: AVAudioPlayer, failed: Bool) {
        Task { @MainActor [weak self, weak player] in
            guard let self, let player, player === self.player else { return }
            stop()
            if failed {
                self.failed = true
                controlsChanged()
            }
        }
    }
}

extension JournalLocal {
    fileprivate func audioBytes(_ file: JournalFile, staged: Data?) throws -> Data {
        try Task.checkCancellation()
        guard let staged else { return try bytes(file) }
        guard staged.count == file.size, JournalFile.hash(staged) == file.digest else { throw JournalProblem.corrupt }
        return staged
    }
}

extension JournalLocal {
    func preparePhoto(_ asset: JournalAttachment) throws -> (JournalPhoto, [String: Data]) {
        guard let dimensions = asset.dimensions, let source = CGImageSourceCreateWithData(asset.data as CFData, nil)
        else { throw JournalProblem.invalid }
        let jpeg = try asset.preview ?? JournalAttachment.thumbnail(source)
        let original = JournalFile(data: asset.data, type: asset.type)
        let preview = JournalFile(data: jpeg, type: "image/jpeg")
        let photo = JournalPhoto(file: original, preview: preview, name: asset.name,
                                 width: dimensions.width, height: dimensions.height,
                                 takenAt: asset.takenAt.map(JournalRecord.millis), modifiedAt: JournalRecord.millis(asset.modified))
        var files = [original.digest: asset.data]
        files[preview.digest] = jpeg
        return (photo, files)
    }
}
#endif

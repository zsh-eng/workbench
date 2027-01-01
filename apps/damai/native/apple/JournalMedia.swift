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
    private var seeking = false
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
        cursor.cornerRadius = 0.75
        cursor.isHidden = true
        isAccessibilityElement = true
        accessibilityLabel = "Playback position"
        accessibilityTraits = .adjustable
        addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(scrub(_:))))
        let pan = UIPanGestureRecognizer(target: self, action: #selector(scrub(_:)))
        pan.maximumNumberOfTouches = 1
        addGestureRecognizer(pan)
        registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitAccessibilityContrast.self]) {
            (view: JournalWave, _) in view.setNeedsLayout()
        }
    }
    required init?(coder: NSCoder) { fatalError() }

    // Filter only our seek recognizer. A UIView override also gets asked
    // about ancestor gestures, including the timeline's vertical pan.
    override func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        guard gesture.view === self, let pan = gesture as? UIPanGestureRecognizer else {
            return super.gestureRecognizerShouldBegin(gesture)
        }
        let translation = pan.translation(in: self)
        let delta = translation == .zero ? pan.velocity(in: self) : translation
        return JournalDrag.isHorizontal(delta)
    }
    @objc private func scrub(_ gesture: UIGestureRecognizer) {
        seek?(min(1, max(0, gesture.location(in: self).x / max(1, bounds.width))), gesture.state)
    }
    override func accessibilityIncrement() { seek?(min(1, progress + step), .ended) }
    override func accessibilityDecrement() { seek?(max(0, progress - step), .ended) }

    private var centerY: CGFloat { compact ? bounds.midY : bounds.midY - 8 }

    override func layoutSubviews() {
        super.layoutSubviews()
        // Restore dynamics from the recorder's 46 dB range, with a small
        // logarithmic floor for quiet speech. Align both edges to physical
        // pixels so narrow bars don't shimmer during scrolling.
        let scale = max(1, traitCollection.displayScale)
        let count = max(1, Int(bounds.width / 2.75))
        let pitch = bounds.width / CGFloat(count)
        let stroke = (1.3 * scale).rounded() / scale
        let ceiling = CGFloat(max(142, peaks.max() ?? 0))
        let bars = CGMutablePath()
        for i in 0..<count {
            let first = i * peaks.count / count
            let end = min(peaks.count, max(first + 1, (i + 1) * peaks.count / count))
            let samples = peaks[first..<end]
            let sum = samples.reduce(0) { $0 + Int($1) }
            let mean = CGFloat(sum) / CGFloat(max(1, samples.count))
            let level = (mean * 0.68 + CGFloat(samples.max() ?? 0) * 0.32) / ceiling
            let amplitude = 0.82 * pow(10, 2.3 * (level - 1)) + 0.18 * level
            let height = max(stroke, (25 * amplitude * scale).rounded() / scale)
            let x = (((CGFloat(i) + 0.5) * pitch - stroke / 2) * scale).rounded() / scale
            let y = ((centerY - height / 2) * scale).rounded() / scale
            bars.addRoundedRect(in: CGRect(x: x, y: y, width: stroke, height: height),
                                cornerWidth: stroke / 2, cornerHeight: stroke / 2)
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let ink = JournalChrome.ink.resolvedColor(with: traitCollection)
        track.fillColor = ink.withAlphaComponent(traitCollection.accessibilityContrast == .high ? 0.68 : 0.40).cgColor
        fill.fillColor = ink.cgColor
        cursor.backgroundColor = JournalChrome.playhead.resolvedColor(with: traitCollection).cgColor
        track.contentsScale = scale
        fill.contentsScale = scale
        track.bounds = bounds
        track.path = bars
        fill.path = bars
        placeCursor()
        CATransaction.commit()
    }

    private func placeCursor() {
        let x = bounds.width * progress
        fill.bounds = CGRect(x: 0, y: 0, width: x, height: bounds.height)
        let width: CGFloat = seeking ? 2 : 1.5
        let height: CGFloat = seeking ? 31 : 27
        cursor.frame = CGRect(x: max(0, min(bounds.width - width, x - width / 2)),
                              y: centerY - height / 2, width: width, height: height)
    }

    func display(_ fraction: CGFloat, dragging: Bool) {
        seeking = dragging
        progress = min(1, max(0, fraction))
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        cursor.isHidden = !dragging && (progress <= 0 || progress >= 1)
        placeCursor()
        CATransaction.commit()
    }
}

// A timeline retains at most one recording, including while it is paused or
// loading. Its cells only borrow it. A caption revision is the same recording,
// but a different message containing the same bytes has its own controls.
@MainActor
final class JournalPlayback {
    fileprivate var active: JournalTrack?

    fileprivate func track(for event: JournalRecord, store: JournalLocal) -> JournalTrack {
        if let active, active.message == event.message {
            if active.store === store && active.source == event.body.file { return active }
            active.stop()
        }
        return JournalTrack(event.body, store: store, message: event.message, owner: self)
    }
}

// AVAudioSession is process-wide. Reserve the microphone before requesting
// permission, even if a different scene is still loading an audio attachment.
final class JournalSound: UIView {
    private static let controls = NSHashTable<JournalSound>.weakObjects()
    fileprivate static weak var capture: JournalSession? {
        didSet { for sound in controls.allObjects { sound.availability() } }
    }

    static func beginCapture(_ session: JournalSession) -> Bool {
        guard capture == nil else { return false }
        capture = session
        stopPlayback()
        return true
    }

    // Call after session.cancel(). Discard can still be stopping the audio engine
    // and restoring the previous category on the recording actor.
    static func endCapture(_ session: JournalSession) {
        guard capture === session else { return }
        guard let cleanup = JournalSession.releasingAudio else { capture = nil; return }
        Task {
            await cleanup.value
            if capture === session { capture = nil }
        }
    }

    static func stopPlayback() { JournalTrack.current?.stop() }

    private let button = JournalChrome.button("play.fill", "Play recording", "journal.play", size: 15, glass: false)
    private let wave = JournalWave(frame: .zero)
    private var transcription: UIButton?
    private var tapTranscript: (() -> Void)?
    private let time = UILabel()
    #if DAMAI_JOURNAL_BENCHMARK && targetEnvironment(simulator)
    var benchmarkPrimed: Bool { track?.benchmarkPrimed == true }
    var benchmarkPlaying: Bool { track?.playing == true }
    var benchmarkProgress: CGFloat { track?.position ?? 0 }
    #endif
    private var track: JournalTrack?
    private var displayedSecond: Int?
    private var duration: TimeInterval { track?.duration ?? 0 }

    override init(frame: CGRect) {
        super.init(frame: frame)
        addSubview(button)
        addSubview(wave)
        addSubview(time)
        // The ink disk is optically smaller than its 44pt hit target.
        button.configuration?.background.backgroundInsets = .init(top: 5, leading: 5, bottom: 5, trailing: 5)
        button.configuration?.background.backgroundColor = JournalChrome.ink
        button.configuration?.baseForegroundColor = .systemBackground
        button.accessibilityTraits.insert(.startsMediaSession)
        JournalButtonPress.playback.install(on: button)
        button.addAction(UIAction { [weak self] _ in self?.track?.prime() }, for: .touchDown)
        button.addAction(UIAction { [weak self] _ in self?.track?.cancelPrime() },
                         for: [.touchUpOutside, .touchCancel])
        button.addAction(UIAction { [weak self] _ in
            if let self { track?.play(from: self) }
        }, for: .touchUpInside)
        wave.seek = { [weak self] fraction, state in
            if let self { track?.seek(fraction, state, from: self) }
        }
        time.isAccessibilityElement = false
        time.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        Self.controls.add(self)
    }
    required init?(coder: NSCoder) { fatalError() }

    func show(_ event: JournalRecord, store: JournalLocal, playback: JournalPlayback) {
        configure(event.body, track: playback.track(for: event, store: store))
    }

    var readingOrder: [UIView] {
        var controls: [UIView] = [button, wave]
        if let transcription { controls.append(transcription) }
        return controls
    }

    func setTranscription(_ entry: JournalEntry, host: JournalView, expanded: Bool) {
        // Reused cells must give the waveform all its space back, including
        // the old button's touch target and VoiceOver slot.
        guard entry.transcript != nil else {
            if let control = transcription {
                control.removeFromSuperview()
                transcription = nil
                tapTranscript = nil
                setNeedsLayout()
            }
            return
        }
        let event = entry.event
        let control: UIButton
        if let transcription { control = transcription }
        else {
            control = JournalChrome.button("chevron.down", "Show transcript", "journal.transcribe", size: 15, glass: false)
            JournalButtonPress.transcript.install(on: control)
            control.configuration?.baseForegroundColor = JournalChrome.action
            control.configuration?.background.backgroundInsets = .init(top: 4, leading: 7, bottom: 14, trailing: 1)
            control.configuration?.contentInsets = .init(top: 0, leading: 6, bottom: 10, trailing: 0)
            control.configuration?.background.backgroundColor = JournalChrome.ink.withAlphaComponent(0.062)
            control.addAction(UIAction { [weak self] _ in self?.tapTranscript?() }, for: .touchUpInside)
            addSubview(control)
            transcription = control
            setNeedsLayout()
        }
        tapTranscript = { [weak host] in host?.toggleTranscript(event) }
        control.configuration?.image = JournalChrome.symbol(expanded ? "chevron.up" : "chevron.down", size: 12, weight: .medium)
        control.accessibilityLabel = expanded ? "Hide transcript" : "Show transcript"
    }

    // A draft preview belongs to the composer, never to a timeline row.
    func showDraft(_ writer: JournalWriter?) {
        guard let writer, writer.draft.body.kind == .voice, let file = writer.draft.body.file else {
            track?.detach(self)
            track = nil
            isHidden = true
            return
        }
        guard track?.writer !== writer || file != track?.source else { return }
        let body = writer.draft.body
        configure(body, track: JournalTrack(body, store: writer.store, writer: writer))
    }

    private func configure(_ body: JournalBody, track: JournalTrack) {
        self.track?.detach(self)
        JournalButtonPress.reset(button)
        self.track = track
        wave.peaks = body.peaks ?? []
        wave.compact = track.writer != nil
        wave.accessibilityIdentifier = wave.compact ? "journal.previewSeek" : "journal.seek"
        button.accessibilityIdentifier = wave.compact ? "journal.previewPlay" : "journal.play"
        time.textColor = wave.compact ? .secondaryLabel : JournalChrome.secondary
        isHidden = false
        if window != nil { track.attach(self) }
        else { controlsChanged() }
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil {
            JournalButtonPress.reset(button)
            if let transcription { JournalButtonPress.reset(transcription) }
            track?.detach(self)
        } else { track?.attach(self) }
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
            let trailing: CGFloat = transcription == nil ? 0 : 44
            wave.frame = CGRect(x: left, y: 0, width: max(0, bounds.width - left - trailing), height: bounds.height)
            transcription?.frame = CGRect(x: bounds.width - 44, y: 0, width: 44, height: 44)
        }
    }

    private func availability() {
        button.isEnabled = Self.capture == nil && track?.source != nil
        if !button.isEnabled { JournalButtonPress.reset(button) }
        wave.isUserInteractionEnabled = button.isEnabled && track?.loading == nil
        wave.accessibilityTraits = wave.isUserInteractionEnabled ? .adjustable : [.adjustable, .notEnabled]
    }

    fileprivate func controlsChanged() {
        guard let track else { return }
        let active = track.playing
        let loading = track.loading
        let failed = track.failed
        let name = wave.compact ? "voice preview" : "recording"
        var config = button.configuration
        config?.showsActivityIndicator = track.waiting
        config?.image = JournalChrome.symbol(active || loading != nil ? "pause.fill" : "play.fill", size: 14, weight: .medium)
        config?.contentInsets = .init(top: 0, leading: active || loading != nil ? 0 : 2, bottom: 0, trailing: 0)
        button.configuration = config
        button.accessibilityLabel = loading != nil ? "Cancel loading" : (active ? "Pause " : "Play ") + name
        button.accessibilityHint = failed ? "Couldn’t play the recording. Tap to retry." : nil
        availability()
        setNeedsLayout()
        update(force: true)
    }

    private func clock(_ seconds: Int) -> String {
        if seconds >= 3600 { return String(format: "%d:%02d:%02d", seconds / 3600, seconds / 60 % 60, seconds % 60) }
        return String(format: "%d:%02d", seconds / 60, seconds % 60)
    }

    fileprivate func update(force: Bool = false) {
        guard let track else { return }
        let fraction = track.dragging ?? track.position
        wave.display(fraction, dragging: track.dragging != nil)
        let second = Int(fraction * duration)
        guard force || displayedSecond != second else { return }
        displayedSecond = second
        let elapsed = clock(second)
        let total = clock(Int(duration.rounded()))
        let label = track.failed ? "Retry" : (track.started || fraction > 0 || track.dragging != nil ? elapsed : total)
        if time.text != label { time.text = label }
        wave.step = min(0.2, 5 / max(1, duration))
        wave.accessibilityValue = "\(elapsed) of \(total)"
    }
}

// A player stays on the playback queue for its entire lifetime. UIKit owns
// the track, so late callbacks from an old selection cannot drive a new one.
private final class JournalPlayer: NSObject, @unchecked Sendable {
    private let lane = JournalPlaybackLane()
    private var item: AVAudioPlayer?
    private var restore: (() -> Void)?
    @MainActor private weak var track: JournalTrack?

    @MainActor init(track: JournalTrack) {
        self.track = track
        super.init()
    }

    // Loading and starting are ordered on the same serial lane. Decoding
    // the header needs no active session. A bad file is reported only if
    // the user completes the tap and start finds no playable item.
    func load(_ data: Data) {
        lane.perform { [self] in
            guard let player = try? AVAudioPlayer(data: data),
                  player.duration > 0, player.duration <= 86_401, !lane.isCancelled else { return }
            #if DAMAI_JOURNAL_BENCHMARK && targetEnvironment(simulator)
            player.volume = 0
            #endif
            player.delegate = self
            item = player
        }
    }

    func start(initialPosition: CGFloat?) {
        lane.perform { [self] in
            do {
                guard let item else { throw JournalProblem.corrupt }
                try activate()
                guard !lane.isCancelled else { return }
                if let position = initialPosition, position > 0, position < 1 {
                    item.currentTime = position * item.duration
                }
                guard item.prepareToPlay() else { throw JournalProblem.corrupt }
                guard !lane.isCancelled else { return }
                guard item.play() else { throw JournalProblem.corrupt }
                let duration = item.duration
                DispatchQueue.main.async { self.track?.didStart(self, duration: duration) }
            } catch {
                finished(failed: true)
            }
        }
    }

    private func activate() throws {
        guard !lane.isCancelled else { return }
        let session = AVAudioSession.sharedInstance()
        let prior = (session.category, session.mode, session.categoryOptions)
        guard !lane.isCancelled else { return }
        try session.setCategory(.playback, mode: .spokenAudio)
        restore = {
            guard session.category == .playback && session.mode == .spokenAudio else { return }
            try? session.setActive(false, options: .notifyOthersOnDeactivation)
            try? session.setCategory(prior.0, mode: prior.1, options: prior.2)
        }
        guard !lane.isCancelled else { return }
        try session.setActive(true)
    }

    func pause(forDrag: Bool, paused: (@Sendable @MainActor (TimeInterval) -> Void)? = nil) {
        lane.perform { [self] in
            item?.pause()
            if let paused, let time = item?.currentTime {
                DispatchQueue.main.async { paused(time) }
            }
            if !forDrag {
                restore?()
                restore = nil
            }
        }
    }

    func seek(to fraction: CGFloat?, resume: Bool) {
        lane.perform { [self] in
            guard let item else { return }
            if let fraction { item.currentTime = item.duration * fraction }
            if resume, !lane.isCancelled, !item.play() { finished(failed: true) }
        }
    }

    func sample(_ receive: @escaping @Sendable @MainActor (TimeInterval) -> Void) {
        lane.perform { [self] in
            let value = item?.currentTime ?? 0
            DispatchQueue.main.async { receive(value) }
        }
    }

    func stop() {
        lane.cancel { [self] in
            item?.delegate = nil
            item?.stop()
            item = nil
            restore?()
            restore = nil
        }
    }

    private func finished(failed: Bool) {
        DispatchQueue.main.async { self.track?.didFinish(self, failed: failed) }
    }
}

extension JournalPlayer: AVAudioPlayerDelegate {
    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        finished(failed: !flag)
    }

    nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        finished(failed: true)
    }
}

@MainActor
fileprivate final class JournalTrack: NSObject {
    static weak var current: JournalTrack?
    private weak var owner: JournalPlayback?
    private weak var output: JournalSound?
    private weak var scene: UIWindowScene?
    weak var store: JournalLocal?
    weak var writer: JournalWriter?
    let message: String?
    let source: JournalFile?
    private(set) var duration: TimeInterval
    private(set) var position: CGFloat = 0
    private(set) var dragging: CGFloat?
    private(set) var loading: Task<Void, Never>?
    private var primed: (device: JournalPlayer, read: Task<Void, Error>)?
    #if DAMAI_JOURNAL_BENCHMARK && targetEnvironment(simulator)
    var benchmarkPrimed: Bool { primed != nil }
    #endif
    private var indicator: Task<Void, Never>?
    private(set) var waiting = false
    private(set) var failed = false
    private var player: JournalPlayer?
    private lazy var startup = MotionTrace("Voice playback start")
    private var timer: CADisplayLink?
    private var resumeAfterDrag = false
    private var positionRevision = 0
    private(set) var playing = false
    var started: Bool { player != nil && loading == nil }

    init(_ body: JournalBody, store: JournalLocal, message: String? = nil,
         owner: JournalPlayback? = nil, writer: JournalWriter? = nil) {
        self.store = store
        self.message = message
        self.owner = owner
        self.writer = writer
        source = body.file
        duration = Double(body.duration ?? 0) / 1000
        super.init()
    }

    deinit {
        primed?.read.cancel()
        primed?.device.stop()
        indicator?.cancel()
        loading?.cancel()
        timer?.invalidate()
        player?.stop()
    }

    func attach(_ sound: JournalSound) {
        if let output, output !== sound { detach(output) }
        output = sound
        controlsChanged()
    }

    func detach(_ sound: JournalSound) {
        guard output === sound else { return }
        cancelPrime()
        output = nil
        timer?.invalidate()
        timer = nil
        if owner == nil { stop() }
        else if dragging != nil { finishDrag() }
    }

    private func select(in scene: UIWindowScene) {
        guard Self.current !== self else { return }
        Self.current?.stop()
        Self.current = self
        owner?.active = self
        self.scene = scene
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(stop), name: UIScene.willDeactivateNotification, object: scene)
        center.addObserver(self, selector: #selector(stop), name: UIApplication.willResignActiveNotification, object: nil)
        for event in [AVAudioSession.interruptionNotification, AVAudioSession.routeChangeNotification,
                      AVAudioSession.mediaServicesWereResetNotification] {
            center.addObserver(self, selector: #selector(audioChanged(_:)), name: event, object: nil)
        }
    }

    private var canPlay: Bool {
        JournalSound.capture == nil && scene?.activationState == .foregroundActive
    }

    // File validation and player creation can overlap the press. Keep audio
    // session activation behind touch-up so scrolling over a play button
    // never interrupts music. Limit speculative work on large recordings.
    func prime() {
        guard Self.current == nil, loading == nil, player == nil, primed == nil, JournalSound.capture == nil,
              let source, source.size <= 2_097_152, let store else { return }
        let staged = writer?.files[source.digest]
        let device = JournalPlayer(track: self)
        let read = Task {
            let data = try await store.audioBytes(source, staged: staged)
            try Task.checkCancellation()
            device.load(data)
        }
        primed = (device, read)
    }

    func cancelPrime() {
        primed?.read.cancel()
        primed?.device.stop()
        primed = nil
    }

    private func finishWaiting() {
        indicator?.cancel()
        indicator = nil
        waiting = false
        startup.end()
    }

    func play(from sound: JournalSound) {
        defer { cancelPrime() }
        guard output === sound, !sound.isHidden, JournalSound.capture == nil, dragging == nil,
              let scene = sound.window?.windowScene, scene.activationState == .foregroundActive else { return }
        if loading != nil { stop(); return }
        positionRevision &+= 1
        if playing {
            playing = false
            // A paused cell may have been offscreen for several seconds.
            // Publish its exact final sample unless a newer seek owns it.
            let revision = positionRevision
            player?.pause(forDrag: false) { [weak self] time in
                guard let self, revision == positionRevision, duration > 0 else { return }
                position = max(0, min(1, time / duration))
                output?.update(force: true)
            }
            controlsChanged()
            return
        }
        guard let source, let store else { return }
        select(in: scene)
        failed = false
        startup.begin(in: sound)
        let staged = writer?.files[source.digest]
        let needsData = player == nil
        // Transfer ownership before suspending so a second tap or an
        // interruption cancels the same device, including any queued load.
        let pending = primed?.read
        let device = primed?.device ?? player ?? JournalPlayer(track: self)
        primed = nil
        player = device
        indicator = Task { [weak self] in
            do { try await Task.sleep(for: .milliseconds(240)) } catch { return }
            guard let self, loading != nil else { return }
            waiting = true
            output?.controlsChanged()
        }
        loading = Task { [weak self] in
            do {
                if let pending {
                    try await withTaskCancellationHandler {
                        try await pending.value
                    } onCancel: { pending.cancel() }
                } else if needsData {
                    device.load(try await store.audioBytes(source, staged: staged))
                }
                guard !Task.isCancelled, let self, Self.current === self else { return }
                guard canPlay else { stop(); return }
                device.start(initialPosition: needsData ? position : nil)
            } catch {
                guard !Task.isCancelled, let self, Self.current === self else { return }
                stop()
                failed = true
                controlsChanged()
            }
        }
        controlsChanged()
    }

    fileprivate func didStart(_ device: JournalPlayer, duration: TimeInterval) {
        guard player === device else { return }
        guard canPlay else { stop(); return }
        finishWaiting()
        self.duration = duration
        loading = nil
        playing = true
        controlsChanged()
    }

    fileprivate func didFinish(_ device: JournalPlayer, failed: Bool) {
        guard player === device else { return }
        stop()
        if failed {
            self.failed = true
            controlsChanged()
        }
    }

    private func controlsChanged() {
        timer?.invalidate()
        timer = nil
        guard let output else { return }
        output.controlsChanged()
        if playing, duration > 0 {
            // A weak display-link target keeps the player releasable. Match
            // v-sync for short clips, cap work when a pixel spans many frames.
            let clock = PlaybackClock()
            clock.track = self
            let link = CADisplayLink(target: clock, selector: #selector(PlaybackClock.tick(_:)))
            let fps: Float = duration < 15 ? 60 : (duration < 60 ? 30 : 15)
            link.preferredFrameRateRange = CAFrameRateRange(minimum: min(15, fps), maximum: fps, preferred: fps)
            timer = link
            link.add(to: .main, forMode: .common)
        }
    }

    @MainActor
    private final class PlaybackClock: NSObject {
        weak var track: JournalTrack?
        private var pending = false
        @objc func tick(_ link: CADisplayLink) {
            guard let track, let player = track.player, track.output != nil,
                  track.duration > 0 else { link.invalidate(); return }
            guard !pending, track.dragging == nil else { return }
            pending = true
            player.sample { [weak self, weak link] time in
                guard let self, let link, let track = self.track else { return }
                pending = false
                guard track.timer === link, track.dragging == nil else { return }
                track.position = max(0, min(1, time / track.duration))
                track.output?.update()
            }
        }
    }

    // Scrubbing a paused clip stays silent. A disappearing cell cancels the
    // gesture and resumes only if this drag interrupted an active player.
    func seek(_ fraction: CGFloat, _ state: UIGestureRecognizer.State, from sound: JournalSound) {
        guard output === sound, !sound.isHidden, JournalSound.capture == nil, loading == nil, duration > 0,
              let scene = sound.window?.windowScene, scene.activationState == .foregroundActive else { return }
        switch state {
        case .began, .changed:
            if state == .began {
                resumeAfterDrag = playing
                if playing { player?.pause(forDrag: true) }
            }
            dragging = fraction
        case .ended, .cancelled, .failed:
            if state == .ended {
                // Remember a silent seek across reuse without interrupting a
                // different recording that is playing or paused.
                if Self.current == nil, owner != nil { select(in: scene) }
                positionRevision &+= 1
                position = fraction
            }
            finishDrag(seek: state == .ended ? fraction : nil)
        default: return
        }
        sound.update(force: true)
    }

    private func finishDrag(seek: CGFloat? = nil) {
        dragging = nil
        defer { resumeAfterDrag = false }
        guard !resumeAfterDrag || canPlay else { stop(); return }
        if seek != nil || resumeAfterDrag {
            player?.seek(to: seek, resume: resumeAfterDrag)
            // Invalidate any pending pre-seek progress sample.
            if playing { controlsChanged() }
        }
    }

    @objc func stop() {
        positionRevision &+= 1
        NotificationCenter.default.removeObserver(self)
        if owner?.active === self { owner?.active = nil }
        scene = nil
        resumeAfterDrag = false
        cancelPrime()
        if let loading {
            loading.cancel()
            self.loading = nil
            finishWaiting()
        }
        playing = false
        player?.stop()
        player = nil
        position = 0
        dragging = nil
        failed = false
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
        // Historical scans can predate the epoch. Preserve the original
        // bytes and omit only metadata the v1 event cannot represent.
        func timestamp(_ date: Date) -> Int64? {
            guard let ms = Int64(exactly: (date.timeIntervalSince1970 * 1000).rounded(.down)),
                  JournalRecord.validTime(ms) else { return nil }
            return ms
        }
        let photo = JournalPhoto(file: original, preview: preview, name: asset.name,
                                 width: dimensions.width, height: dimensions.height,
                                 takenAt: asset.takenAt.flatMap(timestamp), modifiedAt: timestamp(asset.modified))
        var files = [original.digest: asset.data]
        files[preview.digest] = jpeg
        return (photo, files)
    }
}
#endif

#if os(iOS)
import AVFoundation
import UIKit
import ImageIO

// Only one player owns the speaker. Decode from verified local bytes
// after an explicit tap. Reusing a cell never leaves a hidden player.
final class JournalSound: UIView, AVAudioPlayerDelegate {
    private static weak var current: JournalSound?
    private let button = JournalChrome.button("play.fill", "Play recording", "journal.play", size: 19, glass: false)
    private let wave = CAShapeLayer()
    private let played = CAShapeLayer()
    private let time = UILabel()
    private var levels: [UInt8] = []
    private var duration: TimeInterval = 0
    private weak var store: JournalLocal?
    private var source: JournalFile?
    private var player: AVAudioPlayer?
    private var loading: Task<Void, Never>?
    private var timer: Timer?

    override init(frame: CGRect) {
        super.init(frame: frame)
        layer.addSublayer(wave)
        layer.addSublayer(played)
        addSubview(button)
        addSubview(time)
        button.configuration?.background.backgroundColor = JournalChrome.send
        button.configuration?.baseForegroundColor = .white
        button.addAction(UIAction { [weak self] _ in self?.play() }, for: .touchUpInside)
        time.textColor = JournalChrome.time
        time.font = .monospacedDigitSystemFont(ofSize: 12, weight: .regular)
        let seek = UIPanGestureRecognizer(target: self, action: #selector(seek(_:)))
        addGestureRecognizer(seek)
        NotificationCenter.default.addObserver(self, selector: #selector(stop), name: UIApplication.didEnterBackgroundNotification, object: nil)
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (sound: JournalSound, _) in sound.setNeedsLayout() }
    }
    required init?(coder: NSCoder) { fatalError() }

    func show(_ body: JournalBody, store: JournalLocal) {
        stop()
        self.store = store
        source = body.file
        levels = body.peaks ?? []
        duration = Double(body.duration ?? 0) / 1000
        update()
        setNeedsLayout()
    }
    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil { stop() }
    }
    override func layoutSubviews() {
        super.layoutSubviews()
        button.frame = CGRect(x: 0, y: 2, width: 44, height: 44)
        time.frame = CGRect(x: 53, y: 29, width: max(1, bounds.width - 55), height: 16)
        let bars = UIBezierPath()
        let count = max(1, Int((bounds.width - 54)/4))
        for i in 0..<count {
            let peak = levels.isEmpty ? 0 : CGFloat(levels[i * levels.count / count]) / 255
            let h = 3 + 20 * sqrt(peak)
            bars.append(UIBezierPath(roundedRect: CGRect(x: CGFloat(i * 4), y: 13 - h / 2,
                                                          width: 2.5, height: h), cornerRadius: 1.25))
        }
        for shape in [wave, played] {
            shape.anchorPoint = .zero
            shape.position = CGPoint(x: 54, y: 3)
            shape.bounds = CGRect(x: 0, y: 0, width: max(0, bounds.width - 54), height: 27)
            shape.path = bars.cgPath
        }
        wave.fillColor = JournalChrome.action.withAlphaComponent(0.35).resolvedColor(with: traitCollection).cgColor
        played.fillColor = JournalChrome.action.resolvedColor(with: traitCollection).cgColor
        played.masksToBounds = true
        update()
    }
    private func play() {
        if player?.isPlaying == true {
            player?.pause()
            state(false)
            return
        }
        guard let source, let store, loading == nil else { return }
        if let other = Self.current, other !== self { other.stop() }
        Self.current = self
        loading = Task { [weak self] in
            guard let self else { return }
            do {
                if player == nil {
                    let bytes = try await store.bytes(source)
                    try Task.checkCancellation()
                    player = try AVAudioPlayer(data: bytes)
                    player?.delegate = self
                }
                let session = AVAudioSession.sharedInstance()
                try session.setCategory(.playback, mode: .spokenAudio)
                try session.setActive(true)
                guard player?.play() == true else { throw JournalProblem.corrupt }
                state(true)
            } catch {
                if Task.isCancelled { return }
                stop()
                time.text = "Can’t play"
            }
            loading = nil
        }
    }

    private func state(_ active: Bool) {
        button.configuration?.image = JournalChrome.symbol(active ? "pause.fill" : "play.fill", size: 18)
        button.accessibilityLabel = active ? "Pause recording" : "Play recording"
        timer?.invalidate()
        timer = nil
        if active {
            let tick = Timer(timeInterval: 1.0 / 24, repeats: true) { [weak self] _ in
                MainActor.assumeIsolated { self?.update() }
            }
            timer = tick
            RunLoop.main.add(tick, forMode: .common)
        }
        update()
    }
    private func update() {
        let t = player?.currentTime ?? 0, length = player?.duration ?? duration
        let seconds = max(0, Int(t > 0 ? ceil(length - t) : length.rounded()))
        time.text = String(format: "%d:%02d", seconds / 60, seconds % 60)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        played.bounds.size.width = wave.bounds.width * (length > 0 ? t / length : 0)
        CATransaction.commit()
    }
    @objc func stop() {
        loading?.cancel()
        loading = nil
        player?.stop()
        player = nil
        state(false)
        if Self.current === self {
            Self.current = nil
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
    }
    @objc private func seek(_ gesture: UIPanGestureRecognizer) {
        guard let player else { return }
        player.currentTime = max(0, min(1, (gesture.location(in: self).x - 54) / max(1, wave.bounds.width))) * player.duration
        update()
    }
    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        let id = ObjectIdentifier(player)
        Task { @MainActor [weak self] in
            if let self, let active = self.player, ObjectIdentifier(active) == id { self.stop() }
        }
    }
    override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        guard let pan = gestureRecognizer as? UIPanGestureRecognizer, player != nil, pan.location(in: self).x > 49 else { return false }
        let v = pan.velocity(in: self)
        return abs(v.x) > abs(v.y)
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

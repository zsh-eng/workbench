import AVFoundation

// One point in the timeline always represents 40 ms of audio, even when
// Core Audio hands us several points together or the main run loop is busy.
struct JournalVoiceMeter {
    static let interval = 0.04
    private var energy = 0.0, peak = 0.0, previous = 0.0
    private var count = 0
    private(set) var level = 0.0
    private(set) var frames = 0
    private(set) var envelope = JournalEnvelope()

    private static func normalized(_ amplitude: Double) -> Double {
        min(1, max(0, (20 * log10(max(amplitude, 0.00001)) + 52) / 46))
    }

    mutating func consume(_ input: UnsafeBufferPointer<Float>) -> [Double] {
        var points: [Double] = []
        for sample in input {
            let value = sample.isFinite ? Double(sample) : 0
            peak = max(peak, abs(value))
            energy += value * value
            count += 1
            frames += 1
            if count == 960 { points.append(point()) }
        }
        return points
    }

    mutating func finish() { if count > 0 { _ = point() } }

    private mutating func point() -> Double {
        // Keep the stored envelope and WebKit level in the original dB range.
        level = Self.normalized(sqrt(energy / Double(count)))
        envelope.add(level)
        // Lift soft speech above silence, retaining more contrast between
        // adjacent loud syllables than a straight dB-to-height mapping.
        let loudness = level * 0.8 + Self.normalized(peak) * 0.2
        let input = 0.35 * pow(loudness, 1.5) + 0.65 * pow(loudness, 3.8)
        // Short attack preserves consonants. A slightly slower release lets
        // adjacent bars describe a syllable without lifting the noise floor.
        previous += (input - previous) * (input > previous ? 0.96 : 0.78)
        count = 0
        energy = 0
        peak = 0
        return previous
    }
}

struct JournalEnvelope {
    var samples: [UInt8] = []
    var peak: UInt8 = 0
    var count = 0
    var group = 1
    mutating func add(_ value: Double) {
        peak = max(peak, UInt8(clamping: Int(value * 255)))
        count += 1
        guard count == group else { return }
        samples.append(peak)
        peak = 0
        count = 0
        guard samples.count >= 512 else { return }
        for i in 0..<256 { samples[i] = max(samples[i*2], samples[i*2+1]) }
        samples.removeLast(256)
        group *= 2
    }
    func bars() -> [UInt8] {
        let all = count > 0 ? samples + [peak] : samples
        let limit = 128 // The shared Journal record format's envelope capacity.
        if all.count <= limit { return all }
        return (0..<limit).map { i in all[(i*all.count/limit)..<((i+1)*all.count/limit)].max() ?? 0 }
    }
}

// Both resamplers retain their fractional phase between input buffers.
// Recognition is optional. Dropping it must never discard a recording.
private final class JournalResampler {
    let converter: AVAudioConverter
    let output: AVAudioPCMBuffer
    init?(from: AVAudioFormat, rate: Double) {
        guard let format = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 1),
              let converter = AVAudioConverter(from: from, to: format),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 4096) else { return nil }
        self.converter = converter
        output = buffer
    }

    func convert(_ input: AVAudioPCMBuffer?, consume: (AVAudioPCMBuffer) throws -> Void) throws {
        var pending = input
        while true {
            var error: NSError?
            let status = converter.convert(to: output, error: &error) { _, status in
                if let chunk = pending {
                    pending = nil
                    status.pointee = .haveData
                    return chunk
                }
                status.pointee = input == nil ? .endOfStream : .noDataNow
                return nil
            }
            guard status != .error else { throw error ?? CocoaError(.fileWriteUnknown) }
            if output.frameLength > 0 { try consume(output) }
            guard status == .haveData, output.frameLength > 0 else { break }
        }
    }
}

struct JournalAudioSummary {
    let duration: Int
    let peaks: [UInt8]
    let interrupted: Bool
}

// Serial ownership. The tap copies one channel and returns immediately.
// Only the worker encodes, resamples, or calls the streaming recognizer.
final class JournalAudioWriter: @unchecked Sendable {
    private let worker = DispatchQueue(label: "app.zsheng.damai.voice", qos: .userInitiated)
    private let capacity = DispatchSemaphore(value: 12)
    private let format: AVAudioFormat
    private let archive: JournalResampler
    private var speech: JournalResampler?
    private var file: AVAudioFile?
    private var interrupted = false
    private var meter = JournalVoiceMeter()
    private let points: @Sendable ([Double]) -> Void
    private let recognize: (@Sendable ([Float]) -> Void)?
    private let limit = 7200 * 24_000

    init(url: URL, sampleRate: Double, points: @escaping @Sendable ([Double]) -> Void,
         recognize: (@Sendable ([Float]) -> Void)?) throws {
        guard (8000...192000).contains(sampleRate),
              let mono = AVAudioFormat(standardFormatWithSampleRate: sampleRate, channels: 1),
              let archive = JournalResampler(from: mono, rate: 24_000) else { throw CocoaError(.fileWriteUnknown) }
        format = mono
        self.archive = archive
        self.points = points
        self.recognize = recognize
        if recognize != nil { speech = JournalResampler(from: mono, rate: 16_000) }
        file = try AVAudioFile(forWriting: url, settings: [
            AVFormatIDKey: kAudioFormatMPEG4AAC,
            AVSampleRateKey: 24_000,
            AVNumberOfChannelsKey: 1,
            AVEncoderBitRateKey: 64_000,
        ])
    }

    func push(_ buffer: AVAudioPCMBuffer) {
        let count = Int(buffer.frameLength)
        guard count > 0 else { return }
        guard buffer.format.sampleRate == format.sampleRate, buffer.stride == 1,
              let channel = buffer.floatChannelData?[0], capacity.wait(timeout: .now()) == .success else {
            worker.async { self.interrupted = true }
            return
        }
        let copy = Array(UnsafeBufferPointer(start: channel, count: count))
        worker.async {
            defer { self.capacity.signal() }
            do { try self.write(copy) } catch { self.interrupted = true }
        }
    }

    private func write(_ samples: [Float]) throws {
        guard !interrupted, file != nil, meter.frames < limit else { return }
        let length = AVAudioFrameCount(samples.count)
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: length),
              let channel = buffer.floatChannelData?[0] else { throw CocoaError(.fileWriteUnknown) }
        buffer.frameLength = length
        channel.update(from: samples, count: samples.count)
        try encode(buffer)
        do {
            try speech?.convert(buffer) { part in
                if let data = part.floatChannelData?[0] {
                    recognize?(Array(UnsafeBufferPointer(start: data, count: Int(part.frameLength))))
                }
            }
        } catch { speech = nil }
    }

    private func encode(_ input: AVAudioPCMBuffer?) throws {
        try archive.convert(input) { part in
            let count = min(Int(part.frameLength), limit - meter.frames)
            guard count > 0, let data = part.floatChannelData?[0], let file else { return }
            part.frameLength = AVAudioFrameCount(count)
            try file.write(from: part)
            let window = meter.consume(UnsafeBufferPointer(start: data, count: count))
            if !window.isEmpty { points(window) }
        }
    }

    var level: Double? {
        worker.sync { interrupted || meter.frames >= limit || file == nil ? nil : meter.level }
    }

    func close() -> JournalAudioSummary? {
        worker.sync {
            guard file != nil else { return nil }
            defer { file = nil }
            // Do not splice across a discontinuity. Keep the contiguous
            // prefix and let the caller verify the finalized AAC file.
            do { try encode(nil) } catch { interrupted = true }
            guard meter.frames > 0 else { return nil }
            meter.finish()
            return JournalAudioSummary(duration: meter.frames / 24, peaks: meter.envelope.bars(),
                                       interrupted: interrupted)
        }
    }
}

// Advance in audio time, leaving a small margin for batched callbacks.
// Rebase on the *displayed* position, never on the total sample count.
// Otherwise a late packet can exhaust the margin for the entire recording.
struct JournalWaveClock {
    private var anchor: Double?
    private var queued = 0.0
    private var speed = 1.0

    mutating func append(_ bars: Int, at time: Double) {
        let available = offset(at: time)
        queued = anchor == nil ? 4 : available + Double(bars)
        anchor = time
        // Two- and three-bar packets alternate at 100 ms. Leave that
        // variation alone. Outside it, correct drift by changing speed
        // gradually instead of jumping back a bar to refill the buffer.
        let error = queued - min(4.25, max(3.4, queued))
        let target = 1 + min(0.16, max(-0.2, error * 0.22))
        speed += 0.42 * (target - speed)
    }

    func offset(at time: Double) -> Double {
        guard let anchor else { return 0 }
        return max(0, queued - speed * (time - anchor) / JournalVoiceMeter.interval)
    }
}

// Every scene and the recorder share one AVAudioSession. Submit teardown
// synchronously to the same FIFO as startup. Neither the UI nor the Swift
// cooperative executor should wait inside a blocking audio service call.
final class JournalPlaybackLane: @unchecked Sendable {
    private static let queue = DispatchQueue(label: "app.zsheng.damai.playback", qos: .userInitiated)
    private let lock = NSLock()
    private var cancelled = false

    var isCancelled: Bool { lock.withLock { cancelled } }

    func perform(_ operation: @escaping @Sendable () -> Void) {
        Self.queue.async { [self] in
            guard !isCancelled else { return }
            operation()
        }
    }

    // Cancellation can arrive *during* an activation. Check again before
    // emitting sound. Cleanup is ordered even if startup hasn't returned.
    func cancel(_ cleanup: @escaping @Sendable () -> Void) {
        lock.withLock { cancelled = true }
        Self.queue.async(execute: cleanup)
    }

    static func waitForRelease() async {
        await withCheckedContinuation { done in queue.async { done.resume() } }
    }
}

import AVFoundation

@main
struct JournalAudioTests {
    private final class Readings: @unchecked Sendable {
        // Only written by the serial capture worker, read after close().
        var samples = [Float]()
        var points = [Double]()
    }

    // Model an audio-service call that blocks while the user cancels,
    // changes selection, or reserves the microphone. No sleeps or device.
    private static func playbackBarrier() async {
        let old = JournalPlaybackLane(), next = JournalPlaybackLane()
        let entered = DispatchSemaphore(value: 0)
        let release = DispatchSemaphore(value: 0)
        let readings = Readings()
        old.perform {
            precondition(!Thread.isMainThread)
            entered.signal()
            precondition(release.wait(timeout: .now() + 5) == .success)
            precondition(old.isCancelled, "A cancelled activation must not start sound")
            readings.points.append(1)
        }
        precondition(entered.wait(timeout: .now() + 5) == .success)
        old.perform { preconditionFailure("A queued seek must not resume cancelled audio") }
        old.cancel { readings.points.append(2) }
        next.perform { readings.points.append(3) }
        release.signal()
        await JournalPlaybackLane.waitForRelease()
        precondition(readings.points == [1, 2, 3])
        next.cancel { readings.points.append(4) }
        await JournalPlaybackLane.waitForRelease()
        precondition(readings.points.last == 4)
    }

    static func main() async throws {
        await playbackBarrier()
        for hz in [60, 120] {
            var clock = JournalWaveClock()
            var previous: Double?
            var bars = 0
            for frame in 0..<(hz * 120) {
                let time = Double(frame) / Double(hz)
                if frame % (hz / 10) == 0 {
                    let packet = frame % (hz / 5) == 0 ? 3 : 2
                    clock.append(packet, at: time)
                    bars += packet
                }
                // A fixed bar moves monotonically even across packet edges.
                let x = (clock.offset(at: time) - Double(bars)) * 3.25
                if let previous { precondition(abs((previous - x) * Double(hz) - 81.25) < 0.00001) }
                previous = x
            }
        }
        // Packet delivery on the simulator ran ~6% behind audio time.
        // A fixed origin would run dry and stick at packet cadence.
        for skew in [0.096, 0.106] {
            var clock = JournalWaveClock()
            var time = 0.0
            for packet in 0..<6000 {
                let n = packet.isMultiple(of: 2) ? 3 : 2
                let before = clock.offset(at: time)
                clock.append(n, at: time)
                if packet > 0 {
                    precondition(abs(clock.offset(at: time) - before - Double(n)) < 0.00001)
                }
                time += skew + [0.007, -0.004, -0.003][packet % 3]
                let reserve = clock.offset(at: time)
                precondition(reserve > 0 && reserve < 7)
            }
            time += 2
            precondition(clock.offset(at: time) == 0)
            clock.append(2, at: time)
            precondition(clock.offset(at: time + 0.01) < 2)
        }
        var meter = JournalVoiceMeter()
        var last = 0.0
        for volume: Float in [0, 0.001, 0.01, 0.1, 0.5] {
            let values = Array(repeating: volume, count: 960).withUnsafeBufferPointer { meter.consume($0) }
            precondition(values.count == 1 && values[0].isFinite)
            if volume < 0.002 { precondition(values[0] == 0) }
            else { precondition(values[0] > last && values[0] <= 1) }
            last = values[0]
        }
        let root = URL.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: root) }
        for rate in [16000, 24000, 44100, 48000] {
            for interrupted in [true, false] {
                let url = root.appendingPathComponent(UUID().uuidString + ".m4a")
                let readings = Readings()
                let writer = try JournalAudioWriter(url: url, sampleRate: Double(rate),
                    points: { readings.points += $0 }, recognize: { readings.samples += $0 })
                let format = AVAudioFormat(standardFormatWithSampleRate: Double(rate), channels: 1)!
                var index = 0
                for count in [1, 123, 990, 3500, 440, 3, 4096, 4800, 321] {
                    let b = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: UInt32(count))!
                    b.frameLength = b.frameCapacity
                    for i in 0..<count {
                        b.floatChannelData![0][i] = 0.25 * sin(2 * .pi * 440 * Float(index+i) / Float(rate))
                    }
                    writer.push(b)
                    index += count
                    precondition(writer.level != nil)
                }
                if interrupted {
                    let other = AVAudioFormat(standardFormatWithSampleRate: 32000, channels: 1)!
                    let b = AVAudioPCMBuffer(pcmFormat: other, frameCapacity: 32)!
                    b.frameLength = 32
                    writer.push(b)
                    precondition(writer.level == nil)
                }
                let result = writer.close()!
                precondition(writer.close() == nil && result.interrupted == interrupted)
                let expected = index * 1000 / rate
                print("rate", rate, "interrupted", interrupted, "ms", result.duration, "expected", expected)
                precondition(abs(result.duration - expected) < 3 && !result.peaks.isEmpty)
                precondition(abs(readings.samples.count - index * 16000 / rate) < 160)
                precondition(abs(readings.points.count - expected / 40) <= 1)
                precondition(readings.points.max()! > 0.5)
                let file = try AVAudioFile(forReading: url)
                let audio = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: UInt32(file.length))!
                try file.read(into: audio)
                precondition(file.processingFormat.sampleRate == 24000 && audio.frameLength > 0)
                precondition(abs(Int(audio.frameLength) / 24 - expected) < 50)
                let pcm = UnsafeBufferPointer(start: audio.floatChannelData![0], count: Int(audio.frameLength))
                precondition(pcm.max()! > 0.12)
            }
        }
        print("Voice envelope, display motion, resampling, interruption and AAC round trips passed")
    }
}

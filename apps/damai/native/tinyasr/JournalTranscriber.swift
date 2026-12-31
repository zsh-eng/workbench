#if (os(iOS) && DAMAI_EMBED_TINYASR) || TINYASR_HOST_TEST
import AudioToolbox
import Foundation
import CTinyASR

/// One transient preview per recording. The capture queue only hands off
/// immutable PCM. Sending, cancelling and deallocating never wait for inference.
final class JournalLiveTranscriber: Sendable {
    typealias Update = @MainActor @Sendable (String) -> Void

    private let input: AsyncStream<[Float]>.Continuation
    private let task: Task<Void, Never>

    init(models: URL, onText: @escaping Update) {
        let (audio, input) = AsyncStream<[Float]>.makeStream(bufferingPolicy: .bufferingOldest(64))
        self.input = input
        task = Task.detached(priority: .userInitiated) {
            defer { input.finish() }
            // A missing model or invalid preview must never interrupt recording.
            try? await JournalTranscriber.shared.preview(audio, models: models, onText: onText)
        }
    }

    /// Feed in order, 16 kHz mono Float32, typically 20–100 ms per buffer.
    /// Never stitch discontinuous speech together if the consumer falls behind.
    func push(_ samples: [Float]) {
        guard !samples.isEmpty else { return }
        guard samples.count <= 4096 else { return cancel() }
        if case .dropped = input.yield(samples) { cancel() }
    }

    func cancel() {
        task.cancel()
        input.finish()
    }

    deinit { cancel() }
}

/// Live PCM and verified recordings use independent sessions with no temp files.
/// Per-object native calls are serialized off the main actor.
actor JournalTranscriber {
    static let shared = JournalTranscriber()
    private init() {}

    enum Failure: LocalizedError {
        case models, unsupported, silence, tooLong, invalidResult

        var errorDescription: String? {
            switch self {
            case .models: return "The English speech model is unavailable."
            case .unsupported: return "This audio couldn’t be decoded on this device."
            case .silence: return "No English speech was recognized."
            case .tooLong: return "This recording or transcript is too long."
            case .invalidResult: return "The transcript could not be read."
            }
        }
    }

    private struct Word: Decodable {
        let text: String
        let join: Bool?

        @discardableResult
        func append(to output: inout String) -> Int {
            guard !text.isEmpty else { return 0 }
            let space = !output.isEmpty && join != true && !output.hasSuffix("\n")
            if space { output += " " }
            output += text
            return text.utf16.count + (space ? 1 : 0)
        }
    }

    /// TinyASR commits a prefix once and replaces the whole open region
    /// (including the speculative tail). Only publish after a batch of events.
    struct Caption {
        private struct Event: Decodable {
            let type: String
            let words: [Word]?
            let open: [Word]?
            let tail: [Word]?
        }

        private var committed = ""
        private var shown = ""
        private let decoder = JSONDecoder()
        private(set) var lastCommit = 0

        private static func suffix(_ text: String) -> String {
            guard text.count > 256 else { return text }
            let end = text.suffix(257)
            guard let split = end.firstIndex(where: \.isWhitespace) else { return String(end.suffix(256)) }
            return String(end[end.index(after: split)...])
        }

        mutating func receive(_ data: Data, at sample: Int) throws -> String? {
            var next = shown
            for event in try decoder.decode([Event].self, from: data) {
                switch event.type {
                case "commit", "replace":
                    guard let words = event.words else { throw Failure.invalidResult }
                    next = event.type == "replace" ? "" : committed
                    for word in words { word.append(to: &next) }
                    committed = Self.suffix(next)
                    lastCommit = sample
                case "partial":
                    guard let open = event.open, let tail = event.tail else { throw Failure.invalidResult }
                    next = committed
                    for word in open { word.append(to: &next) }
                    for word in tail { word.append(to: &next) }
                case "eou": break
                default: throw Failure.invalidResult
                }
            }
            next = Self.suffix(next)
            guard next != shown else { return nil }
            shown = next
            return next
        }
    }

    private func load(_ models: URL) throws -> OpaquePointer {
        try Task.checkCancellation()
        guard models.isFileURL, tinyasr_version() == 10 else { throw Failure.models }
        let asr = models.appendingPathComponent("en-ru-uk.tzf").path
        let vad = models.appendingPathComponent("silero_vad.onnx").path
        guard let model = tinyasr_load_file(asr, vad, nil, 0) else { throw Failure.models }
        tinyasr_set_threads(model, 2)
        return model
    }

    func preview(_ audio: AsyncStream<[Float]>, models: URL, onText: JournalLiveTranscriber.Update) async throws {
        let model = try load(models)
        defer { tinyasr_free(model) }
        // Let the model use its normal live refresh interval unless the
        // device needs a smaller re-decode budget for this recording.
        let process = ProcessInfo.processInfo
        let lowCPU = process.isLowPowerModeEnabled || process.thermalState.rawValue >= ProcessInfo.ThermalState.serious.rawValue
        var session: OpaquePointer?
        defer { tinyasr_session_free(session) }

        var caption = Caption()
        var pushed = 0
        var started = 0
        for await var chunk in audio {
            try Task.checkCancellation()
            // The live model trims on speech boundaries, but can retain an
            // entire silent stretch. Reset that context after a minute.
            if session == nil || pushed - max(started, caption.lastCommit) >= 60 * 16_000 {
                tinyasr_session_free(session)
                session = tinyasr_session_new(model, "en", nil, 2, lowCPU ? 1 : 0, nil, 0)
                started = pushed
            }
            guard let session else { throw Failure.models }
            for i in chunk.indices {
                guard chunk[i].isFinite else { throw Failure.unsupported }
                if abs(chunk[i]) > 1 { chunk[i] = chunk[i].sign == .minus ? -1 : 1 }
            }
            pushed += chunk.count
            guard let events = tinyasr_session_push(session, chunk, chunk.count) else { throw Failure.invalidResult }
            let count = strlen(events)
            if count == 2 { continue } // Empty event array on most frames.
            let data = Data(bytes: events, count: count)
            if let text = try caption.receive(data, at: pushed) {
                await MainActor.run {
                    if !Task.isCancelled { onText(text) }
                }
            }
        }
        // This provisional tail isn't persisted. Use the original recording
        // for the independent full-context transcript after sending.
    }

    /// Use a trusted directory of pinned expanded models. Never accept a URL from a note.
    func transcribe(_ audio: Data, models: URL) throws -> String {
        try Task.checkCancellation()
        guard !audio.isEmpty else { throw Failure.unsupported }
        guard audio.count <= 64 * 1024 * 1024 else { throw Failure.tooLong }
        let model = try load(models)
        defer { tinyasr_free(model) }
        try Task.checkCancellation()
        guard let file = tinyasr_file_new(model, "en", 4, nil, 0) else { throw Failure.models }
        defer { tinyasr_file_free(file) }

        var output = ""
        var length = 0
        let json = JSONDecoder()
        func drain() throws {
            while true {
                try Task.checkCancellation()
                guard let ptr = tinyasr_file_next(file) else { return }
                // The pointer expires at the next call. Copy the result immediately.
                let data = Data(bytes: ptr, count: strlen(ptr))
                guard let words = try? json.decode([Word].self, from: data) else {
                    throw Failure.invalidResult
                }
                for word in words {
                    length += word.append(to: &output)
                    guard length <= 32_768 else { throw Failure.tooLong }
                }
            }
        }
        var pushed = 0
        try decode(audio) { chunk, count in
            tinyasr_file_push(file, chunk, count)
            try drain()
            pushed += Int(count)
            // The file API normally drains every 20 seconds or sooner. Bound
            // retained PCM even if the decoder stops advancing in a long gap.
            let position = tinyasr_file_position(file)
            guard position.isFinite, position >= 0, Float(pushed) / 16_000 - position < 90 else {
                throw Failure.tooLong
            }
        }
        try Task.checkCancellation()
        tinyasr_file_finish(file)
        try drain()
        try Task.checkCancellation()
        guard !output.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw Failure.silence }
        return output
    }

    // AudioFile callbacks read synchronously from immutable storage. The data, pointer,
    // file ID and wrapped decoder all remain live until the respective calls return.
    private func decode(_ audio: Data, push: (UnsafePointer<Float>, Int) throws -> Void) throws {
        try audio.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
            var source = bytes
            try withUnsafeMutablePointer(to: &source) { context in
                var opened: AudioFileID?
                let status = AudioFileOpenWithCallbacks(context, { raw, position, limit, destination, actual in
                    let data = raw.assumingMemoryBound(to: UnsafeRawBufferPointer.self).pointee
                    actual.pointee = 0
                    guard position >= 0, let base = data.baseAddress else { return kAudio_ParamError }
                    if position >= Int64(data.count) { return noErr }
                    let n = min(Int(limit), data.count - Int(position))
                    destination.copyMemory(from: base.advanced(by: Int(position)), byteCount: n)
                    actual.pointee = UInt32(n)
                    return noErr
                }, nil, { raw in
                    Int64(raw.assumingMemoryBound(to: UnsafeRawBufferPointer.self).pointee.count)
                }, nil, 0, &opened)
                guard status == noErr, let opened else { throw Failure.unsupported }
                defer { AudioFileClose(opened) }
                var decoder: ExtAudioFileRef?
                guard ExtAudioFileWrapAudioFileID(opened, false, &decoder) == noErr, let decoder else {
                    throw Failure.unsupported
                }
                defer { ExtAudioFileDispose(decoder) }
                var format = AudioStreamBasicDescription(
                    mSampleRate: 16_000, mFormatID: kAudioFormatLinearPCM,
                    mFormatFlags: kAudioFormatFlagsNativeFloatPacked, mBytesPerPacket: 4,
                    mFramesPerPacket: 1, mBytesPerFrame: 4, mChannelsPerFrame: 1,
                    mBitsPerChannel: 32, mReserved: 0)
                let stride = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
                guard ExtAudioFileSetProperty(decoder, kExtAudioFileProperty_ClientDataFormat,
                                              stride, &format) == noErr else { throw Failure.unsupported }
                var total = 0
                let capacity = 16_000
                var pcm = [Float](repeating: 0, count: capacity)
                try pcm.withUnsafeMutableBufferPointer { buffer in
                    guard let base = buffer.baseAddress else { throw Failure.unsupported }
                    while true {
                        try Task.checkCancellation()
                        var count = UInt32(capacity)
                        var list = AudioBufferList(mNumberBuffers: 1, mBuffers: AudioBuffer(
                            mNumberChannels: 1, mDataByteSize: count * 4, mData: base))
                        guard ExtAudioFileRead(decoder, &count, &list) == noErr,
                              count <= capacity else { throw Failure.unsupported }
                        if count == 0 { break }
                        total += Int(count)
                        // Allow one second of codec padding beyond the event duration limit.
                        guard total <= 86_401 * 16_000 else { throw Failure.tooLong }
                        for i in 0..<Int(count) {
                            guard base[i].isFinite else { throw Failure.unsupported }
                            base[i] = min(1, max(-1, base[i]))
                        }
                        try push(base, Int(count))
                    }
                }
                guard total > 0 else { throw Failure.unsupported }
            }
        }
    }
}
#endif

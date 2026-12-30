#if (os(iOS) && DAMAI_EMBED_TINYASR) || TINYASR_HOST_TEST
import AudioToolbox
import Foundation
import CTinyASR

/// Receives the exact checked bytes of an existing note, with no temp audio file.
/// Calls on this actor run to completion serially, off the main actor.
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
    }

    /// Use a trusted directory of pinned expanded models. Never accept a URL from a note.
    func transcribe(_ audio: Data, models: URL) throws -> String {
        try Task.checkCancellation()
        guard !audio.isEmpty else { throw Failure.unsupported }
        guard audio.count <= 64 * 1024 * 1024 else { throw Failure.tooLong }
        guard models.isFileURL, tinyasr_version() == 10 else { throw Failure.models }
        let asr = models.appendingPathComponent("en-ru-uk.tzf").path
        let vad = models.appendingPathComponent("silero_vad.onnx").path
        guard let model = tinyasr_load_file(asr, vad, nil, 0) else { throw Failure.models }
        defer { tinyasr_free(model) }
        try Task.checkCancellation()
        tinyasr_set_threads(model, 2)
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
                for word in words where !word.text.isEmpty {
                    let space = !output.isEmpty && word.join != true && !output.hasSuffix("\n")
                    length += word.text.utf16.count + (space ? 1 : 0)
                    guard length <= 32_768 else { throw Failure.tooLong }
                    if space { output += " " }
                    output += word.text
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

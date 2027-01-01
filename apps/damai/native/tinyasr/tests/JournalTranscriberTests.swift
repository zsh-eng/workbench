import Foundation
import CTinyASR

@main
struct JournalTranscriberTests {
    static func main() async throws {
        let cwd = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
        let folder = URL(fileURLWithPath: CommandLine.arguments[1])
        let clip = try Data(contentsOf: cwd.appendingPathComponent("test.m4a"))
        let silent = try Data(contentsOf: cwd.appendingPathComponent("silence.wav"))
        let engine = JournalTranscriber.shared
        print("api", tinyasr_version(), "synthetic M4A bytes", clip.count)
        try checkUpdates()
        try await checkLive(folder: folder, cwd: cwd)
        let started = ContinuousClock.now
        let recognized = try await engine.transcribe(clip, models: folder)
        print("First recognition incl load", started.duration(to: .now))
        let words = recognized.lowercased().split { !$0.isLetter }
        guard words.contains("river"), words.contains("coffee"), words.contains("morning") else {
            throw TestFailure(reason: "synthetic words missing")
        }
        do {
            _ = try await engine.transcribe(silent, models: folder)
            throw TestFailure(reason: "recognized silence")
        } catch JournalTranscriber.Failure.silence {}
        do {
            _ = try await engine.transcribe(Data("bad audio".utf8), models: folder)
            throw TestFailure(reason: "bad audio accepted")
        } catch JournalTranscriber.Failure.unsupported {}
        do {
            _ = try await engine.transcribe(clip, models: cwd.appendingPathComponent("absent"))
            throw TestFailure(reason: "missing models accepted")
        } catch JournalTranscriber.Failure.models {}
        let job = Task { try await engine.transcribe(clip, models: folder) }
        job.cancel()
        do {
            _ = try await job.value
            throw TestFailure(reason: "cancelled work returned success")
        } catch is CancellationError {}
        print("PASS synthetic M4A speech, silence, malformed data, missing model, cancellation")
        let long = try Data(contentsOf: cwd.appendingPathComponent("long.m4a"))
        let manyStarted = ContinuousClock.now
        let many = try await engine.transcribe(long, models: folder)
        let repeated = many.lowercased().split { !$0.isLetter }
        let counts = ["river", "coffee", "morning"].map { word in
            repeated.filter { $0 == word }.count
        }
        print("Long M4A", long.count, "bytes, repeated word counts", counts, manyStarted.duration(to: .now))
        guard counts == [12, 12, 12] else { throw TestFailure(reason: "lost a repeated word") }
        let active = Task.detached { try await engine.transcribe(long, models: folder) }
        try await Task.sleep(nanoseconds: 120_000_000)
        active.cancel()
        do {
            _ = try await active.value
            throw TestFailure(reason: "delayed cancellation did not stop a long recording")
        } catch is CancellationError {}
        let again = try await engine.transcribe(clip, models: folder)
        guard again == recognized else { throw TestFailure(reason: "post-cancellation mismatch") }
        print("PASS long M4A, delayed cancellation, reuse after cancellation")
    }

    static func checkUpdates() throws {
        var caption = JournalTranscriber.Caption()
        func expect(_ json: String, _ expected: String?) throws {
            guard try caption.receive(Data(json.utf8), at: 640) == expected else {
                throw TestFailure(reason: "caption event mismatch")
            }
        }
        try expect(#"[{"type":"partial","open":[{"text":"By"}],"tail":[{"text":"the"},{"text":"lake"}]}]"#, "By the lake")
        try expect(#"[{"type":"partial","open":[{"text":"By"},{"text":"the"}],"tail":[{"text":"river"}]}]"#, "By the river")
        try expect(#"[{"type":"eou"},{"type":"commit","words":[{"text":"By the river"}]},{"type":"partial","open":[],"tail":[]}]"#, nil)
        try expect(#"[{"type":"partial","open":[{"text":".","join":true}],"tail":[{"text":"Next"}]}]"#, "By the river. Next")
        try expect(#"[{"type":"partial","open":[],"tail":[]}]"#, "By the river")
        try expect(#"[{"type":"replace","words":[{"text":"Today."}]}]"#, "Today.")
        for i in 0..<1000 {
            let data = Data(#"[{"type":"commit","words":[{"text":"Word\#(i)"}]}]"#.utf8)
            guard let next = try caption.receive(data, at: i), next.count <= 256,
                  next.hasSuffix("Word\(i)"), i < 100 || next.hasPrefix("Word") else {
                throw TestFailure(reason: "unbounded or clipped caption")
            }
        }
        print("PASS corrections, speculative tail, commit, word spacing, bounded display")
    }

    @MainActor
    static func checkLive(folder: URL, cwd: URL) async throws {
        let data = try Data(contentsOf: cwd.appendingPathComponent("test.pcm"))
        let pcm = data.withUnsafeBytes { raw in
            raw.bindMemory(to: Int16.self).map { Float(Int16(littleEndian: $0)) / 32768 }
        }
        var changes: [String] = []
        var times: [Int] = []
        let start = ContinuousClock.now
        let live = JournalLiveTranscriber(models: folder) { text in
            changes.append(text)
            let elapsed = start.duration(to: .now).components
            times.append(Int(elapsed.seconds * 1000 + elapsed.attoseconds / 1_000_000_000_000_000))
        }
        for offset in stride(from: 0, to: pcm.count, by: 640) {
            live.push(Array(pcm[offset..<min(offset + 640, pcm.count)]))
            try await Task.sleep(until: start.advanced(by: .milliseconds(offset / 16 + 40)), clock: .continuous)
        }
        let inSpeech = changes.count
        for _ in 0..<24 {
            live.push([Float](repeating: 0, count: 640))
            try await Task.sleep(for: .milliseconds(40))
        }
        live.cancel()
        let count = changes.count
        live.push(Array(pcm.prefix(2000)))
        try await Task.sleep(for: .milliseconds(100))
        let final = changes.last?.lowercased() ?? ""
        print("Live ms", times, "during speech", inSpeech, "audio ms", pcm.count / 16)
        guard inSpeech >= 3, changes.count == count, final.contains("river"), final.contains("coffee"),
              final.contains("morning"), zip(changes, changes.dropFirst()).allSatisfy({ $0 != $1 }) else {
            throw TestFailure(reason: "late, duplicated or incomplete live updates")
        }
        print("PASS live provisional updates during speech, cancellation")

        // A prolonged silence retains PCM upstream until a speech boundary.
        // Check that rotating that session still allows subsequent recognition.
        let (audio, input) = AsyncStream<[Float]>.makeStream()
        let quiet = [Float](repeating: 0, count: 4000)
        for _ in 0..<244 { input.yield(quiet) }
        for offset in stride(from: 0, to: pcm.count, by: 4000) {
            input.yield(Array(pcm[offset..<min(offset + 4000, pcm.count)]))
        }
        for _ in 0..<6 { input.yield(quiet) }
        input.finish()
        var resumed = ""
        try await JournalTranscriber.shared.preview(audio, models: folder) { resumed = $0 }
        guard resumed.lowercased().contains("morning") else {
            throw TestFailure(reason: "lost speech after silence")
        }
        print("PASS recognition after 61 seconds of silence")
    }

    struct TestFailure: Error { let reason: String }
}

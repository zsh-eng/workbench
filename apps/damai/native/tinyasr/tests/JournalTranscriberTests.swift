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

    struct TestFailure: Error { let reason: String }
}

import Foundation

private struct Failed: Error { let line: Int }
private func check(_ value: Bool, _ line: Int = #line) throws {
    if !value { throw Failed(line: line) }
}
private func highlighted(_ snippet: JournalSnippet?) throws -> String {
    guard let snippet, let range = Range(snippet.highlight, in: snippet.text) else { throw Failed(line: #line) }
    try check(!snippet.text.contains("\n") && snippet.text.count <= 112)
    return String(snippet.text[range])
}

@main
struct JournalSearchTests {
    static func main() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let store = JournalLocal(home: folder)
        let prefix = String(repeating: "Some earlier words. ", count: 600) + "👩🏽‍🔬\n\n"
        let name = "Cafe\u{301}"
        let snippet = JournalSnippet(prefix + name + " in the rain", query: "ＣＡＦＥ")
        try check(try highlighted(snippet).utf8.elementsEqual(name.utf8))
        try check(snippet?.text.hasPrefix("…") == true && snippet?.text.contains("in the rain") == true)
        try check(try highlighted(JournalSnippet("One ① day", query: "1")) == "1")
        try check(try highlighted(JournalSnippet("🍁" + prefix, query: "🍁")) == "🍁")
        try check(JournalSnippet("Other", query: "missing") == nil)
        // A timeline jump uses the current message's original offsets even
        // beyond Read more, including after NFKC expansions and emoji.
        for (body, query, expected) in [
            (prefix + name + " at the bay", "ＣＡＦＥ", name),
            ("⑪ Paris 👨‍👨‍👦‍👦 ⑫ at dusk", "12", "⑫"),
            ("A long day ㍻ · ⑫", "2", "⑫"),
            (prefix + "ﬃeld 🪸 at dusk", "🪸", "🪸"),
            ("Updated. " + prefix + "Lighthouse", "lighthouse", "Lighthouse")
        ] {
            let found = JournalSnippet.messageRange(in: body, query: query)
            guard let found, let original = Range(found, in: body) else { throw Failed(line: #line) }
            try check(body[original].utf8.elementsEqual(expected.utf8))
        }
        try check(JournalSnippet.messageRange(in: "The passage was removed.", query: "needle") == nil)
        try check(JournalSnippet.messageRange(in: "Draft", query: "") == nil)

        let short = "Just in time for the light."
        try check(JournalSnippet(short, query: "Light")?.text == short)
        let long = String(repeating: "e", count: 91)
        let extended = JournalSnippet(prefix + long + prefix, query: long)
        try check(try highlighted(extended).count == 72)

        let data = Data([2, 4, 6])
        let image = JournalFile(data: data, type: "image/jpeg")
        let audio = JournalFile(data: data, type: "audio/mp4")
        let photo = JournalPhoto(file: image, preview: image, name: "One-Needle.jpg", width: 3, height: 2,
                                 takenAt: nil, modifiedAt: nil)
        let small = Data([1, 2, 3])
        let preview = JournalFile(data: small, type: "image/jpeg")
        let second = JournalPhoto(file: image, preview: preview, name: "Laneway.jpg", width: 3, height: 2,
                                  takenAt: nil, modifiedAt: nil)
        for body in [
            JournalBody(kind: .text, text: prefix + "Needle here."),
            JournalBody(kind: .photos, text: prefix + "Lanterns at night", photos: [photo, second]),
            JournalBody(kind: .voice, text: "🌁 Tide at sunset", file: audio, duration: 400, peaks: [], transcript: "Tide chart. " + prefix + "Needle."),
            JournalBody(kind: .place, text: "A location", latitude: 1, longitude: 0, label: "Needle Point")
        ] {
            _ = try await store.send(JournalDraft(body: body), replacing: nil, files: [image.digest: data, preview.digest: small])
        }
        let text = "First paragraph\n\n" + String(repeating: prefix, count: 24) + "Needle at the end."
        let doc = try await store.send(JournalDraft(name: "A diary", markdown: text), replacing: nil)
        let hits = try await store.search("needle", kind: nil, edge: nil, limit: 30)
        try check(hits.count == 5)
        for hit in hits where hit.entry.id != doc.id {
            try check(try highlighted(hit.snippet) == "Needle")
        }
        let spoken = try await store.search("tide", kind: .voice, edge: nil, limit: 2)
        guard let clip = spoken.first, let speech = clip.entry.body.transcript,
              let match = JournalPassage(clip.entry, query: "tide"),
              let word = JournalPassage(clip.entry, query: "needle") else { throw Failed(line: #line) }
        try check(clip.snippet?.text == "🌁 Tide at sunset")
        try check(match.revision == clip.entry.event.id)
        try check(match.range == NSRange(location: speech.utf16.count + 2 + "🌁 ".utf16.count, length: 4))
        try check(word.range == (speech as NSString).range(of: "Needle"))
        try check(JournalPassage(clip.entry, query: "gone") == nil)
        // The page materializes metadata only. A visible row asks for
        // the document body separately, retaining original spelling.
        try check(hits.first(where: { $0.entry.id == doc.id })?.snippet == nil)
        let passage = try await store.passage(doc.event, query: "needle")
        try check(try highlighted(passage) == "Needle")
        try check(passage?.text == "Needle at the end.")
        let page = "Earlier.\r\n\r\n## Recordings\r\n\r\nThree soft knocks. Then silence.\r\n- Next."
        let excerpt = JournalSnippet(page, query: "three soft", document: true)
        try check(excerpt?.text == "Three soft knocks. Then silence.")
        try check(try highlighted(excerpt) == "Three soft")
        let code = "```sh\n# literal  comment\n```"
        let literal = JournalSnippet(code, query: "# literal", document: true)
        try check(literal?.text == "# literal comment")
        try check(try highlighted(literal) == "# literal")
        let lab = JournalSnippet(prefix + name + " 👩🏽‍🔬\nNew line", query: "ＣＡＦＥ", document: true)
        try check(lab?.text == name + " 👩🏽‍🔬")
        try check(try highlighted(lab).utf8.elementsEqual(name.utf8))
        let caption = try await store.search("lanterns", kind: .photos, edge: nil, limit: 30)
        try check(try highlighted(caption.first?.snippet) == "Lanterns")
        try check(caption.first?.preview == image)
        let filename = try await store.search("laneway", kind: .photos, edge: nil, limit: 30)
        try check(try highlighted(filename.first?.snippet) == "Laneway")
        try check(filename.first?.preview == preview)
        let title = try await store.search("diary", kind: .document, edge: nil, limit: 30)
        try check(try highlighted(title.first?.snippet) == "diary")
        guard case .heading? = title.first?.source else { throw Failed(line: #line) }
        let next = try await store.search("needle", kind: nil, edge: hits[1].entry.event, limit: 3)
        try check(next.map(\.entry.id) == hits.suffix(3).map(\.entry.id))
        let cancelled = Task {
            withUnsafeCurrentTask { $0?.cancel() }
            return try await store.search("needle", kind: nil, edge: nil, limit: 30)
        }
        do { _ = try await cancelled.value; throw Failed(line: #line) } catch is CancellationError {}
        let offscreen = Task {
            withUnsafeCurrentTask { $0?.cancel() }
            return try await store.passage(doc.event, query: "needle")
        }
        do { _ = try await offscreen.value; throw Failed(line: #line) } catch is CancellationError {}
        let local = JournalBody(kind: .voice, text: "Coffee", file: audio, duration: 600, peaks: [])
        let message = try await store.send(JournalDraft(body: local), replacing: nil, files: [audio.digest: data])
        _ = try await store.recognize(message.event) { _ in "Quiet morning" }
        let words = try await store.search("quiet", kind: .voice, edge: nil, limit: 2)
        guard let result = words.first, let speechHit = JournalPassage(result.entry, query: "quiet"),
              let captionHit = JournalPassage(result.entry, query: "coffee") else { throw Failed(line: #line) }
        try check(try highlighted(result.snippet) == "Quiet")
        try check(result.entry.event == message.event && result.entry.body.transcript == nil)
        try check(speechHit.range == NSRange(location: 0, length: 5))
        try check(captionHit.range == NSRange(location: "Quiet morning".utf16.count + 2, length: 6))
        print("Journal search passed metadata, document, Unicode, paging and cancellation checks")
    }
}

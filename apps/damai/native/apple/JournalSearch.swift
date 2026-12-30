import Foundation

// UIKit highlights UTF-16 ranges. Cut the excerpt in whole characters and
// measure the highlight only after collapsing the surrounding whitespace.
struct JournalSnippet: Sendable {
    let text: String
    let highlight: NSRange

    init?(_ text: String, query: String, document: Bool = false) {
        guard !text.isEmpty, !query.isEmpty else { return nil }
        let options: String.CompareOptions = [.caseInsensitive, .diacriticInsensitive, .widthInsensitive]
        let needle = query.precomposedStringWithCompatibilityMapping
        var source = text
        var match = source.range(of: needle, options: options)
        if match == nil {
            // The index applies compatibility normalization too. Preserve
            // the original spelling whenever the source itself matches.
            source = text.precomposedStringWithCompatibilityMapping
            match = source.range(of: needle, options: options)
        }
        guard let match, !match.isEmpty else { return nil }
        let range = source.rangeOfComposedCharacterSequences(for: match)
        // Keep neighboring Markdown blocks out of a document result. A
        // literal marker in the matching line can itself be the search term.
        var start = source.startIndex, end = source.endIndex
        if document {
            if let previous = source[..<range.lowerBound].suffix(15).lastIndex(where: \.isNewline) {
                start = source.index(after: previous)
            }
            if let next = source[range.upperBound...].prefix(97).firstIndex(where: \.isNewline) {
                end = next
            }
        }
        let left = source[start..<range.lowerBound].suffix(14)
        let found = source[range].prefix(72)
        let right = source[found.endIndex..<end].prefix(96 - found.count)
        func compact(_ part: Substring) -> String {
            String(part).replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
        }
        let prefix = (left.startIndex == start ? "" : "…") + compact(left)
        let marked = compact(found)
        self.text = prefix + marked + compact(right) + (right.endIndex == end ? "" : "…")
        highlight = NSRange(location: prefix.utf16.count, length: marked.utf16.count)
    }
}

struct JournalSearchHit: Sendable {
    let entry: JournalEntry
    var snippet: JournalSnippet?
}

extension JournalLocal {
    // A cancelled request can still be waiting for the SQLite actor.
    func search(_ query: String, kind: JournalKind?, edge: JournalRecord?, limit: Int) throws -> [JournalSearchHit] {
        try Task.checkCancellation()
        let found = try page(kind: kind, edge: edge, limit: limit, query: query)
        return try found.reversed().map { entry in
            try Task.checkCancellation()
            var result = JournalSearchHit(entry: entry)
            if !query.isEmpty {
                let body = entry.body
                let fields = [body.title, body.text, body.label, body.transcript].compactMap { $0 } +
                    (body.photos?.map(\.name) ?? [])
                for field in fields {
                    if let match = JournalSnippet(field, query: query) {
                        result.snippet = match
                        break
                    }
                }
            }
            return result
        }
    }

    // Only visible documents whose title and excerpt missed need the
    // full text. Never decode photo or voice originals to build results.
    func passage(_ record: JournalRecord, query: String) throws -> JournalSnippet? {
        try Task.checkCancellation()
        let text = try markdown(record)
        try Task.checkCancellation()
        return JournalSnippet(text, query: query, document: true)
    }
}

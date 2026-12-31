import Foundation

// UIKit reports the *new* UTF-16 range and change in length, sometimes
// only the half of an emoji that changed. Retain the exact replaced text
// so a stale offset cannot silently be accepted by the shared editor.
final class WritingEdits {
    struct Edit {
        let from: Int
        let removed: String
        let inserted: String

        var message: [String: Any] { ["from": from, "removed": removed, "inserted": inserted] }
    }

    private let source: NSMutableString
    private(set) var pending: [Edit] = []
    private(set) var valid = true
    // UIKit paste, dictation and undo can supply CRLF or CR verbatim.
    // Leave TextKit's storage alone. Each LF after a CR is one UTF-16
    // unit that is absent from the shared editor's LF-only document.
    private var paired = IndexSet()
    var length: Int { source.length - paired.count }

    init(_ text: String) {
        source = NSMutableString(string: text)
        trackPairs(text, at: 0)
    }

    private func trackPairs(_ text: String, at start: Int) {
        guard text.utf16.contains(13) else { return }
        var previousCR = false
        for (index, code) in text.utf16.enumerated() {
            if previousCR && code == 10 { paired.insert(start + index) }
            previousCR = code == 13
        }
    }

    func offset(_ index: Int) -> Int {
        guard let last = paired.last else { return index }
        return index - (index > last ? paired.count : paired.count(in: 0..<index))
    }

    static func canonical(_ text: String) -> String {
        guard text.utf16.contains(13) else { return text }
        return text.replacingOccurrences(of: "\r\n", with: "\n", options: .literal)
                   .replacingOccurrences(of: "\r", with: "\n", options: .literal)
    }

    func record(_ edit: NSRange, delta: Int, text: NSString) {
        guard valid, edit.location <= text.length, edit.location >= 0, edit.length >= 0,
              edit.length <= text.length - edit.location, delta == text.length - source.length,
              edit.length >= delta else { valid = false; return }
        var start = edit.location
        var end = NSMaxRange(edit)
        if start > 0 && splitsPair(source, start) { start -= 1 }
        if splitsPair(source, end - delta) { end += 1 }
        guard start <= source.length, end <= text.length, end - delta <= source.length else {
            valid = false
            return
        }
        // Include a complete CRLF at either seam, including a pair
        // newly formed by deleting the characters between CR and LF.
        let left = splitsBreak(source, start) || splitsBreak(text, start)
        let right = splitsBreak(source, end - delta) || splitsBreak(text, end)
        if left { start -= 1 }
        if right { end += 1 }
        let old = NSRange(location: start, length: end - delta - start)
        let new = NSRange(location: start, length: end - start)
        let previous = source.substring(with: old)
        let next = text.substring(with: new)
        if previous.utf16.elementsEqual(next.utf16) { return }
        var from = offset(start)
        source.replaceCharacters(in: old, with: next)
        if !paired.isEmpty {
            paired.remove(integersIn: start..<(end - delta))
            if delta != 0 { paired.shift(startingAt: end - delta, by: delta) }
        }
        trackPairs(next, at: start)
        var removed = Self.canonical(previous)
        var inserted = Self.canonical(next)
        // Preserve the untouched surrounding newlines' Loro identities.
        if left {
            removed.removeFirst()
            inserted.removeFirst()
            from += 1
        }
        if right && removed.last == "\n" && inserted.last == "\n" {
            removed.removeLast()
            inserted.removeLast()
        }
        if !removed.utf16.elementsEqual(inserted.utf16) {
            pending.append(Edit(from: from, removed: removed, inserted: inserted))
        }
    }

    private func splitsBreak(_ text: NSString, _ index: Int) -> Bool {
        index > 0 && index < text.length &&
            text.character(at: index - 1) == 13 && text.character(at: index) == 10
    }

    func agrees(with value: String) -> Bool {
        valid && (source as String).utf16.elementsEqual(value.utf16)
    }

    func take() -> [Edit] {
        let result = pending
        pending = []
        return result
    }

    private func splitsPair(_ value: NSString, _ index: Int) -> Bool {
        index > 0 && index < value.length && (0xdc00...0xdfff).contains(value.character(at: index))
    }
}

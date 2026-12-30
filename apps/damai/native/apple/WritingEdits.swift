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
    var length: Int { source.length }

    init(_ text: String) { source = NSMutableString(string: text) }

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
        let old = NSRange(location: start, length: end - delta - start)
        let new = NSRange(location: start, length: end - start)
        let removed = source.substring(with: old)
        let inserted = text.substring(with: new)
        if removed.utf16.elementsEqual(inserted.utf16) { return }
        source.replaceCharacters(in: old, with: inserted)
        pending.append(Edit(from: start, removed: removed, inserted: inserted))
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

import Foundation
import CryptoKit

extension CharacterSet {
    // Keep blank-message and document-title decisions identical to JS trim().
    static let journalSpaces = CharacterSet(charactersIn: "\u{9}\u{a}\u{b}\u{c}\u{d} \u{a0}\u{1680}\u{2028}\u{2029}\u{202f}\u{205f}\u{3000}\u{feff}")
        .union(CharacterSet(charactersIn: "\u{2000}"..."\u{200a}"))
}

// Swift String equality folds canonically equivalent spellings. Journal
// edits must preserve the exact UTF-8, including source code and filenames.
func journalSameText(_ a: String?, _ b: String?) -> Bool {
    switch (a, b) {
    case let (.some(a), .some(b)): return a.utf8.elementsEqual(b.utf8)
    case (nil, nil): return true
    default: return false
    }
}

// A revision is an immutable value, separate from its position
// in the conversation.
struct JournalFile: Codable, Equatable, Sendable {
    let digest: String
    let type: String
    let size: Int

    init(data: Data, type: String) {
        digest = Self.hash(data)
        self.type = type
        size = data.count
    }

    static func hash(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    func valid(upTo megabytes: Int, allowEmpty: Bool = false) -> Bool {
        digest.utf8.count == 64 && digest.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
            && size >= (allowEmpty ? 0 : 1) && size <= megabytes * 1024 * 1024
            && type.utf8.count <= 150
            && type.range(of: #"^[a-zA-Z0-9][a-zA-Z0-9+._-]*/[a-zA-Z0-9.+_-]+$"#, options: .regularExpression) != nil
    }
}

struct JournalPhoto: Codable, Equatable, Sendable {
    let file: JournalFile
    let preview: JournalFile
    let name: String
    let width: Int
    let height: Int
    let takenAt: Int64?
    let modifiedAt: Int64?
}

enum JournalKind: String, Codable, CaseIterable, Sendable {
    case text, photos, voice, place, document
}

struct JournalBody: Codable, Equatable, Sendable {
    let kind: JournalKind
    var text: String
    var title: String?
    var file: JournalFile?
    var photos: [JournalPhoto]?
    var duration: Int?
    var peaks: [UInt8]?
    var transcript: String?
    var latitude: Double?
    var longitude: Double?
    var accuracy: Double?
    var label: String?

    var files: [JournalFile] {
        if let photos { return photos.flatMap { [$0.preview, $0.file] } }
        if let file { return [file] }
        return []
    }

    // Text and the optional place label are the only mutable short fields.
    func matchesDraft(_ original: Self) -> Bool {
        self == original && journalSameText(text, original.text) && journalSameText(label, original.label)
    }

    var canSend: Bool {
        !text.trimmingCharacters(in: .journalSpaces).isEmpty || kind != .text
    }

    func valid() -> Bool {
        guard canSend, text.utf16.count <= 32768, (title == nil || kind == .document),
              (file == nil || kind == .document || kind == .voice),
              (photos == nil || kind == .photos),
              (kind == .voice || (duration == nil && peaks == nil && transcript == nil)),
              (kind == .place || (latitude == nil && longitude == nil && accuracy == nil && label == nil))
        else { return false }
        switch kind {
        case .text: return true
        case .photos:
            guard let photos, (1...12).contains(photos.count) else { return false }
            return photos.allSatisfy { photo in
                photo.file.valid(upTo: 32) && photo.preview.valid(upTo: 4)
                && ["image/jpeg", "image/png", "image/webp", "image/avif"].contains(photo.preview.type)
                && (1...100_000).contains(photo.width) && (1...100_000).contains(photo.height)
                && photo.name.utf16.count <= 512 && JournalRecord.validTime(photo.takenAt ?? 0)
                && JournalRecord.validTime(photo.modifiedAt ?? 0)
            }
        case .voice:
            guard let file, let duration, let peaks else { return false }
            return file.type.hasPrefix("audio/") && file.valid(upTo: 64)
                && (0...86_400_000).contains(duration) && peaks.count <= 128 && (transcript?.utf16.count ?? 0) <= 32768
        case .place:
            guard let latitude, let longitude else { return false }
            return (-90...90).contains(latitude) && (-180...180).contains(longitude)
                && (0...1e8).contains(accuracy ?? 0) && (label?.utf16.count ?? 0) <= 512
        case .document:
            guard let title, let file else { return false }
            return !title.trimmingCharacters(in: .journalSpaces).isEmpty && title.utf16.count <= 256
                && text.utf16.count <= 640 && file.valid(upTo: 8, allowEmpty: true) && file.type == "text/markdown"
        }
    }

    var excerpt: String {
        if let title { return title }
        if !text.isEmpty { return String(text.prefix(160)) }
        switch kind {
        case .voice: return transcript ?? "Voice message"
        case .place: return label ?? "Location"
        case .photos: return photos?.count == 1 ? "Photo" : "Photos"
        default: return ""
        }
    }
}

// Unlike edit parents, the quoted revision need not be present locally.
struct JournalReply: Codable, Equatable, Sendable {
    let message: String
    let revision: String
}

struct JournalRecord: Codable, Equatable, Sendable {
    static let parentLimit = 64

    struct Source: Codable, Equatable, Sendable {
        let type: String
        let key: String
    }
    let v: Int
    let id: String
    let message: String
    let actor: String
    let clock: Int64
    let parents: [String]
    let createdAt: Int64
    let editedAt: Int64
    let offset: Int
    let source: Source?
    let body: JournalBody
    var reply: JournalReply? = nil

    var date: Date { Date(timeIntervalSince1970: Double(createdAt) / 1000) }
    var editDate: Date { Date(timeIntervalSince1970: Double(editedAt) / 1000) }
    // One-based to include the day before UTC 1970-01-01 at negative offsets.
    static let dayMillis: Int64 = 86_400_000
    static func localDay(_ time: Int64, offset: Int = 0) -> Int64 {
        (time + Int64(offset) * 60_000 + dayMillis) / dayMillis
    }
    var day: Int64 { Self.localDay(createdAt, offset: offset) }
    var calendarDate: Date { date.addingTimeInterval(TimeInterval(offset) * 60) }
    static func validTime(_ t: Int64) -> Bool { (0...253_402_300_799_999).contains(t) }
    static func millis(_ date: Date) -> Int64 { Int64((date.timeIntervalSince1970 * 1_000).rounded(.down)) }

    private static func validID(_ id: String) -> Bool {
        guard let uuid = UUID(uuidString: id) else { return false }
        let bytes = uuid.uuid
        // UUID versions 1 through 8 with the RFC variant, plus Nil and Max.
        return ((1...8).contains(bytes.6 >> 4) && bytes.8 >> 6 == 2)
            || id == "00000000-0000-0000-0000-000000000000"
            || uuid.uuidString == "FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF"
    }

    func validate() throws {
        if let source {
            guard source.type == "telegram", source.key.utf8.count == 64,
                  source.key.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) })
            else { throw JournalProblem.invalid }
        }
        if let reply {
            guard Self.validID(reply.message), Self.validID(reply.revision),
                  reply.message != message, reply.revision != message,
                  reply.message != id, reply.revision != id else { throw JournalProblem.invalid }
        }
        guard v == (reply == nil ? 1 : 2), Self.validTime(createdAt), Self.validTime(editedAt), (-840...840).contains(offset),
              (1...9_007_199_254_740_991).contains(clock), (clock == 1) == parents.isEmpty,
              (clock == 1) == (id == message), parents.count <= Self.parentLimit, Set(parents).count == parents.count,
              !parents.contains(id), ([id, message, actor] + parents).allSatisfy(Self.validID),
              body.valid() else { throw JournalProblem.invalid }
    }

    static func make(body: JournalBody, author: String, parents: [Self], now: Date = .now,
                     id: String = UUID().uuidString.lowercased(), reply: JournalReply? = nil) throws -> Self {
        let time = millis(now), root = parents.first
        let target = reply ?? root?.reply
        let event = Self(v: target == nil ? 1 : 2, id: id, message: root?.message ?? id, actor: author,
                         clock: (parents.map(\.clock).max() ?? 0) + 1, parents: parents.map(\.id).sorted(),
                         createdAt: root?.createdAt ?? time, editedAt: time,
                         offset: root?.offset ?? TimeZone.current.secondsFromGMT(for: now) / 60,
                         source: root?.source, body: body, reply: target)
        try event.validate()
        try event.verify(parents)
        return event
    }

    func verify(_ known: [Self]) throws {
        guard known.allSatisfy({ $0.message == message && $0.createdAt == createdAt &&
                $0.offset == offset && $0.source == source && $0.reply == reply &&
                $0.clock < clock && parents.contains($0.id) }),
              known.count < parents.count || (known.map(\.clock).max() ?? 0) + 1 == clock
        else { throw JournalProblem.invalid }
    }

    func wins(over other: Self) -> Bool {
        (clock, editedAt, id) > (other.clock, other.editedAt, other.id)
    }
}

// Device-local presentation only. An explicit choice refers to one exact URL,
// never a position that could silently start pointing elsewhere after an edit.
struct JournalPreviewChoice: Codable, Equatable, Sendable {
    let key: String
    static let hidden = Self(key: "hidden")
    static func show(_ url: URL) -> Self { Self(key: JournalFile.hash(Data(url.absoluteString.utf8))) }
}

struct JournalEntry: Equatable, Sendable {
    var event: JournalRecord
    var count: Int
    var tips: [String]
    var preview: JournalPreviewChoice? = nil
    // Derived on this device. Never merge these words into the immutable
    // record, an edit draft, a backup, or a revision sent to another client.
    var localSpeech: String? = nil
    var transcript: String? {
        if let text = body.transcript, !text.trimmingCharacters(in: .journalSpaces).isEmpty { return text }
        return localSpeech?.isEmpty == false ? localSpeech : nil
    }
    var needsSpeech: Bool {
        body.kind == .voice && !conflict && localSpeech == nil && transcript == nil
    }
    var body: JournalBody { event.body }
    var id: String { event.message }
    var conflict: Bool { tips.count > 1 }
}

struct JournalDraft: Codable, Equatable, Sendable {
    var token = UUID().uuidString.lowercased()
    var body = JournalBody(kind: .text, text: "")
    var parents = [String]()
    var name: String?
    var markdown: String?
    var key: String {
        let prefix = markdown == nil ? "message:" : "document:"
        return prefix + (base ?? "new")
    }
    var base: String?
    var following: String?
    var reply: JournalReply? = nil
    var preview: JournalPreviewChoice? = nil

    // Draft-only provenance survives relaunch and parking this draft while
    // another message is edited. An unmarked label belongs to the writer.
    private(set) var automaticPlaceName: Bool? = nil

    mutating func movePin(latitude: Double, longitude: Double, accuracy: Double?, name: String?, caption: String) {
        let manual = body.kind == .place && automaticPlaceName != true ? body.label : nil
        body = JournalBody(kind: .place, text: caption, latitude: latitude,
                           longitude: longitude, accuracy: accuracy)
        setPlaceName(manual ?? name, suggested: manual == nil)
    }

    mutating func setPlaceName(_ name: String?, suggested: Bool = false) {
        body.label = name
        automaticPlaceName = suggested && name != nil ? true : nil
    }

    // After a failed send the next thought lives beside the failed one.
    // Only a completely cleared new message may give up its place to it.
    var canResumeFollowing: Bool {
        following != nil && base == nil && parents.isEmpty && markdown == nil && reply == nil &&
            body.kind == .text && body.text.isEmpty
    }

    @discardableResult
    mutating func resumeFollowing() -> Bool {
        guard canResumeFollowing, let following else { return false }
        body.text = following
        preview = nil
        self.following = nil
        return true
    }
}

enum JournalProblem: LocalizedError {
    case invalid, storage, changed, missing, corrupt, version, tooLarge, disconnected
    var errorDescription: String? {
        switch self {
        case .invalid: return "This journal entry is incomplete or invalid."
        case .storage: return "Couldn’t save your journal. Check available space and try again."
        case .changed: return "This draft changed in another window. Your text is still here."
        case .missing: return "This attachment isn’t on this device yet."
        case .corrupt: return "This attachment didn’t match the original."
        case .version: return "This version of the journal needs a newer app."
        case .tooLarge: return "Use a document for longer entries. A document can be up to 8 MB."
        case .disconnected: return "Reconnect to your original Journal hub."
        }
    }
}

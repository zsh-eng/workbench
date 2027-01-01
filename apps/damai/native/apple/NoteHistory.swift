#if os(iOS) || NATIVE_NOTES_TEST
import CryptoKit
import Foundation
import Loro

/// Same root, initial insertion IDs, and commit messages as vault/records.ts.
/// Every save and history session owns a new document. No checkout can put
/// the editor's working snapshot into detached mode.
enum NoteHistory {
    enum Problem: Error { case invalid, mismatch, incomplete, unavailable }
    private static let limit = 512
    private static let tag = "damai:edit:"

    struct Point: Sendable {
        let at: Int64?
        let magnitude: Double
        let limited: Bool
        fileprivate let ids: [Id]
        fileprivate let reader: Reader?
        fileprivate let parents: [Id]?
    }

    // A session shares one disposable checkout instead of decoding the full
    // snapshot on each tick. A preview and its text read must be atomic.
    fileprivate final class Reader: Sendable {
        let snapshot: String
        private let doc: LoroDoc
        private let lock = NSLock()

        init(_ snapshot: String, _ doc: LoroDoc) {
            self.snapshot = snapshot
            self.doc = doc
        }

        func read(_ ids: [Id]) throws -> String {
            lock.lock()
            defer { lock.unlock() }
            try doc.checkout(frontiers: Frontiers.fromIds(ids: ids))
            return doc.getText(id: "markdown").toString()
        }
    }

    static func preview(snapshot: String, point: Point) throws -> String {
        guard let reader = point.reader, reader.snapshot == snapshot else { throw Problem.unavailable }
        return try reader.read(point.ids)
    }

    // A chronological neighbour can be a concurrent branch. Compare the
    // revision with its causal input, only after the dial stops. A synthetic
    // merged frontier has no single edit to reveal.
    static func editOffset(point: Point, text: String) throws -> Int? {
        guard let parents = point.parents, let reader = point.reader else { return nil }
        return editOffset(before: try reader.read(parents), after: text)
    }

    static func editOffset(before: String, after: String) -> Int? {
        var offset = 0
        for (a, b) in zip(before.utf16, after.utf16) {
            if a != b { break }
            offset += 1
        }
        let text = after as NSString
        if offset == text.length { return offset == before.utf16.count ? nil : offset }
        // A shared high surrogate or combining sequence can hide the start.
        return text.rangeOfComposedCharacterSequence(at: offset).location
    }

    private static func initialPeer(_ id: String, _ text: String) -> UInt64 {
        var digest = SHA256()
        digest.update(data: Data(id.utf8))
        digest.update(data: Data([0]))
        digest.update(data: Data(text.utf8))
        return digest.finalize().prefix(8).reduce(UInt64(0)) { ($0 << 8) | UInt64($1) } >> 1
    }

    private static func open(_ id: String, _ body: String, _ snapshot: String?) throws -> LoroDoc {
        let doc = LoroDoc()
        let text = doc.getText(id: "markdown")
        if let snapshot {
            guard !snapshot.isEmpty, let data = Data(base64Encoded: snapshot),
                  try decodeImportBlobMeta(bytes: data, checkChecksum: true).mode == "snapshot" else {
                throw Problem.invalid
            }
            let result = try doc.import(bytes: data)
            guard result.pending?.isEmpty != false, !doc.isShallow() else { throw Problem.incomplete }
            // Swift equality normalizes canonical equivalents. Loro offsets
            // and initial insertion IDs require the actual code points.
            guard text.toString().utf8.elementsEqual(body.utf8) else { throw Problem.mismatch }
        } else if !body.isEmpty {
            let peer = doc.peerId()
            try doc.setPeerId(peer: initialPeer(id, body))
            try text.insertUtf16(pos: 0, s: body)
            doc.commit()
            try doc.setPeerId(peer: peer)
        }
        return doc
    }

    static func edit(id: String, before: String, snapshot: String?, after: String, at: Int64) throws -> String {
        guard known(at) != nil, before.utf8.count <= Int(Int32.max), after.utf8.count <= Int(Int32.max) else {
            throw Problem.invalid
        }
        let doc = try open(id, before, snapshot)
        if before.utf8.elementsEqual(after.utf8) {
            if let snapshot { return snapshot }
            return try doc.exportSnapshot().base64EncodedString()
        }
        let text = doc.getText(id: "markdown")
        if before.isEmpty {
            try text.insertUtf16(pos: 0, s: after)
        } else if after.isEmpty {
            try text.deleteUtf16(pos: 0, len: text.lenUtf16())
        } else {
            // This is a whole-text save. Keep character IDs in unchanged
            // runs between edits, including very short runs and emoji.
            try text.update(s: after, options: UpdateOptions(timeoutMs: 250, useRefinedDiff: false))
        }
        doc.setNextCommitTimestamp(timestamp: at / 1000)
        doc.setNextCommitMessage(msg: tag + String(at))
        doc.commit()
        guard text.toString().utf8.elementsEqual(after.utf8) else { throw Problem.mismatch }
        return try doc.exportSnapshot().base64EncodedString()
    }

    static func verify(id: String, text: String, snapshot: String) throws {
        _ = try open(id, text, snapshot)
    }

    // Import the peer history itself. Diffing the peer’s displayed text would
    // assign new IDs to its edits and duplicate them on the next delivery.
    static func merge(id: String, text: String, snapshot: String,
                      verifiedRemote: String) throws -> (String, String) {
        let doc = try open(id, text, snapshot)
        guard let data = Data(base64Encoded: verifiedRemote) else { throw Problem.invalid }
        let status = try doc.import(bytes: data)
        guard status.pending?.isEmpty != false else { throw Problem.incomplete }
        if status.success.isEmpty { return (text, snapshot) }
        return (doc.getText(id: "markdown").toString(), try doc.exportSnapshot().base64EncodedString())
    }

    private static func known(_ ms: Int64) -> Int64? {
        (1...8_640_000_000_000_000).contains(ms) ? ms : nil
    }

    private static func date(_ change: ChangeMeta, parents: [Id], times: [Id: Clock]) -> Int64? {
        if let message = change.message, message.hasPrefix(tag),
           let ms = Int64(message.dropFirst(tag.count)), let exact = known(ms) { return exact }
        // An untimed legacy edit may inherit its parent's timestamp.
        let seconds = change.timestamp
        guard seconds > 0, seconds <= 8_640_000_000_000,
              parents.allSatisfy({ (times[$0]?.seconds ?? .max) < seconds }) else { return nil }
        return seconds * 1000
    }

    private struct Clock {
        let seconds: Int64
        let order: Int64
    }

    private struct Candidate {
        let ids: [Id]
        var parent: [Id]?
        var at: Int64?
        var magnitude: Double = 0
    }

    private static func frontier(_ ids: Frontiers) -> [Id] {
        ids.toVec().sorted { ($0.peer, $0.counter) < ($1.peer, $1.counter) }
    }

    // Only recorded tips, observed multi-parent inputs, and the saved head
    // describe real documents. Never replay parallel branches as one writer.
    private static func candidates(_ changes: [ChangeMeta], heads: [Id]) throws -> [Candidate] {
        var times = [Id: Clock]()
        var ordered = [(clock: Int64, lamport: UInt32, peer: String, point: Candidate)]()
        for change in changes.reversed() {
            guard change.len > 0, let end = Int32(exactly: Int64(change.id.counter) + Int64(change.len) - 1) else {
                throw Problem.invalid
            }
            let tip = Id(peer: change.id.peer, counter: end)
            let parents = frontier(change.deps)
            let at = date(change, parents: parents, times: times)
            // Clock rollback cannot sort an edit before its own inputs.
            let order = max(at ?? 0, parents.compactMap { times[$0]?.order }.max() ?? 0)
            times[tip] = Clock(seconds: change.timestamp, order: order)
            let point = Candidate(ids: [tip], parent: parents, at: at, magnitude: Double(change.len))
            ordered.append((order, change.lamport, String(tip.peer), point))
        }
        ordered.sort { ($0.clock, $0.lamport, $0.peer) < ($1.clock, $1.lamport, $1.peer) }
        var result = [Candidate]()
        var merges = Set<[Id]>()
        for item in ordered {
            if let parents = item.point.parent, parents.count > 1, merges.insert(parents).inserted {
                result.append(Candidate(ids: parents))
            }
            result.append(item.point)
        }
        if result.last?.ids != heads { result.append(Candidate(ids: heads)) }
        return result
    }

    static func points(id: String, text: String, snapshot: String?, createdAt: Int64) throws -> [Point] {
        let creation = known(createdAt)
        guard let snapshot else {
            return [Point(at: creation, magnitude: 0, limited: false, ids: [], reader: nil, parents: nil)]
        }
        let doc = try open(id, text, snapshot)
        let heads = frontier(doc.oplogFrontiers())
        guard heads.count <= limit else { throw Problem.incomplete }
        let reader = Reader(snapshot, doc)
        if heads.isEmpty { return [Point(at: creation, magnitude: 0, limited: false, ids: [], reader: reader, parents: nil)] }
        var changes = [ChangeMeta]()
        var limited = false
        try doc.travelChangeAncestors(ids: heads) { change in
            guard changes.count < limit, change.deps.toVec().count <= limit else {
                limited = true
                return false
            }
            changes.append(change)
            return true
        }
        var rows = try candidates(changes, heads: heads)
        if let first = rows.first, first.parent == [], let tip = first.ids.first {
            if first.at == nil, initialPeer(id, try reader.read(first.ids)) == tip.peer {
                rows[0].at = creation
            } else {
                rows.insert(Candidate(ids: [], at: creation), at: 0)
            }
        }
        // Match the web index's bound on duplicate parallel/merge previews.
        var kept = [Candidate]()
        var remaining = 32 * 1024 * 1024
        for row in rows.reversed() {
            guard kept.count < limit else { limited = true; break }
            if let newer = kept.last, newer.parent != row.ids {
                let lhs = try reader.read(row.ids), rhs = try reader.read(newer.ids)
                remaining -= lhs.utf16.count + rhs.utf16.count
                guard remaining >= 0 else { limited = true; break }
                if lhs.utf8.elementsEqual(rhs.utf8) { continue }
            }
            kept.append(row)
        }
        return kept.reversed().enumerated().map { i, row in
            Point(at: row.at, magnitude: row.magnitude, limited: limited && i == 0, ids: row.ids,
                  reader: reader, parents: row.parent)
        }
    }
}

// One checkout in flight and one replaceable destination. Returning to the
// displayed revision cancels the pending jump, including after a reversal.
struct NoteScrub {
    private(set) var showing: Int
    private(set) var requested: Int
    private(set) var loading: Int?

    init(latest: Int) { showing = latest; requested = latest }

    mutating func request(_ index: Int) -> Int? {
        requested = index
        guard loading == nil, index != showing else { return nil }
        loading = index
        return index
    }

    mutating func finish(_ index: Int) -> Bool {
        guard loading == index else { return false }
        loading = nil
        guard requested == index else { return false }
        showing = index
        return true
    }
}
#endif

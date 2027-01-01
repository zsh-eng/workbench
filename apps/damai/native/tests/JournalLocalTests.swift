import Foundation

private struct Failure: Error { let reason: String }

private func check(_ ok: Bool, _ context: String = "", line: Int = #line) throws {
    if !ok { throw Failure(reason: "JournalLocalTests.swift \(line) \(context)") }
}

private func rejects(_ reason: JournalProblem, line: Int = #line,
                     _ block: () async throws -> Void) async throws {
    do { try await block() }
    catch let problem as JournalProblem where problem == reason { return }
    throw Failure(reason: "JournalLocalTests.swift \(line) expected \(reason)")
}

private func id(_ n: Int) -> String { String(format: "bf068780-c504-4c57-a652-%012llx", Int64(n)) }
private let now = Date(timeIntervalSince1970: 1_700_000_000)

private extension JournalLocal {
    func deliver(_ batch: [JournalRecord], local: Bool = false) throws {
        let db = try database()
        try db.transaction { for row in batch { try append(db, row, local: local) } }
    }

    func receiveFile(_ ref: JournalFile, _ data: Data) throws {
        let db = try database()
        try db.transaction { try put(db, ref, data) }
    }

    func inject(_ sql: String) throws { try database().run(sql) }
    func value(_ sql: String) throws -> String? { try database().one(sql) }
}

private struct Random {
    var state: UInt64
    mutating func pick(_ n: Int) -> Int {
        state = state &* 6364136223846793005 &+ 1442695040888963407
        return Int(state >> 32) % n
    }
}

private let telegram = JournalRecord.Source(type: "telegram", key: String(repeating: "a", count: 64))
private func text(_ value: String) -> JournalBody { JournalBody(kind: .text, text: value) }
private func root(_ n: Int, _ body: JournalBody, at: Int64 = 1_700_000_000_000,
                  offset: Int = 480) -> JournalRecord {
    JournalRecord(v: 1, id: id(n), message: id(n), actor: id(2001), clock: 1, parents: [],
                  createdAt: at, editedAt: at, offset: offset, source: telegram, body: body)
}

private func edit(_ n: Int, _ parents: [JournalRecord], _ body: JournalBody,
                  time: Int64 = 1_700_000_000_000) -> JournalRecord {
    let first = parents[0]
    return JournalRecord(v: 1, id: id(n), message: first.message, actor: id(2001 + n % 3),
                         clock: parents.map(\.clock).max()! + 1, parents: parents.map(\.id).sorted(),
                         createdAt: first.createdAt, editedAt: time, offset: first.offset,
                         source: first.source, body: body)
}

// Derive every visible entry from the entire delivered set, with no
// incremental tip maintenance, links, or SQLite indexes in the oracle.
private func ranked(_ events: [JournalRecord]) -> [JournalRecord] {
    events.sorted {
        if $0.clock != $1.clock { return $0.clock > $1.clock }
        if $0.editedAt != $1.editedAt { return $0.editedAt > $1.editedAt }
        return $0.id > $1.id
    }
}
private func project(_ events: [JournalRecord]) -> JournalEntry {
    let obsolete = Set(events.flatMap(\.parents))
    return JournalEntry(event: ranked(events)[0], count: events.count,
                        tips: events.map(\.id).filter { !obsolete.contains($0) }.sorted())
}

@main
struct JournalLocalTests {
    static func main() async {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        do {
            try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
            defer { try? FileManager.default.removeItem(at: root) }
            let env = ProcessInfo.processInfo.environment
            let replay = env["DAMAI_JOURNAL_LOCAL_SEED"]
            guard let first = UInt64(replay ?? "201"),
                  let cases = Int(env["DAMAI_JOURNAL_LOCAL_CASES"] ?? (replay == nil ? "5" : "1")),
                  (1...128).contains(cases) else { throw Failure(reason: "Bad Journal seed or case count") }
            let sentinel = root.appendingPathComponent("outside.sqlite")
            // An empty file would be a writable SQLite target without NOFOLLOW.
            let marker = Data()
            try marker.write(to: sentinel)
            try FileManager.default.createSymbolicLink(at: root.appendingPathComponent("entries.sqlite"), withDestinationURL: sentinel)
            try await rejects(.storage) { _ = try await JournalLocal(home: root).page() }
            try check(try Data(contentsOf: sentinel) == marker)
            try await delayedFile(JournalLocal(home: root.appendingPathComponent("late")))
            try await movedPin(root.appendingPathComponent("places"))
            try await replies(root.appendingPathComponent("replies"))
            try await transcription(JournalLocal(home: root.appendingPathComponent("speech")))
            try await automaticSpeech(JournalLocal(home: root.appendingPathComponent("automatic")))
            try await damagedDraft(JournalLocal(home: root.appendingPathComponent("draft")))
            try await damagedAlbum(JournalLocal(home: root.appendingPathComponent("album")))
            try await calendar(JournalLocal(home: root.appendingPathComponent("calendar")))
            try await calendarPhotos(JournalLocal(home: root.appendingPathComponent("calendar-photos")))
            try await limits(JournalLocal(home: root.appendingPathComponent("limits")))
            try await collisions(JournalLocal(home: root.appendingPathComponent("collisions")))
            for i in 0..<cases {
                let seed = first &+ UInt64(i)
                do { try await simulate(root, seed: seed) }
                catch { throw Failure(reason: "DAMAI_JOURNAL_LOCAL_SEED=\(seed) \(error)") }
            }
            try await offlineCaption(root.appendingPathComponent("captions"))
            try await combine(JournalLocal(home: root.appendingPathComponent("combine")))
            try await following(root.appendingPathComponent("following"))
            try await drafts(root.appendingPathComponent("staged"))
            print("Journal local checks passed \(cases) schedules with three SQLite replicas per seed")
        } catch {
            print("Journal failed: \(error)")
            exit(1)
        }
    }

    static func movedPin(_ home: URL) async throws {
        var draft = JournalDraft()
        draft.movePin(latitude: 1, longitude: 103, accuracy: 5, name: "Pier", caption: "Evening")
        let key = draft.key
        try await JournalLocal(home: home).save(draft, replacing: nil)

        func restored() async throws -> JournalDraft {
            guard let saved = try await JournalLocal(home: home).draft(key) else {
                throw Failure(reason: "Place draft missing")
            }
            return saved
        }
        draft = try await restored()
        draft.movePin(latitude: 2, longitude: 104, accuracy: nil, name: nil, caption: draft.body.text)
        try check(draft.body.label == nil && draft.body.accuracy == nil && draft.body.text == "Evening")
        draft.setPlaceName("Harbour", suggested: true)
        try await JournalLocal(home: home).save(draft, replacing: draft.token)
        draft = try await restored()
        draft.movePin(latitude: 3, longitude: 105, accuracy: 6, name: "Lighthouse", caption: draft.body.text)
        try check(draft.body.label == "Lighthouse")
        draft.setPlaceName("Our spot")
        try await JournalLocal(home: home).save(draft, replacing: draft.token)
        draft = try await restored()
        draft.movePin(latitude: 4, longitude: 106, accuracy: nil, name: "Marina", caption: draft.body.text)
        try check(draft.body.label == "Our spot" && draft.body.latitude == 4 && draft.body.longitude == 106)
        draft.setPlaceName(nil)
        draft.movePin(latitude: 5, longitude: 107, accuracy: nil, name: "Hill", caption: draft.body.text)
        let sent = try await JournalLocal(home: home).send(draft, replacing: draft.token, at: now)
        try check(sent.body.label == "Hill" && sent.body.text == "Evening")
        let payload = try JSONEncoder().encode(sent.event)
        try check(!String(decoding: payload, as: UTF8.self).contains("automaticPlaceName"))
    }

    static func replies(_ home: URL) async throws {
        var db = JournalLocal(home: home)
        try check(try await db.value("PRAGMA user_version") == "1")
        let first = root(50, text("First light"))
        let second = edit(51, [first], text("Sunrise"))
        let link = JournalReply(message: first.id, revision: first.id)
        // An unsent reply has no body yet, and may survive a restart.
        var draft = JournalDraft(reply: link)
        try await rejects(.changed) { try await db.save(draft, replacing: "missing") }
        try check(try await db.value("PRAGMA user_version") == "1")
        try await db.save(draft, replacing: nil)
        try check(try await db.value("PRAGMA user_version") == "2")
        db = JournalLocal(home: home)
        try check(try await db.draft(draft.key) == draft)
        try await rejects(.invalid) { _ = try await db.send(draft, replacing: draft.token) }
        try check(try await db.draft(draft.key) == draft)
        draft.body = text("Remember to come back")
        let sent = try await db.send(draft, replacing: draft.token, at: now)
        try check(sent.event.v == 2 && sent.event.reply == link && sent.event.parents.isEmpty)
        let incoming = JournalLocal(home: home.appendingPathComponent("inbound"))
        let corrupt = edit(62, [sent.event], text("V1 edit that lost the reply"))
        try await rejects(.invalid) { try await incoming.deliver([sent.event, corrupt]) }
        try check(try await incoming.value("PRAGMA user_version") == "1")
        try check(try await incoming.head(sent.id) == nil)
        try await incoming.deliver([sent.event])
        try check(try await incoming.value("PRAGMA user_version") == "2")
        try check(try await db.quoted(link) == nil)
        try await db.deliver([second, first, second])
        try check(try await db.quoted(link) == first)
        try check(try await db.quoted(JournalReply(message: sent.id, revision: first.id)) == nil)
        try check(try await db.head(first.id)?.event == second)
        let edited = JournalDraft(body: text("Return tomorrow"), parents: [sent.event.id], base: sent.id)
        let saved = try await db.send(edited, replacing: nil)
        try check(saved.event.reply == link && saved.event.v == 2 && saved.count == 2)
        try check(try await db.page(query: "Sunrise").map(\.id) == [first.id])
        let fork = JournalRecord(v: 2, id: id(74), message: sent.id, actor: id(1001), clock: 4,
                                 parents: [id(70)], createdAt: sent.event.createdAt, editedAt: sent.event.editedAt,
                                 offset: sent.event.offset, source: nil, body: text("Redirected"),
                                 reply: JournalReply(message: first.id, revision: second.id))
        // A parent hidden by partial delivery must not permit retargeting.
        try await rejects(.invalid) { try await db.deliver([fork]) }
        try check(try await db.head(sent.id) == saved)
        let legacy = try JSONEncoder().encode(first)
        try check(!String(decoding: legacy, as: UTF8.self).contains("\"reply\""))
        let invalid = JournalDraft(body: text("No"), reply: JournalReply(message: "bad", revision: second.id))
        try await rejects(.invalid) { _ = try await db.send(invalid, replacing: nil) }
        var pending = JournalDraft(following: "Unsent later thought", reply: link)
        try check(!pending.resumeFollowing() && pending.following != nil)
        pending.reply = nil
        try check(pending.resumeFollowing() && pending.body.text == "Unsent later thought")
    }

    static func transcription(_ db: JournalLocal) async throws {
        let audio = Data([4, 8, 15, 16, 23, 42])
        let file = JournalFile(data: audio, type: "audio/mp4")
        let voice = JournalBody(kind: .voice, text: "Morning", file: file, duration: 830, peaks: [4, 5, 6])
        let first = root(1, voice)
        try await db.receiveFile(file, audio)
        try await db.deliver([first])
        try await rejects(.invalid) { _ = try await db.addTranscript("  ", for: first) }
        try await rejects(.invalid) { _ = try await db.addTranscript(String(repeating: "🎤", count: 16_385), for: first) }
        var caption = voice
        caption.text = "A correction"
        let saved = edit(2, [first], caption)
        try await db.deliver([saved])
        let result = try await db.addTranscript(" Walking home ", for: first)
        try check(result.body.transcript == "Walking home" && result.body.text == caption.text)
        try check(result.event.parents == [saved.id] && result.count == 3 && result.body.file == file)
        try check(result.event.createdAt == first.createdAt && result.event.source == first.source)
        try check(try await db.page(query: "walking").first == result)
        try check(try await db.addTranscript("Another worker", for: first) == result)
        try check(try await db.value("SELECT count(*) FROM pending") == "1")
        try check(try await db.history(first.id).count == 3)
        try check(try await db.bytes(file) == audio)
        let fork = root(3, voice)
        try await db.deliver([fork, edit(4, [fork], caption), edit(5, [fork], voice)])
        try await rejects(.changed) { _ = try await db.addTranscript("Do not resolve", for: fork) }
        let pending = root(6, voice)
        try await db.deliver([pending])
        let draft = JournalDraft(body: caption, parents: [pending.id], base: pending.id)
        try await db.save(draft, replacing: nil)
        try await rejects(.changed) { _ = try await db.addTranscript("Wait for caption", for: pending) }
        try check(try await db.draft(draft.key) == draft)
        let replaced = root(7, voice)
        try await db.deliver([replaced, edit(8, [replaced], text("Replaced"))])
        try await rejects(.changed) { _ = try await db.addTranscript("Unrelated", for: replaced) }
        try check(try await db.value("SELECT count(*) FROM pending") == "1")
    }

    static func automaticSpeech(_ db: JournalLocal) async throws {
        let bytes = Data([8, 13, 21]), otherBytes = Data([5, 8, 13])
        let file = JournalFile(data: bytes, type: "audio/mp4")
        let voice = JournalBody(kind: .voice, text: "Dinner", file: file, duration: 400, peaks: [])
        let original = root(21, voice)
        try await db.deliver([original])
        try await rejects(.missing) { _ = try await db.recognize(original) { _ in "not available" } }
        try await db.receiveFile(file, bytes)
        try await rejects(.corrupt) { _ = try await db.recognize(original) { _ in throw JournalProblem.corrupt } }
        try check(try await db.head(original.id)?.needsSpeech == true)
        var changed = voice
        changed.text = "Late dinner"
        let caption = edit(22, [original], changed)
        let result = try await db.recognize(original) { verified in
            try check(verified == bytes)
            try await db.deliver([caption])
            return "  On the river  "
        }
        try check(result?.event == caption && result?.transcript == "On the river")
        try check(result?.body.transcript == nil && result?.count == 2)
        try check(try await db.history(original.id).count == 2)
        try check(try await db.page(query: "river").first == result)
        let reopened = JournalLocal(home: db.home)
        try check(try await reopened.recognize(caption) { _ in throw JournalProblem.invalid } == result)
        let later = edit(23, [caption], voice)
        try await db.deliver([later])
        try check(try await db.page(query: "river").first?.event == later)
        var existing = voice
        existing.transcript = "Saved words"
        let authored = edit(24, [later], existing)
        try await db.deliver([authored])
        try check(try await db.page(query: "river").isEmpty)
        try check(try await db.head(original.id)?.transcript == "Saved words")

        // A replacement during recognition must not receive the old audio's words.
        let second = root(25, voice)
        var replacement = voice
        let newFile = JournalFile(data: otherBytes, type: "audio/mp4")
        replacement.file = newFile
        let swapped = edit(26, [second], replacement)
        try await db.receiveFile(newFile, otherBytes)
        try await db.deliver([second])
        let stale = try await db.recognize(second) { _ in
            try await db.deliver([swapped])
            return "stale"
        }
        try check(stale == nil)
        try check(try await db.page(query: "stale").isEmpty)
        let silent = try await db.recognize(swapped) { _ in "  \n" }
        try check(silent?.transcript == nil && silent?.needsSpeech == false)
        try check(try await reopened.recognize(swapped) { _ in throw JournalProblem.invalid } == silent)
        // Sweep past a full page of unavailable audio. Tied timestamps
        // exercise the message-id cursor, including a skipped decoder failure.
        let older = root(31, voice), newer = root(32, voice), offline = root(33, voice)
        try await db.deliver([older, newer, offline])
        var unavailable = voice
        unavailable.file = JournalFile(data: Data([9, 8]), type: "audio/mp4")
        let missing = unavailable
        try await db.deliver((40...60).map { root($0, missing) })
        let first = try await db.nextSpeech(before: nil, skipping: [offline.id])
        try check(first == newer)
        let secondClip = try await db.nextSpeech(before: first, skipping: [])
        try check(secondClip == older)
        try check(try await db.nextSpeech(before: secondClip, skipping: []) == nil)
        try check(try await db.value("SELECT count(*) FROM pending") == "0")
    }

    static func delayedFile(_ db: JournalLocal) async throws {
        let data = Data("A very long walk past the lighthouse 🌅".utf8)
        let ref = JournalFile(data: data, type: "text/markdown")
        let doc = JournalBody(kind: .document, text: "A short excerpt", title: "Evening", file: ref)
        let record = try JournalRecord.make(body: doc, author: id(99), parents: [], now: now, id: id(1))
        let old = root(2, doc)
        let replacement = edit(3, [old], text("Replaced"))
        try await db.deliver([record, old, replacement])
        try check(try await db.value("SELECT count(*) FROM needed") == "1")
        try await rejects(.corrupt) { try await db.receiveFile(ref, Data(repeating: 1, count: data.count)) }
        try check(try await db.value("SELECT count(*) FROM needed") == "1")
        try check(try await db.page(query: "Lighthouse").isEmpty)
        try await db.receiveFile(ref, data)
        try check(try await db.value("SELECT count(*) FROM needed") == "0")
        try check(try await db.page(query: "Replaced").first?.id == old.id)
        let malformed = Data([0xc0, 0xaf])
        let invalid = JournalFile(data: malformed, type: "text/markdown")
        let bad = root(4, JournalBody(kind: .document, text: "", title: "Test", file: invalid))
        try await db.deliver([bad])
        try await db.receiveFile(invalid, malformed)
        try await rejects(.invalid) { _ = try await db.markdown(bad) }
        try check(try await db.page(query: "Lighthouse").map(\.id) == [record.id], "late Markdown must become searchable")
    }

    static func damagedAlbum(_ db: JournalLocal) async throws {
        var files: [String: Data] = [:]
        let photos = [UInt8(1), 2, 3].map { n in
            let data = Data([1, n]), thumb = Data([2, n])
            let file = JournalFile(data: data, type: "image/heic"), preview = JournalFile(data: thumb, type: "image/jpeg")
            files[file.digest] = data
            files[preview.digest] = thumb
            return JournalPhoto(file: file, preview: preview, name: "\(n).heic", width: 10, height: 20, takenAt: nil, modifiedAt: nil)
        }
        let draft = JournalDraft(body: JournalBody(kind: .photos, text: "At the waterfront", photos: photos))
        try await db.save(draft, replacing: nil, files: files)
        let second = photos[1]
        try await db.inject("UPDATE objects SET content=zeroblob(length(content)) WHERE digest='\(second.preview.digest)'")
        try await db.inject("DELETE FROM objects WHERE digest='\(second.file.digest)'")
        do {
            _ = try await db.send(draft, replacing: draft.token, at: now, rebuildPreview: { _ in Data([9]) })
            throw Failure(reason: "Sent incomplete album")
        } catch let issue as JournalPhotoIssue {
            try check(issue.index == 1 && issue.count == 3 && issue.originalUnavailable)
        }
        try check(try await db.page().isEmpty)
        try check(try await db.draft(draft.key) == draft)
        try check(try await db.value("SELECT count(*) FROM needed") == "0")
        let original = files[second.file.digest]!
        let jpeg = Data([7, 8, 9])
        try await db.save(draft, replacing: draft.token, files: [second.file.digest: original])
        let sent = try await db.send(draft, replacing: draft.token, at: now, rebuildPreview: { bytes in
            try check(bytes == original)
            return jpeg
        })
        let repaired = sent.body.photos!
        try check(repaired.count == 3 && repaired[0] == photos[0] && repaired[2] == photos[2])
        try check(repaired[1].file == second.file && repaired[1].name == second.name)
        try check(try await db.bytes(repaired[1].preview) == jpeg)
        try check(try await db.bytes(repaired[1].file) == original)
        try check(sent.body.text == draft.body.text)
        try check(try await db.draft(draft.key) == nil)
    }

    static func damagedDraft(_ db: JournalLocal) async throws {
        let clip = Data([2, 7, 4, 1])
        let file = JournalFile(data: clip, type: "audio/mp4")
        let voice = JournalBody(kind: .voice, text: "Lunch", file: file, duration: 1200, peaks: [0, 255])
        let draft = JournalDraft(token: id(8), body: voice)
        try await db.save(draft, replacing: nil, files: [file.digest: clip])
        try await db.inject("UPDATE objects SET content=zeroblob(length(content))")
        try await rejects(.corrupt) { _ = try await db.send(draft, replacing: draft.token, at: now) }
        try check(try await db.draft(draft.key) == draft)
        try check(try await db.page().isEmpty)
        try check(try await db.value("SELECT count(*) FROM needed") == "0")

        // Caption edits must survive even if the original is damaged between launches.
        // Neither a stale writer nor an unrelated attachment can claim the old slot.
        var latest = draft
        for (index, sql) in ["UPDATE objects SET content=zeroblob(1)", "DELETE FROM objects"].enumerated() {
            try await db.inject(sql)
            var next = latest
            next.token = id(9 + index)
            next.body.text += " at the pier"
            try await db.save(next, replacing: latest.token)
            try await rejects(.changed) { try await db.save(latest, replacing: latest.token) }
            let problem: JournalProblem = sql.hasPrefix("DELETE") ? .missing : .corrupt
            try await rejects(problem) { _ = try await db.send(next, replacing: next.token, at: now) }
            var other = next
            other.body.file = JournalFile(data: clip, type: "audio/wav")
            try await rejects(problem) { try await db.save(other, replacing: next.token) }
            try check(try await JournalLocal(home: db.home).draft(next.key) == next)
            try check(try await db.value("SELECT count(*) FROM staged") == "1")
            try check(try await db.value("SELECT count(*) FROM needed") == "0")
            try check(try await db.value("SELECT count(*) FROM pending") == "0")
            latest = next
        }
        try await db.save(latest, replacing: latest.token, files: [file.digest: clip])
        let sent = try await db.send(latest, replacing: latest.token, at: now)
        try check(sent.body == latest.body)
        try check(try await db.draft(latest.key) == nil)

        // The same digest now has a committed owner. Queue and repair only verified bytes.
        try await db.inject("UPDATE objects SET content=zeroblob(length(content))")
        try await rejects(.corrupt) { _ = try await db.bytes(file) }
        try await rejects(.corrupt) { _ = try await db.bytes(file) }
        try check(try await db.value("SELECT count(*) FROM needed") == "1")
        try await rejects(.corrupt) { try await db.receiveFile(file, Data(repeating: 0, count: clip.count)) }
        try check(try await db.value("SELECT count(*) FROM needed") == "1")
        try await db.receiveFile(file, clip)
        try check(try await db.bytes(file) == clip)
        try check(try await db.value("SELECT count(*) FROM needed") == "0")
    }
}

extension JournalLocalTests {
    static func simulate(_ dir: URL, seed: UInt64) async throws {
        var rng = Random(state: seed)
        let offsets = [-840, -210, 0, 345, 765, 840]
        let initial = (1...49).map { i -> JournalRecord in
            let body = i % 4 == 0 ? JournalBody(kind: .place, text: "Map \(i)", latitude: 1, longitude: 103)
                : text("Morning \(i) 入海 🌊")
            return root(i, body, at: 1_835_481_600_000 + Int64(rng.pick(3)) - 1,
                        offset: offsets[rng.pick(offsets.count)])
        }
        let base = initial[22]
        var branches = (100...102).map { edit($0, [base], text("Writer \($0)")) }
        // Each author works offline first. The first two exchange edits
        // and race to resolve them while a third branch stays unseen.
        var shared = [branches[0], branches[1]]
        for i in 103...119 {
            let a = shared[rng.pick(shared.count)]
            let b = shared[rng.pick(shared.count)]
            let parents = a.id == b.id || rng.pick(3) > 0 ? [a] : [a, b]
            let event = edit(i, parents, text("Harbour \(i) 👩🏽‍🔬"), time: Int64(100 + rng.pick(3)))
            shared.append(event)
            branches.append(event)
        }
        let tips = Set(project(shared).tips)
        let parents = shared.filter { tips.contains($0.id) }
        branches += [edit(120, parents, text("Reef")), edit(121, parents, text("Beach")),
                     edit(122, [branches[2]], text("Wind"))]

        // Quote arbitrary intermediate edits, including losing branches.
        // Exercise duplicates, cold restarts and source-after-reply delivery.
        let targets = (0..<4).map { _ in branches[rng.pick(branches.count)] }
        let replies = try targets.enumerated().map { i, target in
            try JournalRecord.make(body: text("Revisiting \(i)"), author: id(3000), parents: [], now: now, id: id(i + 600),
                                   reply: JournalReply(message: base.id, revision: target.id))
        }
        for replica in 0..<3 {
            let home = dir.appendingPathComponent("seed-\(seed)-\(replica)")
            var db = JournalLocal(home: home)
            var waiting = initial + branches + replies
            var seen = [String: JournalRecord]()
            if replica < 2 {
                try await db.deliver([base])
                try await db.deliver([branches[replica]], local: true)
                seen[base.id] = base
                seen[branches[replica].id] = branches[replica]
            }
            var restarted = false
            while !waiting.isEmpty {
                var batch = [JournalRecord]()
                for _ in 0..<min(1 + rng.pick(9), waiting.count) {
                    let i = replica == 2 ? waiting.count - 1 : rng.pick(waiting.count)
                    batch.append(waiting.remove(at: i))
                }
                batch.append(batch[rng.pick(batch.count)])
                try await db.deliver(batch)
                for e in batch { seen[e.id] = e }
                if !restarted && waiting.count < 35 {
                    db = JournalLocal(home: home)
                    restarted = true
                }
                for reply in replies where seen[reply.id] != nil {
                    guard let ref = reply.reply else { throw Failure(reason: "Lost reply") }
                    try check(try await db.quoted(ref) == seen[ref.revision], "quoted version during delivery")
                }
                let versions = seen.values.filter { $0.message == base.id }
                if !versions.isEmpty {
                    try check(try await db.head(base.id) == project(versions), "head during delivery")
                }
            }
            let versions = ranked([base] + branches)
            let first = try await db.history(base.id, limit: 7)
            let rest = try await db.history(base.id, skip: 7)
            try check(first + rest == versions)
            let expected = project(versions)
            try check(expected.tips == [id(120), id(121), id(122)])
            let timeline = Dictionary(grouping: seen.values, by: \.message).values.map(project).sorted {
                ($0.event.createdAt, $0.id) < ($1.event.createdAt, $1.id)
            }
            let k = 10 + rng.pick(28), anchor = timeline[k].event
            try check(try await db.page(limit: 9) == Array(timeline.suffix(9)))
            try check(try await db.page(edge: anchor, limit: 7) == Array(timeline[(k-7)..<k]))
            try check(try await db.page(edge: anchor, newer: true, limit: 7) == Array(timeline[(k+1)...(k+7)]))
            try check(try await db.page(kind: .place) == timeline.filter { $0.body.kind == .place })
            let draft = JournalDraft(body: text("Café 🌊"), parents: expected.tips, base: base.id)
            let accepted = try await db.send(draft, replacing: nil, at: Date(timeIntervalSince1970: 5))
            try check(!accepted.conflict && accepted.count == versions.count + 1)
            try check(accepted.event.offset == base.offset && accepted.event.source == telegram)
            try check(accepted.event.createdAt == base.createdAt && accepted.event.day == base.day)
            db = JournalLocal(home: home)
            try check(try await db.head(base.id) == accepted)
            try check(try await db.page(query: "ＣＡＦＥ") == [accepted])
            try check(try await db.value("SELECT count(*) FROM pending") == (replica == 2 ? "1" : "2"))
        }
    }

    static func calendar(_ db: JournalLocal) async throws {
        let month: Int64 = 1_735_689_600_000 // 2025-01-01 UTC
        let key = JournalRecord.localDay(month)
        let edge: Int64 = 14 * 60 * 60_000
        let first = root(1, text("First"), at: month - edge, offset: 840)
        let last = root(2, text("Last"), at: month + edge - 1, offset: -840)
        let midnight = root(3, text("Midnight"), at: month, offset: 0)
        let updated = edit(4, [first], text("Revised"), time: month + 40 * JournalRecord.dayMillis)
        let other = root(5, text("Tomorrow"), at: month + JournalRecord.dayMillis, offset: 0)
        let ref = JournalFile(data: Data("Body".utf8), type: "text/markdown")
        let doc = JournalBody(kind: .document, text: "Body", title: "Draft", file: ref)
        let a = root(6, doc, at: month, offset: 0), b = root(7, doc, at: month, offset: 0)
        try await db.deliver([other, last, midnight, updated, first, a, b])
        try check(first.day == key && last.day == key - 1)
        try check(JournalRecord.millis(first.calendarDate) == month)
        try check(try await db.calendarDays(key-1..<key+2, kind: nil) ==
                  [key-1: last.message, key: first.message, key+1: other.message])
        try check(try await db.calendarDays(key..<key+1, kind: .text) == [key: first.message])
        try check(try await db.calendarDays(key..<key+1, kind: .document) == [key: b.message])
        try check(try await db.calendarDays(key..<key+1, kind: .photos).isEmpty)
        try check(try await db.calendarDays(key+2..<key+33, kind: nil).isEmpty)
        try await rejects(.invalid) { _ = try await db.calendarDays(key..<key+43, kind: nil) }
    }

    static func calendarPhotos(_ db: JournalLocal) async throws {
        try check(try await db.calendarBounds(kind: nil) == nil)
        let start: Int64 = 1_735_689_600_000
        let key = JournalRecord.localDay(start), edge: Int64 = 14 * 60 * 60_000
        func photo(_ name: String) -> JournalPhoto {
            JournalPhoto(file: JournalFile(data: Data(name.utf8), type: "image/heic"),
                         preview: JournalFile(data: Data(("small-" + name).utf8), type: "image/jpeg"),
                         name: name, width: 60, height: 40, takenAt: nil, modifiedAt: nil)
        }
        let old = photo("old"), cover = photo("cover"), second = photo("second")
        let album = JournalBody(kind: .photos, text: "", photos: [old])
        let first = root(1, album, at: start - edge, offset: 840)
        let tied = root(2, album, at: start, offset: 0)
        let recent = root(3, album, at: start, offset: 0)
        let changed = edit(4, [recent], JournalBody(kind: .photos, text: "", photos: [cover, second]))
        // The first and last UTC events are both on the middle civil day.
        let prior = root(5, text("Yesterday"), at: start + edge - 1, offset: -840)
        let next = root(6, text("Tomorrow"), at: start + edge, offset: 840)
        let last = root(7, text("Later"), at: start + edge + 1, offset: -840)
        try await db.deliver([last, changed, tied, prior, recent, next, first])
        let range = key-1..<key+2
        let days = try await db.calendarMonth(range, kind: nil)
        try check(days[key] == JournalCalendarDay(message: first.id, count: 4, preview: cover.preview))
        try check(days[key-1] == JournalCalendarDay(message: prior.id, count: 1, preview: nil))
        try check(try await db.calendarMonth(range, kind: .photos) ==
                  [key: JournalCalendarDay(message: first.id, count: 3, preview: cover.preview)])
        try check(try await db.calendarMonth(range, kind: .text)[key] ==
                  JournalCalendarDay(message: last.id, count: 1, preview: nil))
        try check(try await db.calendarBounds(kind: nil) == (key-1...key+1))
        try check(try await db.calendarBounds(kind: .photos) == (key...key))
        try check(try await db.calendarBounds(kind: .voice) == nil)
        try check(try await db.value("SELECT count(*) FROM objects") == "0")
        // Do not fall back to another photo, the original or a private draft.
        try await db.inject("DELETE FROM refs WHERE digest='\(cover.preview.digest)'")
        try check(try await db.calendarMonth(range, kind: .photos)[key] ==
                  JournalCalendarDay(message: first.id, count: 3, preview: nil))
        let removed = edit(8, [changed], text("Replaced"))
        try await db.deliver([removed, root(9, album, at: 0, offset: -840)])
        try check(try await db.calendarMonth(range, kind: .photos)[key] ==
                  JournalCalendarDay(message: first.id, count: 2, preview: old.preview))
        try check(try await db.calendarBounds(kind: .photos) == (0...key))
        try check(try await db.calendarMonth(0..<1, kind: nil)[0]?.preview == old.preview)
    }

    static func limits(_ db: JournalLocal) async throws {
        let edge = String(repeating: "🌊", count: 16_384)
        try check(text(edge).valid() && !text(edge + "a").valid())
        let blank = " \u{FEFF}\u{3000}\u{2003}\n\t"
        try check(!text(blank).valid())
        try check(text("\u{85}").valid() && text("\u{200B}").valid())
        try await rejects(.invalid) {
            _ = try await db.send(JournalDraft(name: blank, markdown: "Body"), replacing: nil, at: now)
        }
        let midnight: Int64 = 1_835_481_600_000
        let before = root(1, text(edge), at: midnight, offset: -840)
        let after = root(2, text("海"), at: midnight, offset: 840)
        try check(after.day == before.day + 1)
        try await db.deliver([before, after])
        try await rejects(.invalid) { try root(3, text("Outside"), offset: 841).validate() }
        try await rejects(.invalid) { try root(4, text("Outside"), at: -1).validate() }
        try await rejects(.invalid) {
            _ = try JournalRecord.make(body: text("Bad"), author: id(1), parents: [], now: now,
                                       id: "01234567-1234-fabc-0000-01234567890a")
        }

        // Exercise wire limits without allocating a single oversized file.
        func ref(_ bytes: Int, _ type: String) throws -> JournalFile {
            let payload = #"{"digest":"\#(telegram.key)","size":\#(bytes),"type":"\#(type)"}"#
            return try JSONDecoder().decode(JournalFile.self, from: Data(payload.utf8))
        }
        for mb in [4, 8, 32, 64] {
            let bytes = mb * 1024 * 1024
            try check(try ref(bytes, "image/jpeg").valid(upTo: mb))
            try check(try !ref(bytes + 1, "image/jpeg").valid(upTo: mb))
        }
        let audio = JournalFile(data: Data([4]), type: "audio/mp4")
        var voice = JournalBody(kind: .voice, text: "", file: audio, duration: 86_400_000,
                                peaks: Array(repeating: 255, count: 128), transcript: edge)
        try check(voice.valid())
        voice.peaks?.append(0)
        try check(!voice.valid())
        let escaped = String(repeating: "\0", count: 32768)
        voice = JournalBody(kind: .voice, text: escaped, file: audio, duration: 0, peaks: [], transcript: escaped)
        try await rejects(.tooLarge) { try await db.deliver([root(7, voice)]) }
        try check(try await db.event(id(7)) == nil)
        var place = JournalBody(kind: .place, text: "", latitude: -90, longitude: 180, accuracy: 1e8,
                                label: String(repeating: "👏", count: 256))
        try check(place.valid())
        place.longitude = 180.001
        try check(!place.valid())

        let records = (100..<165).map { edit($0, [before], text("Branch")) }
        try await db.deliver(records)
        try check(try await db.history(before.id).count == 64)
        try check(try await db.history(before.id, skip: 64).count == 2)
        try await rejects(.invalid) { try await db.deliver([edit(200, records, text("Too many"))]) }
        let maxParents = edit(201, Array(records.prefix(64)), text("Partial resolution"))
        try await db.deliver([maxParents])
        try check(try await db.head(before.id)?.tips == [id(164), maxParents.id])
    }

    static func collisions(_ db: JournalLocal) async throws {
        let original = root(1, text("Café"))
        let different = "Cafe\u{301}"
        try check(original.body.matchesDraft(text("Café")))
        try check(!original.body.matchesDraft(text(different)))
        var place = JournalBody(kind: .place, text: "", latitude: 0, longitude: 0, label: "Café")
        let previous = place
        place.label = different
        try check(!place.matchesDraft(previous))
        try check(!journalSameText("Café", different))
        try check(!journalSameText(nil, ""))
        try check(journalSameText(nil, nil))
        let other = root(2, text("Another"))
        try await db.deliver([original, original])
        // Swift considers these strings canonically equivalent. The wire
        // payloads differ, so reusing the original ID must roll back all rows.
        try await rejects(.invalid) { try await db.deliver([other, root(1, text("Cafe\u{301}"))]) }
        try check(try await db.event(other.id) == nil)
        try check(try await db.history(original.id) == [original])
        let future = edit(3, [other], text("From another device"))
        try await rejects(.invalid) { try await db.deliver([future], local: true) }
        try await db.deliver([future])
        try await rejects(.invalid) { try await db.deliver([root(2, other.body, offset: -240)]) }
        try check(try await db.event(other.id) == nil)
        try await db.deliver([other])
        try check(try await db.head(other.id) == project([other, future]))
        let invalid = JournalRecord(v: 1, id: id(5), message: id(4), actor: id(77), clock: 7, parents: [id(4)],
                                    createdAt: other.createdAt, editedAt: 1, offset: other.offset,
                                    source: telegram, body: text("Unproven"))
        try await db.deliver([invalid])
        try await rejects(.invalid) { try await db.deliver([root(4, text("Late parent"))]) }
        try check(try await db.event(id(4)) == nil)
    }

    static func offlineCaption(_ home: URL) async throws {
        var db = JournalLocal(home: home)
        let original = Data([1, 2]), thumb = Data([3])
        let file = JournalFile(data: original, type: "image/heic"), preview = JournalFile(data: thumb, type: "image/jpeg")
        let photo = JournalPhoto(file: file, preview: preview, name: "海.heic", width: 1, height: 2, takenAt: nil, modifiedAt: nil)
        let album = root(1, JournalBody(kind: .photos, text: "Morning", photos: [photo]))
        let other = root(2, text("Elsewhere"))
        try await db.deliver([album, other])
        var draft = JournalDraft(body: album.body, parents: [album.id], base: album.id)
        draft.body.text = "Afternoon 🌦"
        try await db.save(draft, replacing: nil)
        db = JournalLocal(home: home)
        try check(try await db.draft(draft.key) == draft)
        try check(try await db.value("SELECT count(*) FROM needed") == "2")
        try check(try await db.value("SELECT count(*) FROM staged") == "0")
        try await rejects(.missing) { _ = try await db.send(draft, replacing: draft.token) }
        try await rejects(.corrupt) { try await db.save(draft, replacing: draft.token, files: [file.digest: Data([2, 1])]) }

        var forged = draft
        forged.base = other.id
        try await rejects(.missing) { try await db.save(forged, replacing: nil) }
        forged = draft
        forged.parents = [other.id]
        try await rejects(.missing) { try await db.save(forged, replacing: draft.token) }
        forged = draft
        for replacement in [JournalFile(data: original, type: "image/png"), JournalFile(data: Data([8]), type: "image/heic")] {
            forged.body.photos = [JournalPhoto(file: replacement, preview: preview, name: "Other", width: 1, height: 2,
                                               takenAt: nil, modifiedAt: nil)]
            try await rejects(.missing) { try await db.save(forged, replacing: draft.token) }
        }
        try check(try await db.draft(draft.key) == draft)
        try await db.receiveFile(preview, thumb)
        let previous = draft.token
        draft.token = id(3)
        draft.body.text += " at sea"
        try await db.save(draft, replacing: previous)
        try await rejects(.missing) { _ = try await db.send(draft, replacing: draft.token) }
        try check(try await db.draft(draft.key) == draft)
        try check(try await db.value("SELECT count(*) FROM pending") == "0")
        try await db.receiveFile(file, original)
        let sent = try await db.send(draft, replacing: draft.token)
        try check(sent.body == draft.body && sent.event.parents == [album.id])
        try check(try await db.draft(draft.key) == nil)
        try check(try await db.value("SELECT count(*) FROM needed") == "0")
    }

    static func combine(_ db: JournalLocal) async throws {
        let source = root(1, text("Original"))
        let branches = (2...129).map { edit($0, [source], text("Branch \($0)")) }
        try await db.deliver([source] + branches)
        let draft = JournalDraft(body: text("Combined"), parents: branches.map(\.id), base: source.id)
        try await db.save(draft, replacing: nil)
        let unseen = edit(130, [source], text("Written during the merge"))
        try await db.deliver([unseen])
        var repeated = draft
        repeated.parents.append(branches[0].id)
        try await rejects(.invalid) { _ = try await db.send(repeated, replacing: draft.token) }
        // Interrupt the last revision of a three-step merge. No partial
        // resolution may be visible or in the outbox after rollback.
        try await db.inject("CREATE TEMP TRIGGER cut BEFORE INSERT ON pending WHEN new.clock=5 BEGIN SELECT raise(ABORT,'cut'); END")
        try await rejects(.storage) { _ = try await db.send(draft, replacing: draft.token) }
        try await db.inject("DROP TRIGGER cut")
        try check(try await db.head(source.id) == project([source, unseen] + branches))
        try check(try await db.value("SELECT count(*) FROM pending") == "0")
        try check(try await db.draft(draft.key) == draft)
        let result = try await db.send(draft, replacing: draft.token)
        try check(result.conflict && Set(result.tips) == [unseen.id, result.event.id])
        let merges = try await db.history(source.id, limit: 3)
        try check(merges.map { $0.parents.count } == [2, 64, 64])
        try check(merges.allSatisfy { $0.body == draft.body && $0.source == source.source })
        try check(Set(merges.flatMap(\.parents)).subtracting(merges.map(\.id)) == Set(draft.parents))
        try check(try await db.value("SELECT count(*) FROM pending") == "3")
        try check(try await db.draft(draft.key) == nil)
    }

    static func following(_ home: URL) async throws {
        let db = JournalLocal(home: home)
        let next = "Second thought · 🌧\n另一行"
        let blank = JournalDraft(body: text(""), following: next)
        let restart = home.appendingPathComponent("reopen")
        let interrupted = JournalLocal(home: restart)
        try await interrupted.save(blank, replacing: nil)
        guard var cancelled = try await JournalLocal(home: restart).draft(blank.key) else {
            try check(false, "missing pending continuation")
            return
        }
        let token = blank.token
        try check(cancelled.resumeFollowing() && cancelled.token == token && cancelled.body.text == next)
        try check(cancelled.following == nil && !cancelled.resumeFollowing())
        let draft = JournalDraft(body: text("First thought"), following: next)
        try check(!draft.canResumeFollowing)
        try await db.save(draft, replacing: nil)
        // A failed handoff must leave the first entry unsent and both thoughts intact.
        try await db.inject("CREATE TEMP TRIGGER cut BEFORE INSERT ON drafts BEGIN SELECT raise(ABORT,'cut'); END")
        try await rejects(.storage) { _ = try await db.send(draft, replacing: draft.token) }
        try await db.inject("DROP TRIGGER cut")
        try check(try await db.draft(draft.key) == draft)
        try check(try await db.page().isEmpty)

        let owner = id(52)
        _ = try await db.send(draft, replacing: draft.token, followingToken: owner)
        let opened = JournalLocal(home: home)
        let second = try await opened.draft(draft.key)
        try check(second?.body.text == next, "next thought survives a restart immediately after Send")
        try check(second?.following == nil && second?.token == owner)
        try check(try await opened.value("SELECT count(*) FROM pending") == "1")
        try check(try await opened.page().map(\.event.body.text) == ["First thought"])
        // The composer can continue with its new token. A stale retry cannot replace it.
        let changed = JournalDraft(body: text("Second thought, continued"))
        try await db.save(changed, replacing: owner)
        try await rejects(.changed) { _ = try await opened.send(draft, replacing: draft.token) }
        try check(try await db.draft(draft.key) == changed)
        try check(try await db.page().count == 1)
        try await db.discard(changed.key, token: changed.token)
        try await rejects(.changed) { _ = try await opened.send(draft, replacing: draft.token) }
        try check(try await opened.draft(draft.key) == nil)
        try check(try await db.page().count == 1)
    }

    static func drafts(_ home: URL) async throws {
        var db = JournalLocal(home: home)
        let other = JournalLocal(home: home)
        let original = Data("camera".utf8), small = Data("preview".utf8)
        let file = JournalFile(data: original, type: "image/heic")
        let preview = JournalFile(data: small, type: "image/jpeg")
        let photo = JournalPhoto(file: file, preview: preview, name: "海 🌊.heic", width: 100000,
                                 height: 1, takenAt: 2, modifiedAt: 3)
        var album = JournalBody(kind: .photos, text: "Lunch", photos: Array(repeating: photo, count: 12))
        try check(album.valid())
        album.photos?.append(photo)
        try check(!album.valid())
        album.photos = [photo]
        let files = [file.digest: original, preview.digest: small]
        let draft = JournalDraft(token: id(1), body: album)
        try await db.save(draft, replacing: nil, files: files)
        let stale = JournalDraft(token: id(2), body: text("Different"))
        try await rejects(.changed) { try await other.save(stale, replacing: nil) }
        try await other.discard(draft.key, token: stale.token)
        try check(try await db.draft(draft.key) == draft)

        let missing = JournalDraft(token: id(3), body: JournalBody(kind: .voice, text: "",
            file: JournalFile(data: Data([7]), type: "audio/mp4"), duration: 1, peaks: []))
        try await rejects(.missing) { try await db.save(missing, replacing: draft.token) }
        try check(try await db.draft(draft.key) == draft)
        try check(try await db.value("SELECT count(*) FROM staged") == "2")

        // Abort after revisions, pending, refs, heads and search have all been written.
        try await db.inject("CREATE TEMP TRIGGER fail BEFORE DELETE ON drafts BEGIN SELECT raise(ABORT,'cut'); END")
        try await rejects(.storage) { _ = try await db.send(draft, replacing: draft.token, at: now) }
        try await db.inject("DROP TRIGGER fail")
        for table in ["pending", "heads", "revisions", "refs", "search"] {
            try check(try await other.value("SELECT count(*) FROM " + table) == "0")
        }
        try check(try await other.draft(draft.key) == draft)
        try check(try await other.bytes(file) == original)
        let isolated = JournalLocal(home: home.appendingPathComponent("isolated"))
        try await rejects(.missing) { _ = try await isolated.bytes(file) }

        let saved = try await db.send(draft, replacing: draft.token, at: now)
        try check(try await db.draft(draft.key) == nil)
        try check(try await db.page(query: "海").first?.body == album)
        let newer = JournalDraft(token: id(4), body: album, parents: [saved.id], base: saved.id)
        try await other.save(newer, replacing: nil)
        try await other.discard(newer.key, token: newer.token)
        try check(try await db.bytes(preview) == small)

        let bytes = Data("Staged only".utf8)
        let clip = JournalFile(data: bytes, type: "audio/mp4")
        let voice = JournalBody(kind: .voice, text: "", file: clip, duration: 1, peaks: [])
        let first = JournalDraft(token: id(10), body: voice)
        let second = JournalDraft(token: id(11), body: voice, parents: [saved.id], base: saved.id)
        try await db.save(first, replacing: nil, files: [clip.digest: bytes])
        try await other.save(second, replacing: nil)
        try await db.discard(first.key, token: first.token)
        try check(try await other.bytes(clip) == bytes)
        try await other.discard(second.key, token: second.token)
        try await rejects(.missing) { _ = try await db.bytes(clip) }

        let markdown = "\u{FEFF}# 測試\r\n\r\n" + String(repeating: "🧑🏻‍🚀", count: 180) + "\nCafé"
        let doc = JournalDraft(name: "測試", markdown: markdown)
        let value = try await db.send(doc, replacing: nil, at: now)
        db = JournalLocal(home: home)
        try check(try await db.bytes(value.body.file!) == Data(markdown.utf8), "SQLite preserved the original bytes")
        let loaded = try await db.markdown(value.event)
        try check(loaded.utf8.elementsEqual(markdown.utf8), "Markdown must preserve BOM and CRLF")
        try check(value.body.text.hasPrefix("🧑🏻‍🚀") && value.body.text.utf16.count <= 640)
        let cr = JournalDraft(name: "  Landing  ", markdown: "# Landing\r\rThe turning tide.")
        let carriage = try await db.send(cr, replacing: nil, at: now)
        try check(carriage.body.text == "The turning tide.")
        try check(try await db.page(query: "cafe").map(\.id) == [value.id])
    }
}

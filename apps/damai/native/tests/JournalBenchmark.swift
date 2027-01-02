// Compiled alongside JournalView only in the isolated simulator benchmark.
// Use real layout, SQLite paging, table updates and cell reuse. Do not use
// XCTest queries during timing: an accessibility snapshot can create cells.
#if DAMAI_JOURNAL_BENCHMARK && targetEnvironment(simulator)
@MainActor
enum JournalBenchmark {
    static var measurements = [Double]()
    static var displays = 0, textViews = 0, mapRequests = 0

    static func launch(in window: UIWindow) {
        let directory = URL.temporaryDirectory.appending(path: UUID().uuidString)
        let store = JournalLocal(home: directory)
        let timeline = JournalView(store: store)
        window.rootViewController = UIViewController()
        Task {
            do {
                try await store.seedBenchmark()
                let start = CACurrentMediaTime()
                timeline.beginOpening { window.rootViewController = UINavigationController(rootViewController: timeline) }
                while !timeline.isViewLoaded || timeline.table.numberOfRows(inSection: JournalTable.messages) == 0 {
                    try await Task.sleep(for: .milliseconds(5))
                }
                print("JOURNAL opening_ms", (CACurrentMediaTime() - start) * 1000)
                try await timeline.benchmark()
                try await timeline.benchmarkAudio()
                try await timeline.benchmarkLatest()
                try await timeline.checkPinPrivacy()
                print("JOURNAL PASS")
                fflush(stdout)
                exit(0)
            } catch {
                print("JOURNAL FAIL", error)
                fflush(stdout)
                exit(1)
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 45) { exit(2) }
    }
}

private extension JournalLocal {
    func benchmarkVoice() throws -> JournalRecord {
        let data = Self.chime()
        let file = JournalFile(data: data, type: "audio/wav")
        let body = JournalBody(kind: .voice, text: "", file: file, duration: 4000, peaks: Self.chimeEnvelope())
        return try send(JournalDraft(body: body), replacing: nil, files: [file.digest: data]).event
    }

    func seedBenchmark() throws {
        let db = try database()
        let mixed = ProcessInfo.processInfo.arguments.contains("-Mixed")
        try db.transaction {
            for i in 0..<620 {
                let id = String(format: "bf068780-c504-4c57-a652-%012llx", Int64(i + 1))
                let time = Int64(1_700_000_000_000) + Int64(i) * 60_000
                let content = ["No rain yet", "A long walk by the waterfront before work",
                               "Another ten minutes", "Checking the map before the next stop"]
                let extras = ["雨停了 🌤️", "A route https://example.org/walk", "مساء الخير", "An idea\nfor the next trip"]
                let value = mixed && i % 5 == 0 ? extras[(i/5) % extras.count] : content[i % content.count]
                let record = JournalRecord(v: 1, id: id, message: id, actor: "bf068780-c504-4c57-a652-000000000abc",
                                           clock: 1, parents: [], createdAt: time, editedAt: time, offset: 480,
                                           source: nil, body: JournalBody(kind: .text, text: "\(i + 100) · \(value)"))
                try append(db, record, local: false)
            }
        }
    }
}

private extension JournalView {
    // A newly sent local pin used to fetch a snapshot whenever it appeared.
    // Exercise a real visible card, then simulate a failed user-initiated load.
    func checkPinPrivacy() async throws {
        let body = JournalBody(kind: .place, text: "Test pin", latitude: 0, longitude: 0)
        let entry = try await store.send(JournalDraft(body: body), replacing: nil)
        sent(entry, edit: false)
        try await Task.sleep(for: .milliseconds(650))
        func findPreview(_ root: UIView) -> UIButton? {
            if root.accessibilityIdentifier == "journal.place.preview" { return root as? UIButton }
            for child in root.subviews {
                if let found = findPreview(child) { return found }
            }
            return nil
        }
        guard let button = findPreview(table), button.window != nil else { fatalError("Missing pin") }
        precondition(JournalBenchmark.mapRequests == 0)
        button.sendActions(for: .touchUpInside)
        precondition(JournalBenchmark.mapRequests == 1)
        table.reloadData()
        table.layoutIfNeeded()
        try await Task.sleep(for: .milliseconds(650))
        precondition(JournalBenchmark.mapRequests == 1, "Refreshing a pin contacted Maps")
        print("JOURNAL pin appearance cache-only, explicit request counted")
    }

    // Separate release-to-animation setup from the animation's own duration.
    // Run in a navigation controller so real travel and its snapshots run.
    func benchmarkLatest() async throws {
        let recent = try await store.page(limit: 40)
        let past = try await store.page(newer: true, limit: 40)
        let destination = recent.last!.id
        precondition(Set(past.map(\.id)).isDisjoint(with: recent.map(\.id)))
        for round in 0..<14 {
            let far = round % 2 == 0
            earlier = !far
            later = far
            apply(far ? past : recent, pin: true)
            layingOut = true
            setOffset(newestOffset - min(1000, contentHeight * 0.4))
            table.layoutIfNeeded()
            layingOut = false
            updateJump()
            try await Task.sleep(for: .milliseconds(250))
            precondition(jump.isUserInteractionEnabled)
            if round == 0 {
                let before = table.contentOffset
                for cancel: UIControl.Event in [.touchCancel, .touchUpOutside] {
                    jump.sendActions(for: .touchDown)
                    jump.sendActions(for: cancel)
                    try await Task.sleep(for: .milliseconds(30))
                    precondition(table.contentOffset == before && table.departing == nil && !fetching)
                    precondition(departure == nil && preparingJump == nil)
                }
            }
            let hold = round < 12 ? 65 : 350
            let down = CACurrentMediaTime()
            jump.sendActions(for: .touchDown)
            try await Task.sleep(for: .milliseconds(hold))
            JournalBenchmark.displays = 0
            JournalBenchmark.measurements.removeAll()
            let start = CACurrentMediaTime()
            jump.sendActions(for: .touchUpInside)
            while fetching { try await Task.sleep(for: .milliseconds(1)) }
            let end = CACurrentMediaTime()
            let setup = (end - start) * 1000
            let layout = JournalBenchmark.measurements.reduce(0, +) * 1000
            precondition(!later && rows.last?.id == destination && atLatest)
            let animation = table.departing?.layer.animation(forKey: "journal.travel")
            if JournalChrome.moving {
                precondition(animation != nil && !movingCells.isEmpty)
            }
            print("JOURNAL jump", far ? "far" : "near", "setup_ms", setup, "layout_ms", layout,
                  "display", JournalBenchmark.displays, "duration", animation?.duration ?? 0,
                  "down_ms", (end - down) * 1000, "hold_ms", hold)
            fflush(stdout)
            if round == 2 || round == 3 {
                interruptTravel()
                precondition(table.departing == nil && movingCells.isEmpty)
            }
            try await Task.sleep(for: .milliseconds(400))
            precondition(table.departing == nil && movingCells.isEmpty)
        }
    }

    func benchmarkAudio() async throws {
        let clip = try await store.benchmarkVoice()
        let sound = JournalSound(frame: CGRect(x: 0, y: 120, width: 265, height: 48))
        view.addSubview(sound)
        sound.show(clip, store: store, playback: playback)
        // UIKit asks the view under the finger about the parent pan too.
        // Filtering every pan as a seek would strand the timeline here.
        let wave = sound.readingOrder.first { $0.accessibilityIdentifier == "journal.seek" }!
        precondition(wave.gestureRecognizerShouldBegin(table.panGestureRecognizer))
        let button = sound.readingOrder.first as! UIButton
        let center = NotificationCenter.default
        for turn in 0..<4 {
            button.sendActions(for: .touchDown)
            try await Task.sleep(for: .milliseconds(85))
            precondition(!sound.benchmarkPlaying)
            let release = CACurrentMediaTime()
            button.sendActions(for: .touchUpInside)
            if turn == 1 {
                button.sendActions(for: .touchUpInside)
            } else {
                while !sound.benchmarkPlaying { try await Task.sleep(for: .milliseconds(2)) }
                let callback = CACurrentMediaTime()
                while sound.benchmarkProgress == 0 { try await Task.sleep(for: .milliseconds(2)) }
                print("JOURNAL playback", turn, "callback_ms", (callback - release) * 1000,
                      "progress_ms", (CACurrentMediaTime() - release) * 1000)
                if turn == 2 {
                    button.sendActions(for: .touchUpInside)
                    precondition(!sound.benchmarkPlaying)
                    button.sendActions(for: .touchUpInside)
                    while !sound.benchmarkPlaying { try await Task.sleep(for: .milliseconds(2)) }
                }
                center.post(name: AVAudioSession.interruptionNotification, object: nil, userInfo: [
                    AVAudioSessionInterruptionTypeKey: AVAudioSession.InterruptionType.began.rawValue
                ])
            }
            try await Task.sleep(for: .milliseconds(80))
            await JournalPlaybackLane.waitForRelease()
            precondition(!sound.benchmarkPlaying && sound.benchmarkProgress == 0)
            button.sendActions(for: .touchDown)
            try await Task.sleep(for: .milliseconds(30))
            precondition(sound.benchmarkPrimed)
            button.sendActions(for: .touchCancel)
            precondition(!sound.benchmarkPrimed)
            await JournalPlaybackLane.waitForRelease()
            precondition(!sound.benchmarkPlaying && sound.benchmarkProgress == 0)
        }
        sound.removeFromSuperview()
    }

    func benchmark() async throws {
        try await Task.sleep(for: .milliseconds(500))
        precondition(ready && earlier)
        print("JOURNAL step rows displays measured measure_ms max_row_ms elapsed_ms retained visible delta_pt")
        for turn in 0..<19 {
            let forward = turn >= 11
            precondition(forward ? later : earlier)
            layingOut = true
            setOffset(forward ? bottom - 350 : leading + 350)
            table.layoutIfNeeded()
            layingOut = false
            try await Task.sleep(for: .milliseconds(40))
            let cells = Dictionary(uniqueKeysWithValues: (table.visibleMessages ?? []).map {
                (rows[$0.row].id, ObjectIdentifier(table.cellForRow(at: $0)!))
            })
            let physical = table.contentOffset.y
            let before = readingAnchor()!
            let edge = forward ? rows.last!.id : rows.first!.id
            JournalBenchmark.displays = 0
            JournalBenchmark.measurements.removeAll(keepingCapacity: true)
            let start = CACurrentMediaTime()
            extend(newer: forward)
            while fetching { try await Task.sleep(for: .milliseconds(1)) }
            let elapsed = CACurrentMediaTime() - start
            let after = readingAnchor()!
            let kept = (table.visibleMessages ?? []).filter {
                cells[rows[$0.row].id] == ObjectIdentifier(table.cellForRow(at: $0)!)
            }.count
            let times = JournalBenchmark.measurements
            print("JOURNAL", turn, rows.count, JournalBenchmark.displays, times.count, times.reduce(0, +) * 1000,
                  (times.max() ?? 0) * 1000, elapsed * 1000, kept, cells.count, after.y - before.y)
            precondition(edge != (forward ? rows.last!.id : rows.first!.id) && rows.count <= 160)
            precondition(!cells.isEmpty && before.id == after.id && abs(before.y - after.y) < 0.5)
            // During a flick UIKit resumes the old physical trajectory
            // on the next frame, even if a translated anchor looks correct.
            precondition(abs(physical - table.contentOffset.y) < 0.5, "Page changed the scroll origin")
            // The insertion and eviction are outside this viewport. Checking
            // position alone misses a second layout at the old coordinates.
            precondition(kept == cells.count && JournalBenchmark.displays == 0,
                         "Page \(turn) discarded or rebuilt visible rows")
            if turn == 8 { try await measureScroll() }
        }
        let mark = readingAnchor()!
        layingOut = true
        UIView.performWithoutAnimation {
            leading = JournalViewport.reserve / 4
            table.reloadRows(at: [JournalTable.spacer], with: .none)
            updateInsets()
            restore(mark)
            table.layoutIfNeeded()
        }
        layingOut = false
        fadeDay()
        let restored = readingAnchor()!
        precondition(leading == JournalViewport.reserve && restored.id == mark.id && abs(restored.y - mark.y) < 0.5)
    }

    // Fixed distances let two builds render the same rows. A transaction
    // flush includes pending layer drawing but is not a presented-frame time.
    private func measureScroll() async throws {
        layingOut = true
        defer { layingOut = false }
        let stride = min(60, (bottom - leading - 700) / 96)
        precondition(stride > 0)
        setOffset(leading + 350)
        table.layoutIfNeeded()
        CATransaction.flush()
        JournalBenchmark.displays = 0
        JournalBenchmark.textViews = 0
        var steps = [Double]()
        for pass in 0..<4 {
            for i in 1...96 {
                let step = pass.isMultiple(of: 2) ? i : 96 - i
                let start = CACurrentMediaTime()
                setOffset(leading + 350 + CGFloat(step) * stride)
                table.layoutIfNeeded()
                CATransaction.flush()
                steps.append((CACurrentMediaTime() - start) * 1000)
                try await Task.sleep(for: .milliseconds(6))
            }
        }
        precondition(JournalBenchmark.displays > 0, "Scroll never requested any rows")
        print("JOURNAL scroll_displays", JournalBenchmark.displays, "new_text_views", JournalBenchmark.textViews)
        for (i, ms) in steps.enumerated() {
            print("JOURNAL scroll_step", i, ms)
        }
    }
}
#endif

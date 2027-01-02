#if os(iOS)
import UIKit

// One endpoint, one transfer at a time across all windows using this store.
// The endpoint and key expire with the process. Only the history witness
// and the queue of durable revisions belong in the database.
@MainActor
final class JournalLink: NSObject {
    static let personal = JournalLink(store: .personal)
    static let sample = JournalLink(store: .sample)
    static let stateChanged = Notification.Name("DamaiJournalConnection")
    static let contentChanged = Notification.Name("DamaiJournalContent")
    let store: JournalLocal
    var setupOrigin: URL?
    private var pairing: JournalPairing?
    // All scenes share the same Journal. A pairing prompt opened in another
    // window before a restore cannot authorize the new entries.
    private(set) var pairingTicket: UUID? = UUID()
    private var work: Task<Void, Never>?
    private var periodic: Task<Void, Never>?
    private var render: Task<Void, Never>?
    private var generation = 0
    private var queued = false
    private var suspended = false

    private(set) var last: Date?
    private(set) var problem: String?
    private(set) var counts: JournalSyncCounts?
    var address: String? { pairing?.address }
    var running: Bool { work != nil }

    init(store: JournalLocal) {
        self.store = store
        super.init()
        if store.sampleOnly { pairingTicket = nil }
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(pause), name: UIApplication.didEnterBackgroundNotification, object: nil)
        center.addObserver(self, selector: #selector(resume), name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    private func cancel() {
        generation += 1
        queued = false
        work?.cancel()
        work = nil
        periodic?.cancel()
        periodic = nil
        render?.cancel()
        render = nil
    }

    @objc private func pause() {
        suspended = true
        cancel()
        announce()
    }
    @objc private func resume() {
        if suspended {
            suspended = false
            sync()
        }
    }

    func disconnect() {
        cancel()
        pairing = nil
        problem = nil
        last = nil
        announce()
        // A pulled page may have committed just before cancel() coalesced
        // away its pending presentation update.
        invalidate()
    }

    func restore(_ url: URL, expected: JournalBackupInfo) async throws {
        guard pairing == nil, pairingTicket != nil else { throw JournalProblem.changed }
        pairingTicket = nil
        announce()
        defer {
            pairingTicket = UUID()
            announce()
        }
        try await store.restoreBackup(at: url, expected: expected)
        problem = nil
        invalidate()
    }

    func pair(_ value: JournalPairing, ticket: UUID) {
        guard pairingTicket == ticket else { return }
        disconnect()
        pairing = value
        sync()
    }

    func check() async {
        do { counts = try await store.syncCounts() }
        catch { problem = error.localizedDescription }
        announce()
    }

    // The sender has already inserted the bubble in its own table.
    func submitted(in sender: UIViewController) {
        NotificationCenter.default.post(name: Self.contentChanged, object: self, userInfo: ["sender":sender])
        guard pairing != nil else { return }
        if running { queued = true }
        else { schedule(after: .milliseconds(250)) }
    }

    private func announce() {
        NotificationCenter.default.post(name: Self.stateChanged, object: self)
    }

    private func schedule(after delay: Duration) {
        periodic?.cancel()
        guard !suspended && pairing != nil else { return }
        periodic = Task { [weak self] in
            try? await Task.sleep(for: delay)
            if !Task.isCancelled { self?.sync() }
        }
    }

    private func invalidate() {
        NotificationCenter.default.post(name: Self.contentChanged, object: self)
    }

    // Coalesce receipt, preview and original arrivals. A newly paired
    // device can receive hundreds of batches during a single session.
    private func arrived(_ ticket: Int) {
        guard generation == ticket && render == nil else { return }
        render = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(180))
            guard let self, !Task.isCancelled, ticket == generation else { return }
            render = nil
            invalidate()
            await check()
        }
    }

    func sync() {
        guard !running, !suspended, let pairing else { return }
        periodic?.cancel()
        generation += 1
        let ticket = generation
        problem = nil
        work = Task { [self] in
            var retry = true
            do {
                try await store.sync(pairing) { [weak self] in await self?.arrived(ticket) }
                guard !Task.isCancelled && generation == ticket else { return }
                last = Date()
            } catch {
                guard !Task.isCancelled && generation == ticket else { return }
                problem = error.localizedDescription
                // Authorization, identity and data errors demand attention.
                // A bad key must never trigger a periodic login loop.
                if let issue = error as? JournalSyncError {
                    if issue != .offline {
                        retry = false
                        self.pairing = nil
                    }
                } else { retry = false }
            }
            guard generation == ticket else { return }
            if render != nil {
                render?.cancel()
                render = nil
                invalidate()
            }
            await check()
            guard generation == ticket else { return }
            work = nil
            announce()
            let again = queued
            queued = false
            if retry {
                schedule(after: again ? .milliseconds(250) : .seconds(problem == nil ? 30 : 75))
            }
        }
        announce()
    }
}
#endif

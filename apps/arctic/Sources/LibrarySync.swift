import ArcticSync
import AuthenticationServices
import Foundation
import Observation

/// The signed-in account whose library is on screen. Not a secret: the session
/// credential stays in Keychain.
struct LibraryAccount: Codable, Equatable {
  let scope: SyncScope
  let email: String

  private static var key: String { TestMode.enabled ? "test-library-account" : "library-account" }

  static var saved: LibraryAccount? {
    get {
      UserDefaults.standard.data(forKey: key).flatMap {
        try? JSONDecoder().decode(LibraryAccount.self, from: $0)
      }
    }
    set {
      if let newValue, let data = try? JSONEncoder().encode(newValue) {
        UserDefaults.standard.set(data, forKey: key)
      } else {
        UserDefaults.standard.removeObject(forKey: key)
      }
    }
  }
}

/// Keeps the library the same on every device signed in to one account. Saved,
/// archived, favourite and read state, titles and tags sync, and so do
/// highlights, notes and reading sessions (`AccountRecords`). The text of a
/// Reader copy goes to the account when the account has none, so Arctic for
/// the web shows it; images stay on each device. Jev keys, cookies and
/// credentials never sync.
///
/// Signing in opens the account's own profile. The device's local library is
/// added only when the user chooses to, and it shows again after sign-out.
@MainActor @Observable final class LibrarySync {
  enum Status: Equatable {
    case signedOut
    case signingIn
    /// Signed in. The local library has this many articles the account lacks.
    case choosing(missing: Int)
    case adding
    case syncing
    case upToDate
    case offline
    case needsSignIn
    case failed(String)
  }

  static let server = URL(string: "https://api.zsheng.app")!

  private(set) var status: Status
  /// The account being joined during sign-in, then the one on screen.
  private(set) var account: LibraryAccount?
  /// True while an account's library is on screen.
  private(set) var joined: Bool
  private(set) var lastSynced: Date?
  private(set) var pendingCount = 0
  @ObservationIgnored private let store: ArticleStore
  @ObservationIgnored private var remote: (any SyncRemote)?
  @ObservationIgnored private var cancelRemote: (() async -> Void)?
  @ObservationIgnored private var signOutRemote: (() async throws -> Void)?
  @ObservationIgnored private var login: NativeGoogleSignIn?
  /// The account profile opened during sign-in, before the user chooses.
  @ObservationIgnored private var joining: ArticleSyncRepository?
  /// Highlights and notes, and reading sessions.
  @ObservationIgnored private var records: AccountRecords!
  @ObservationIgnored private var running: Task<Void, Never>?
  @ObservationIgnored private var again = false
  @ObservationIgnored private var soon: Task<Void, Never>?

  init(store: ArticleStore) {
    self.store = store
    let saved = LibraryAccount.saved
    account = saved
    joined = saved != nil
    status = saved == nil ? .signedOut : .syncing
    store.journalCommitted = { [weak self] in self?.syncSoon() }
    ReaderPosition.edited = { [weak self] in self?.syncSoon() }
    records = AccountRecords(
      root: store.libraryRoot,
      account: { LibraryAccount.saved?.scope },
      copies: { [weak self] in self?.store.keptCopies() ?? [] },
      connect: { [weak self] family in
        // The credential comes from Keychain, where the library's transport keeps it fresh.
        guard let session = try self?.savedSession() else { throw SyncFailure.unauthorized }
        return try HTTPRemote(identity: session, namespace: family.namespace)
      },
      edited: { [weak self] in self?.syncSoon() })
  }

  var isSignedIn: Bool { account != nil }

  // MARK: Sign-in

  func signIn(anchor: ASPresentationAnchor) async {
    guard status == .signedOut || status == .needsSignIn || isFailure else { return }
    status = .signingIn
    do {
      let session: ArcticSession
      #if DEBUG
        if let fixture = SyncFixture.current {
          session = fixture.session
        } else {
          session = try await signInWithGoogle(anchor: anchor)
        }
      #else
        session = try await signInWithGoogle(anchor: anchor)
      #endif
      try await connect(session)
      if let account, store.profile == .account(account.scope) {
        // Signing in again to the account already on screen.
        syncNow()
        return
      }
      let repository = try ArticleSyncRepository.load(
        root: store.libraryRoot, scope: .account(account!.scope)
      ).repository
      joining = repository
      // Learn what the account already has before asking what to add.
      try await repository.sync(using: remote!)
      _ = try await repository.takeRemoteChanges()
      await store.journal?.flush()
      let missing = try await repository.missingCount(of: store.articles)
      if missing > 0 {
        status = .choosing(missing: missing)
      } else {
        try await join(adding: false)
      }
    } catch {
      joining = nil
      if LibraryAccount.saved == nil {
        account = nil
        forgetSession()
      }
      report(error, signingIn: true)
    }
  }

  private func signInWithGoogle(anchor: ASPresentationAnchor) async throws -> ArcticSession {
    let login = NativeGoogleSignIn(anchor: anchor)
    self.login = login
    defer { self.login = nil }
    let session = try await login.signIn(server: Self.server)
    // Keep the credential before any sync; never use browser-global cookies.
    try SessionKeychain.save(session)
    return session
  }

  private func savedSession() throws -> ArcticSession? {
    #if DEBUG
      if let fixture = SyncFixture.current { return fixture.session }
    #endif
    return try SessionKeychain.load(server: Self.server)
  }

  private func connect(_ session: ArcticSession) async throws {
    #if DEBUG
      if let fixture = SyncFixture.current {
        remote = fixture.remote
        cancelRemote = nil
        signOutRemote = nil
        account = LibraryAccount(scope: fixture.scope, email: session.email)
        return
      }
    #endif
    let transport = try HTTPRemote(identity: session)
    let scope = try await transport.getScope()
    if let current = account, current.scope != scope {
      // The server reset this account's stream. Keep the old profile on disk.
      await transport.cancel()
      throw SyncFailure.scopeChanged
    }
    records.retire()
    remote = transport
    cancelRemote = { await transport.cancel() }
    signOutRemote = { try await transport.signOut() }
    account = LibraryAccount(scope: scope, email: session.email)
  }

  /// Adds this device's articles to the account, or not, and shows the account.
  func finishSignIn(adding: Bool) async {
    guard case .choosing = status else { return }
    do {
      try await join(adding: adding)
    } catch {
      report(error, signingIn: false)
    }
  }

  private func join(adding: Bool) async throws {
    guard let repository = joining, let account else { return }
    if adding {
      status = .adding
      await store.journal?.flush()
      _ = try await repository.importLocalArticles(store.articles)
    }
    try await store.show(repository)
    joining = nil
    LibraryAccount.saved = account
    joined = true
    lastSynced = nil
    syncNow()
  }

  func cancelSignIn() {
    login?.cancel()
    joining = nil
    if LibraryAccount.saved == nil {
      account = nil
      forgetSession()
      status = .signedOut
    }
  }

  // MARK: Sync

  /// Uploads soon after edits, so a burst of edits shares one request.
  func syncSoon() {
    guard LibraryAccount.saved != nil else { return }
    soon?.cancel()
    soon = Task { [weak self] in
      do { try await Task.sleep(for: .seconds(3)) } catch { return }
      self?.syncNow()
    }
  }

  func syncNow() {
    guard LibraryAccount.saved != nil else { return }
    if running != nil {
      again = true
      return
    }
    running = Task { [weak self] in
      repeat {
        self?.again = false
        await self?.run()
      } while self?.again == true
      self?.running = nil
    }
  }

  private func run() async {
    guard let account, let journal = store.journal,
      journal.repository.scope == .account(account.scope)
    else { return }
    let repository = journal.repository
    if remote == nil {
      do {
        guard let session = try savedSession() else {
          status = .needsSignIn
          return
        }
        try await connect(session)
      } catch {
        report(error, signingIn: false)
        return
      }
    }
    guard let remote else { return }
    status = .syncing
    await journal.flush()
    do {
      try await repository.sync(using: remote)
      guard LibraryAccount.saved == account else { return }
      try await syncRecords()
      guard LibraryAccount.saved == account else { return }
      lastSynced = Date()
      status = .upToDate
    } catch {
      guard LibraryAccount.saved == account else { return }
      report(error, signingIn: false)
    }
    // A sync that stops part way still shows the pages it committed.
    if let changes = try? await repository.takeRemoteChanges() {
      store.applyRemoteChanges(changes, from: repository)
    }
    pendingCount = await repository.pendingCount
  }

  /// Highlights and notes, then reading sessions, after the library.
  private func syncRecords() async throws {
    #if DEBUG
      // The test account holds a library only.
      if SyncFixture.current != nil { return }
    #endif
    try await records.sync()
  }

  // MARK: Sign-out

  /// The account's articles stay in the account and in its profile on this
  /// device. This device shows its own library again.
  func signOut() async {
    soon?.cancel()
    running?.cancel()
    login?.cancel()
    await store.journal?.flush()
    // A failed revocation still signs out here; the session expires on the server.
    if let signOutRemote {
      try? await signOutRemote()
    } else if let session = try? SessionKeychain.load(server: Self.server),
      let transport = try? HTTPRemote(identity: session)
    {
      try? await transport.signOut()
      await transport.cancel()
    }
    do {
      let local = try ArticleSyncRepository.load(root: store.libraryRoot, scope: .local)
      try await store.show(local.repository)
    } catch {
      status = .failed("Could not open this device's library. Restart Arctic.")
      return
    }
    LibraryAccount.saved = nil
    joined = false
    account = nil
    forgetSession()
    lastSynced = nil
    pendingCount = 0
    status = .signedOut
  }

  private func forgetSession() {
    let cancel = cancelRemote
    records.retire()
    remote = nil
    cancelRemote = nil
    signOutRemote = nil
    Task {
      await cancel?()
      try? SessionKeychain.clear(server: Self.server)
    }
  }

  private var isFailure: Bool {
    if case .failed = status { return true }
    return false
  }

  private func report(_ error: Error, signingIn: Bool) {
    if error is CancellationError {
      status = LibraryAccount.saved == nil ? .signedOut : .upToDate
      return
    }
    switch error {
    case SyncFailure.unauthorized:
      remote = nil
      records.retire()
      status = .needsSignIn
    case SyncFailure.scopeChanged, SyncFailure.wrongAccount:
      status = .failed(
        "This account's sync data changed on the server. Sign out, then sign in again.")
    case NativeSignInFailure.unableToPresent:
      status = .failed("Could not open Google sign-in. Try again.")
    case is NativeSignInFailure:
      status = .failed("Google sign-in did not finish. Try again.")
    default:
      let failure = error as NSError
      if failure.domain == NSURLErrorDomain {
        status = signingIn ? .failed("No connection. Try again when you are online.") : .offline
      } else if failure.domain == ASWebAuthenticationSessionError.errorDomain {
        status = LibraryAccount.saved == nil ? .signedOut : .needsSignIn
      } else {
        // Only fixed text: error descriptions can include request or callback URLs.
        status = .failed("Sync could not finish. Your changes are saved on this device.")
      }
    }
  }
}

/// A record that syncs whole: a highlight or note, or a reading session. Each
/// is one file on this device and one record in the account, in the same
/// encoding, so Arctic for the web reads it as it is
/// (`Browser/src/annotations.ts`, `Browser/src/reading.ts`).
protocol AccountRecord: Codable, Equatable, Identifiable, Sendable where ID == UUID {
  var updatedAt: Date { get }
}
extension ReaderAnnotation: AccountRecord {}
extension ArticleReadingSession: AccountRecord {}

/// The namespaces beside the library's: `annotation/<UUID>` records in
/// `arctic-annotations`, `session/<UUID>` records in `arctic-reading`, and
/// the text of articles in `arctic-content`: a file and its `content/<id>`
/// record, by the article's library ID.
enum AccountRecordFamily: String, CaseIterable, Sendable {
  case annotations = "arctic-annotations"
  case reading = "arctic-reading"
  case copies = "arctic-content"
  var namespace: String { rawValue }
  var prefix: String {
    switch self {
    case .annotations: "annotation/"
    case .reading: "session/"
    case .copies: "content/"
    }
  }
}

/// A Reader copy that this device keeps for a saved article.
struct KeptCopy: Sendable {
  let url: URL
  let file: URL
}

/// The text of a Reader copy as the account keeps it: the article's HTML,
/// which the Reader's extraction cleaned (`Web/reader.js`), without the page
/// around it. As on the web, a shorter page is usually a teaser or an error,
/// and the server takes HTML without scripts, up to 2 MiB.
struct ArticleText: Sendable {
  static let minWords = 120
  static let maxBytes = 2 * 1024 * 1024
  let html: Data
  let words: Int
  let published: String?

  init?(file: URL) {
    guard let page = try? String(contentsOf: file, encoding: .utf8),
      let start = page.firstRange(of: #/<article\b[^>]*\bid=["']reader-content["'][^>]*>/#),
      let end = page.range(
        of: "</article>", options: .backwards, range: start.upperBound..<page.endIndex)
    else { return nil }
    let openTag = String(page[start])
    let published =
      openTag.firstMatch(of: #/data-arctic-published=["']([0-9]{4}-[0-9]{2}-[0-9]{2})["']/#)
      .map { String($0.1) }
    let body = String(page[start.upperBound..<end.lowerBound])
    let words = body.replacing(#/<[^>]*>/#, with: " ").split(whereSeparator: \.isWhitespace).count
    let html = Data(body.utf8)
    guard words >= Self.minWords, html.count <= Self.maxBytes,
      body.range(of: "<script", options: .caseInsensitive) == nil
    else { return nil }
    self.html = html
    self.words = words
    self.published = published
  }
}

/// The record that names a copy's file, as Arctic for the web writes it
/// (`Browser/src/copy.ts`). `savedAt` is in milliseconds.
struct ArticleCopyRecord: Codable, Equatable {
  var url: String
  var file: String
  var bytes: Int
  var words: Int
  var published: String?
  var format = "html"
  var source = "arctic"
  var savedAt: Int64
}

/// One family's journal in one account: the account's rows, this device's
/// outbox and the cursor. The files stay what the app shows. On both sides the
/// newer `updatedAt` wins, as in `AnnotationStore.merge`, and a removed passage
/// is a record with `deletedAt`, so a sync cannot revive it.
actor AccountRecordJournal {
  let family: AccountRecordFamily
  let scope: SyncScope
  private let store: SyncStore

  /// The journal sits beside the library's profiles, named by its own
  /// stream's scope: a stream reset on the server starts a new journal.
  init(root: URL, scope: SyncScope) throws {
    guard let family = AccountRecordFamily(rawValue: scope.namespace) else {
      throw ArticleSyncError.invalidScope
    }
    let identity = try scope.header
    let prefix = family.prefix
    self.family = family
    self.scope = scope
    store = try SyncStore(
      database: root.appending(path: ArticleSyncCodec.hash(identity), directoryHint: .isDirectory)
        .appending(path: "journal.sqlite"),
      accountID: identity,
      validateValue: { change in
        guard change.schemaVersion == 1, change.key.hasPrefix(prefix) else {
          throw ArticleSyncError.invalidValue
        }
      })
  }

  /// Uploads this device's newer records, and returns the account's newer
  /// ones and those this device lacks. A record that does not decode is left
  /// out; the others still arrive.
  func sync<Record: AccountRecord>(_ records: [Record], using remote: any SyncRemote) async throws
    -> [Record]
  {
    let pulled = try await store.sync(using: remote, reconciling: values(records)) {
      local, remote in
      Self.newer(Record.self, local: local, remote: remote)
    }
    let decoder = JSONDecoder()
    return pulled.values.compactMap { try? decoder.decode(Record.self, from: Data($0.utf8)) }
  }

  func syncReading(_ sessions: [ArticleReadingSession], positions: [String: String],
    using remote: any SyncRemote
  ) async throws -> ([ArticleReadingSession], [String: String]) {
    // Every device owns its own position keys. Commit before pulling so
    // failed requests retain the changes in the durable journal.
    if !positions.isEmpty {
      try await store.commit(positions.map { LocalMutation(key: $0.key, value: $0.value) })
    }
    let visits = try await sync(sessions, using: remote)
    let checkpoints = await store.snapshot().filter {
      !$0.value.isDeleted && $0.key.hasPrefix(PositionStore.prefix)
    }.mapValues { $0.value }
    return (visits, checkpoints)
  }

  /// Pulls the account's rows and uploads this device's, with nothing to reconcile.
  func sync(using remote: any SyncRemote) async throws {
    try await store.sync(using: remote)
  }

  /// The keys after the prefix of the account's live records: for copies,
  /// the articles whose text the account has.
  func keys() async -> Set<String> {
    Set(
      await store.snapshot().compactMap { key, row in
        row.isDeleted ? nil : String(key.dropFirst(family.prefix.count))
      })
  }

  func commit(copy: ArticleCopyRecord, of article: String) async throws {
    try await store.commit([
      LocalMutation(key: family.prefix + article, value: ArticleSyncCodec.encode(copy))
    ])
  }

  /// Commits this device's newer records for upload, without the network.
  func commit<Record: AccountRecord>(_ records: [Record]) async throws {
    _ = try await store.reconcile(values(records)) { local, remote in
      Self.newer(Record.self, local: local, remote: remote)
    }
  }

  private func values<Record: AccountRecord>(_ records: [Record]) throws -> [String: String] {
    var local: [String: String] = [:]
    for record in records {
      local[family.prefix + record.id.uuidString] = try ArticleSyncCodec.encode(record)
    }
    return local
  }

  /// The later edit wins. On a tie the account's copy does, so two devices
  /// settle on one. A record that does not decode is replaced.
  static func newer<Record: AccountRecord>(_: Record.Type, local: String, remote: String)
    -> SyncStore.Newer
  {
    let decoder = JSONDecoder()
    guard let theirs = try? decoder.decode(Record.self, from: Data(remote.utf8)) else {
      return .local
    }
    guard let ours = try? decoder.decode(Record.self, from: Data(local.utf8)) else {
      return .remote
    }
    if ours == theirs { return .neither }
    return ours.updatedAt > theirs.updatedAt ? .local : .remote
  }
}

/// What a family's stream needs from its transport.
protocol AccountRecordRemote: SyncRemote {
  func getScope() async throws -> SyncScope
  func uploadText(_ html: Data) async throws -> String
  func cancel() async
}
extension HTTPRemote: AccountRecordRemote {}

/// Highlights and notes, reading sessions, and the text of Reader copies,
/// each in its own stream beside the library's, with a transport bound once
/// per sign-in and a journal. A sync pulls each family, keeps the newer edit
/// of every record, and uploads this device's. It also uploads a few Reader
/// copies whose text the account lacks, so Arctic for the web shows them.
///
/// Each edit commits to its family's journal when it is made, offline too, so
/// its upload carries the clock of the edit, as the web's do, and not the
/// clock of the sync that sends it. The server keeps the later clock, so an
/// older edit cannot replace a newer one from another device.
@MainActor final class AccountRecords {
  private let root: URL
  private let account: () -> SyncScope?
  private let annotations: AnnotationStore
  private let sessions: ReadingSessions
  private let connect: (AccountRecordFamily) throws -> any AccountRecordRemote
  private let copies: () -> [KeptCopy]
  private var streams: [AccountRecordFamily: any AccountRecordRemote] = [:]
  /// Articles whose copy this launch found too short or the server refused.
  private var refused: Set<String> = []
  static let copiesPerSync = 5
  private var journals: [AccountRecordFamily: AccountRecordJournal] = [:]
  /// Each family's scope at its last sync, by namespace, so its journal
  /// opens without the network.
  private lazy var scopes: [String: SyncScope] =
    (try? JSONDecoder().decode([String: SyncScope].self, from: Data(contentsOf: scopesFile)))
    ?? [:]
  private var scopesFile: URL { root.appending(path: "account-record-scopes.json") }

  /// `account` is the signed-in account's library scope, and `copies` lists
  /// this device's Reader copies, newest saved first. `edited` runs after each
  /// edit on this device, so a sync can follow.
  init(
    root: URL,
    account: @escaping () -> SyncScope?,
    annotations: AnnotationStore = .shared,
    sessions: ReadingSessions = .shared,
    copies: @escaping () -> [KeptCopy],
    connect: @escaping (AccountRecordFamily) throws -> any AccountRecordRemote,
    edited: @escaping () -> Void
  ) {
    self.root = root
    self.account = account
    self.annotations = annotations
    self.sessions = sessions
    self.copies = copies
    self.connect = connect
    annotations.edited = { [weak self] in
      self?.commit(.annotations)
      edited()
    }
    sessions.paused = { [weak self] in
      self?.commit(.reading)
      edited()
    }
  }

  func sync() async throws {
    for family in AccountRecordFamily.allCases {
      switch family {
      case .annotations:
        let (remote, journal) = try await stream(family)
        try annotations.merge(try await journal.sync(annotations.records, using: remote))
      case .reading:
        // Before its files load, this device would seem to have no sessions.
        guard sessions.isLoaded else { continue }
        guard let scope = account() else { continue }
        let (remote, journal) = try await stream(family)
        guard account() == scope else { throw SyncFailure.wrongAccount }
        let positions = PositionStore(profile: .account(scope))
        let sent = positions.changes()
        let (visits, pulled) = try await journal.syncReading(
          sessions.syncable, positions: sent, using: remote)
        sessions.merge(visits)
        positions.merge(pulled, sent: sent)
      case .copies:
        try await syncCopies()
      }
    }
  }

  /// Uploads the Reader copies whose text the account lacks, newest first and
  /// a few each sync. A copy that the account has stays as it is.
  private func syncCopies() async throws {
    let (remote, journal) = try await stream(.copies)
    try await journal.sync(using: remote)
    let held = await journal.keys()
    var sent = 0
    for copy in copies() where sent < Self.copiesPerSync {
      guard let url = try? ArticleSyncCodec.canonicalURL(copy.url),
        let article = try? ArticleSyncCodec.identity(url),
        !held.contains(article), !refused.contains(article)
      else { continue }
      let file = copy.file
      guard let text = await Task.detached(operation: { ArticleText(file: file) }).value else {
        refused.insert(article)
        continue
      }
      let id: String
      do {
        id = try await remote.uploadText(text.html)
      } catch SyncFailure.httpStatus(let status) where [400, 413, 415, 422].contains(status) {
        refused.insert(article)
        continue
      }
      try await journal.commit(
        copy: ArticleCopyRecord(
          url: url.absoluteString, file: id, bytes: text.html.count, words: text.words,
          published: text.published, savedAt: Int64(Date().timeIntervalSince1970 * 1000)),
        of: article)
      sent += 1
    }
    if sent > 0 { try await journal.sync(using: remote) }
  }

  /// Stops each transport, as the session it holds ends or changes.
  func retire() {
    let remotes = Array(streams.values)
    streams = [:]
    Task {
      for remote in remotes { await remote.cancel() }
    }
  }

  /// A failed commit waits for the next sync, which commits what is missing.
  private func commit(_ family: AccountRecordFamily) {
    guard let journal = try? journal(family) else { return }
    switch family {
    case .annotations:
      let records = annotations.records
      Task { try? await journal.commit(records) }
    case .reading:
      guard sessions.isLoaded else { return }
      let records = sessions.syncable
      Task { try? await journal.commit(records) }
    case .copies:
      return
    }
  }

  private func stream(_ family: AccountRecordFamily) async throws
    -> (remote: any AccountRecordRemote, journal: AccountRecordJournal)
  {
    if let remote = streams[family], let journal = journals[family] { return (remote, journal) }
    let remote = try connect(family)
    do {
      guard let journal = try journal(family, scope: try await remote.getScope()) else {
        throw SyncFailure.wrongAccount
      }
      streams[family] = remote
      return (remote, journal)
    } catch {
      await remote.cancel()
      throw error
    }
  }

  /// The family's journal in the signed-in account, by the scope that its
  /// server gives, or else by the scope of its last sync.
  private func journal(_ family: AccountRecordFamily, scope given: SyncScope? = nil) throws
    -> AccountRecordJournal?
  {
    guard let account = account(), let scope = given ?? scopes[family.namespace],
      scope.origin == account.origin, scope.userId == account.userId,
      scope.namespace == family.namespace
    else { return nil }
    if let journal = journals[family], journal.scope == scope { return journal }
    let journal = try AccountRecordJournal(root: root, scope: scope)
    journals[family] = journal
    if scopes[family.namespace] != scope {
      scopes[family.namespace] = scope
      try? JSONEncoder().encode(scopes).write(to: scopesFile, options: .atomic)
    }
    return journal
  }
}

#if DEBUG
  /// UI tests sign in to an in-memory account that already has one article from
  /// another device. No network, Google page or Keychain entry is used.
  struct SyncFixture {
    let session: ArcticSession
    let scope: SyncScope
    let remote: any SyncRemote

    @MainActor static let current: SyncFixture? = {
      guard TestMode.enabled, ProcessInfo.processInfo.arguments.contains("-test-sync") else {
        return nil
      }
      let scope = SyncScope(origin: "https://sync.example", userId: "fixture", epoch: "first")
      return SyncFixture(
        session: ArcticSession(
          accountID: "fixture", email: "reader@example.com", server: LibrarySync.server,
          cookie: ""),
        scope: scope, remote: FixtureRemote(scope: scope))
    }()
  }

  private actor FixtureRemote: SyncRemote {
    private var records: [String: SyncRecord]
    private var sequence: Int64

    init(scope: SyncScope) {
      var records: [String: SyncRecord] = [:]
      var sequence: Int64 = 0
      var article = SavedArticle(
        url: URL(string: "https://fixture.example/from-your-mac")!, title: "Read on your Mac")
      article.isSaved = true
      article.savedAt = Date()
      article.tags = ["Design & craft"]
      for (key, value) in (try? ArticleSyncCodec.values(article)) ?? [:] {
        sequence += 1
        records[key] = SyncRecord(
          change: SyncChange(
            key: key, value: value, isDeleted: false, schemaVersion: 1,
            hlc: SyncClock(wallTimeMs: 1)),
          deviceId: "mac", serverSeq: sequence)
      }
      self.records = records
      self.sequence = sequence
    }

    func pull(deviceID: String, cursor: Int64, head: Int64?) async throws -> SyncPull {
      // A connection that stays open with no answer, for the opening tests.
      if ProcessInfo.processInfo.arguments.contains("-test-sync-held") {
        try await Task.sleep(for: .seconds(3600))
      }
      // A relaunched test app keeps its cursor; this account restarts in memory.
      let end = max(head ?? sequence, cursor)
      let rows = records.values.filter { $0.serverSeq > cursor && $0.serverSeq <= end }
        .sorted { $0.serverSeq < $1.serverSeq }
      return SyncPull(records: rows, cursor: end, head: end, hasMore: false)
    }

    func push(deviceID: String, changes: [SyncChange]) async throws -> SyncPush {
      SyncPush(
        results: changes.map { change in
          if let old = records[change.key],
            old.hlc > change.hlc || (old.hlc == change.hlc && old.deviceId >= deviceID)
          {
            return .init(accepted: false, winner: old)
          }
          sequence += 1
          let winner = SyncRecord(change: change, deviceId: deviceID, serverSeq: sequence)
          records[change.key] = winner
          return .init(accepted: true, winner: winner)
        })
    }
  }
#endif

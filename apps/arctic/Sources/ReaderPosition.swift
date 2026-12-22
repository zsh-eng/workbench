import ArcticSync
import Foundation

/// The same block anchor as Browser/src/position.ts. Old, local-only
/// checkpoints have no timestamp. Never upload those to a new account.
struct ReaderPosition: Codable, Sendable {
  static let didChange = Notification.Name("reader-position-changed")
  @MainActor static var edited: (() -> Void)?
  var index: Int
  var anchor: String
  var fraction: Double
  var progress: Double
  var savedAt: Int64?

  var valid: Bool {
    progress.isFinite && (0...1).contains(progress) && fraction.isFinite
      && anchor.utf8.count <= 1024
  }

  static let script = try! String(
    contentsOf: Bundle.main.url(forResource: "reader-position", withExtension: "js")!,
    encoding: .utf8)
}

/// Keep local reads synchronous, even before the first pull. Only locally
/// changed articles enter the queue. A pulled position never echoes back.
struct PositionStore {
  // Older native journals validate the session/ prefix, then skip values
  // that don't decode as visits. The article ID is its canonical URL hash.
  static let prefix = "session/position/"
  let defaults: UserDefaults
  let profile: ArticleSyncScope
  let scope: String?
  private var pendingKey: String { "reader-pending." + (scope ?? "") }
  private func key(_ id: String) -> String {
    "reader-position." + (scope.map { $0 + "." } ?? "") + id
  }

  init(profile: ArticleSyncScope, defaults: UserDefaults = .standard) {
    self.profile = profile
    self.defaults = defaults
    scope = profile == .local ? nil : (try? profile.identity).map(ArticleSyncCodec.hash)
  }

  func load(_ url: URL) -> String? {
    guard let id = try? ArticleSyncCodec.identity(url) else { return nil }
    let legacy = "reader-position." + ArticleSyncCodec.hash(url.absoluteString)
    let scoped = defaults.data(forKey: key(id))
    guard let data = scoped ?? defaults.data(forKey: legacy),
      let position = try? JSONDecoder().decode(ReaderPosition.self, from: data), position.valid,
      scoped != nil || position.savedAt == nil
    else { return nil }
    return String(data: data, encoding: .utf8)
  }

  private var pending: Set<String> { Set(defaults.stringArray(forKey: pendingKey) ?? []) }

  /// Bind a document to its original profile, including late WebKit callbacks.
  @MainActor func record(_ json: String, for url: URL) {
    guard save(json, for: url) else { return }
    NotificationCenter.default.post(name: ReaderPosition.didChange, object: url)
    ReaderPosition.edited?()
  }

  @MainActor func save(_ json: String, for url: URL) -> Bool {
    guard let id = try? ArticleSyncCodec.identity(url),
      var position = try? JSONDecoder().decode(ReaderPosition.self, from: Data(json.utf8)),
      position.valid
    else { return false }
    position.savedAt = Int64(Date().timeIntervalSince1970 * 1000)
    guard let data = try? JSONEncoder().encode(position) else { return false }
    defaults.set(data, forKey: key(id))
    if scope != nil { defaults.set(Array(pending.union([id])), forKey: pendingKey) }
    return true
  }

  @MainActor func changes() -> [String: String] {
    guard scope != nil else { return [:] }
    let deviceKey = "reader-position-device"
    let device = defaults.string(forKey: deviceKey) ?? UUID().uuidString
    defaults.set(device, forKey: deviceKey)
    var values: [String: String] = [:]
    for id in pending {
      if let data = defaults.data(forKey: key(id)) {
        values[Self.prefix + id + "/" + device] = String(data: data, encoding: .utf8)
      }
    }
    return values
  }

  @MainActor func merge(_ incoming: [String: String], sent: [String: String]) {
    guard scope != nil else { return }
    var remaining = pending
    for (record, value) in sent {
      let id = String(record.dropFirst(Self.prefix.count).prefix(64))
      // A newer scroll can arrive while the upload is in flight.
      if defaults.data(forKey: key(id)) == Data(value.utf8) { remaining.remove(id) }
    }
    defaults.set(Array(remaining), forKey: pendingKey)
    let decoder = JSONDecoder()
    var changed = false
    for (record, value) in incoming where record.hasPrefix(Self.prefix) {
      let parts = record.dropFirst(Self.prefix.count).split(separator: "/")
      let data = Data(value.utf8)
      guard parts.count == 2, parts[0].count == 64,
        let next = try? decoder.decode(ReaderPosition.self, from: data), next.valid,
        let time = next.savedAt, time > 0
      else { continue }
      let target = key(String(parts[0]))
      if let old = defaults.data(forKey: target),
        let current = try? decoder.decode(ReaderPosition.self, from: old),
        (current.savedAt ?? 0) >= time
      {
        continue
      }
      defaults.set(data, forKey: target)
      changed = true
    }
    if changed { NotificationCenter.default.post(name: ReaderPosition.didChange, object: nil) }
  }
}

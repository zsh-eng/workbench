import Foundation

/// Immutable, on-demand totals. Visits belong to their start day in the user's
/// calendar: existing records store active duration, not individual intervals.
struct ReadingStats: Sendable {
  struct Day: Identifiable, Sendable {
    var date: Date
    var seconds: TimeInterval = 0
    var id: Date { date }
  }

  var days: [Day]
  var weekSeconds: TimeInterval = 0
  var totalSeconds: TimeInterval = 0
  var articles: Int = 0
  var visits: Int = 0
  var activeDays: Int { days.filter { $0.seconds > 0 }.count }
  var todaySeconds: TimeInterval { days.last?.seconds ?? 0 }

  init(
    sessions: [ArticleReadingSession], now: Date = Date(), calendar: Calendar = .current,
    articleURL: URL? = nil
  ) {
    let today = calendar.startOfDay(for: now)
    days = (0..<7).map { Day(date: calendar.date(byAdding: .day, value: $0 - 6, to: today)!) }
    let indices = Dictionary(
      uniqueKeysWithValues: days.enumerated().map { ($0.element.date, $0.offset) })
    var secondsByArticle: [URL: TimeInterval] = [:]
    let valid = sessions.filter {
      $0.seconds.isFinite && $0.seconds > 0 && $0.startedAt <= now
        && (articleURL == nil || $0.articleURL == articleURL)
    }
    for session in Self.readingVisits(valid) {
      totalSeconds += session.seconds
      guard let index = indices[calendar.startOfDay(for: session.startedAt)] else { continue }
      days[index].seconds += session.seconds
      weekSeconds += session.seconds
      visits += 1
      secondsByArticle[session.articleURL, default: 0] += session.seconds
    }
    // Count sustained reading across visits, not brief opens or lifetime totals.
    articles = secondsByArticle.values.filter { $0 >= 60 }.count
  }

  /// Mirror @workbench/activity-time before selecting days. A short open adds
  /// active time to the nearest visit, but cannot extend its three-minute window.
  private static func readingVisits(_ sessions: [ArticleReadingSession]) -> [ArticleReadingSession]
  {
    var visits: [ArticleReadingSession] = []
    for article in Dictionary(grouping: sessions, by: \.articleURL).values {
      let rows = article.sorted { $0.startedAt < $1.startedAt }
      var previous: (index: Int, end: Date)?
      var pending: [ArticleReadingSession] = []

      func end(_ row: ArticleReadingSession) -> Date {
        max(row.updatedAt, row.startedAt.addingTimeInterval(row.seconds))
      }
      func attach(toNext next: Int?) {
        for row in pending {
          let before = previous.map { max(0, row.startedAt.timeIntervalSince($0.end)) } ?? .infinity
          let after =
            next.map { max(0, visits[$0].startedAt.timeIntervalSince(end(row))) } ?? .infinity
          if let nearest = before <= after ? previous?.index : next, min(before, after) <= 180 {
            visits[nearest].seconds += row.seconds
          }
        }
        pending.removeAll(keepingCapacity: true)
      }

      for row in rows {
        guard row.seconds >= 20 else {
          pending.append(row)
          continue
        }
        visits.append(row)
        attach(toNext: visits.count - 1)
        let lastActive = end(row)
        if lastActive >= (previous?.end ?? .distantPast) {
          previous = (visits.count - 1, lastActive)
        }
      }
      attach(toNext: nil)
    }
    return visits
  }

  static func duration(_ seconds: TimeInterval) -> String {
    let minutes = Int(seconds / 60)
    if seconds > 0 && minutes == 0 { return "<1 min" }
    if minutes < 60 { return "\(minutes) min" }
    let remainder = minutes % 60
    return remainder == 0 ? "\(minutes / 60) hr" : "\(minutes / 60) hr \(remainder) min"
  }
}

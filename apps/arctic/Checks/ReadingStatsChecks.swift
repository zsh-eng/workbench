// swiftc Sources/ReadingSessions.swift Sources/ReadingStats.swift Checks/ReadingStatsChecks.swift -o /tmp/arctic-stats-check
import Foundation

@main struct ReadingStatsChecks {
  static func main() {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "America/Los_Angeles")!
    let now = calendar.date(from: DateComponents(year: 2026, month: 3, day: 10, hour: 12))!
    let a = URL(string: "https://example.com/a")!
    let b = URL(string: "https://example.com/b")!
    func visit(_ day: Int, _ seconds: Double, _ url: URL = a) -> ArticleReadingSession {
      let date = calendar.date(byAdding: .day, value: day, to: now)!
      return ArticleReadingSession(
        id: UUID(), articleURL: url, startedAt: date,
        updatedAt: date.addingTimeInterval(seconds), seconds: seconds)
    }
    let sessions = [
      visit(-7, 600), visit(-6, 60), visit(-2, 120, b), visit(0, 30),
      visit(0, 15), visit(0, 0), visit(1, 800), visit(0, .nan), visit(0, -30),
    ]
    let stats = ReadingStats(sessions: sessions, now: now, calendar: calendar)
    precondition(stats.days.count == 7 && Set(stats.days.map(\.date)).count == 7)
    precondition(stats.weekSeconds == 225 && stats.totalSeconds == 825)
    precondition(stats.todaySeconds == 45 && stats.visits == 3 && stats.articles == 2)
    precondition(stats.activeDays == 3)
    precondition(calendar.component(.day, from: stats.days.first!.date) == 4)
    // Guard our calendar aggregation across DST. UI tests cover displayed labels.
    precondition(stats.days[5].date.timeIntervalSince(stats.days[4].date) == 23 * 3600)
    let article = ReadingStats(sessions: sessions, now: now, calendar: calendar, articleURL: b)
    precondition(article.weekSeconds == 120 && article.totalSeconds == 120 && article.visits == 1)
    // Aggregate short visits within the seven-day window before applying the
    // inclusive one-minute threshold. Older reading must not qualify an article.
    let c = URL(string: "https://example.com/c")!
    let threshold = ReadingStats(
      sessions: [
        visit(-7, 600, a), visit(0, 59, a),
        visit(-1, 25, b), visit(0, 35, b), visit(0, 61, c),
      ],
      now: now, calendar: calendar)
    precondition(threshold.articles == 2)
    precondition(threshold.weekSeconds == 180 && threshold.totalSeconds == 780)
    precondition(threshold.visits == 4 && threshold.todaySeconds == 155)
    // The first qualifying visit starts before the week. Its short return
    // belongs to that earlier day, even when another visit starts later.
    let start = stats.days[0].date
    func open(_ offset: Double, _ seconds: Double, _ url: URL = a) -> ArticleReadingSession {
      let date = start.addingTimeInterval(offset)
      return ArticleReadingSession(
        id: UUID(), articleURL: url, startedAt: date,
        updatedAt: date.addingTimeInterval(seconds), seconds: seconds)
    }
    let fragments = ReadingStats(
      sessions: [
        open(401, 8), open(400, 5), open(200, 20), open(110, 10),
        open(0, 12), open(-40, 20), open(200, 19.999, b),
      ],
      now: now, calendar: calendar)
    // 110 joins the nearer later visit. 400 is exactly three minutes after
    // it ends. 401 cannot use the attached time to extend the gap.
    precondition(fragments.visits == 1 && fragments.weekSeconds == 35)
    precondition(fragments.totalSeconds == 67 && fragments.days[0].seconds == 35)
    var resumed = open(0, 50)
    resumed.updatedAt = start.addingTimeInterval(500)
    let overlapping = ReadingStats(
      sessions: [resumed, open(100, 25), open(680, 10), open(681, 10, b)],
      now: now, calendar: calendar)
    precondition(overlapping.visits == 2 && overlapping.weekSeconds == 85)
    let empty = ReadingStats(sessions: [], now: now, calendar: calendar)
    precondition(empty.weekSeconds == 0 && empty.articles == 0 && empty.days.count == 7)
    print(
      "Reading stats: calendar boundaries, DST, zero/invalid/future visits, URL scope, one-minute article count and totals passed"
    )
  }
}

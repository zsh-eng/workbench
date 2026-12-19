import Foundation
import SwiftSoup

/// Card metadata and a small, plain-text context for classification. The excerpt
/// is a paragraph heuristic, not a replacement for the Reader's full extraction.
struct ArticleMetadata: Sendable {
  let title: String
  let description: String
  let taggingText: String
  let imageURL: URL?
  let faviconURL: URL?

  static let maximumHTMLBytes = 2 * 1024 * 1024
  static let excerptWordLimit = 180
  static let taggingCharacterLimit = 2500
  /// `ARCTIC_USER_AGENT` in packages/arctic-links. A claim to be a browser costs
  /// pages: a site that compares it with the connection answers with a bot check.
  static let userAgent = "ArcticReader/1.0 (+https://arctic.zsheng.app)"

  /// The page that came back is not the link's: there is nothing in it to keep.
  enum PageError: LocalizedError {
    case browserCheck, xSignIn
    var errorDescription: String? {
      switch self {
      case .browserCheck: "The site showed a browser check instead of the article."
      case .xSignIn: "X asks to sign in before it shows this link."
      }
    }
  }

  // Each process reuses connections across previews. Separate pools preserve
  // Share's shorter resource deadline without per-request session creation.
  private static let shareSession = session(timeout: 8)
  private static let appSession = session(timeout: 20)

  private static func session(timeout: TimeInterval) -> URLSession {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = timeout
    configuration.timeoutIntervalForResource = timeout
    return URLSession(configuration: configuration)
  }

  static func fetch(_ url: URL, timeout: TimeInterval = 8) async throws -> Self {
    if let fxEndpoint = fxTwitterEndpoint(for: url),
      let fxMetadata = try? await fetchFxTwitterMetadata(
        from: fxEndpoint, originalURL: url, timeout: timeout)
    {
      return fxMetadata
    }
    var request = URLRequest(url: url, timeoutInterval: timeout)
    request.setValue(userAgent, forHTTPHeaderField: "User-Agent")
    let session = timeout <= 8 ? shareSession : appSession
    let (bytes, response) = try await session.bytes(for: request)
    // Breaking AsyncBytes iteration alone does not cancel the network task.
    defer { bytes.task.cancel() }
    guard let response = response as? HTTPURLResponse,
      (200..<300).contains(response.statusCode)
    else { throw URLError(.badServerResponse) }
    // Metadata and an introduction fit in a bounded prefix. Do not download a
    // second page for classification or retain an arbitrarily large response.
    var data = Data()
    data.reserveCapacity(min(maximumHTMLBytes, max(0, Int(response.expectedContentLength))))
    for try await byte in bytes {
      data.append(byte)
      if data.count == maximumHTMLBytes {
        bytes.task.cancel()
        break
      }
    }
    try Task.checkCancellation()
    return try await parseOffMain(
      String(decoding: data, as: UTF8.self), baseURL: response.url ?? url)
  }

  /// FxTwitter JSON endpoint for explicit X post/Article URLs (`x.com/<user>/status|article/<id>`).
  static func fxTwitterEndpoint(for url: URL) -> URL? {
    guard ["http", "https"].contains(url.scheme?.lowercased() ?? ""), isX(url) else { return nil }
    let parts = url.pathComponents.filter { $0 != "/" }
    guard parts.count == 3, ["status", "article"].contains(parts[1]),
      parts[0].lowercased() != "i",
      parts[0].range(of: "^[a-zA-Z0-9_]{1,15}$", options: .regularExpression) != nil,
      parts[2].range(of: "^[0-9]{1,25}$", options: .regularExpression) != nil
    else { return nil }
    return URL(string: "https://api.fxtwitter.com/\(parts[0])/status/\(parts[2])")
  }

  static func fetchFxTwitterPayload(_ endpoint: URL, timeout: TimeInterval = 15) async throws
    -> String
  {
    var request = URLRequest(url: endpoint, timeoutInterval: timeout)
    request.setValue(userAgent, forHTTPHeaderField: "User-Agent")
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    let session = timeout <= 8 ? shareSession : appSession
    let (bytes, response) = try await session.bytes(for: request)
    defer { bytes.task.cancel() }
    guard let response = response as? HTTPURLResponse, response.statusCode == 200 else {
      throw URLError(.badServerResponse)
    }
    var data = Data()
    for try await byte in bytes {
      guard data.count < maximumHTMLBytes else { throw URLError(.dataLengthExceedsMaximum) }
      data.append(byte)
    }
    try Task.checkCancellation()
    return String(decoding: data, as: UTF8.self)
  }

  private static func fetchFxTwitterMetadata(
    from endpoint: URL, originalURL: URL, timeout: TimeInterval
  ) async throws -> Self? {
    let payload = try await fetchFxTwitterPayload(endpoint, timeout: timeout)
    return parseFxTwitter(payload, baseURL: originalURL)
  }

  /// Parses card metadata from a bounded FxTwitter JSON payload. Never uses an
  /// author's profile avatar as the article cover image.
  static func parseFxTwitter(_ json: String, baseURL: URL) -> Self? {
    guard let data = json.data(using: .utf8),
      let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      (root["code"] as? Int) == 200,
      let tweet = root["tweet"] as? [String: Any]
    else { return nil }
    let author = tweet["author"] as? [String: Any]
    let screenName = (author?["screen_name"] as? String ?? "").trimmingCharacters(
      in: .whitespacesAndNewlines)
    let authorName = (author?["name"] as? String ?? "").trimmingCharacters(
      in: .whitespacesAndNewlines)
    let article = tweet["article"] as? [String: Any]
    let articleTitle = clean(article?["title"] as? String ?? "")
    let title: String
    if !articleTitle.isEmpty {
      title = articleTitle
    } else if !screenName.isEmpty {
      title = "\(authorName.isEmpty ? screenName : authorName) (@\(screenName)) on X"
    } else {
      return nil
    }
    let previewText = clean(article?["preview_text"] as? String ?? "")
    let tweetText = clean(tweet["text"] as? String ?? "")
    let rawDescription =
      !previewText.isEmpty
      ? previewText
      : (tweetText.range(of: "^https?://\\S+$", options: .regularExpression) == nil
        ? tweetText : "")
    let description = rawDescription == title ? "" : String(rawDescription.prefix(500))
    let coverMedia = article?["cover_media"] as? [String: Any]
    let mediaInfo = coverMedia?["media_info"] as? [String: Any]
    let photos = (tweet["media"] as? [String: Any])?["photos"] as? [[String: Any]]
    let coverCandidate =
      (mediaInfo?["original_img_url"] as? String)
      ?? (photos?.first?["url"] as? String)
      ?? ""
    let resolvedCover = URL(string: coverCandidate, relativeTo: baseURL)?.absoluteURL
    let imageURL =
      resolvedCover.flatMap {
        ["https", "http"].contains($0.scheme?.lowercased() ?? "")
          && !isProfileImageURL($0, pageURL: baseURL) ? $0 : nil
      }
    let faviconURL = URL(string: "https://x.com/favicon.ico")
    let taggingText = String(description.prefix(taggingCharacterLimit))
    return Self(
      title: title, description: description, taggingText: taggingText,
      imageURL: imageURL, faviconURL: faviconURL)
  }

  /// SwiftSoup and paragraph normalization stay off the caller's actor, including
  /// Share's main-actor model. Cancellation prevents a completed parse publishing.
  static func parseOffMain(_ html: String, baseURL: URL) async throws -> Self {
    let task = Task.detached(priority: .utility) {
      try Task.checkCancellation()
      return try parse(html, baseURL: baseURL)
    }
    return try await withTaskCancellationHandler {
      let result = try await task.value
      try Task.checkCancellation()
      return result
    } onCancel: {
      task.cancel()
    }
  }

  static func parse(_ html: String, baseURL: URL) throws -> Self {
    if isXSignIn(baseURL) { throw PageError.xSignIn }
    let document = try SwiftSoup.parse(html)
    func meta(_ names: [String]) throws -> String {
      for name in names {
        let value = clean(
          try document.select("meta[property='\(name)'], meta[name='\(name)']")
            .first()?.attr("content") ?? "")
        if !value.isEmpty { return value }
      }
      return ""
    }
    func resourceURL(_ value: String) -> URL? {
      guard !value.isEmpty,
        let url = URL(string: value, relativeTo: baseURL)?.absoluteURL,
        ["https", "http", "file"].contains(url.scheme ?? "")
      else { return nil }
      return url
    }
    let headline = try meta(["og:title", "twitter:title"])
    let fallbackTitle = clean(try document.title())
    if try isChallenge(html, title: fallbackTitle, document: document) {
      throw PageError.browserCheck
    }
    let xTitle = xArticleTitle(headline, baseURL)
    let isXShellTitle =
      isX(baseURL)
      && (fallbackTitle.caseInsensitiveCompare("X") == .orderedSame
        || fallbackTitle.caseInsensitiveCompare("X - The Everything App") == .orderedSame)
    let resolvedFallback = isXShellTitle ? "" : fallbackTitle
    let title =
      xTitle
      ?? (headline.isEmpty
        ? (resolvedFallback.isEmpty ? (baseURL.host ?? baseURL.absoluteString) : resolvedFallback)
        : headline)
    var description = try meta(["og:description", "description", "twitter:description"])
    // The post of an X Article has only the Article's title to describe it.
    if description == xTitle { description = "" }
    let rawImageURL = resourceURL(try meta(["og:image", "twitter:image"]))
    let imageURL = rawImageURL.flatMap { isProfileImageURL($0, pageURL: baseURL) ? nil : $0 }
    let iconElement = try document.select("link[rel][href]").first { element in
      let roles = try element.attr("rel").lowercased().split(whereSeparator: \.isWhitespace)
      return roles.contains("icon") || roles.contains("apple-touch-icon")
    }
    let faviconURL = resourceURL(try iconElement?.attr("href") ?? "")
    let context = try taggingContext(document, title: title, description: description)
    return Self(
      title: title, description: description, taggingText: context,
      imageURL: imageURL, faviconURL: faviconURL)
  }

  /// Reuse a cached Reader page when its publisher metadata had no useful prose.
  /// Call from a worker, as with parse(_:baseURL:).
  static func taggingContext(fromHTML html: String, title: String, description: String) throws
    -> String
  {
    let prefix = String(decoding: html.utf8.prefix(maximumHTMLBytes), as: UTF8.self)
    return try taggingContext(SwiftSoup.parse(prefix), title: title, description: description)
  }

  static func containsExcerpt(_ text: String) -> Bool { text.contains("Article excerpt: ") }

  /// Include available introductory prose even when marketing metadata is long.
  /// Keep it distinct from the card description and exclude repeated boilerplate.
  private static func taggingContext(_ document: Document, title: String, description: String)
    throws -> String
  {
    let normalizedTitle = normalized(title)
    let normalizedDescription = normalized(description)
    let repeatsTitle =
      !normalizedTitle.isEmpty
      && (normalizedDescription == normalizedTitle
        || (normalizedDescription.hasPrefix(normalizedTitle)
          && normalizedDescription.count < normalizedTitle.count + 50))
    try document.select(
      "script, style, noscript, template, nav, header, footer, aside, form, [hidden], [aria-hidden=true], [role=navigation], [role=banner], [role=contentinfo]"
    ).remove()
    var paragraphs = try document.select("article p, main p, [role=main] p")
    if paragraphs.isEmpty() { paragraphs = try document.select("body p") }
    var words: [Substring] = []
    var seen = Set([normalizedTitle, normalizedDescription])
    for paragraph in paragraphs.prefix(120) {
      try Task.checkCancellation()
      let text = clean(try paragraph.text())
      guard text.count >= 40, seen.insert(normalized(text)).inserted else { continue }
      words.append(
        contentsOf: text.split(whereSeparator: \.isWhitespace).prefix(
          excerptWordLimit - words.count))
      if words.count == excerptWordLimit { break }
    }
    guard !words.isEmpty else { return String(description.prefix(taggingCharacterLimit)) }
    let excerpt = words.joined(separator: " ")
    let summary = repeatsTitle ? "" : String(description.prefix(600))
    let context =
      summary.isEmpty ? "Article excerpt: " + excerpt : summary + "\n\nArticle excerpt: " + excerpt
    return String(context.prefix(taggingCharacterLimit))
  }

  static func isX(_ url: URL) -> Bool {
    ["x.com", "www.x.com", "mobile.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com"]
      .contains(url.host?.lowercased() ?? "")
  }

  /// X sends a link it will not show to a visitor to its sign-in page.
  private static func isXSignIn(_ url: URL) -> Bool {
    isX(url)
      && url.path.range(
        of: "^/(i/jf/onboarding|i/flow/login|login)(/|$)", options: .regularExpression) != nil
  }

  /// `Name on X: "Title" / X`, the title X gives a post that carries an Article.
  private static func xArticleTitle(_ title: String, _ url: URL) -> String? {
    guard isX(url), let match = title.wholeMatch(of: #/.+ on X: [“"](.+)[”"] \/ X/#) else {
      return nil
    }
    return String(match.1)
  }

  /// `isChallengePage` in packages/arctic-links: a check's title or markup, and
  /// little to read. An article that quotes one says more.
  private static func isChallenge(_ html: String, title: String, document: Document) throws -> Bool
  {
    let named =
      title.range(
        of: "^(just a moment|access denied|attention required"
          + "|checking your browser|verify you are human)[\\s.!…]*(\\|.*)?$",
        options: [.regularExpression, .caseInsensitive]) != nil
      || html.range(
        of: "/__challenge/|HASHCASH_CONFIG|_cf_chl_opt", options: .regularExpression) != nil
    return try named && (document.body()?.text().count ?? 0) < 1200
  }

  /// Mirrors `isProfileImageURL` in `packages/arctic-links/media.ts`: rejects
  /// author avatars, Gravatar/blavatars, blank spacers, and broken self-page OG URLs.
  static func isProfileImageURL(_ url: URL, pageURL: URL? = nil) -> Bool {
    let host = (url.host ?? "").lowercased()
    let path = (url.path.removingPercentEncoding ?? url.path).lowercased()
    if (host == "gravatar.com" || host.hasSuffix(".gravatar.com"))
      && (path.hasPrefix("/avatar/") || path.hasPrefix("/blavatar/"))
    {
      return true
    }
    if host.range(of: "^s\\d+\\.wp\\.com$", options: .regularExpression) != nil
      && path == "/i/blank.jpg"
    {
      return true
    }
    if host == "pbs.twimg.com" && path.hasPrefix("/profile_images/") { return true }
    if host == "abs.twimg.com"
      && path.range(of: "^/(responsive-web|favicons|errors|sticky)/", options: .regularExpression)
        != nil
    {
      return true
    }
    if host == "pbs.substack.com" && path.hasPrefix("/profile_images/") { return true }
    if path.contains("/img/avatars/") || path.hasSuffix("/twitter/subscribe-card.jpg") {
      return true
    }
    if host == "substackcdn.com"
      && path.range(
        of: "/image/fetch/[^/]*(^|,)w_(20|32|40|48|64|72|80|96|100|128)(,|$)",
        options: .regularExpression) != nil
    {
      return true
    }
    if host == "avatars.githubusercontent.com" { return true }
    if path.contains("/static_assets/gradient_avatar_") { return true }
    if path.range(
      of:
        "/_astro/avatar\\.[^/]+$|/static/author\\.(png|jpe?g|webp|avif)$|/(favicon\\.ico|apple-touch-icon([^/]*)?\\.png|\\d+-?x-?\\d+px-logo\\.[^/]+)$",
      options: .regularExpression) != nil
    {
      return true
    }
    if let pageURL,
      (pageURL.host ?? "").lowercased() == host,
      pageURL.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        == url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/")),
      url.path.range(
        of: "\\.(jpe?g|png|webp|avif|gif|svg|ico|bmp|tiff?)$",
        options: [.regularExpression, .caseInsensitive]) == nil
    {
      return true
    }
    return false
  }

  /// Formats a normalized `YYYY-MM-DD` published date in the reader's locale
  /// as a local calendar date (never shifting across time zones).
  static func formatPublishedDate(_ iso: String?, now: Date = Date()) -> String? {
    guard let iso, !iso.isEmpty else { return nil }
    let parts = iso.prefix(10).split(separator: "-")
    guard parts.count == 3,
      let year = Int(parts[0]), let month = Int(parts[1]), let day = Int(parts[2]),
      (1900...2100).contains(year), (1...12).contains(month), (1...31).contains(day)
    else { return nil }
    var calendar = Calendar.current
    calendar.timeZone = .current
    let components = DateComponents(year: year, month: month, day: day)
    guard let date = calendar.date(from: components),
      calendar.component(.year, from: date) == year,
      calendar.component(.month, from: date) == month,
      calendar.component(.day, from: date) == day
    else { return nil }
    let sameYear = calendar.component(.year, from: now) == year
    let formatter = DateFormatter()
    formatter.locale = .current
    formatter.calendar = calendar
    formatter.setLocalizedDateFormatFromTemplate(sameYear ? "d MMMM" : "d MMMM yyyy")
    return formatter.string(from: date)
  }

  private static func clean(_ text: String) -> String {
    text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
  }

  private static func normalized(_ text: String) -> String {
    text.lowercased().filter { $0.isLetter || $0.isNumber }
  }
}

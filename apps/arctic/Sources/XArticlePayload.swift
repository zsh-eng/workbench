import Foundation

/// Defuddle's public X source. Only explicit X post/article paths are eligible;
/// no profile, private cookie, app key, or arbitrary API endpoint is forwarded.
enum XArticlePayload {
  static func endpoint(for url: URL) -> URL? {
    ArticleMetadata.fxTwitterEndpoint(for: url)
  }

  private static let session: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = 12
    configuration.timeoutIntervalForResource = 15
    return URLSession(configuration: configuration)
  }()

  static func fetch(_ endpoint: URL) async throws -> String {
    let (bytes, response) = try await session.bytes(from: endpoint)
    defer { bytes.task.cancel() }
    guard let response = response as? HTTPURLResponse, response.statusCode == 200 else {
      throw URLError(.badServerResponse)
    }
    var data = Data()
    for try await byte in bytes {
      guard data.count < 2 * 1024 * 1024 else { throw URLError(.dataLengthExceedsMaximum) }
      data.append(byte)
    }
    try Task.checkCancellation()
    return String(decoding: data, as: UTF8.self)
  }
}

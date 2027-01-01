#if os(iOS)
import UIKit
import JavaScriptCore

// Only the shipped library is evaluated. The Markdown body is an argument,
// never a program. There is no DOM, network bridge or native host object.
private enum DiagramEngine {
    private static let render: JSValue? = {
        guard let context = JSContext(), let url = Bundle.main.url(forResource: "pele", withExtension: "js"),
              let library = try? String(contentsOf: url, encoding: .utf8) else { return nil }
        context.evaluateScript(library)
        return context.evaluateScript("""
            (function(code, maxWidth) {
              try {
                return pele.render(code, {
                  maxWidth, fontSize: 14, padding: 10, limit: 20000,
                  links: false, images: false, maxEdges: 500, outputLimit: 1000000
                })
              } catch { return null }
            })
            """)
    }()

    static func draw(_ source: String, width: Int, dark: Bool) -> UIImage? {
        dispatchPrecondition(condition: .onQueue(NoteTypeset.queue))
        guard let result = render?.call(withArguments: [source, width]), result.isObject,
              let svg = result.forProperty("svg")?.toString(), svg.hasPrefix("<svg"),
              let w = result.forProperty("width")?.toDouble(), let h = result.forProperty("height")?.toDouble(),
              (1...16384).contains(w), (1...16384).contains(h) else { return nil }
        return NoteDiagramArt.render(svg: svg, width: w, height: h, dark: dark)
    }
}

// Text storage retains only geometry and the source. The decoded pixels
// belong to the visible views and a bounded, discardable in-memory cache.
@MainActor
final class NoteTypeset: NSObject {
    enum Kind: Hashable {
        case diagram
        case formula(display: Bool, size: CGFloat)
    }

    nonisolated static let queue = DispatchQueue(label: "dev.damai.typeset", qos: .userInitiated)
    let kind: Kind
    private(set) var baseline: CGFloat = 0
    var inline: Bool { if case .formula(false, _) = kind { return true }; return false }
    var math: Bool { kind != .diagram }

    private static let cache: NSCache<NSString, UIImage> = {
        let cache = NSCache<NSString, UIImage>()
        cache.totalCostLimit = 24 * 1024 * 1024
        cache.countLimit = 192
        return cache
    }()
    let source: String
    private let width: Int
    private let dark: Bool
    private let key: NSString
    let offset: Int
    var onChange: (() -> Void)?
    private(set) var size: CGSize = .zero
    private(set) var pending = false
    private var failed = false
    private weak var pixels: UIImage?

    init(source: String, offset: Int, width: CGFloat, dark: Bool, kind: Kind = .diagram) {
        self.kind = kind
        self.source = source
        self.offset = offset
        self.width = Int(width)
        self.dark = dark
        key = "\(kind):\(Int(width)):\(dark):\(source)" as NSString
    }

    func image() -> UIImage? {
        if let pixels { return pixels }
        guard !failed, !pending else { return nil }
        if let cached = Self.cache.object(forKey: key) {
            accept(cached)
            return cached
        }
        pending = true
        Self.queue.async { [weak self, source, width, dark, kind] in
            guard self != nil else { return }
            let art: UIImage? = autoreleasepool {
                switch kind {
                case .diagram: return DiagramEngine.draw(source, width: width, dark: dark)
                case .formula(let display, let size): return NoteMath.draw(source, display: display, size: size, dark: dark)
                }
            }
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                self.pending = false
                if let art {
                    Self.cache.setObject(art, forKey: self.key,
                        cost: (art.cgImage?.bytesPerRow ?? 0) * (art.cgImage?.height ?? 0))
                    self.accept(art)
                } else {
                    self.failed = true
                    self.size = .zero
                }
                self.onChange?()
            }
        }
        return nil
    }

    private func accept(_ image: UIImage) {
        pixels = image
        let ratio = min(1, CGFloat(width) / image.size.width, 480 / image.size.height)
        baseline = (image.size.height - (image.baselineOffsetFromBottom ?? 0)) * ratio
        size = CGSize(width: ceil(image.size.width * ratio), height: ceil(image.size.height * ratio))
    }
}
#endif

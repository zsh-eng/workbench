#if os(iOS)
import UIKit
import JavaScriptCore
import CoreText

// KaTeX owns the grammar, font metrics and formula layout. JavaScriptCore
// receives the equation as a string argument, with no DOM or host bindings.
enum NoteMath {
    private struct Layout: Decodable {
        struct Glyph: Decodable {
            let text, font: String
            let x, y, size: CGFloat
        }
        struct Rule: Decodable {
            let x, y, width, height: CGFloat
        }
        let width, ascent, descent: CGFloat
        let glyphs: [Glyph]
        let rules: [Rule]
    }

    private static let layout: JSValue? = {
        guard let context = JSContext() else { return nil }
        for name in ["katex", "MathLayout"] {
            guard let url = Bundle.main.url(forResource: name, withExtension: "js"),
                  let code = try? String(contentsOf: url, encoding: .utf8) else { return nil }
            context.evaluateScript(code)
            guard context.exception == nil else { return nil }
        }
        return context.evaluateScript("""
        (function (tex, display) {
          try { return JSON.stringify(layoutMath(tex, display)) }
          catch { return null }
        })
        """)
    }()

    // Use the bundled TTFs privately. No system registration or global
    // font-name lookup, even if the user has other TeX fonts installed.
    private static let fonts: [String: CGFont] = {
        var result: [String: CGFont] = [:]
        for url in Bundle.main.urls(forResourcesWithExtension: "ttf", subdirectory: "KaTeX") ?? [] {
            if let provider = CGDataProvider(url: url as CFURL), let font = CGFont(provider) {
                result[url.deletingPathExtension().lastPathComponent] = font
            }
        }
        return result
    }()

    static func draw(_ source: String, display: Bool, size: CGFloat, dark: Bool) -> UIImage? {
        dispatchPrecondition(condition: .onQueue(NoteTypeset.queue))
        guard source.utf16.count <= 16_384,
              let result = layout?.call(withArguments: [source, display]), result.isString,
              let json = result.toString(), json.utf8.count <= 512_000,
              let plan = try? JSONDecoder().decode(Layout.self, from: Data(json.utf8)),
              plan.glyphs.count + plan.rules.count <= 4096, plan.width > 0 else { return nil }
        let pad: CGFloat = 1
        let baseline = ceil(max(0, plan.ascent) * size) + pad
        let height = baseline + ceil(max(0, plan.descent) * size) + pad
        let width = ceil(plan.width * size) + pad * 2
        guard (2...4096).contains(width), (2...2048).contains(height), width * height < 1_000_000 else { return nil }
        let scale = min(3, 4096 / max(width, height), sqrt(4_000_000 / (width * height)))
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let canvas = CGContext(data: nil, width: Int(ceil(width * scale)), height: Int(ceil(height * scale)),
                                     bitsPerComponent: 8, bytesPerRow: 0, space: space,
                                     bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        canvas.scaleBy(x: scale, y: scale)
        let origin = CGFloat(canvas.height) / scale - baseline
        let color = dark ? CGColor(srgbRed: 0.91, green: 0.93, blue: 0.93, alpha: 1)
                         : CGColor(srgbRed: 0.11, green: 0.14, blue: 0.14, alpha: 1)
        canvas.setFillColor(color)
        for rule in plan.rules {
            guard abs(rule.x) < 4096, abs(rule.y) < 4096,
                  (0...4096).contains(rule.width), (0...4096).contains(rule.height) else { return nil }
            canvas.fill(CGRect(x: pad + rule.x * size, y: origin - (rule.y + rule.height) * size,
                               width: rule.width * size, height: max(1 / scale, rule.height * size)))
        }
        for glyph in plan.glyphs {
            guard let face = fonts[glyph.font], (0.01...10).contains(glyph.size),
                  abs(glyph.x) < 4096, abs(glyph.y) < 4096 else { return nil }
            let font = CTFontCreateWithGraphicsFont(face, glyph.size * size, nil, nil)
            let label = NSAttributedString(string: glyph.text, attributes: [
                .init(kCTFontAttributeName as String): font,
                .init(kCTForegroundColorAttributeName as String): color
            ])
            canvas.textPosition = CGPoint(x: pad + glyph.x * size, y: origin - glyph.y * size)
            CTLineDraw(CTLineCreateWithAttributedString(label), canvas)
        }
        guard let cg = canvas.makeImage() else { return nil }
        return UIImage(cgImage: cg, scale: scale, orientation: .up).withBaselineOffset(fromBottom: origin)
    }
}
#endif

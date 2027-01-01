#if os(iOS)
import CoreText
import UIKit

// Pele generates a small vocabulary of SVG primitives, including explicit
// geometry for arrowheads. Never load URLs, stylesheets, fonts or images.
struct NoteDiagramArt {
    static func render(svg: String, width: CGFloat, height: CGFloat, dark: Bool) -> UIImage? {
        guard (1...32_768).contains(width), (1...32_768).contains(height),
              svg.utf8.count <= 2_097_152, !svg.contains("<!"), !svg.utf8.contains(0) else { return nil }
        let scale = min(3, 3072 / max(width, height), sqrt(4_000_000 / (width * height)))
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let canvas = CGContext(data: nil, width: Int(ceil(width * scale)), height: Int(ceil(height * scale)),
                                     bitsPerComponent: 8, bytesPerRow: 0, space: space,
                                     bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        canvas.translateBy(x: 0, y: CGFloat(canvas.height))
        canvas.scaleBy(x: scale, y: -scale)
        canvas.setFillColor(CGColor(gray: dark ? 0 : 1, alpha: 1))
        canvas.fill(CGRect(x: 0, y: 0, width: width + 1 / scale, height: height + 1 / scale))
        let drawing = DiagramDrawing(canvas, dark: dark)
        let parser = XMLParser(data: Data(svg.utf8))
        parser.externalEntityResolvingPolicy = .never
        parser.delegate = drawing
        guard parser.parse(), drawing.complete, let image = canvas.makeImage() else { return nil }
        return UIImage(cgImage: image, scale: scale, orientation: .up)
    }
}

private final class DiagramDrawing: NSObject, XMLParserDelegate {
    private typealias Attributes = [String: String]
    private enum Failure: Error { case unsupported }
    private let canvas: CGContext
    private let dark: Bool
    private var stack = [Attributes]()
    private var segments = 0
    private var elements = 0
    private var invalid = false
    private var label = NSMutableAttributedString()
    private var baseline = CGPoint.zero
    private var anchor = ""
    private var inText = false
    var complete: Bool { !invalid && stack.isEmpty && elements > 1 }

    init(_ canvas: CGContext, dark: Bool) {
        self.canvas = canvas
        self.dark = dark
    }

    private func color(_ source: String?) -> CGColor? {
        guard let source, source != "none", source != "transparent" else { return nil }
        let value: Int
        switch source {
        case "var(--_bg)": value = dark ? 0x000000 : 0xffffff
        case "var(--_s)": value = dark ? 0x1c2222 : 0xf2f6f5
        case "var(--_a)": value = dark ? 0x283331 : 0xe3ece9
        case "var(--_b)": value = dark ? 0x667774 : 0x92a8a3
        case "var(--_m)": value = dark ? 0xb8bebd : 0x515758
        case "var(--_l)": value = dark ? 0xb6c8c5 : 0x476561
        case "var(--_c)": value = dark ? 0x75c7b5 : 0x136c65
        case "red": value = 0xff0000
        case "green": value = 0x008000
        case "blue": value = 0x0000ff
        case "yellow": value = 0xffff00
        case "orange": value = 0xffa500
        case "gray", "grey": value = 0x808080
        case "black": value = 0
        case "white": value = 0xffffff
        case "var(--_fg)": value = dark ? 0xeceeed : 0x191d1e
        default:
            let fallback = source.split(separator: ",").last?.trimmingCharacters(in: CharacterSet(charactersIn: " )")) ?? source
            let hex = fallback.dropFirst()
            if fallback.hasPrefix("#"), hex.count == 3 || hex.count == 6,
               let rgb = Int(hex.count == 3 ? hex.map { "\($0)\($0)" }.joined() : String(hex), radix: 16) {
                value = rgb
            } else {
                // Never silently paint a custom surface and its label
                // with the same fallback color.
                invalid = true
                return nil
            }
        }
        return CGColor(srgbRed: CGFloat(value >> 16) / 255, green: CGFloat((value >> 8) & 255) / 255,
                       blue: CGFloat(value & 255) / 255, alpha: 1)
    }

    private static func number(_ scan: Scanner) throws -> CGFloat {
        guard let value = scan.scanDouble(), abs(value) <= 100_000 else { throw Failure.unsupported }
        return CGFloat(value)
    }

    private func transform(_ source: String) throws {
        let scan = NoteDrawing.scanner(source)
        func optionalNumber() throws -> CGFloat {
            if let raw = scan.scanDouble() {
                guard abs(raw) <= 100_000 else { throw Failure.unsupported }
                return CGFloat(raw)
            }
            return 0
        }
        guard source.utf8.count <= 256 else { throw Failure.unsupported }
        while !scan.isAtEnd {
            guard let type = scan.scanCharacters(from: .letters), scan.scanString("(") != nil else { throw Failure.unsupported }
            let first = try Self.number(scan)
            switch type {
            case "translate":
                canvas.translateBy(x: first, y: try optionalNumber())
            case "rotate":
                let x = try optionalNumber(), y = try optionalNumber()
                canvas.translateBy(x: x, y: y)
                canvas.rotate(by: first * .pi / 180)
                canvas.translateBy(x: -x, y: -y)
            default: throw Failure.unsupported
            }
            guard scan.scanString(")") != nil else { throw Failure.unsupported }
        }
    }

    // Pele uses unrotated elliptical arcs for pie sectors and cylinders.
    // Map their endpoints into unit circle space, then restore the axes.
    private static func arc(_ scan: Scanner, _ origin: CGPoint, _ path: CGMutablePath) throws {
        var rx = try number(scan), ry = try number(scan)
        guard try number(scan) == 0 else { throw Failure.unsupported }
        let large = try number(scan) != 0, sweep = try number(scan) != 0
        let end = try CGPoint(x: origin.x + number(scan), y: origin.y + number(scan))
        let start = path.currentPoint
        guard start != end else { return }
        guard rx >= 0.001, ry >= 0.001 else { path.addLine(to: end); return }
        let dx = (start.x - end.x) / (2 * rx), dy = (start.y - end.y) / (2 * ry)
        let distance = dx * dx + dy * dy
        guard distance > 0 else { throw Failure.unsupported }
        let factor = (large == sweep ? -1.0 : 1.0) * sqrt(max(0, 1 / distance - 1))
        let cx = (start.x + end.x) / 2 + factor * rx * dy
        let cy = (start.y + end.y) / 2 - factor * ry * dx
        rx *= max(1, sqrt(distance))
        ry *= max(1, sqrt(distance))
        guard rx <= 100_000, ry <= 100_000 else { throw Failure.unsupported }
        func angle(_ p: CGPoint) -> CGFloat { atan2((p.y - cy) / ry, (p.x - cx) / rx) }
        path.addArc(center: .zero, radius: 1, startAngle: angle(start), endAngle: angle(end), clockwise: !sweep,
                    transform: CGAffineTransform(translationX: cx, y: cy).scaledBy(x: rx, y: ry))
    }

    private func shape(_ tag: String, _ a: Attributes) throws {
        func value(_ key: String, _ fallback: CGFloat = 0) throws -> CGFloat {
            guard let raw = a[key] else { return fallback }
            if raw == "var(--_r)" { return 5 }
            return try Self.number(NoteDrawing.scanner(raw))
        }
        let path = CGMutablePath()
        switch tag {
        case "path", "polygon", "polyline":
            try NoteDrawing.trace(a[tag == "path" ? "d" : "points"] ?? "", in: path, segments: &segments, arc: Self.arc)
            if tag == "polygon" { path.closeSubpath() }
        case "rect":
            let box = try CGRect(x: value("x"), y: value("y"), width: value("width"), height: value("height"))
            let radius = try min(box.width / 2, box.height / 2, value("rx"))
            path.addRoundedRect(in: box, cornerWidth: radius, cornerHeight: radius)
        case "circle", "ellipse":
            let rx = try value("rx", value("r")), ry = try value("ry", value("r"))
            path.addEllipse(in: try CGRect(x: value("cx") - rx, y: value("cy") - ry, width: 2 * rx, height: 2 * ry))
        case "line":
            path.move(to: try CGPoint(x: value("x1"), y: value("y1")))
            path.addLine(to: try CGPoint(x: value("x2"), y: value("y2")))
        default: throw Failure.unsupported
        }
        if let fill = color(a["fill"]) {
            // A Mermaid style may override only the node background. Match
            // the default ink to that surface even in the opposite theme.
            if a["fill"]?.hasPrefix("var(") == false, stack.last?["class"]?.hasPrefix("pele-node ") == true,
               let rgb = fill.components, rgb.count >= 3 {
                let light = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2] > 0.53
                stack[stack.count - 1]["ink"] = light ? "#191d1e" : "#eceeed"
            }
            canvas.setAlpha(try value("opacity", 1) * value("fill-opacity", 1))
            canvas.setFillColor(fill)
            canvas.addPath(path)
            canvas.fillPath(using: a["fill-rule"] == "evenodd" ? .evenOdd : .winding)
        }
        if let stroke = color(a["stroke"]) {
            canvas.setAlpha(try value("opacity", 1) * value("stroke-opacity", 1))
            canvas.setStrokeColor(stroke)
            canvas.setLineWidth(try min(32, max(0, value("stroke-width", 1))))
            canvas.setLineCap(a["stroke-linecap"] == "round" ? .round : .butt)
            canvas.setLineJoin(.round)
            if let pattern = a["stroke-dasharray"], pattern != "none" {
                let scan = NoteDrawing.scanner(pattern)
                var lengths = [CGFloat]()
                while !scan.isAtEnd {
                    guard lengths.count < 32 else { throw Failure.unsupported }
                    lengths.append(max(0.5, try Self.number(scan)))
                }
                canvas.setLineDash(phase: 0, lengths: lengths)
            }
            canvas.addPath(path)
            canvas.strokePath()
        }
    }

    // A label may have one positioned tspan per line and unpositioned
    // inline emphasis runs. Center the complete line, never each run.
    private func flush() {
        guard label.length > 0 else { return }
        let line = CTLineCreateWithAttributedString(label)
        let width = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
        let inset = anchor == "middle" ? width / 2 : anchor == "end" ? width : 0
        canvas.textMatrix = CGAffineTransform(scaleX: 1, y: -1)
        canvas.textPosition = CGPoint(x: baseline.x - inset, y: baseline.y)
        CTLineDraw(line, canvas)
        label = NSMutableAttributedString()
    }

    func parser(_ parser: XMLParser, foundCharacters string: String) {
        guard inText, let a = stack.last, let fill = color(a["fill"]) else { return }
        guard label.length + string.utf16.count <= 8192 else { invalid = true; parser.abortParsing(); return }
        let size = CGFloat(Double(a["font-size"] ?? "") ?? 16)
        guard (1...128).contains(size) else { invalid = true; parser.abortParsing(); return }
        let bold = !["normal", "400"].contains(a["font-weight"] ?? "normal")
        let mono = a["font-family"]?.contains("mono") == true || a["font-family"] == "var(--_fm)"
        let weight: UIFont.Weight = bold ? .semibold : .regular
        var font = mono ? UIFont.monospacedSystemFont(ofSize: size, weight: weight) : UIFont.systemFont(ofSize: size, weight: weight)
        if a["font-style"] == "italic", let descriptor = font.fontDescriptor.withSymbolicTraits(.traitItalic) {
            font = UIFont(descriptor: descriptor, size: size)
        }
        label.append(NSAttributedString(string: string, attributes: [.font: font, .init(kCTForegroundColorAttributeName as String): fill]))
    }

    func parser(_ parser: XMLParser, didStartElement tag: String, namespaceURI: String?,
                qualifiedName: String?, attributes raw: [String: String]) {
        do {
            elements += 1
            guard elements <= 8192, stack.count < 40, (tag == "svg") == stack.isEmpty else { throw Failure.unsupported }
            canvas.saveGState()
            if let transform = raw["transform"] { try self.transform(transform) }
            var a = raw
            if let style = raw["style"] {
                for rule in style.split(separator: ";") {
                    let pair = rule.split(separator: ":", maxSplits: 1)
                    guard pair.count == 2 else { continue }
                    if tag != "svg" {
                        a[String(pair[0])] = String(pair[1])
                    } else if pair[0] == "font" {
                        a["font-size"] = String(pair[1].prefix { $0.isNumber || $0 == "." })
                    }
                }
            }
            for key in ["fill", "fill-opacity", "stroke", "stroke-width", "stroke-opacity", "stroke-linecap", "stroke-dasharray",
                        "font-size", "font-weight", "font-family", "font-style", "text-anchor", "opacity"] where a[key] == nil {
                a[key] = stack.last?[key]
            }
            switch tag {
            case "svg", "g", "title", "desc", "a": break
            case "text", "tspan":
                if a["fill"] == "var(--_fg)", let ink = stack.last?["ink"] { a["fill"] = ink }
                if tag == "text" || a["x"] != nil || a["y"] != nil {
                    flush()
                    anchor = a["text-anchor"] ?? "start"
                    baseline = try CGPoint(x: Self.number(NoteDrawing.scanner(a["x"] ?? "0")),
                                           y: Self.number(NoteDrawing.scanner(a["y"] ?? "0")))
                }
                inText = true
            default: try shape(tag, a)
            }
            stack.append(a)
        } catch {
            invalid = true
            parser.abortParsing()
        }
    }

    func parser(_ parser: XMLParser, didEndElement tag: String, namespaceURI: String?, qualifiedName: String?) {
        guard stack.popLast() != nil else { invalid = true; return }
        if tag == "text" { flush(); inText = false }
        canvas.restoreGState()
    }
}
#endif

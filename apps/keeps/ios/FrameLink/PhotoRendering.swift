import SwiftUI
import ImageIO

extension UIImage {
    // Only the known 3:2 Fuji preview buffer has letterboxing. Never trim originals.
    func prepared(orientation: Int?, padded: Bool) -> UIImage {
        guard var pixels = cgImage else { return self }
        if padded, pixels.width * 3 == pixels.height * 4 {
            let height = (pixels.width * 2 / 3) & ~1
            if let trimmed = pixels.cropping(to: CGRect(x: 0, y: (pixels.height - height) / 2,
                                                         width: pixels.width, height: height)) {
                pixels = trimmed
            }
        }
        let direction: UIImage.Orientation
        switch orientation {
        case 1: direction = .up
        case 3: direction = .down
        case 6: direction = .right
        case 8: direction = .left
        default: direction = imageOrientation
        }
        return UIImage(cgImage: pixels, scale: 1, orientation: direction)
    }

    func applying(_ edit: Crop) -> UIImage {
        let size = edit.outputSize(source: self.size)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        format.preferredRange = .standard
        return UIGraphicsImageRenderer(size: size, format: format).image { context in
            let ctx = context.cgContext
            ctx.interpolationQuality = .high
            ctx.translateBy(x: size.width / 2, y: size.height / 2)
            let scale = max(size.width / edit.window.width, size.height / edit.window.height)
            ctx.scaleBy(x: edit.sign * scale, y: scale)
            ctx.rotate(by: edit.radians)
            ctx.translateBy(x: -edit.center.x, y: -edit.center.y)
            draw(in: CGRect(x: -edit.aspect / 2, y: -0.5, width: edit.aspect, height: 1))
        }
    }
}

struct EditSource: Sendable {
    let url: URL
    let orientation: Int?
    let padded: Bool
    let edit: Crop?

    // Rendering runs on a worker, one file at a time. Keep the original intact.
    func export(to folder: URL) throws -> URL {
        guard let edit else { return url }
        guard let raw = UIImage(contentsOfFile: url.path) else { throw CocoaError(.fileReadCorruptFile) }
        let source = raw.prepared(orientation: orientation, padded: padded)
        guard abs(source.size.width / source.size.height - edit.aspect) < 0.02,
              let jpeg = source.applying(edit).jpegData(compressionQuality: 0.96)
        else { throw CocoaError(.fileWriteUnknown) }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let name = url.deletingPathExtension().lastPathComponent
        let target = folder.appendingPathComponent("\(name)-edit-\(UUID().uuidString.prefix(8)).jpg")
        try jpeg.write(to: target, options: .atomic)
        return target
    }
}

extension GalleryItem {
    var letterboxed: Bool { height > 0 && UInt64(width) * 2 == UInt64(height) * 3 }
}

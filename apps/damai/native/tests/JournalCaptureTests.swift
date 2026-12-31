import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

/// Standalone macOS checks for the same ImageIO and transport code iOS runs.
/// All input comes from an in-memory drawing, never the camera or library.
@main
struct JournalCaptureTests {
    static func rejects<T>(_ operation: () throws -> T) {
        do {
            _ = try operation()
            fatalError("Invalid attachment accepted")
        } catch {}
    }

    static func decode(_ file: JournalAttachment, preview: Bool = false) throws -> Data {
        let size = preview ? file.preview!.count : file.data.count
        var result = Data()
        while result.count < size {
            let encoded = try file.chunk(at: result.count, preview: preview)
            precondition(encoded.utf8.count <= 256 * 1024)
            let bytes = Data(base64Encoded: encoded)!
            precondition(bytes.count == min(size - result.count, JournalAttachment.chunkSize))
            result.append(bytes)
        }
        rejects { try file.chunk(at: size, preview: preview) }
        rejects { try file.chunk(at: -1, preview: preview) }
        rejects { try file.chunk(at: Int.max, preview: preview) }
        return result
    }

    static func main() throws {
        for scale: CGFloat in [1, 2, 3] {
            for pixels in stride(from: Int(240 * scale), through: Int(1_400 * scale), by: 1) {
                let width = CGFloat(pixels) / scale
                for shortcuts: Int? in [2, 3, nil] {
                    let plan = JournalPhotoGrid(width: width, scale: scale, shortcuts: shortcuts)
                    let count = CGFloat(shortcuts ?? min(6, max(3, Int(width / 128))))
                    let used = plan.margin * 2 + count * plan.side + (count - 1) * plan.gap
                    precondition(plan.side >= 44 && used <= width - 0.5)
                    precondition(shortcuts == nil || plan.side == floor(plan.side))
                }
            }
        }
        precondition(JournalPlaceLabel.first(nil, "  ", "\nBay   Park\n ", "Road") == "Bay Park")
        precondition(JournalPlaceLabel.first(" \t ", nil) == nil)
        precondition(JournalPlaceLabel.suggestion("28", "28", "28  Mandai Road") == "28 Mandai Road")
        precondition(JournalPlaceLabel.suggestion("٢٨", "１２", nil, "阿公岩") == "阿公岩")
        precondition(JournalPlaceLabel.suggestion(nil, "  23-25 ", "123456") == nil)
        precondition(JournalPlaceLabel.first("28") == "28")
        precondition(JournalPlaceLabel.first(String(repeating: "🎒", count: 257), "Fallback") == "Fallback")
        let fm = FileManager.default
        let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try fm.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? fm.removeItem(at: root) }
        do {
            let owned = root.appendingPathComponent("capture", isDirectory: true)
            try fm.createDirectory(at: owned, withIntermediateDirectories: false)
            let clip = owned.appendingPathComponent(UUID().uuidString + ".m4a")
            let keep = owned.appendingPathComponent("keep.m4a")
            let outside = root.appendingPathComponent(UUID().uuidString + ".m4a")
            let link = owned.appendingPathComponent(UUID().uuidString + ".m4a")
            let folderLink = root.appendingPathComponent("captureAlias")
            for url in [clip, keep, outside] { try Data([1]).write(to: url) }
            try fm.createSymbolicLink(at: link, withDestinationURL: outside)
            try fm.createSymbolicLink(at: folderLink, withDestinationURL: owned)
            try JournalClips.clearOrphans(in: folderLink)
            precondition(fm.fileExists(atPath: clip.path))
            try JournalClips.clearOrphans(in: owned)
            precondition(!fm.fileExists(atPath: clip.path))
            for url in [keep, outside, link] { precondition(fm.fileExists(atPath: url.path)) }
        }
        let source = root.appendingPathComponent("library.jpg")
        let canvas = CGContext(data: nil, width: 1600, height: 800, bitsPerComponent: 8, bytesPerRow: 0,
                               space: CGColorSpaceCreateDeviceRGB(),
                               bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        canvas.setFillColor(red: 0.2, green: 0.4, blue: 0.6, alpha: 1)
        canvas.fill(CGRect(x: 0, y: 0, width: 1600, height: 800))
        let image = canvas.makeImage()!
        let fields: [String: Any] = [
            kCGImagePropertyOrientation as String: 6,
            kCGImagePropertyExifDictionary as String: [
                kCGImagePropertyExifDateTimeOriginal as String: "2025:04:21 21:07:08",
                kCGImagePropertyExifOffsetTimeOriginal as String: "+08:00",
            ],
        ]
        let jpeg = try JournalAttachment.jpeg(image, metadata: fields, quality: 0.9)
        try jpeg.write(to: source)
        let time = Date(timeIntervalSince1970: 1_750_000_000)
        try fm.setAttributes([.modificationDate: time], ofItemAtPath: source.path)
        let picked = try JournalAttachment.photo(source, suggestedName: "Blue bay.jpg")
        precondition(picked.name == "Blue bay.jpg" && picked.type == "image/jpeg" && picked.preview == nil)
        precondition(picked.modified == time && picked.metadata["size"] as? Int == jpeg.count)
        precondition(picked.metadata["width"] as? Int == 800 && picked.metadata["height"] as? Int == 1600)
        let shot = ISO8601DateFormatter().date(from: "2025-04-21T13:07:08Z")!
        precondition(picked.takenAt == shot && picked.metadata["takenAt"] as? Double == shot.timeIntervalSince1970 * 1000)
        let original = try decode(picked)
        precondition(original == jpeg)
        let taken = time.addingTimeInterval(-60)
        let library = try JournalAttachment.photo(jpeg, name: "Bay.jpg", modified: time, taken: taken)
        precondition(library.data == jpeg && library.modified == time && library.takenAt == taken)
        rejects { try picked.chunk(at: 0, preview: true) }
        rejects { try JournalAttachment.read(source, limit: jpeg.count - 1) }
        let link = root.appendingPathComponent("link")
        try fm.createSymbolicLink(at: link, withDestinationURL: source)
        rejects { try JournalAttachment.read(link, limit: Int.max) }
        rejects { try JournalAttachment.photo(Data("invalid".utf8), name: "stub.jpeg", modified: nil) }

        // Exercise HEIC when available. TIFF also requires a transformed,
        // web-readable fallback and is supported by the base macOS SDK.
        let formats = CGImageDestinationCopyTypeIdentifiers() as! [String]
        for format in [UTType.tiff, .heic] where formats.contains(format.identifier) {
            let buffer = NSMutableData()
            let target = CGImageDestinationCreateWithData(buffer, format.identifier as CFString, 1, nil)!
            CGImageDestinationAddImage(target, image, fields as CFDictionary)
            precondition(CGImageDestinationFinalize(target))
            let file = try JournalAttachment.photo(buffer as Data, name: "Photo", modified: nil)
            precondition(file.name.hasPrefix("Photo.") && file.type == format.preferredMIMEType)
            precondition(file.dimensions?.width == 800 && file.dimensions?.height == 1600)
            let transferred = try decode(file)
            precondition(transferred == buffer as Data)
            let preview = try decode(file, preview: true)
            let thumb = CGImageSourceCreateWithData(preview as CFData, nil)!
            let dims = CGImageSourceCopyPropertiesAtIndex(thumb, 0, nil)! as! [CFString: Any]
            precondition(CGImageSourceGetType(thumb) == UTType.jpeg.identifier as CFString)
            precondition(dims[kCGImagePropertyPixelHeight] as? Int == 1280)
            precondition(dims[kCGImagePropertyPixelWidth] as? Int == 640)
            print(format.identifier, "preserved,", preview.count, "byte rotated JPEG preview")
        }

        let clip = Data((0..<(2 * JournalAttachment.chunkSize + 1)).map { UInt8(truncatingIfNeeded: $0) })
        let voice = JournalAttachment(data: clip, preview: nil, name: "Voice.m4a", type: "audio/mp4",
                                      modified: time, takenAt: nil, dimensions: nil)
        let returned = try decode(voice)
        precondition(clip == returned)
        print("Journal file metadata, size, bounded chunk and original-byte checks passed")
    }
}

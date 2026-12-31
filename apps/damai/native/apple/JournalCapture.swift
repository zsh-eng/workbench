import Foundation
import ImageIO
import UniformTypeIdentifiers
#if os(iOS)
import AVFoundation
import CoreLocation
import MapKit
import Photos
import PhotosUI
import UIKit
import WebKit
#endif

// Leave visual gaps to FlowLayout. In particular three fractional point
// widths can round up on a 3x display and push the last tile to a new line.
struct JournalPhotoGrid {
    let side, gap, margin: CGFloat
    init(width: CGFloat, scale: CGFloat, shortcuts: Int?) {
        let count = CGFloat(shortcuts ?? min(6, max(3, Int(width / 128))))
        let gap: CGFloat = shortcuts == nil ? 1 : 8
        self.gap = gap
        let space = floor(width) - gap * (count - 1) - 1
        if shortcuts != nil {
            side = min(140, max(1, floor((space - 24) / count)))
            margin = max(0, floor((space - side * count) / 2))
        } else {
            side = max(1, floor(space * scale / count) / scale)
            margin = 0
        }
    }
}

struct JournalCaptureError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

enum JournalPlaceLabel {
    // Geocoders sometimes return just a building number as the display
    // name. Only automatic suggestions need this check. A chosen place
    // or a label the writer typed can legitimately be called “28”.
    static func suggestion(_ choices: String?...) -> String? {
        for case let value? in choices {
            if let name = first(value), name.contains(where: { $0.isLetter }) { return name }
        }
        return nil
    }

    static func first(_ choices: String?...) -> String? {
        for case let value? in choices {
            let label = value.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
            if !label.isEmpty && label.utf16.count <= 512 { return label }
        }
        return nil
    }
}

/// Immutable, private copy of one selected item. Picker URLs only live until
/// their completion returns. The original and preview never share an encoder.
struct JournalAttachment {
    static let photoLimit = 32 * 1024 * 1024
    static let voiceLimit = 64 * 1024 * 1024
    static let chunkSize = 192 * 1024

    let data: Data
    let preview: Data?
    let name: String
    let type: String
    let modified: Date
    let takenAt: Date?
    let dimensions: (width: Int, height: Int)?

    var metadata: [String: Any] {
        var values: [String: Any] = ["name": name, "type": type, "size": data.count,
                                    "modified": modified.timeIntervalSince1970 * 1000]
        if let takenAt { values["takenAt"] = takenAt.timeIntervalSince1970 * 1000 }
        if let preview { values["preview"] = preview.count }
        if let dimensions {
            values["width"] = dimensions.width
            values["height"] = dimensions.height
        }
        return values
    }

    func chunk(at offset: Int, preview requested: Bool) throws -> String {
        guard let bytes = requested ? preview : data, bytes.indices.contains(offset) else {
            throw JournalCaptureError("The attachment is no longer available.")
        }
        let end = min(offset + Self.chunkSize, bytes.count)
        return bytes[offset..<end].base64EncodedString()
    }

    static func read(_ url: URL, limit: Int) throws -> Data {
        let info = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
        guard info.isRegularFile == true, info.isSymbolicLink != true, let size = info.fileSize, size > 0 else {
            throw JournalCaptureError("The attachment is empty or unreadable.")
        }
        guard size <= limit else {
            throw JournalCaptureError("Choose a file no larger than \(limit / 1024 / 1024) MiB.")
        }
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        guard let data = try handle.read(upToCount: size + 1), data.count == size else {
            throw JournalCaptureError("The attachment changed while loading. Please try again.")
        }
        return data
    }

    static func photo(_ url: URL, suggestedName: String?) throws -> Self {
        let data = try read(url, limit: photoLimit)
        let date = try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
        let name = suggestedName?.isEmpty == false ? suggestedName : nil
        return try photo(data, name: name ?? url.lastPathComponent, modified: date)
    }

    static func photo(_ data: Data, name: String, modified: Date?, taken: Date? = nil) throws -> Self {
        guard data.count <= photoLimit else { throw JournalCaptureError("Choose a photo no larger than 32 MiB.") }
        let options = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let source = CGImageSourceCreateWithData(data as CFData, options),
              let identifier = CGImageSourceGetType(source),
              let format = UTType(identifier as String), format.conforms(to: .image),
              let mime = format.preferredMIMEType, mime.hasPrefix("image/"),
              let fields = CGImageSourceCopyPropertiesAtIndex(source, 0, options) as? [CFString: Any],
              let width = fields[kCGImagePropertyPixelWidth] as? Int, (1...100_000).contains(width),
              let height = fields[kCGImagePropertyPixelHeight] as? Int, (1...100_000).contains(height) else {
            throw JournalCaptureError("This photo could not be read. Choose another image.")
        }
        var base = (name as NSString).lastPathComponent
        if base.isEmpty || base == "." || base == ".." { base = "Photo" }
        if (base as NSString).pathExtension.isEmpty, let ext = format.preferredFilenameExtension {
            base += "." + ext
        }
        // EXIF rotations 5–8 swap axes. Report the original oriented size
        // even if WebKit can only display the downsampled JPEG preview.
        let turned = (5...8).contains(fields[kCGImagePropertyOrientation] as? Int ?? 1)
        let date = taken ?? captureDate(fields)
        let web = ["image/jpeg", "image/png", "image/gif", "image/webp", "image/avif"]
        let preview = web.contains(mime) ? nil : try thumbnail(source)
        return Self(data: data, preview: preview, name: base, type: mime,
                    modified: modified ?? date ?? Date(), takenAt: date,
                    dimensions: turned ? (height, width) : (width, height))
    }

    private static func captureDate(_ fields: [CFString: Any]) -> Date? {
        guard let exif = fields[kCGImagePropertyExifDictionary] as? [CFString: Any],
              let raw = exif[kCGImagePropertyExifDateTimeOriginal] as? String else { return nil }
        let parser = DateFormatter()
        parser.locale = Locale(identifier: "en_US_POSIX")
        parser.dateFormat = "yyyy:MM:dd HH:mm:ss"
        if let offset = exif[kCGImagePropertyExifOffsetTimeOriginal] as? String {
            parser.dateFormat += "XXXXX"
            if let date = parser.date(from: raw + offset) { return date }
            parser.dateFormat = "yyyy:MM:dd HH:mm:ss"
        }
        return parser.date(from: raw)
    }

    static func jpeg(_ image: CGImage, metadata: [String: Any] = [:], quality: Double) throws -> Data {
        let bytes = NSMutableData()
        var options = metadata
        options[kCGImageDestinationLossyCompressionQuality as String] = quality
        guard let destination = CGImageDestinationCreateWithData(bytes, UTType.jpeg.identifier as CFString, 1, nil)
        else { throw JournalCaptureError("The image could not be encoded.") }
        CGImageDestinationAddImage(destination, image, options as CFDictionary)
        guard CGImageDestinationFinalize(destination) else {
            throw JournalCaptureError("The image could not be encoded.")
        }
        return bytes as Data
    }

    static func thumbnail(_ original: Data) throws -> Data {
        let options = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let source = CGImageSourceCreateWithData(original as CFData, options) else {
            throw JournalCaptureError("This photo has no readable preview.")
        }
        return try thumbnail(source)
    }

    static func thumbnail(_ source: CGImageSource) throws -> Data {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 1280,
            kCGImageSourceShouldCacheImmediately: true,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
            throw JournalCaptureError("This photo has no readable preview.")
        }
        let data = try jpeg(image, quality: 0.76)
        guard data.count <= 2 * 1024 * 1024 else { throw JournalCaptureError("This preview is too large.") }
        return data
    }
}

// A force-quit can skip the normal Stop/Discard path. Only remove
// our own orphan clips on the next launch, never generic temporary files.
// A static token keeps a second scene from clearing an active recording.
enum JournalClips {
    static let directory = FileManager.default.temporaryDirectory
        .appendingPathComponent("Damai-Journal-Capture", isDirectory: true)

    static let firstLaunch: Void = {
        try? clearOrphans(in: directory)
    }()

    static func clearOrphans(in folder: URL) throws {
        let fm = FileManager.default
        guard fm.fileExists(atPath: folder.path) else { return }
        let keys: Set<URLResourceKey> = [.isDirectoryKey, .isSymbolicLinkKey, .isRegularFileKey]
        let info = try folder.resourceValues(forKeys: keys)
        guard info.isDirectory == true, info.isSymbolicLink != true else { return }
        for url in try fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: Array(keys)) {
            guard url.pathExtension == "m4a", UUID(uuidString: url.deletingPathExtension().lastPathComponent) != nil,
                  let item = try? url.resourceValues(forKeys: keys),
                  item.isRegularFile == true, item.isSymbolicLink != true else { continue }
            try? fm.removeItem(at: url)
        }
    }
}

#if os(iOS)
@MainActor
final class JournalCapture: NSObject, WKScriptMessageHandlerWithReply {
    private weak var browser: Browser?
    private var active: JournalSession?

    init(_ browser: Browser) {
        self.browser = browser
        super.init()
        Task.detached(priority: .utility) { JournalClips.firstLaunch }
        browser.web.configuration.userContentController.addScriptMessageHandler(
            self, contentWorld: .page, name: "damaiCapture"
        )
    }

    func reset() {
        active?.cancel()
        active = nil
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping @MainActor (Any?, String?) -> Void) {
        guard let browser, browser.accepts(message), let body = message.body as? [String: Any],
              let token = body["session"] as? String, let id = UUID(uuidString: token),
              let op = body["op"] as? String else {
            reply(nil, "This page cannot capture journal attachments.")
            return
        }
        if op == "cancel" {
            if active?.id == id { reset() }
            reply(true, nil)
            return
        }
        if ["photos", "camera", "record", "location"].contains(op) {
            guard active == nil, let host = browser.activeHost, host.presentedViewController == nil,
                  browser.web.window?.windowScene?.activationState == .foregroundActive else {
                reply(nil, "Return to Damai and finish the current attachment first.")
                return
            }
            let session = JournalSession(id, host: host)
            active = session
            if op != "record" { browser.web.endEditing(true) }
            session.start(op, reply)
            return
        }
        guard let active, active.id == id else {
            reply(nil, "This capture has ended.")
            return
        }
        active.receive(op, body, reply)
    }
}

/// A distinct delegate per request keeps callbacks from a dismissed picker,
/// delayed permission prompt or retired document out of the next session.
/// Photos can deliver a large iCloud resource in pieces. Keep the same bound
/// as the file picker, including while the original is still arriving.
private final class JournalPhotoBytes: @unchecked Sendable {
    private let lock = NSLock()
    private var buffer: Data? = Data()

    func receive(_ chunk: Data) {
        lock.withLock {
            guard let count = buffer?.count else { return }
            if chunk.count > JournalAttachment.photoLimit - count { buffer = nil }
            else { buffer?.append(chunk) }
        }
    }

    func finish(name: String, modified: Date?, taken: Date?, error: Error?) throws -> JournalAttachment {
        guard let data = lock.withLock({ let bytes = buffer; buffer = nil; return bytes }) else {
            throw JournalCaptureError("Choose a photo no larger than 32 MiB.")
        }
        guard error == nil else {
            throw JournalCaptureError("Download this photo to your device and try again.")
        }
        return try JournalAttachment.photo(data, name: name, modified: modified, taken: taken)
    }
}

@MainActor
final class JournalSession: NSObject, PHPickerViewControllerDelegate, UIImagePickerControllerDelegate,
                                    UINavigationControllerDelegate, UIAdaptivePresentationControllerDelegate {
    typealias Reply = @MainActor (Any?, String?) -> Void
    let id: UUID
    private weak var host: UIViewController?
    private var sheet: UIViewController?
    private var pending: Reply?
    private var providers: [NSItemProvider] = []
    private var assets: [PHAsset] = []
    private var fetch: PHAssetResourceDataRequestID?
    func choose(_ selection: [PHAsset]) { assets = selection }
    var photoCapacity = 12
    var initialPin: CLLocationCoordinate2D?
    private(set) var placeName: String?
    private var loading: Progress?
    private var attachment: JournalAttachment?
    // A native caller can transfer ownership of the prepared bytes without
    // the chunked WebKit transport used by older clients.
    func takeAttachment() -> JournalAttachment? {
        defer { attachment = nil }
        return attachment
    }
    var onLevels: (@MainActor @Sendable ([Double]) -> Void)?
    var onWords: (@MainActor @Sendable (String) -> Void)?
    private(set) var audioSummary: JournalAudioSummary?
    private var voice: JournalVoice?
    // AVAudioSession belongs to the process, even across document resets.
    private(set) static var releasingAudio: Task<Void, Never>?
    private var cancelled = false

    init(_ id: UUID, host: UIViewController) {
        self.id = id
        self.host = host
    }

    private func answer(_ value: Any?, _ error: String? = nil) {
        let reply = pending
        pending = nil
        reply?(value, error)
    }

    func cancel() {
        cancelled = true
        loading?.cancel()
        loading = nil
        if let fetch { PHAssetResourceManager.default().cancelDataRequest(fetch) }
        fetch = nil
        assets.removeAll()
        providers.removeAll()
        attachment = nil
        if let voice { Self.releasingAudio = Task { await voice.cancel() } }
        voice = nil
        if let map = (sheet as? UINavigationController)?.topViewController as? JournalMap { map.stop() }
        sheet?.dismiss(animated: false)
        sheet = nil
        answer(nil, "Capture cancelled.")
    }

    private func present(_ picker: UIViewController) {
        guard !cancelled, let host, host.presentedViewController == nil,
              host.viewIfLoaded?.window?.windowScene?.activationState == .foregroundActive else {
            answer(nil, "Return to Damai and try again.")
            return
        }
        sheet = picker
        host.present(picker, animated: !UIAccessibility.isReduceMotionEnabled)
        picker.presentationController?.delegate = self
    }

    private func dismiss() {
        sheet?.dismiss(animated: !UIAccessibility.isReduceMotionEnabled)
        sheet = nil
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        guard presentationController.presentedViewController === sheet else { return }
        if let map = (sheet as? UINavigationController)?.topViewController as? JournalMap {
            map.stop()
            answer(NSNull())
        } else {
            answer(0)
        }
        sheet = nil
    }

    func start(_ op: String, _ reply: @escaping Reply) {
        pending = reply
        switch op {
        case "photos":
            var options = PHPickerConfiguration()
            options.filter = .images
            options.selection = .ordered
            options.selectionLimit = max(1, min(12, photoCapacity))
            options.preferredAssetRepresentationMode = .current
            let picker = PHPickerViewController(configuration: options)
            picker.delegate = self
            present(picker)
        case "camera":
            guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
                answer(nil, "This device has no available camera.")
                return
            }
            Task { await askPermission(camera: true) }
        case "record":
            Task { await askPermission(camera: false) }
        case "location":
            let map = JournalMap()
            map.initial = initialPin
            map.complete = { [weak self, weak map] result in
                self?.placeName = map?.chosenName
                self?.dismiss()
                self?.answer(result)
            }
            present(UINavigationController(rootViewController: map))
        default: answer(nil, "Unknown capture operation.")
        }
    }

    private func askPermission(camera: Bool) async {
        guard !cancelled else { return }
        let granted = camera ? await AVCaptureDevice.requestAccess(for: .video)
                             : await AVAudioApplication.requestRecordPermission()
        guard granted else {
            let permission = camera ? "Camera" : "Microphone"
            answer(nil, "Allow \(permission) access for Damai in Settings to continue.")
            return
        }
        if !camera { await Self.releasingAudio?.value }
        // On first grant the system prompt can still be leaving the screen.
        for _ in 0..<20 {
            if cancelled || host?.viewIfLoaded?.window?.windowScene?.activationState != .foregroundInactive { break }
            try? await Task.sleep(nanoseconds: 100_000_000)
        }
        guard !cancelled, host?.viewIfLoaded?.window?.windowScene?.activationState == .foregroundActive else {
            answer(nil, "Return to Damai and try again.")
            return
        }
        if camera {
            let picker = UIImagePickerController()
            picker.sourceType = .camera
            picker.mediaTypes = [UTType.image.identifier]
            picker.cameraCaptureMode = .photo
            picker.delegate = self
            picker.modalPresentationStyle = .fullScreen
            present(picker)
        } else {
            let voice = JournalVoice()
            self.voice = voice
            do {
                try await voice.start(levels: onLevels, words: onWords)
                answer(true)
            } catch {
                answer(nil, "Recording could not start. Check your microphone and try again.")
            }
        }
    }

    func receive(_ op: String, _ body: [String: Any], _ reply: @escaping Reply) {
        guard pending == nil else { reply(nil, "A capture is in progress."); return }
        if op == "level", let voice {
            // A meter request may race Stop. It never holds up the stop action.
            Task {
                let value: Any? = await voice.level()
                reply(value ?? NSNull(), nil)
            }
            return
        }
        pending = reply
        switch op {
        case "next":
            nextPhoto()
        case "read":
            guard let attachment, let offset = body["offset"] as? Int, let preview = body["preview"] as? Bool else {
                answer(nil, "The attachment is no longer available.")
                return
            }
            Task {
                do {
                    let chunk = try await Task.detached(priority: .userInitiated) {
                        try attachment.chunk(at: offset, preview: preview)
                    }.value
                    answer(chunk)
                } catch { answer(nil, error.localizedDescription) }
            }
        case "stop":
            guard let voice else { answer(nil, "There is no active recording."); return }
            Task {
                defer { self.voice = nil }
                do {
                    let (clip, summary) = try await voice.finish()
                    guard !cancelled else { return }
                    audioSummary = summary
                    attachment = clip
                    answer(clip.data.count)
                } catch { answer(nil, error.localizedDescription) }
            }
        default: answer(nil, "Unknown capture operation.")
        }
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        guard picker === sheet else { return }
        dismiss()
        guard results.count <= photoCapacity else { answer(nil, "Choose up to 12 photos in total."); return }
        providers = results.map(\.itemProvider)
        answer(providers.count)
    }

    private func readPhoto(_ asset: PHAsset) {
        attachment = nil
        let versions = PHAssetResource.assetResources(for: asset)
        // An edited asset has a rendered full-size version. Never save a paired
        // video, a low-resolution grid tile or the unedited version in its place.
        guard let photo = versions.first(where: { $0.type == .fullSizePhoto })
            ?? (asset.hasAdjustments ? nil : versions.first(where: { $0.type == .photo })) else {
            answer(nil, asset.hasAdjustments ? "Choose the edited photo using Browse." : "This photo is unavailable.")
            return
        }
        let buffer = JournalPhotoBytes()
        let name = photo.originalFilename, modified = asset.modificationDate, taken = asset.creationDate
        let options = PHAssetResourceRequestOptions()
        options.isNetworkAccessAllowed = true
        fetch = PHAssetResourceManager.default().requestData(for: photo, options: options,
            dataReceivedHandler: { buffer.receive($0) }) { [weak self] error in
            // ImageIO and thumbnail generation stay off the scrolling thread.
            Task.detached(priority: .userInitiated) { [weak self] in
                let result = Result { try buffer.finish(name: name, modified: modified, taken: taken, error: error) }
                await self?.finishPhoto(result)
            }
        }
    }

    private func finishPhoto(_ result: Result<JournalAttachment, Error>) {
        guard !cancelled else { return }
        fetch = nil
        switch result {
        case .success(let photo):
            attachment = photo
            answer(photo.metadata)
        case .failure(let error):
            answer(nil, error.localizedDescription)
        }
    }

    private func nextPhoto() {
        if !assets.isEmpty {
            readPhoto(assets.removeFirst())
            return
        }
        if providers.isEmpty {
            guard let attachment, attachment.type.hasPrefix("image/") else {
                answer(nil, "No photo was selected.")
                return
            }
            answer(attachment.metadata)
            return
        }
        attachment = nil
        let provider = providers[0]
        let name = provider.suggestedName
        guard let type = provider.registeredTypeIdentifiers.first(where: { UTType($0)?.conforms(to: .image) == true })
        else { providers.removeFirst(); answer(nil, "Choose an image from your library."); return }
        // The provider delivers on its own queue and unlinks the temporary
        // file when this callback returns. Keep the exact supplied bytes.
        loading = provider.loadFileRepresentation(forTypeIdentifier: type) { [weak self] url, _ in
            let result = Result {
                guard let url else { throw JournalCaptureError("Download this photo to your device and try again.") }
                return try JournalAttachment.photo(url, suggestedName: name)
            }
            DispatchQueue.main.async {
                guard let self, !self.cancelled else { return }
                self.loading = nil
                self.providers.removeFirst()
                self.finishPhoto(result)
            }
        }
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        guard picker === sheet else { return }
        dismiss()
        answer(0)
    }

    func imagePickerController(_ picker: UIImagePickerController,
                               didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
        guard picker === sheet else { return }
        let url = info[.imageURL] as? URL
        let original = info[.originalImage] as? UIImage
        var fields = info[.mediaMetadata] as? [String: Any] ?? [:]
        if let original, fields[kCGImagePropertyOrientation as String] == nil {
            // UIImage and EXIF assign different integer codes to rotations.
            let orientation: CGImagePropertyOrientation = switch original.imageOrientation {
            case .up: .up
            case .down: .down
            case .left: .left
            case .right: .right
            case .upMirrored: .upMirrored
            case .downMirrored: .downMirrored
            case .leftMirrored: .leftMirrored
            case .rightMirrored: .rightMirrored
            @unknown default: .up
            }
            fields[kCGImagePropertyOrientation as String] = orientation.rawValue
        }
        let metadata = fields
        Task {
            defer { dismiss() }
            do {
                let photo = try await Task.detached(priority: .userInitiated) {
                    if let url { return try JournalAttachment.photo(url, suggestedName: nil) }
                    // A camera capture normally supplies pixels and EXIF,
                    // with no existing encoded file or saved library asset.
                    guard let image = original?.cgImage else { throw JournalCaptureError("No photo was captured.") }
                    let bytes = try JournalAttachment.jpeg(image, metadata: metadata, quality: 0.94)
                    return try JournalAttachment.photo(bytes, name: "Camera.jpg", modified: Date())
                }.value
                guard !cancelled else { return }
                attachment = photo
                answer(1)
            } catch { answer(nil, error.localizedDescription) }
        }
    }
}

/// AVAudioSession setup, encoding and file reads stay off the UI thread.
/// Interruption freezes a partial clip. Only an explicit Stop exports it.
private actor JournalVoice {
    private var engine: AVAudioEngine?
    private var writer: JournalAudioWriter?
    private var summary: JournalAudioSummary?
    #if DAMAI_EMBED_TINYASR
    private var live: JournalLiveTranscriber?
    #endif
    private var observers: [NSObjectProtocol] = []
    private var restore: (() -> Void)?
    private var frozen = false
    private let url = JournalClips.directory.appendingPathComponent(UUID().uuidString + ".m4a")

    func start(levels: (@MainActor @Sendable ([Double]) -> Void)?,
               words: (@MainActor @Sendable (String) -> Void)?) throws {
        guard !frozen else { throw JournalCaptureError("Recording cancelled.") }
        _ = JournalClips.firstLaunch
        try FileManager.default.createDirectory(at: JournalClips.directory, withIntermediateDirectories: true)
        let audio = AVAudioSession.sharedInstance()
        let prior = (audio.category, audio.mode, audio.categoryOptions)
        let center = NotificationCenter.default
        for name in [UIApplication.willResignActiveNotification, AVAudioSession.interruptionNotification,
                     AVAudioSession.routeChangeNotification, AVAudioSession.mediaServicesWereResetNotification] {
            observers.append(center.addObserver(forName: name, object: nil, queue: nil) { [weak self] event in
                if name == AVAudioSession.interruptionNotification,
                   event.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt != AVAudioSession.InterruptionType.began.rawValue {
                    return
                }
                if name == AVAudioSession.routeChangeNotification,
                   event.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt != AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue {
                    return
                }
                Task { await self?.freeze() }
            })
        }
        do {
            try audio.setCategory(.record, mode: .default)
            restore = {
                try? audio.setActive(false, options: .notifyOthersOnDeactivation)
                try? audio.setCategory(prior.0, mode: prior.1, options: prior.2)
            }
            try audio.setActive(true)
            // Resolve the actual route after activation. A stale format
            // passed to installTap can raise an Objective-C exception.
            let engine = AVAudioEngine()
            let input = engine.inputNode
            let format = input.outputFormat(forBus: 0)
            guard format.channelCount > 0, format.sampleRate > 0,
                  format.sampleRate == input.inputFormat(forBus: 0).sampleRate,
                  format.commonFormat == .pcmFormatFloat32, !format.isInterleaved else {
                throw JournalCaptureError("No available microphone.")
            }
            var recognize: (@Sendable ([Float]) -> Void)?
            #if DAMAI_EMBED_TINYASR
            if let words, let resources = Bundle.main.resourceURL {
                let stream = JournalLiveTranscriber(models: resources.appending(path: "TinyASR"), onText: words)
                live = stream
                recognize = { @Sendable samples in stream.push(samples) }
            }
            #endif
            let writer = try JournalAudioWriter(url: url, sampleRate: format.sampleRate, points: { points in
                if let levels { DispatchQueue.main.async { levels(points) } }
            }, recognize: recognize)
            self.writer = writer
            self.engine = engine
            input.installTap(onBus: 0, bufferSize: 1024, format: nil) { @Sendable buffer, _ in
                writer.push(buffer)
            }
            engine.prepare()
            try engine.start()
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete],
                                                  ofItemAtPath: url.path)
        } catch {
            cancel()
            throw error
        }
    }

    private func freeze() {
        guard !frozen else { return }
        frozen = true
        observers.forEach { NotificationCenter.default.removeObserver($0) }
        observers.removeAll()
        engine?.inputNode.removeTap(onBus: 0)
        engine?.stop()
        engine = nil
        #if DAMAI_EMBED_TINYASR
        live?.cancel()
        live = nil
        #endif
        summary = writer?.close()
        writer = nil
        restore?()
        restore = nil
    }

    func level() -> Double? {
        guard engine?.isRunning == true, let level = writer?.level else { freeze(); return nil }
        return level
    }

    func cancel() {
        freeze()
        try? FileManager.default.removeItem(at: url)
    }

    func finish() throws -> (JournalAttachment, JournalAudioSummary) {
        freeze()
        defer { try? FileManager.default.removeItem(at: url) }
        guard let summary, let file = try? AVAudioFile(forReading: url), file.length > 0 else {
            throw JournalCaptureError("No audio was recorded. Try recording again.")
        }
        let bytes = try JournalAttachment.read(url, limit: JournalAttachment.voiceLimit)
        return (JournalAttachment(data: bytes, preview: nil, name: "Voice.m4a", type: "audio/mp4",
                                 modified: Date(), takenAt: nil, dimensions: nil), summary)
    }
}

/// One lookup for the confirmed pin. Never reverse-geocode camera frames,
/// timeline cells or a moving map. A selected map feature already has a name.
@MainActor
enum JournalPlace {
    static func suggest(_ pin: CLLocationCoordinate2D) async -> String? {
        let location = CLLocation(latitude: pin.latitude, longitude: pin.longitude)
        if #available(iOS 26, *) {
            guard let request = MKReverseGeocodingRequest(location: location),
                  let match = try? await request.mapItems.first else { return nil }
            return JournalPlaceLabel.suggestion(match.name, match.address?.shortAddress, match.address?.fullAddress,
                                                 match.addressRepresentations?.cityName, match.addressRepresentations?.regionName)
        }
        guard let match = try? await CLGeocoder().reverseGeocodeLocation(location).first else { return nil }
        return JournalPlaceLabel.suggestion(match.areasOfInterest?.first, match.name, match.thoroughfare, match.locality)
    }
}

/// Manual placement requires no location access. Only the explicit button
/// creates a manager and requests a single fix, never a background feed.
@MainActor
private final class JournalMap: UIViewController, MKMapViewDelegate, @MainActor CLLocationManagerDelegate {
    var initial: CLLocationCoordinate2D?
    var complete: ((Any) -> Void)?
    private let map = MKMapView()
    private var feature: (center: CLLocation, name: String)?
    private(set) var chosenName: String?
    private let caption = UILabel()
    private let current = UIButton(type: .system)
    private var location: CLLocationManager?
    private var fix: CLLocation?
    private var waiting = false
    private var timeout: Task<Void, Never>?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        title = "Choose a place"
        navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { [weak self] _ in
            self?.finish(NSNull())
        })
        navigationItem.rightBarButtonItem = UIBarButtonItem(title: "Use Pin", style: .done, target: self,
                                                           action: #selector(confirm))
        navigationItem.rightBarButtonItem?.accessibilityHint = "Saved pins show an Apple Maps preview."
        map.delegate = self
        map.showsUserLocation = false
        map.selectableMapFeatures = [.pointsOfInterest]
        if let initial {
            map.setRegion(MKCoordinateRegion(center: initial, latitudinalMeters: 650, longitudinalMeters: 650), animated: false)
        }
        map.isPitchEnabled = false
        map.accessibilityHint = "Move the map to place the pin."
        map.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(place(_:))))
        let pin = UIImageView(image: UIImage(systemName: "mappin",
            withConfiguration: UIImage.SymbolConfiguration(pointSize: 34, weight: .semibold)))
        pin.tintColor = .systemRed
        pin.isAccessibilityElement = false
        caption.text = "Tap a place or move the map. Saved pins show an Apple Maps preview."
        caption.numberOfLines = 0
        caption.textAlignment = .center
        caption.textColor = .secondaryLabel
        caption.font = .preferredFont(forTextStyle: .subheadline)
        caption.adjustsFontForContentSizeCategory = true
        var style = UIButton.Configuration.tinted()
        style.title = "Use Current Location"
        style.image = UIImage(systemName: "location.fill")
        style.imagePadding = 8
        style.cornerStyle = .capsule
        style.buttonSize = .large
        current.configuration = style
        current.addTarget(self, action: #selector(locate), for: .touchUpInside)
        for item in [map, pin, caption, current] {
            item.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(item)
        }
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            map.topAnchor.constraint(equalTo: safe.topAnchor),
            map.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            map.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            map.bottomAnchor.constraint(equalTo: caption.topAnchor, constant: -16),
            pin.centerXAnchor.constraint(equalTo: map.centerXAnchor),
            pin.bottomAnchor.constraint(equalTo: map.centerYAnchor),
            caption.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 20),
            caption.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -20),
            caption.bottomAnchor.constraint(equalTo: current.topAnchor, constant: -14),
            current.centerXAnchor.constraint(equalTo: safe.centerXAnchor),
            current.widthAnchor.constraint(lessThanOrEqualTo: safe.widthAnchor, constant: -32),
            current.bottomAnchor.constraint(equalTo: safe.bottomAnchor, constant: -16),
        ])
        NotificationCenter.default.addObserver(self, selector: #selector(background(_:)),
                                               name: UIApplication.didEnterBackgroundNotification, object: nil)
    }

    private func finish(_ result: Any) {
        stop()
        complete?(result)
        complete = nil
    }

    @objc private func background(_ event: Notification) { stop() }

    func mapView(_ mapView: MKMapView, didSelect annotation: any MKAnnotation) {
        guard let spot = annotation as? MKMapFeatureAnnotation,
              let name = JournalPlaceLabel.first(spot.title) else { return }
        stop()
        fix = nil
        let pin = spot.coordinate
        feature = (CLLocation(latitude: pin.latitude, longitude: pin.longitude), name)
        mapView.deselectAnnotation(spot, animated: false)
        mapView.setCenter(pin, animated: false)
        caption.text = name
    }

    @objc private func place(_ tap: UITapGestureRecognizer) {
        stop()
        fix = nil
        let coordinate = map.convert(tap.location(in: map), toCoordinateFrom: map)
        if CLLocationCoordinate2DIsValid(coordinate) {
            map.setCenter(coordinate, animated: !UIAccessibility.isReduceMotionEnabled)
        }
    }

    func mapView(_ mapView: MKMapView, regionWillChangeAnimated animated: Bool) {
        // Moving the pin takes precedence over any pending location fix.
        if location != nil { stop() }
    }

    func mapView(_ mapView: MKMapView, regionDidChangeAnimated animated: Bool) {
        guard let feature else { return }
        let center = mapView.centerCoordinate
        let point = CLLocation(latitude: center.latitude, longitude: center.longitude)
        if feature.center.distance(from: point) >= 2 {
            self.feature = nil
            caption.text = "Use Pin adds an Apple Maps preview."
        }
    }

    @objc private func confirm() {
        let center = map.centerCoordinate
        guard CLLocationCoordinate2DIsValid(center) else { return }
        var result = ["latitude": center.latitude, "longitude": center.longitude]
        let point = CLLocation(latitude: center.latitude, longitude: center.longitude)
        if let feature, feature.center.distance(from: point) < 2 { chosenName = feature.name }
        if let fix, fix.distance(from: point) < 1 {
            result["accuracy"] = fix.horizontalAccuracy
        }
        JournalGallery.prepareMap(at: center, traits: map.traitCollection)
        finish(result)
    }

    @objc private func locate() {
        guard location == nil else { return }
        current.isEnabled = false
        navigationItem.rightBarButtonItem?.isEnabled = false
        caption.text = "Finding your location…"
        let manager = CLLocationManager()
        location = manager
        manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
        manager.delegate = self
        if manager.authorizationStatus == .notDetermined {
            manager.requestWhenInUseAuthorization()
        } else {
            locationManagerDidChangeAuthorization(manager)
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard manager === location else { return }
        switch manager.authorizationStatus {
        case .notDetermined: break
        case .authorizedWhenInUse, .authorizedAlways:
            guard !waiting else { return }
            waiting = true
            manager.requestLocation()
            timeout = Task { [weak self] in
                try? await Task.sleep(nanoseconds: 20_000_000_000)
                if !Task.isCancelled { self?.unavailable() }
            }
        default:
            stop()
            caption.text = "Move the pin manually or allow location access for Damai in Settings."
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard manager === location else { return }
        guard let point = locations.last, CLLocationCoordinate2DIsValid(point.coordinate),
              point.horizontalAccuracy >= 0, abs(point.timestamp.timeIntervalSinceNow) < 60 else {
            unavailable()
            return
        }
        stop()
        fix = point
        let width = max(500, point.horizontalAccuracy * 3)
        map.setRegion(MKCoordinateRegion(center: point.coordinate, latitudinalMeters: width,
                                         longitudinalMeters: width), animated: false)
        caption.text = "Use Pin adds an Apple Maps preview."
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        if manager === location { unavailable() }
    }

    private func unavailable() {
        stop()
        caption.text = "Couldn’t get your location. Move the pin manually or try again."
    }

    func stop() {
        timeout?.cancel()
        timeout = nil
        location?.delegate = nil
        location?.stopUpdatingLocation()
        location = nil
        waiting = false
        current.isEnabled = true
        navigationItem.rightBarButtonItem?.isEnabled = true
        caption.text = "Move the pin to preview a place in Apple Maps."
    }
}
#endif

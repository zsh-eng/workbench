import SwiftUI
import ImageIO

struct Pop: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduced
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed && !reduced ? 0.94 : 1)
            .opacity(configuration.isPressed ? 0.78 : 1)
            .animation(reduced ? nil : .bouncy(duration: 0.28), value: configuration.isPressed)
    }
}

@main struct FrameLinkApp: App {
    @StateObject private var roll = Roll()
    @Environment(\.scenePhase) private var scene
    var body: some Scene {
        WindowGroup {
            ContactSheet(roll: roll)
                .onChange(of: scene) { _, phase in
                    if phase == .background { roll.disconnect(force: true) }
                }
        }
    }
}

struct Inspection: Identifiable {
    let id: UInt32
    // Removing a pick while paging must not move the page beneath your finger.
    let subset: [UInt32]?
}

private struct ContactSheet: View {
    @ObservedObject var roll: Roll
    @AppStorage("gridColumns") private var columns = 3
    @State private var picks = false
    @State private var selecting = false
    @State private var inspecting: Inspection?
    @State private var destination: UInt32?
    @Namespace private var transition
    @State private var showInfo = false
    @State private var confirmStop = false
    @State private var anchor: UInt32?
    @State private var returnTo: UInt32?
    @Environment(\.accessibilityReduceMotion) private var reduced
    private var spring: Animation? { reduced ? nil : .snappy(duration: 0.32, extraBounce: 0.12) }
    private var shown: [UInt32] {
        picks ? roll.selected.handles : roll.handles
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            if roll.handles.isEmpty {
                empty
            } else {
                gallery.id(roll.generation)
            }
        }
        .background(.white)
        .overlay(alignment: .bottom) {
            if let progress = roll.transfer {
                transfer(progress)
            } else if !roll.selected.isEmpty {
                dock.transition(.scale(scale: reduced ? 1 : 0.85, anchor: .bottom).combined(with: .opacity))
            }
        }
        .animation(spring, value: roll.selected.isEmpty)
        .onChange(of: roll.selected.isEmpty) { _, empty in
            if empty && picks { switchView() }
        }
        .onChange(of: roll.connecting) { _, connecting in
            if connecting { inspecting = nil; selecting = false }
        }
        .disabled(roll.preparing)
        .fontDesign(.rounded).buttonStyle(Pop()).foregroundStyle(Palette.ink).tint(Palette.shutter)
        .preferredColorScheme(.light)
        .onChange(of: roll.cacheReady, initial: true) { _, ready in
            guard ready, !roll.busy else { return }
            #if targetEnvironment(simulator)
            if ProcessInfo.processInfo.arguments.contains("--review-setup") { showInfo = true }
            #else
            if roll.handles.isEmpty && !CameraLink.hasSavedCamera { showInfo = true }
            #endif
        }
        #if targetEnvironment(simulator)
        .onChange(of: roll.loaded, initial: true) { _, count in
            guard count >= 2, roll.selected.isEmpty else { return }
            let args = ProcessInfo.processInfo.arguments
            if args.contains("--review-picks") || args.contains("--review-frame") || args.contains("--review-grid") {
                for item in roll.handles.prefix(2).compactMap(roll.frame) { roll.toggle(item) }
                picks = args.contains("--review-picks")
                if args.contains("--review-frame"), let first = roll.handles.first.flatMap(roll.frame) { open(first) }
            }
        }
        #endif
        .fullScreenCover(item: $inspecting) { request in
            Lightbox(roll: roll, request: request, destination: $destination)
                .navigationTransition(.zoom(sourceID: destination ?? request.id, in: transition))
        }
        .sheet(item: $roll.exports) { ShareSheet(urls: $0.urls) }
        .sheet(isPresented: $showInfo, onDismiss: roll.clearSetupError) {
            CameraSetup(roll: roll)
                .presentationDetents([.height(530), .large])
                .presentationCornerRadius(40)
                .presentationDragIndicator(.hidden)
                .interactiveDismissDisabled(roll.connecting)
        }
        .confirmationDialog("Stop importing? Completed files will stay in Files.", isPresented: $confirmStop, titleVisibility: .visible) {
            Button("Stop and disconnect", role: .destructive) { roll.disconnect() }
        }
        .alert("Frame Link", isPresented: Binding(get: { roll.message != nil }, set: { if !$0 { roll.message = nil } })) {
            Button("OK") { roll.message = nil }
        } message: { Text(roll.message ?? "") }
    }

    private var status: String {
        if roll.live && roll.transfer == nil && roll.state != "Closing" {
            return "\(roll.loaded) of \(roll.handles.count) previews"
        }
        if roll.busy { return roll.state }
        return roll.handles.isEmpty ? "Offline" : "Cached previews"
    }

    private var header: some View {
        VStack(spacing: 16) {
            HStack(spacing: 12) {
                Button { showInfo = true } label: {
                    Image("Camera").resizable().scaledToFit().frame(width: 57, height: 48)
                        .shadow(color: Palette.ink.opacity(0.20), radius: 4, y: 4)
                }.accessibilityLabel("Explore camera controls").disabled(roll.busy)
                VStack(alignment: .leading, spacing: 3) {
                    Text("X-T30 III").font(.headline.weight(.heavy))
                    HStack(spacing: 5) {
                        if roll.live { Circle().fill(.green).frame(width: 7, height: 7) }
                        Text(status).font(.footnote.weight(.semibold)).foregroundStyle(Palette.ink.opacity(0.62))
                            .contentTransition(.numericText())
                    }
                }
                Spacer(minLength: 0)
                Button {
                    if roll.isReplay { showInfo = true }
                    else if roll.transfer != nil { confirmStop = true }
                    else if roll.busy { roll.disconnect() }
                    else {
                        showInfo = true
                        if CameraLink.hasSavedCamera { roll.connect() }
                    }
                } label: {
                    HStack(spacing: 5) {
                        Image(systemName: roll.isReplay ? "info.circle.fill" : roll.busy ? "xmark" : "wifi")
                        Text(roll.isReplay ? "Simulator" : roll.live ? "Disconnect" : roll.connecting ? "Cancel" : "Connect")
                    }
                    .font(.subheadline.bold()).foregroundStyle(roll.busy || roll.isReplay ? Palette.ink : .white)
                    .padding(.horizontal, 15).frame(minHeight: 40)
                    .background(roll.busy || roll.isReplay ? Color.white : Palette.ink, in: Capsule())
                    .shadow(color: Palette.ink.opacity(0.09), radius: 8, y: 4).frame(minHeight: 44)
                }
            }
            if roll.connecting {
                ProgressView().progressViewStyle(.linear)
            } else if roll.live {
                track(Double(roll.loaded) / Double(max(1, roll.handles.count)))
            }
            if !roll.handles.isEmpty {
                HStack(spacing: 8) {
                    Text(picks ? "Picks" : "Camera roll").font(.title.weight(.heavy)).tracking(-0.8)
                        .lineLimit(1).minimumScaleFactor(0.7)
                    Text(picks ? roll.selected.count : roll.handles.count, format: .number)
                        .font(.subheadline.bold()).foregroundStyle(Palette.ink).contentTransition(.numericText())
                        .padding(.horizontal, 9).frame(minHeight: 26).background(Palette.paper, in: Capsule())
                    Spacer(minLength: 0)
                    Button {
                        withAnimation(spring) { columns = columns == 3 ? 2 : 3 }
                    } label: {
                        Image(systemName: columns == 3 ? "square.grid.2x2.fill" : "square.grid.3x3.fill")
                            .font(.headline).frame(width: 40, height: 44)
                    }.accessibilityLabel("Show \(columns == 3 ? 2 : 3) columns")
                    if roll.transfer == nil && !roll.connecting {
                        Button {
                            withAnimation(spring) {
                                if selecting { selecting = false }
                                else if roll.selected.isEmpty { selecting = true }
                                else { roll.clearSelection() }
                            }
                        } label: {
                            Text(selecting ? "Done" : roll.selected.isEmpty ? "Select" : "Clear")
                                .font(.subheadline.bold()).foregroundStyle(Palette.ink)
                                .padding(.horizontal, 15).frame(minHeight: 36).background(Palette.paper, in: Capsule())
                                .frame(minHeight: 44)
                        }
                    }
                }
            }
        }.padding(.horizontal, 20).padding(.top, 10).padding(.bottom, 12)
    }

    private var empty: some View {
        VStack(spacing: 14) {
            Image(systemName: roll.connecting ? "antenna.radiowaves.left.and.right" : "photo.stack.fill")
                .font(.system(size: 54)).foregroundStyle(Palette.ink).padding(.bottom, 8)
            Text(roll.connecting ? "Connecting…" : roll.live ? "No photos on this card" : "Your camera roll")
                .font(.title2.bold())
            Text(roll.busy ? roll.state : roll.isReplay ? "Use the simulator script to load your Mac’s preview cache." :
                    "Turn on your X-T30 III and tap Connect.")
                .font(.body.weight(.medium)).foregroundStyle(.secondary).multilineTextAlignment(.center)
        }.padding(36).frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func open(_ item: GalleryItem) {
        destination = item.handle
        inspecting = Inspection(id: item.handle, subset: picks ? roll.selected.handles : nil)
    }

    private func switchView() {
        if !picks { returnTo = anchor }
        selecting = false
        picks.toggle()
        anchor = picks ? nil : returnTo
    }

    private var gallery: some View {
        let list = shown
        let shape = RoundedRectangle(cornerRadius: columns == 3 ? 18 : 23, style: .continuous)
        return ScrollView {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: columns), spacing: 6) {
                ForEach(list, id: \.self) { handle in
                    ZStack { tile(handle, shape: shape) }
                }
            }.scrollTargetLayout()
                .padding(.horizontal, 12).padding(.bottom, !roll.selected.isEmpty || roll.transfer != nil ? 94 : 14)
        }
        .scrollPosition(id: $anchor, anchor: .top)
        .sensoryFeedback(.selection, trigger: roll.selected.count) { _, _ in roll.transfer == nil && inspecting == nil }
    }

    @ViewBuilder private func tile(_ handle: UInt32, shape: RoundedRectangle) -> some View {
        if let item = roll.frame(handle) {
            let number = roll.selected[item.handle]
            let selectable = roll.eligible(item)
            ZStack(alignment: .topTrailing) {
                Button {
                    if selecting && selectable { roll.toggle(item) }
                    else { open(item) }
                } label: {
                    Preview(item: item, edit: roll.edits[item.handle], decoded: { roll.decodedTile(item) })
                        .clipShape(shape)
                        .scaleEffect(number == nil || reduced ? 1 : 0.93)
                        .background(number == nil ? Color.clear : Palette.paper, in: shape)
                        .overlay { if number != nil { shape.strokeBorder(Palette.shutter, lineWidth: 3) } }
                        .contentShape(shape)
                }
                .matchedTransitionSource(id: handle, in: transition)
                .disabled(!item.hasPreview)
                .accessibilityIdentifier("frame-\(item.handle)")
                .accessibilityLabel("\(selecting && selectable ? "Toggle pick" : "Inspect") \(item.filename)")
                .accessibilityAction(named: "Toggle pick") { roll.toggle(item) }
                if selectable || number != nil {
                    Button { roll.toggle(item) } label: {
                        Badge(number: number).frame(width: 44, height: 44).contentShape(Rectangle())
                    }
                    .disabled(!selectable)
                    .accessibilityIdentifier("pick-\(item.handle)")
                    .accessibilityLabel("\(number == nil ? "Select" : "Deselect") \(item.filename)")
                    .accessibilityValue(number.map { "Pick \($0)" } ?? "")
                }
            }
            .animation(spring, value: number)
            .onAppear { roll.visible(item, true) }.onDisappear { roll.visible(item, false) }
        }
    }

    private var dock: some View {
        HStack(spacing: 6) {
            Button {
                withAnimation(spring) { switchView() }
            } label: {
                HStack(spacing: 9) {
                    if picks {
                        Image(systemName: "photo.stack.fill").font(.title3)
                    } else {
                        ZStack {
                            ForEach(Array(roll.selected.handles.prefix(3).enumerated()), id: \.element) { i, handle in
                                if let item = roll.frame(handle) {
                                    Preview(item: item, edit: roll.edits[item.handle], small: true)
                                        .frame(width: 32, height: 32).clipShape(.rect(cornerRadius: 9))
                                        .overlay(RoundedRectangle(cornerRadius: 9).stroke(.white, lineWidth: 2))
                                        .rotationEffect(.degrees(Double(i - 1) * 12)).offset(x: CGFloat(i - 1) * 4)
                                }
                            }
                        }.frame(width: 40)
                    }
                    Text(picks ? "All photos" : "Picks · \(roll.selected.count)").contentTransition(.numericText())
                }.frame(maxWidth: .infinity, minHeight: 52).contentShape(Capsule())
            }.accessibilityIdentifier("showPicks")
            Button { roll.action() } label: {
                HStack(spacing: 6) {
                    Image(systemName: roll.live ? "arrow.down.to.line" : "square.and.arrow.up")
                    Text(roll.live ? "Import \(roll.selected.count)" : "Share previews")
                }.foregroundStyle(.white).padding(.horizontal, 18).frame(minHeight: 52)
                    .background(Palette.ink, in: Capsule())
            }.accessibilityIdentifier("sharePreviews")
        }
        .font(.headline).lineLimit(1).minimumScaleFactor(0.72)
        .padding(7).background(.ultraThickMaterial, in: Capsule())
        .overlay(Capsule().strokeBorder(.white.opacity(0.9)))
        .shadow(color: Palette.ink.opacity(0.22), radius: 16, y: 6)
        .padding(.horizontal, 16).padding(.bottom, 8)
    }

    private func transfer(_ progress: Double) -> some View {
        VStack(spacing: 9) {
            HStack {
                Text(roll.state).font(.headline)
                Spacer()
                Text(ByteCountFormatter.string(fromByteCount: Int64(roll.bytes), countStyle: .file))
                    .font(.subheadline.weight(.medium)).monospacedDigit()
            }
            track(progress)
        }.padding(20).background(.ultraThickMaterial, in: .rect(cornerRadius: 28))
            .shadow(color: Palette.ink.opacity(0.18), radius: 16, y: 5).padding(.horizontal, 16).padding(.bottom, 8)
    }

    private func track(_ fraction: Double) -> some View {
        GeometryReader { proxy in
            Capsule().fill(Palette.shutter).frame(width: proxy.size.width * fraction)
                .animation(reduced ? nil : .easeOut(duration: 0.32), value: fraction)
        }.frame(height: 5).background(Palette.ink.opacity(0.12), in: Capsule())
            .accessibilityElement().accessibilityLabel("Progress").accessibilityValue(fraction.formatted(.percent))
    }
}

private struct Badge: View {
    let number: Int?
    var body: some View {
        ZStack {
            Circle().fill(number == nil ? Color.black.opacity(0.13) : Palette.shutter)
            Circle().strokeBorder(.white.opacity(number == nil ? 0.85 : 1), lineWidth: 2)
            if let number {
                Text(String(number)).font(.system(size: 14, weight: .heavy, design: .rounded))
                    .foregroundStyle(.white).lineLimit(1).minimumScaleFactor(0.48)
                    .padding(3).contentTransition(.numericText())
            }
        }.frame(width: 25, height: 25).shadow(color: .black.opacity(0.28), radius: 3, y: 1)
    }
}

// Both shared objects are thread safe. Only immutable images enter the cache.
final class Decoder: @unchecked Sendable {
    static let shared = Decoder()
    let cache = NSCache<NSString, UIImage>()
    let workers = OperationQueue()
    init() {
        workers.maxConcurrentOperationCount = 3
        workers.qualityOfService = .userInitiated
        cache.totalCostLimit = 48 * 1024 * 1024
    }

    @MainActor func photo(_ item: GalleryItem, edit: Crop?, small: Bool = false) async -> UIImage? {
        guard let url = item.url, let raw = await image(url, small: small), !Task.isCancelled else { return nil }
        let original = raw.prepared(orientation: item.orientation, padded: item.letterboxed)
        guard let edit else { return original }
        return await withCheckedContinuation { continuation in
            workers.addOperation { continuation.resume(returning: original.applying(edit)) }
        }
    }

    func image(_ url: URL, small: Bool) async -> UIImage? {
        let size = small ? 192 : 960
        let key = "\(size):\(url.path)"
        if let image = cache.object(forKey: key as NSString) { return image }
        guard !Task.isCancelled else { return nil }
        return await withCheckedContinuation { continuation in
            workers.addOperation { [self] in
                if let image = cache.object(forKey: key as NSString) { return continuation.resume(returning: image) }
                guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
                      let frame = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                        kCGImageSourceCreateThumbnailFromImageAlways: true,
                        kCGImageSourceCreateThumbnailWithTransform: false,
                        kCGImageSourceShouldCacheImmediately: true,
                        kCGImageSourceThumbnailMaxPixelSize: size
                      ] as CFDictionary) else { return continuation.resume(returning: nil) }
                let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
                let image = UIImage(cgImage: frame, scale: 1, orientation: orientation(properties?[kCGImagePropertyOrientation] as? Int))
                cache.setObject(image, forKey: key as NSString, cost: frame.bytesPerRow * frame.height)
                continuation.resume(returning: image)
            }
        }
    }
}

private func orientation(_ value: Int?) -> UIImage.Orientation {
    switch value {
    case 3: return .down
    case 6: return .right
    case 8: return .left
    default: return .up
    }
}

struct RenderKey: Equatable {
    let url: URL?
    let edit: Crop?
}

struct Preview: View {
    let item: GalleryItem
    let edit: Crop?
    var small = false
    var decoded: (() -> Void)? = nil
    @State private var image: UIImage?
    @State private var missing = false
    @Environment(\.accessibilityReduceMotion) private var reduced

    var body: some View {
        Rectangle().fill(Palette.ink.opacity(0.055))
            .aspectRatio(1, contentMode: .fit)
            .overlay {
                if let image {
                    Image(uiImage: image).resizable().scaledToFill()
                        .transition(.opacity)
                } else {
                    Image(systemName: missing || item.previewError != nil ? "exclamationmark.triangle" : "photo")
                        .font(.callout).foregroundStyle(.secondary)
                        .accessibilityLabel(missing || item.previewError != nil ? "Unavailable" : "Loading preview")
                }
            }.clipped()
            .overlay(alignment: .bottomLeading) {
                if edit != nil && !small {
                    Image(systemName: "crop").font(.caption.bold()).foregroundStyle(.white)
                        .padding(6).background(.black.opacity(0.45), in: Circle()).padding(7)
                }
            }
            .task(id: RenderKey(url: item.url, edit: edit)) {
                guard item.hasPreview else { return }
                let result = await Decoder.shared.photo(item, edit: edit, small: small)
                guard !Task.isCancelled else { return }
                withAnimation(reduced ? nil : .easeOut(duration: 0.22)) {
                    image = result; missing = result == nil
                }
                if result != nil { decoded?() }
            }
    }
}

private struct ShareSheet: UIViewControllerRepresentable {
    let urls: [URL]
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: urls, applicationActivities: nil)
    }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

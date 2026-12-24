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
                    // Only the Settings handoff can survive a background transition.
                    if phase == .background && roll.manualNetwork == nil { roll.disconnect(force: true) }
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
    @StateObject private var nearby = NearbyCamera()
    @Environment(\.scenePhase) private var scene
    @ObservedObject var roll: Roll
    @AppStorage("gridColumns") private var columns = 3
    @State private var picks = false
    @State private var selecting = false
    @State private var inspecting: Inspection?
    @State private var destination: UInt32?
    @Namespace private var transition
    @Namespace private var inactive
    @State private var showInfo = false
    @State private var confirmStop = false

    @Environment(\.accessibilityReduceMotion) private var reduced
    private var spring: Animation? { reduced ? nil : .snappy(duration: 0.32, extraBounce: 0.12) }

    var body: some View {
        VStack(spacing: 0) {
            header
            if roll.handles.isEmpty {
                empty
            } else {
                // Keep the roll mounted under Picks. UIKit preserves its exact
                // scroll offset, including a partially visible first row.
                ZStack {
                    PhoneGrid(roll: roll, columns: columns, picks: false, active: !picks,
                              selecting: selecting, transition: picks ? inactive : transition, open: open)
                        .opacity(picks ? 0 : 1)
                        .allowsHitTesting(!picks)
                        .accessibilityHidden(picks)
                    if picks {
                        PhoneGrid(roll: roll, columns: columns, picks: true, active: true,
                                  selecting: selecting, transition: transition, open: open)
                    }
                }
                    .id(roll.generation)
                    .sensoryFeedback(.selection, trigger: roll.selected.count) { _, _ in
                        roll.transfer == nil && inspecting == nil
                    }
            }
            if let progress = roll.transfer {
                transfer(progress)
            } else if !roll.selected.isEmpty {
                dock.padding(.top, 5)
                    .transition(.scale(scale: reduced ? 1 : 0.85, anchor: .bottom).combined(with: .opacity))
            }
        }
        .background(.white)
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
            if ProcessInfo.processInfo.arguments.contains("--review-setup") ||
               ProcessInfo.processInfo.arguments.contains("--review-wifi") { showInfo = true }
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
        .task(id: scene == .active && !roll.busy && !roll.isReplay) {
            if scene == .active && !roll.busy && !roll.isReplay {
                await nearby.check(CameraLink.pairedID)
            }
        }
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
        if nearby.detected { return "Nearby over Bluetooth" }
        return roll.handles.isEmpty ? "Offline" : "Cached previews"
    }

    private var header: some View {
        VStack(spacing: 4) {
            HStack(spacing: 10) {
                Button { showInfo = true } label: {
                    Image("Camera").resizable().scaledToFit().frame(width: 48, height: 42)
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
                    Text(picks ? "Picks" : "Camera roll").font(.title3.weight(.heavy)).tracking(-0.5)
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
        }.padding(.horizontal, 16).padding(.vertical, 4)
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
        selecting = false
        picks.toggle()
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
                        }.frame(width: 40).allowsHitTesting(false)
                    }
                    Text(picks ? "All photos" : "Picks · \(roll.selected.count)").contentTransition(.numericText())
                }.frame(maxWidth: .infinity, minHeight: 44).contentShape(Capsule())
            }.accessibilityIdentifier("showPicks")
            Button { roll.action() } label: {
                HStack(spacing: 6) {
                    Image(systemName: roll.live ? "arrow.down.to.line" : "square.and.arrow.up")
                    Text(roll.live ? "Import \(roll.selected.count)" : "Share previews")
                }.foregroundStyle(.white).padding(.horizontal, 18).frame(minHeight: 44)
                    .background(Palette.ink, in: Capsule())
            }.accessibilityIdentifier("sharePreviews")
        }
        .font(.headline).lineLimit(1).minimumScaleFactor(0.72)
        .padding(5).background(.regularMaterial, in: Capsule())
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
        }.padding(14).background(.regularMaterial, in: .rect(cornerRadius: 28))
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

// Keep matched transition sources in SwiftUI. Only a small range of tiles
// participates in layout, even while the full scroll indicator stays accurate.
private struct PhoneGrid: View {
    @ObservedObject var roll: Roll
    let columns: Int
    let picks: Bool
    let active: Bool
    let selecting: Bool
    let transition: Namespace.ID
    let open: (GalleryItem) -> Void
    @State private var position = ScrollPosition()
    @State private var viewport = 0..<0
    @Environment(\.displayScale) private var scale
    @Environment(\.accessibilityReduceMotion) private var reduced
    private var spring: Animation? { reduced ? nil : .snappy(duration: 0.24) }

    var body: some View {
        GeometryReader { proxy in
            let list = picks ? roll.selected.handles : roll.handles
            let layout = GalleryLayout(count: list.count, available: proxy.size.width,
                                       columns: columns == 2 ? 2 : 3, inset: 8, gap: 4, aspect: 1)
            let first = viewport.isEmpty || viewport.lowerBound >= list.count
                ? layout.range(top: 0, viewport: proxy.size.height) : viewport
            let visible = first.clamped(to: list.indices)
            let margin = layout.columns * 3
            let start = max(0, visible.lowerBound - margin)
            let end = min(list.count, visible.upperBound + margin)
            let pixels = RasterKey.gridSize(layout.width, scale: scale)
            let shape = RoundedRectangle(cornerRadius: columns == 3 ? 12 : 16, style: .continuous)
            ScrollView {
                ZStack(alignment: .topLeading) {
                    ForEach(list[start..<end], id: \.self) { handle in
                        if let i = picks ? roll.selected[handle].map({ $0 - 1 }) : roll.position(of: handle) {
                            let frame = layout.frame(i)
                            tile(handle, shape: shape, pixels: pixels, visible: visible.contains(i))
                                .frame(width: frame.width, height: frame.height)
                                .offset(x: frame.minX, y: frame.minY)
                        }
                    }
                }
                .frame(width: proxy.size.width, height: layout.extent, alignment: .topLeading)
                .padding(.bottom, 8)
            }
            .contentShape(Rectangle())
            .clipped()
            .scrollPosition($position)
            .onScrollGeometryChange(for: Range<Int>.self) { geometry in
                layout.range(top: geometry.visibleRect.minY, viewport: geometry.visibleRect.height)
            } action: { _, range in
                viewport = range
            }
            .onChange(of: active ? Set(list[visible]) : nil, initial: true) { _, handles in
                if let handles { roll.viewport(handles, generation: roll.generation) }
            }
            .onChange(of: columns) { _, _ in
                position.scrollTo(y: layout.frame(visible.lowerBound).minY)
            }
        }
    }

    @ViewBuilder private func tile(_ handle: UInt32, shape: RoundedRectangle, pixels: Int, visible: Bool) -> some View {
        if let item = roll.frame(handle) {
            let number = roll.selected[item.handle]
            let selectable = roll.eligible(item)
            ZStack(alignment: .topTrailing) {
                Button {
                    if selecting && selectable { roll.toggle(item) }
                    else { open(item) }
                } label: {
                    Preview(item: item, edit: roll.edits[item.handle], pixels: pixels, visible: visible, decoded: { roll.decodedTile(item) })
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
        }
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

@MainActor final class Decoder {
    static let shared = Decoder()
    private let edits = OperationQueue()
    init() { edits.maxConcurrentOperationCount = 2 }

    func photo(_ item: GalleryItem, edit: Crop?, pixels: Int = 960) async -> UIImage? {
        guard let key = item.raster(pixels),
              let image = await GalleryRaster.shared.load(key), !Task.isCancelled else { return nil }
        let original = UIImage(cgImage: image)
        guard let edit else { return original }
        return await applying(edit, to: original)
    }

    func applying(_ edit: Crop, to original: UIImage) async -> UIImage? {
        return await withCheckedContinuation { continuation in
            edits.addOperation { continuation.resume(returning: original.applying(edit)) }
        }
    }
}

private extension GalleryItem {
    @MainActor func raster(_ pixels: Int) -> RasterKey? {
        url.map { RasterKey(url: $0, pixels: pixels, orientation: orientation, padded: letterboxed) }
    }
}

struct RenderKey: Equatable {
    let url: URL?
    let edit: Crop?
    var pixels = 960
}

struct Preview: View {
    let item: GalleryItem
    let edit: Crop?
    var small = false
    var pixels = 640
    var visible = true
    var decoded: (() -> Void)? = nil
    @State private var image: UIImage?
    @State private var displayed: RenderKey?
    @Environment(\.accessibilityReduceMotion) private var reduced

    var body: some View {
        let key = RenderKey(url: item.url, edit: edit, pixels: small ? 192 : pixels)
        Rectangle().fill(Palette.ink.opacity(0.055))
            .aspectRatio(1, contentMode: .fit)
            .overlay {
                if let image, displayed?.url == key.url {
                    Image(uiImage: image).resizable().scaledToFill().transition(.opacity)
                }
            }.clipped()
            .overlay(alignment: .bottomLeading) {
                if edit != nil && !small {
                    Image(systemName: "crop").font(.caption.bold()).foregroundStyle(.white)
                        .padding(6).background(.black.opacity(0.45), in: Circle()).padding(7)
                }
            }
            .task(id: key) {
                guard let raster = item.raster(key.pixels) else { image = nil; displayed = nil; return }
                if displayed == key && image != nil { return }
                if edit == nil, let hit = GalleryRaster.shared.cached(raster) {
                    image = UIImage(cgImage: hit); displayed = key
                } else {
                    let result = await Decoder.shared.photo(item, edit: edit, pixels: key.pixels)
                    guard !Task.isCancelled else { return }
                    withAnimation(reduced || !visible ? nil : .easeOut(duration: 0.12)) {
                        image = result; displayed = key
                    }
                }
                if visible && image != nil { decoded?() }
            }
            .onChange(of: visible) { _, shown in
                if shown && image != nil && displayed == key { decoded?() }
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

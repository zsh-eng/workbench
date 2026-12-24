import AppKit
import ImageIO
import SwiftUI

private let muted = Palette.ink.opacity(0.60)

private struct Press: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduced
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .contentShape(Rectangle())
            .opacity(configuration.isPressed ? 0.72 : 1)
            .scaleEffect(configuration.isPressed && !reduced ? 0.96 : 1)
            .animation(reduced ? nil : .spring(response: 0.24, dampingFraction: 0.75), value: configuration.isPressed)
    }
}

private struct Pill: View {
    let text: String
    let symbol: String
    var primary = true
    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: symbol)
            Text(text)
        }.font(.system(size: 14, weight: .bold)).padding(.horizontal, 20).frame(height: 42)
            .foregroundStyle(primary ? .white : Palette.ink)
            .background(primary ? Palette.ink : .white.opacity(0.9), in: Capsule())
            .shadow(color: Palette.ink.opacity(primary ? 0.10 : 0.05), radius: 8, y: 4)
    }
}

private struct CameraRail: View {
    @StateObject private var nearby = NearbyCamera()
    @Environment(\.scenePhase) private var scene
    @ObservedObject var roll: GalleryController
    @Environment(\.accessibilityReduceMotion) private var reduced
    @State private var step: CameraGuide?
    @State private var reveal = false
    @State private var confirmStop = false
    private var guide: CameraGuide? {
        if roll.connecting {
            switch roll.stage {
            case .confirm, .register: return .confirm
            case .scan: return .waiting
            default: return nil
            }
        }
        return step
    }
    private var needsPair: Bool { !roll.isDemo && !roll.hasPairing }
    private var title: String {
        if roll.closing { return "Disconnecting…" }
        if let step { return step.title }
        if roll.connecting {
            switch roll.stage {
            case .scan: return "Finding your camera"
            case .register: return "Finishing pairing"
            case .confirm: return "Match the numbers"
            case .network_read, .ap_start: return "Starting Wi-Fi"
            case .ap_ready, .wifi_join: return "Joining Wi-Fi"
            case .link: return "Connecting Bluetooth"
            case .tcp_connect: return "Reaching the camera"
            case .initialize, .session_open, .gallery_setup, .access_wait, .object_list: return "Opening your roll"
            default: return "Connecting…"
            }
        }
        if roll.phase == .error { return roll.cameraPTPState == nil ? "Couldn’t connect" : "Session ended" }
        if roll.isConnected { return roll.downloading ? "Importing…" : "Connected" }
        return "X-T30 III"
    }
    private var hint: String {
        if let step { return step.hint }
        if roll.connecting || roll.phase == .error || roll.closing { return roll.detail }
        if roll.isDemo { return roll.isConnected ? "Simulated camera · No files saved" : "No camera or original files needed." }
        if roll.isConnected && roll.phase == .ready {
            return roll.objectCount == 0 ? "No photos on this card." : "The session closes after 2 minutes without a transfer."
        }
        if roll.isConnected { return "X-T30 III  ·  Camera Wi-Fi" }
        if needsPair { return "Pair once to browse over camera Wi-Fi." }
        if nearby.detected { return "Nearby over Bluetooth · Check camera power before connecting." }
        return "Turn on your camera. Connecting may pause internet access."
    }
    private var label: String {
        if let step { return step == .waiting ? (roll.isDemo ? "Start demo" : "Find my camera") : "Next" }
        if roll.hasLiveProcess { return roll.connecting ? "Cancel" : "Disconnect" }
        if roll.phase == .error { return "Try again" }
        return roll.isDemo ? "Start demo" : needsPair ? "Pair camera" : "Connect"
    }
    private func act() {
        if roll.hasLiveProcess {
            if roll.downloading { confirmStop = true } else { roll.disconnect() }
        } else if let step, step != .waiting {
            self.step = step.next
        } else if step == nil && needsPair && roll.phase != .error {
            step = .display
        } else { start() }
    }
    private func start() {
        step = nil
        roll.connectAndLoad()
    }
    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Image(systemName: "camera.aperture").font(.system(size: 21, weight: .semibold)).foregroundStyle(Palette.shutter)
                Text("Frame Link").font(.system(size: 19, weight: .heavy)).tracking(-0.6)
                Spacer()
                if roll.isDemo {
                    Text("Demo").font(.system(size: 12, weight: .bold)).foregroundStyle(Palette.ink)
                        .padding(.horizontal, 10).padding(.vertical, 5).background(.white.opacity(0.8), in: Capsule())
                }
            }.padding(.horizontal, 25).padding(.top, 48)
            Spacer(minLength: 8)
            ZStack {
                ForEach(0..<3) { n in
                    Circle().stroke(Palette.ink.opacity(0.13 - Double(n)*0.04), lineWidth: 1)
                        .frame(width: 192 + CGFloat(n)*66)
                        .scaleEffect(roll.connecting && !reduced ? 1.12 : 1)
                        .animation(roll.connecting && !reduced ? .easeInOut(duration: 1.1).repeatForever() : nil, value: roll.connecting)
                        .opacity(roll.connecting ? 1 : 0)
                }
                CameraModel(guide: guide, showBack: guide != nil) {
                    if let step { self.step = step.next }
                }.frame(width: 282, height: 214)
                    .help(guide?.control.map { "Press " + $0 } ?? "Drag to rotate or click to flip")
                if guide == nil {
                    Group {
                        if roll.connecting { ProgressView().controlSize(.small).tint(Palette.shutter) }
                        else {
                            Image(systemName: roll.isConnected ? "checkmark" : roll.phase == .error ? "exclamationmark" : "wifi")
                                .font(.system(size: 17, weight: .bold)).foregroundStyle(.white)
                        }
                    }.frame(width: 42, height: 42)
                        .background(roll.connecting ? Color.white : roll.isConnected ? Color.green : roll.phase == .error ? Color.orange : Palette.ink, in: Circle())
                        .overlay(Circle().stroke(.white, lineWidth: 3)).shadow(color: Palette.ink.opacity(0.2), radius: 7, y: 4)
                        .offset(x: 85, y: 57).allowsHitTesting(false)
                }
            }.frame(width: 288, height: 230)
            VStack(spacing: 8) {
                Text(title).font(.system(size: 23, weight: .heavy)).tracking(-0.7)
                Text(hint).font(.system(size: 14, weight: .medium)).foregroundStyle(muted)
                    .lineLimit(4).help(hint).fixedSize(horizontal: false, vertical: true)
            }.padding(.horizontal, 19).multilineTextAlignment(.center).frame(minHeight: 90)
            if let step {
                HStack(spacing: 5) {
                    ForEach(0..<4, id: \.self) { i in
                        Capsule().fill(i <= step.rawValue ? Palette.shutter : Palette.ink.opacity(0.12))
                            .frame(width: i == step.rawValue ? 20 : 6, height: 6)
                    }
                }.padding(.vertical, 6)
            }
            Button(action: act) {
                Pill(text: label, symbol: roll.hasLiveProcess ? "xmark" : step != nil ? "arrow.right" : "wifi",
                     primary: !roll.hasLiveProcess)
            }.disabled(roll.closing).keyboardShortcut("k", modifiers: .command).padding(.top, 12)
            HStack(spacing: 15) {
                if let step {
                    Button("Back") { self.step = CameraGuide(rawValue: step.rawValue - 1) }
                    if step != .waiting { Button("Skip guide") { start() } }
                    else { Button("Exit guide") { self.step = nil } }
                } else if !roll.hasLiveProcess {
                    Button("Pairing guide") { step = .display }
                }
            }.font(.system(size: 13, weight: .semibold)).foregroundStyle(Palette.ink).frame(height: 44)
            Spacer(minLength: 10)
            Button {
                do {
                    try FileManager.default.createDirectory(at: roll.traces, withIntermediateDirectories: true)
                    if !NSWorkspace.shared.open(roll.traces) { reveal = true }
                } catch { reveal = true }
            } label: {
                Label("Connection traces", systemImage: "waveform.path.ecg")
                    .font(.system(size: 13, weight: .semibold)).foregroundStyle(muted).padding(12)
            }.help("Show local connection timings in Finder").padding(.bottom, 12)
        }
        .frame(width: 288)
        .task(id: scene == .active && !roll.hasLiveProcess && roll.hasPairing) {
            if scene == .active && !roll.hasLiveProcess && roll.hasPairing {
                await nearby.check(roll.pairedIdentifier())
            }
        }
        .background(Palette.paper)
        .clipped()
        .animation(reduced ? nil : .easeOut(duration: 0.2), value: step)
        .alert("Couldn’t open the trace folder", isPresented: $reveal) {}
        .confirmationDialog("Stop importing and disconnect?", isPresented: $confirmStop) {
            Button("Stop import", role: .destructive) { roll.disconnect() }
        } message: { Text("Completed originals stay in Downloads.") }
    }
}

// Only mounted lightbox pages report dimensions. The HD image takes
// precedence over its preview once it has actually decoded.
private struct PhotoSizes: PreferenceKey {
    static var defaultValue: [URL: CGSize] = [:]
    static func reduce(value: inout [URL: CGSize], nextValue: () -> [URL: CGSize]) {
        value.merge(nextValue(), uniquingKeysWith: { _, new in new })
    }
}

private struct Photo: View {
    let url: URL?
    var fit = false
    var orientation: Int? = nil
    var turns = 0
    var trimBands = false
    var highResolution = false
    @State private var image: CGImage?
    @Environment(\.accessibilityReduceMotion) private var reduced
    var body: some View {
        let key = url.map { RasterKey(url: $0, pixels: highResolution ? 4096 : fit ? 1280 : 192,
                                      orientation: orientation, padded: trimBands) }
        GeometryReader { g in
            ZStack {
                if let image, let url {
                    let swap = !turns.isMultiple(of: 2)
                    Image(decorative: image, scale: 1).resizable()
                        .aspectRatio(contentMode: fit ? .fit : .fill)
                        .frame(width: swap ? g.size.height : g.size.width, height: swap ? g.size.width : g.size.height)
                        .rotationEffect(.degrees(Double(turns) * 90))
                        .preference(key: PhotoSizes.self, value: fit ? [url: CGSize(width: image.width, height: image.height)] : [:])
                        .transition(fit ? .opacity : .identity)
                }
            }.frame(width: g.size.width, height: g.size.height).clipped()
        }
        .task(id: key) {
            guard let key else { image = nil; return }
            if let hit = GalleryRaster.shared.cached(key) { image = hit; return }
            image = nil
            let result = await GalleryRaster.shared.load(key)
            guard !Task.isCancelled else { return }
            withAnimation(reduced || !fit ? nil : .easeOut(duration: 0.14)) { image = result }
        }
    }
}

private struct ContentView: View {
    @StateObject private var roll = GalleryController()
    @State private var gridRef = GridReference()
    @State private var inspecting: Int?
    @State private var density = 1.0
    @State private var rotations = [String: Int]()
    @Environment(\.accessibilityReduceMotion) private var reduced

    private var subtitle: String {
        if roll.isConnected {
            return "\(roll.loaded) of \(roll.objectCount) previews"
        }
        if roll.items.isEmpty { return "Photos from your camera" }
        return "\(roll.loaded) cached previews" + (roll.lastUpdated.map { "  ·  " + $0.formatted(date: .abbreviated, time: .shortened) } ?? "")
    }

    var body: some View {
        HStack(spacing: 0) {
            CameraRail(roll: roll)
            VStack(spacing: 0) {
                HStack(spacing: 15) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text("Camera roll").font(.system(size: 19, weight: .heavy)).tracking(-0.5)
                        Text(subtitle).font(.system(size: 12, weight: .medium)).foregroundStyle(muted).lineLimit(1).monospacedDigit()
                    }
                    Spacer()
                    if !roll.items.isEmpty {
                        HStack(spacing: 8) {
                            Image(systemName: "square.grid.3x3.fill")
                            Slider(value: $density, in: 0...2, step: 1).frame(width: 86).accessibilityLabel("Thumbnail size")
                            Image(systemName: "square.grid.2x2.fill")
                        }.foregroundStyle(muted)
                    }
                    if roll.isConnected {
                        Button(roll.selected.isEmpty ? "Select loaded" : "Clear") {
                            if roll.selected.isEmpty { roll.selectAll() } else { roll.selected.removeAll() }
                        }.font(.system(size: 13, weight: .bold)).foregroundStyle(Palette.ink)
                            .padding(.horizontal, 15).frame(height: 34).background(Palette.paper, in: Capsule())
                            .disabled(roll.downloading || roll.selectableCount == 0)
                    }
                }.padding(.horizontal, 18).frame(height: 62)
                    .overlay(alignment: .bottom) {
                        if roll.isConnected && !roll.downloading && roll.phase == .loadingGallery {
                            ProgressView(value: roll.previewProgress)
                                .progressViewStyle(.linear).controlSize(.mini)
                                .animation(reduced ? nil : .easeOut(duration: 0.28), value: roll.previewProgress)
                        }
                    }
                if roll.items.isEmpty { empty } else { grid }
                if roll.downloading || !roll.selected.isEmpty || roll.downloadProgress == 1 {
                    footer
                }
            }.background(.white)
        }
        .frame(minWidth: 880, minHeight: 636)
        .disabled(inspecting != nil)
        .accessibilityHidden(inspecting != nil)
        .overlay {
            if let i = inspecting, roll.items.indices.contains(i) {
                Lightbox(roll: roll, index: Binding(get: { inspecting ?? i }, set: { inspecting = $0 }),
                         rotations: $rotations, grid: gridRef, dismiss: { inspecting = nil })
                    .transition(.identity)
            }
        }
        .ignoresSafeArea()
        .preferredColorScheme(.light).fontDesign(.rounded).foregroundStyle(Palette.ink).tint(Palette.shutter).buttonStyle(Press())
        .onChange(of: roll.isConnected) { connected in inspecting = nil; if connected { rotations.removeAll() } }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.willTerminateNotification)) { _ in
            roll.disconnect()
        }
    }

    private var empty: some View {
        VStack(spacing: 13) {
            ZStack {
                ForEach(-1..<2) { i in
                    ZStack {
                        RoundedRectangle(cornerRadius: 20).fill(.white)
                            .shadow(color: Palette.ink.opacity(0.14), radius: 12, y: 6)
                        RoundedRectangle(cornerRadius: 15)
                            .fill(i == 0 ? Palette.landscape : Color(white: i < 0 ? 0.77 : 0.84))
                            .padding(6)
                        if i == 0 {
                            Image(systemName: "mountain.2.fill")
                                .font(.system(size: 45)).foregroundStyle(Palette.paper)
                            Circle().fill(Palette.paper).frame(width: 14).offset(x: 21, y: -24)
                        }
                    }.frame(width: 117, height: 133)
                        .rotationEffect(.degrees(Double(i) * 15)).offset(x: CGFloat(i)*59, y: i == 0 ? -12 : 0)
                        .zIndex(i == 0 ? 1 : 0)
                }
            }.padding(.bottom, 24).accessibilityHidden(true)
            Text(roll.isConnected ? "No photos on this card" : roll.connecting ? "Opening your camera roll…" : "Your photos, right here")
                .font(.system(size: 24, weight: .heavy)).tracking(-0.7)
            if !roll.isConnected {
                Text(roll.connecting ? "Previews will appear as they arrive." : "Connect to browse and pick your favourites.")
                    .foregroundStyle(muted).font(.system(size: 15, weight: .medium))
            }
        }.frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var grid: some View {
        MacGrid(roll: roll, density: density, rotations: rotations, reference: gridRef) { inspecting = $0 }
    }

    private var footer: some View {
        VStack(spacing: 0) {
            if roll.downloading {
                ProgressView(value: roll.downloadProgress)
                    .progressViewStyle(.linear)
                    .animation(reduced ? nil : .easeOut(duration: 0.35), value: roll.downloadProgress)
            } else { Divider() }
            HStack(spacing: 14) {
                if roll.downloading {
                    Text(roll.downloadProgressText).monospacedDigit()
                    Spacer()
                    Text(roll.downloadProgress, format: .percent.precision(.fractionLength(0))).monospacedDigit()
                } else if roll.downloadProgress == 1 && roll.selected.isEmpty {
                    Label(roll.isDemo ? "Demo complete · No originals saved" : "Saved to Downloads", systemImage: "checkmark.circle.fill")
                    Spacer()
                    if !roll.isDemo {
                        Button("Show in Finder") { NSWorkspace.shared.open(URL.downloadsDirectory) }.foregroundStyle(Palette.ink)
                    }
                } else if !roll.selected.isEmpty {
                    Text("\(roll.selected.count) selected").font(.headline)
                    Spacer()
                    Button(action: roll.downloadSelection) {
                        Pill(text: roll.isDemo ? "Simulate import" : "Import to Downloads", symbol: "arrow.down.to.line")
                    }.disabled(!roll.canDownload).keyboardShortcut("i", modifiers: .command)
                }
            }.font(.system(size: 14, weight: .semibold)).foregroundStyle(muted)
                .padding(.horizontal, 16).frame(height: 50)
        }
    }

}

// SwiftUI on macOS 13 doesn't expose wheel deltas or the pinch location.
// Observe only events over this region, leaving buttons and drags to SwiftUI.
private struct TrackpadRegion: NSViewRepresentable {
    let mask: NSEvent.EventTypeMask
    let handle: (NSEvent, CGPoint) -> Void

    final class Region: NSView {
        var monitor: Any?
        var handle: ((NSEvent, CGPoint) -> Void)?
        override var isFlipped: Bool { true }
        override func hitTest(_ point: NSPoint) -> NSView? { nil }
    }

    func makeNSView(context: Context) -> Region {
        let view = Region()
        view.monitor = NSEvent.addLocalMonitorForEvents(matching: mask) { [weak view] event in
            guard let view, let window = view.window, event.window === window,
                  !view.isHiddenOrHasHiddenAncestor else { return event }
            let point = view.convert(event.locationInWindow, from: nil)
            guard LightboxInput.contains(point, bounds: view.bounds, visible: view.visibleRect) else { return event }
            view.handle?(event, point)
            return nil
        }
        return view
    }

    func updateNSView(_ view: Region, context: Context) { view.handle = handle }
    static func dismantleNSView(_ view: Region, coordinator: ()) {
        if let monitor = view.monitor { NSEvent.removeMonitor(monitor) }
        view.handle = nil
    }
}

private struct Lightbox: View {
    @ObservedObject var roll: GalleryController
    @Binding var index: Int
    @Binding var rotations: [String: Int]
    let grid: GridReference
    let dismiss: () -> Void
    @State private var expanded = false
    @State private var closing = false
    @State private var flight: (rect: CGRect, image: CGImage)?
    @State private var motion: Task<Void, Never>?
    @Environment(\.accessibilityReduceMotion) private var reduced
    @AppStorage("autoDetail") private var autoDetail = true
    // Both tracks move in units of one photo, regardless of window width.
    @State private var dragPages: CGFloat = 0
    @State private var stripPages: CGFloat = 0
    @State private var lastDrag: CGFloat = 0
    @State private var scrub = FilmstripScrub()
    @State private var settle: Task<Void, Never>?
    @State private var transform = LightboxTransform()
    @State private var panStart: CGSize?
    @State private var sizes: [URL: CGSize] = [:]
    private var spring: Animation? { reduced ? nil : .interactiveSpring(response: 0.34, dampingFraction: 0.88) }
    private var nearby: Range<Int> { max(0, index - 1)..<min(index + 2, roll.items.count) }

    var body: some View {
        ZStack {
            Color.black.opacity(expanded ? 0.65 : 0).ignoresSafeArea()
                .onTapGesture(perform: close).accessibilityHidden(true)
            if roll.items.indices.contains(index) {
                let item = roll.items[index]
                VStack(spacing: 0) {
                    header(item).opacity(expanded ? 1 : 0)
                    viewer(item).zIndex(1)
                    VStack(spacing: 0) {
                        filmstrip
                        actions(item)
                    }.opacity(expanded ? 1 : 0)
                }
                .background {
                    let panel = RoundedRectangle(cornerRadius: 20, style: .continuous)
                    panel.fill(Color(white: 0.052))
                        .overlay(panel.strokeBorder(.white.opacity(0.12)))
                        .shadow(color: .black.opacity(0.32), radius: 18, y: 8)
                        .scaleEffect(expanded || reduced ? 1 : 0.94)
                        .opacity(expanded ? 1 : 0)
                }
                .padding(.horizontal, 28).padding(.top, 40).padding(.bottom, 20)
                .accessibilityAddTraits(.isModal)
                .task(id: item.id) { roll.focus(item.handle) }
                .task(id: item.thumbnail) {
                    guard item.hasPreview else { return }
                    await roll.loadDetail(item)
                }
                .task(id: "\(item.id)-\(item.hasPreview)-\(autoDetail)-\(roll.downloading)-\(transform.scale > 1)") {
                    guard autoDetail, !roll.downloading, roll.canSelect(item) else { return }
                    let zoomed = transform.scale > 1
                    try? await Task.sleep(nanoseconds: zoomed ? 160_000_000 : 850_000_000)
                    guard !Task.isCancelled, !closing, zoomed || roll.detailPhoto?.id != item.id else { return }
                    roll.requestOriginal(item)
                }
            }
        }
        .foregroundStyle(.white).preferredColorScheme(.dark)
        .coordinateSpace(name: "lightbox")
        .onAppear { present(opening: true) }
        .onDisappear {
            motion?.cancel()
            settle?.cancel()
            grid.scroll?.finishTransition()
            roll.focus(nil)
        }
        .onChange(of: index) { _ in grid.scroll?.finishTransition() }
        .onChange(of: autoDetail) { if !$0 { roll.cancelPendingOriginal() } }
    }

    private func close() {
        guard !closing else { return }
        closing = true
        cancelScrub()
        present(opening: false)
    }

    // The grid is virtualized in AppKit. Capture just the current tile, then
    // interpolate the image and its crop independently, without stretching it.
    private func present(opening: Bool) {
        motion?.cancel()
        guard roll.items.indices.contains(index) else { dismiss(); return }
        let item = roll.items[index]
        let tile = grid.scroll?.transitionTile(index, reveal: !opening)
        if !reduced, let tile {
            let full = roll.fullPhoto.flatMap { photo in
                photo.handle == item.handle ? GalleryRaster.shared.cached(
                    RasterKey(url: photo.url, pixels: 4096, orientation: item.orientation, padded: false)) : nil
            }
            let preview = roll.thumbnailURL(for: item).flatMap {
                GalleryRaster.shared.cached(RasterKey(url: $0, pixels: 1280, orientation: item.orientation, padded: item.letterboxed))
            }
            if let image = full ?? preview ?? tile.image {
                flight = (tile.rect, image)
                grid.scroll?.hideTransitionTile(index)
            }
        }
        let duration = reduced ? 0.12 : (opening ? 0.32 : 0.25)
        motion = Task { @MainActor in
            // Mount the snapshot at its starting geometry before changing its target.
            try? await Task.sleep(nanoseconds: 12_000_000)
            guard !Task.isCancelled else { return }
            let animation = Animation.timingCurve(0.22, 0.82, 0.23, 1, duration: duration)
            if #available(macOS 14, *) {
                withAnimation(animation) { expanded = opening } completion: {
                    finishMotion(opening: opening)
                }
            } else {
                withAnimation(animation) { expanded = opening }
                try? await Task.sleep(nanoseconds: UInt64(duration * 1_000_000_000))
                if !Task.isCancelled { finishMotion(opening: opening) }
            }
        }
    }

    private func finishMotion(opening: Bool) {
        guard opening != closing else { return }
        flight = nil
        if !opening {
            grid.scroll?.finishTransition()
            dismiss()
        }
    }

    private func movingPhoto(_ image: CGImage, tile: CGRect, viewport: CGRect, turns: Int) -> some View {
        let source = CGSize(width: image.width, height: image.height)
        let large = transform.frame(source: source, turns: turns, in: viewport.size)
        let small = LightboxTransform.cover(source: source, turns: turns, tile: tile.offsetBy(dx: -viewport.minX, dy: -viewport.minY))
        let crop = expanded ? large.intersection(CGRect(origin: .zero, size: viewport.size)) : small.crop
        let drawn = expanded ? large : small.image
        let swap = !turns.isMultiple(of: 2)
        return Image(decorative: image, scale: 1).resizable()
            .frame(width: swap ? drawn.height : drawn.width, height: swap ? drawn.width : drawn.height)
            .rotationEffect(.degrees(Double(turns) * 90))
            .offset(x: drawn.midX - crop.midX, y: drawn.midY - crop.midY)
            .frame(width: crop.width, height: crop.height)
            .clipShape(RoundedRectangle(cornerRadius: expanded ? 0 : 11, style: .continuous))
            .position(x: crop.midX, y: crop.midY)
            .allowsHitTesting(false)
            .transition(.identity)
    }

    private func sourceSize(_ item: GalleryItem) -> CGSize {
        if let full = roll.fullPhoto, full.handle == item.handle, let size = sizes[full.url] { return size }
        if let url = roll.thumbnailURL(for: item), let size = sizes[url] { return size }
        let swap = item.orientation == 6 || item.orientation == 8
        return CGSize(width: Int(swap ? item.height : item.width), height: Int(swap ? item.width : item.height))
    }

    private func viewer(_ item: GalleryItem) -> some View {
        GeometryReader { g in
            let viewport = g.size
            let source = sourceSize(item)
            let turns = rotations[item.id] ?? 0
            let frame = transform.frame(source: source, turns: turns, in: viewport)
            let stride = g.size.width + 24
            ZStack {
                ForEach(nearby, id: \.self) { i in
                    let page = roll.items[i]
                    ZStack {
                        if page.hasPreview {
                            Photo(url: roll.thumbnailURL(for: page), fit: true, orientation: page.orientation,
                                  turns: rotations[page.id] ?? 0, trimBands: page.letterboxed)
                            if let detail = roll.detailPhoto, detail.id == page.id {
                                let turns = rotations[page.id] ?? 0
                                let swap = !turns.isMultiple(of: 2)
                                Image(decorative: detail.image, scale: 1).resizable().scaledToFit()
                                    .frame(width: swap ? viewport.height : viewport.width,
                                           height: swap ? viewport.width : viewport.height)
                                    .rotationEffect(.degrees(Double(turns) * 90))
                            }
                            if let full = roll.fullPhoto, full.handle == page.handle {
                                Photo(url: full.url, fit: true, orientation: page.orientation,
                                      turns: rotations[page.id] ?? 0, highResolution: true)
                                    .id(full.url)
                            }
                        } else if page.previewError != nil {
                            Text("Preview unavailable")
                        } else { Color.clear }
                    }
                    .frame(width: g.size.width, height: g.size.height)
                    .scaleEffect(i == index ? transform.scale : 1)
                    .offset(i == index ? transform.offset : .zero)
                    .clipped()
                    .offset(x: (CGFloat(i - index) + dragPages) * stride)
                    .accessibilityHidden(i != index)
                    .transition(.identity)
                }
            }
            .frame(width: g.size.width, height: g.size.height)
            .contentShape(Rectangle())
            .clipped()
            .opacity(expanded && flight == nil ? 1 : 0)
            .overlay {
                if let flight {
                    movingPhoto(flight.image, tile: flight.rect, viewport: g.frame(in: .named("lightbox")), turns: turns)
                }
            }
            .onPreferenceChange(PhotoSizes.self) { sizes = $0 }
            .onChange(of: frame.size) { transform.pan(to: transform.offset, content: $0, in: viewport) }
            .onTapGesture(count: 2, coordinateSpace: .local) { point in
                guard frame.contains(point) else { return }
                withAnimation(spring) {
                    transform.zoom(to: transform.scale > 1 ? 1 : 2, at: point, content: frame.size, in: viewport)
                }
            }
            .onTapGesture(coordinateSpace: .local) { point in
                if !frame.isEmpty && !frame.contains(point) { close() }
            }
            .gesture(dragGesture(viewport, content: frame.size))
            .background {
                TrackpadRegion(mask: [.magnify, .scrollWheel]) { event, point in
                    guard !closing, source != .zero else { return }
                    let current = transform.frame(source: source, turns: turns, in: viewport)
                    if event.type == .scrollWheel {
                        transform.scroll(dx: event.scrollingDeltaX, dy: event.scrollingDeltaY,
                                         precise: event.hasPreciseScrollingDeltas, content: current.size, in: viewport)
                    } else {
                        transform.zoom(to: transform.scale * (1 + event.magnification), at: point,
                                       content: current.size, in: viewport)
                    }
                }
            }
        }
        .overlay(alignment: .leading) { arrow(-1).opacity(expanded ? 1 : 0) }
        .overlay(alignment: .trailing) { arrow(1).opacity(expanded ? 1 : 0) }
    }

    private func header(_ item: GalleryItem) -> some View {
        let zoomed = transform.scale > 1
        return HStack(spacing: 16) {
            Button(action: close) { Image(systemName: "xmark").frame(width: 38, height: 38)
                    .background(.white.opacity(0.12), in: Circle()) }
                .keyboardShortcut(.escape, modifiers: []).accessibilityLabel("Close preview")
            VStack(alignment: .leading, spacing: 3) {
                Text(item.hasPreview ? item.filename : item.previewError == nil ? "Loading preview…" : "No preview")
                    .font(.headline).lineLimit(1).truncationMode(.middle)
                Text("\(index + 1) of \(roll.items.count)").foregroundStyle(.white.opacity(0.65))
                    .monospacedDigit().font(.subheadline)
            }
            Spacer()
            if roll.isConnected && !roll.isDemo {
                Toggle("Auto HD", isOn: $autoDetail).toggleStyle(.switch).controlSize(.small)
                    .help("Fetch one full JPEG after a pause. A transfer already in progress will finish.")
            }
            Button {
                withAnimation(spring) {
                    transform = zoomed ? LightboxTransform() : .doubleSize
                }
            } label: {
                Image(systemName: zoomed ? "minus.magnifyingglass" : "plus.magnifyingglass").frame(width: 32, height: 38)
            }.disabled(!item.hasPreview)
                .accessibilityLabel(zoomed ? "Zoom out" : "Zoom in").help("Pinch or double-click to zoom. Drag to pan.")
            Button {
                withAnimation(spring) { rotations[item.id, default: 0] += 1; transform = LightboxTransform() }
            } label: { Image(systemName: "rotate.right").frame(width: 32, height: 38) }
                .disabled(!item.hasPreview).keyboardShortcut("r", modifiers: []).accessibilityLabel("Rotate preview")
        }.font(.system(size: 17, weight: .semibold)).padding(.horizontal, 23).frame(height: 52)
    }

    private var filmstrip: some View {
        // Keep a second half-strip on either side for jumps. Each view owns
        // one photo for its entire lifetime, even as it crosses the reticle.
        let radius = 6
        let pitch = FilmstripScrub.pitch
        let width = CGFloat(radius * 2 + 1) * pitch - 6
        let range = max(0, index - 2 * radius)..<min(roll.items.count, index + 2 * radius + 1)
        let shape = RoundedRectangle(cornerRadius: 6)
        return ZStack {
            ForEach(range, id: \.self) { i in
                let item = roll.items[i]
                Button { move(to: i) } label: {
                    Photo(url: roll.thumbnailURL(for: item), orientation: item.orientation,
                          turns: rotations[item.id] ?? 0, trimBands: item.letterboxed)
                        .frame(width: 48, height: 39)
                        .background(.white.opacity(0.08))
                        .clipShape(shape)
                        .contentShape(shape)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Photo \(i + 1)")
                .accessibilityAddTraits(i == index ? .isSelected : [])
                .accessibilityHidden(abs(i - index) > radius)
                .allowsHitTesting(abs(i - index) <= radius)
                .offset(x: (CGFloat(i - index) + dragPages + stripPages) * pitch)
                .transition(.identity)
            }
        }
        .frame(width: width, height: 46)
        .clipped()
        .contentShape(Rectangle())
        .background {
            TrackpadRegion(mask: .scrollWheel) { event, _ in
                let delta = FilmstripScrub.horizontalDelta(dx: event.scrollingDeltaX, dy: event.scrollingDeltaY)
                guard delta != 0 else { return }
                if event.hasPreciseScrollingDeltas {
                    scrubBy(delta)
                } else {
                    move(to: index + (delta < 0 ? 1 : -1))
                }
            }
        }
        .highPriorityGesture(DragGesture(minimumDistance: 4).onChanged { value in
            scrubBy(value.translation.width - lastDrag, coasting: false)
            lastDrag = value.translation.width
        }.onEnded { _ in
            lastDrag = 0
            snapStrip()
        })
        .overlay {
            shape.strokeBorder(.white, lineWidth: 2)
                .frame(width: 48, height: 39)
                .shadow(color: .black.opacity(0.45), radius: 2)
                .allowsHitTesting(false)
        }
        .animation(spring, value: index)
        .help("Scroll horizontally or drag to browse photos")
    }

    @ViewBuilder private func previewStatus(_ item: GalleryItem) -> some View {
        if !roll.isConnected {
            Text(roll.isDemo ? "Cached demo preview" : "Cached preview · Connect to import")
                .foregroundStyle(.white.opacity(0.7))
        } else if roll.fullPhoto?.handle == item.handle {
            Label("Full JPEG", systemImage: "checkmark.circle")
        } else if roll.fetching == item.handle {
            ProgressView(value: roll.focusProgress).frame(width: 90)
            Text("HD \(Int(roll.focusProgress * 100))%").monospacedDigit()
        } else if roll.pendingOriginal == item.handle {
            Text(roll.fetching == nil ? "HD queued" : "HD queued · Finishing previous photo")
        } else if !roll.isDemo && roll.canSelect(item) {
            Button { roll.requestOriginal(item) } label: {
                Label(roll.detailPhoto?.id == item.id ? "Load original" : "Load HD", systemImage: "arrow.down.circle")
            }
        } else if item.hasPreview {
            Text("Preview")
        }
    }

    private func actions(_ item: GalleryItem) -> some View {
        HStack(spacing: 14) {
            if roll.downloading {
                Text(roll.downloadProgressText).monospacedDigit()
                ProgressView(value: roll.downloadProgress)
                    .progressViewStyle(.linear)
                    .animation(reduced ? nil : .easeOut(duration: 0.18), value: roll.downloadProgress)
                Text(roll.downloadProgress, format: .percent.precision(.fractionLength(0))).monospacedDigit()
            } else {
                if roll.downloadProgress == 1 && roll.selected.isEmpty {
                    Label(roll.isDemo ? "Demo complete · No originals saved" : "Saved to Downloads",
                          systemImage: "checkmark.circle.fill")
                    if !roll.isDemo {
                        Button("Show in Finder") { NSWorkspace.shared.open(URL.downloadsDirectory) }
                            .underline()
                    }
                    Divider().frame(height: 16).overlay(.white.opacity(0.25))
                }
                previewStatus(item)
                Spacer()
                if roll.canSelect(item) {
                    let picked = roll.selected.contains(item.id)
                    Button { roll.toggle(item) } label: {
                        Label(picked ? "Selected" : "Select", systemImage: picked ? "checkmark.circle.fill" : "circle")
                            .padding(.horizontal, 17).frame(height: 38)
                            .background(picked ? Palette.shutter : .white.opacity(0.14), in: Capsule())
                    }.keyboardShortcut(.space, modifiers: [])
                }
                if !roll.selected.isEmpty {
                    Button { roll.downloadSelection() } label: {
                        Label(roll.isDemo ? "Simulate import" : "Import \(roll.selected.count)", systemImage: "arrow.down.to.line")
                            .padding(.horizontal, 17).frame(height: 38)
                            .foregroundStyle(Palette.ink).background(.white, in: Capsule())
                    }.disabled(!roll.canDownload).keyboardShortcut("i", modifiers: .command)
                }
            }
        }.font(.system(size: 14, weight: .semibold)).padding(.horizontal, 24).frame(height: 46).padding(.bottom, 3)
    }

    private func arrow(_ delta: Int) -> some View {
        Button { move(to: index + delta) } label: {
            Image(systemName: delta < 0 ? "chevron.left" : "chevron.right")
                .font(.system(size: 20, weight: .semibold)).frame(width: 48, height: 48)
                .background(.black.opacity(0.5), in: Circle())
                .overlay(Circle().strokeBorder(.white.opacity(0.24)))
        }.keyboardShortcut(delta < 0 ? .leftArrow : .rightArrow, modifiers: [])
            .accessibilityLabel(delta < 0 ? "Previous photo" : "Next photo")
            .opacity(roll.items.indices.contains(index + delta) ? 1 : 0.2)
            .disabled(!roll.items.indices.contains(index + delta)).padding(18)
    }

    private func cancelScrub() {
        settle?.cancel()
        settle = nil
        scrub = FilmstripScrub()
    }

    private func scrubBy(_ points: CGFloat, coasting: Bool = true) {
        guard !closing else { return }
        flight = nil
        settle?.cancel()
        let next = scrub.advance(index: index, count: roll.items.count, points: points)
        var transaction = Transaction(animation: nil)
        transaction.disablesAnimations = true
        withTransaction(transaction) {
            if next != index {
                index = next
                transform = LightboxTransform()
                panStart = nil
            }
            stripPages = reduced ? 0 : scrub.remainder
        }
        guard coasting else { return }
        // Let trackpad momentum coast before snapping to the nearest frame.
        settle = Task { @MainActor in
            do { try await Task.sleep(nanoseconds: 120_000_000) } catch { return }
            snapStrip()
        }
    }

    private func snapStrip() {
        scrub = FilmstripScrub()
        withAnimation(spring) { stripPages = 0 }
    }

    private func dragGesture(_ size: CGSize, content: CGSize) -> some Gesture {
        DragGesture(minimumDistance: 5).onChanged { value in
            if transform.scale > 1 {
                let start = panStart ?? transform.offset
                panStart = start
                transform.pan(to: CGSize(width: start.width + value.translation.width,
                                         height: start.height + value.translation.height),
                              content: content, in: size)
            } else if !reduced {
                let x = value.translation.width
                let resistance: CGFloat = roll.items.indices.contains(index + (x < 0 ? 1 : -1)) ? 1 : 0.15
                dragPages = x * resistance / (size.width + 24)
            }
        }.onEnded { value in
            if panStart != nil { panStart = nil; return }
            let x = value.predictedEndTranslation.width
            move(to: index + (abs(x) > min(110, size.width * 0.14) ? (x < 0 ? 1 : -1) : 0))
        }
    }

    private func move(to i: Int) {
        guard !closing else { return }
        flight = nil
        cancelScrub()
        let destination = roll.items.indices.contains(i) ? i : index
        let animate = abs(destination - index) <= 1 && !reduced
        withAnimation(animate ? spring : nil) {
            index = destination; dragPages = 0; stripPages = 0
            transform = LightboxTransform(); panStart = nil
        }
    }
}

@main
private struct FujiGalleryApp: App {
    var body: some Scene {
        Window("Frame Link", id: "gallery") { ContentView() }
            .windowStyle(.hiddenTitleBar)
            .defaultSize(width: 1150, height: 745)
    }
}

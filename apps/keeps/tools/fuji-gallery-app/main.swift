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
        if roll.phase == .error { return "Couldn’t connect" }
        if roll.isConnected { return roll.downloading ? "Importing…" : "Connected" }
        return "X-T30 III"
    }
    private var hint: String {
        if let step { return step.hint }
        if roll.connecting || roll.phase == .error || roll.closing { return roll.detail }
        if roll.isDemo { return roll.isConnected ? "Simulated camera · No files saved" : "No camera or original files needed." }
        if roll.isConnected { return "X-T30 III  ·  Camera Wi-Fi" }
        if needsPair { return "Pair once to browse over camera Wi-Fi." }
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
        .background(Palette.paper)
        .clipped()
        .animation(reduced ? nil : .easeOut(duration: 0.2), value: step)
        .alert("Couldn’t open the trace folder", isPresented: $reveal) {}
        .confirmationDialog("Stop importing and disconnect?", isPresented: $confirmStop) {
            Button("Stop import", role: .destructive) { roll.disconnect() }
        } message: { Text("Completed originals stay in Downloads.") }
    }
}

private extension GalleryItem {
    var hasBands: Bool { height > 0 && UInt64(width) * 2 == UInt64(height) * 3 }
}

private struct Photo: View {
    let url: URL?
    var fit = false
    var orientation: Int? = nil
    var turns = 0
    var trimBands = false
    var highResolution = false
    var decoded: (() -> Void)? = nil
    @State private var image: CGImage?
    @State private var missing = false
    @Environment(\.accessibilityReduceMotion) private var reduced
    private static let cache: NSCache<NSURL, CGImage> = {
        let store = NSCache<NSURL, CGImage>()
        store.totalCostLimit = 64 * 1024 * 1024
        return store
    }()
    var body: some View {
        GeometryReader { g in
            ZStack {
                if let image {
                    let rotation = turns + (orientation == 8 ? -1 : orientation == 6 ? 1 : orientation == 3 ? 2 : 0)
                    let swap = !rotation.isMultiple(of: 2)
                    Image(decorative: image, scale: 1).resizable()
                        .aspectRatio(contentMode: fit ? .fit : .fill)
                        .frame(width: swap ? g.size.height : g.size.width, height: swap ? g.size.width : g.size.height)
                        .rotationEffect(.degrees(Double(rotation) * 90))
                        .transition(.opacity)
                } else if !highResolution {
                    Image(systemName: missing ? "exclamationmark.triangle" : "photo")
                        .font(.title2).foregroundStyle(.secondary)
                }
            }.frame(width: g.size.width, height: g.size.height).clipped()
        }
        .task(id: url) {
            missing = false; image = nil
            guard let url else { return }
            if let hit = Self.cache.object(forKey: url as NSURL) {
                image = hit; decoded?(); return
            }
            let result = await Task.detached(priority: .userInitiated) { () -> CGImage? in
                guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
                guard let pixels = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                    kCGImageSourceCreateThumbnailFromImageAlways: true,
                    kCGImageSourceCreateThumbnailWithTransform: orientation == nil,
                    kCGImageSourceThumbnailMaxPixelSize: highResolution ? 4096 : 1280,
                    kCGImageSourceShouldCacheImmediately: true
                ] as CFDictionary) else { return nil }
                if trimBands && pixels.width * 3 == pixels.height * 4 {
                    let h = pixels.width * 2 / 3 & ~1
                    return pixels.cropping(to: CGRect(x: 0, y: (pixels.height - h) / 2, width: pixels.width, height: h)) ?? pixels
                }
                return pixels
            }.value
            guard !Task.isCancelled else { return }
            guard let result else { missing = true; return }
            Self.cache.setObject(result, forKey: url as NSURL, cost: result.bytesPerRow * result.height)
            withAnimation(reduced ? nil : .easeOut(duration: 0.22)) { image = result }
            decoded?()
        }
    }
}

private struct Tile: View {
    let item: GalleryItem
    let roll: GalleryController
    let turns: Int
    let picked: Bool
    let selectable: Bool
    let inspect: () -> Void
    @State private var hovered = false
    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 17, style: .continuous)
        Color.black.opacity(0.045).aspectRatio(1.23, contentMode: .fit)
            .overlay {
                Photo(url: roll.thumbnailURL(for: item), orientation: item.orientation, turns: turns,
                      trimBands: item.hasBands, decoded: { roll.decodedTile(item) })
                if item.previewError != nil { Text("Unavailable").font(.caption.bold()).padding(8).background(.white, in: Capsule()) }
            }
            .overlay(alignment: .bottomLeading) {
                if hovered && item.hasPreview {
                    Text(item.filename).font(.system(size: 11, weight: .medium, design: .monospaced))
                        .lineLimit(1).padding(.horizontal, 8).padding(.vertical, 4).foregroundStyle(.white)
                        .background(.black.opacity(0.5), in: Capsule()).padding(9)
                }
            }
            .clipShape(shape)
            .overlay(shape.strokeBorder(picked ? Palette.shutter : Color.clear, lineWidth: 3))
            .contentShape(shape)
            .onTapGesture { if item.hasPreview { inspect() } }
            .accessibilityElement(children: .ignore)
            .accessibilityAddTraits(.isButton)
            .accessibilityLabel("Preview " + item.filename)
            .accessibilityAction { if item.hasPreview { inspect() } }
            .overlay(alignment: .topTrailing) {
                if selectable {
                    Button { roll.toggle(item) } label: {
                        Image(systemName: picked ? "checkmark.circle.fill" : "circle")
                            .font(.system(size: 23, weight: .semibold))
                            .symbolRenderingMode(.palette).foregroundStyle(.white, Palette.shutter)
                            .background(picked ? Palette.shutter : Color.black.opacity(0.22), in: Circle())
                            .shadow(color: .black.opacity(0.18), radius: 3)
                            .frame(width: 42, height: 42)
                    }.accessibilityLabel((picked ? "Deselect " : "Select ") + item.filename).disabled(roll.downloading)
                }
            }
            .onHover { hovered = $0 }
            .onAppear { roll.setVisible(item, true) }
            .onDisappear { roll.setVisible(item, false) }
    }
}

private struct ContentView: View {
    @StateObject private var roll = GalleryController()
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
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Camera roll").font(.system(size: 29, weight: .heavy)).tracking(-1)
                        Text(subtitle).font(.system(size: 13, weight: .medium)).foregroundStyle(muted)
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
                }.padding(.horizontal, 26).padding(.top, 34).padding(.bottom, 21)
                if roll.items.isEmpty { empty } else { grid }
                footer
            }.background(.white)
        }
        .frame(minWidth: 880, minHeight: 636)
        .disabled(inspecting != nil)
        .accessibilityHidden(inspecting != nil)
        .overlay {
            if let i = inspecting, roll.items.indices.contains(i) {
                Lightbox(roll: roll, index: Binding(get: { inspecting ?? i }, set: { inspecting = $0 }),
                         rotations: $rotations, close: { inspecting = nil })
                    .transition(reduced ? .opacity : .opacity.combined(with: .scale(scale: 0.97)))
            }
        }
        .animation(reduced ? nil : .easeOut(duration: 0.2), value: inspecting != nil)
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
        ScrollView {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 120 + 42 * density), spacing: 8)], spacing: 8) {
                ForEach(roll.items.indices, id: \.self) { i in
                    let item = roll.items[i]
                    Tile(item: item, roll: roll, turns: rotations[item.id] ?? 0, picked: roll.selected.contains(item.id), selectable: roll.canSelect(item)) {
                        inspecting = i
                    }.id(item.id)
                }
            }.padding(.horizontal, 24).padding(.bottom, 14)
        }.id(roll.items.first?.generation)
    }

    private var footer: some View {
        VStack(spacing: 0) {
            if roll.downloading || (roll.isConnected && roll.phase == .loadingGallery) {
                ProgressView(value: roll.downloading ? roll.downloadProgress : roll.previewProgress)
                    .progressViewStyle(.linear)
                    .animation(reduced ? nil : .easeOut(duration: 0.35), value: roll.downloadProgress)
                    .animation(reduced ? nil : .easeOut(duration: 0.35), value: roll.previewProgress)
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
                } else {
                    Image(systemName: roll.isConnected ? "checkmark.circle" : "photo.stack")
                    Text(roll.isConnected ? "Click a photo to preview it or its circle to select it." :
                         roll.isDemo ? "Demo mode · No Bluetooth or Wi-Fi changes" :
                         roll.loaded > 0 ? "Browse offline. Connect to import originals." : "Originals save to Downloads.")
                    Spacer()
                }
            }.font(.system(size: 14, weight: .semibold)).foregroundStyle(muted)
                .padding(.horizontal, 25).frame(height: 68)
        }
    }

}

private struct Lightbox: View {
    @ObservedObject var roll: GalleryController
    @Binding var index: Int
    @Binding var rotations: [String: Int]
    let close: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduced
    @AppStorage("autoDetail") private var autoDetail = true
    @State private var drag: CGFloat = 0
    @State private var zoom = false
    @State private var pan: CGSize = .zero
    @State private var origin: CGSize = .zero
    private var spring: Animation? { reduced ? nil : .interactiveSpring(response: 0.34, dampingFraction: 0.88) }
    private var nearby: Range<Int> { max(0, index - 1)..<min(index + 2, roll.items.count) }

    var body: some View {
        ZStack {
            Color(white: 0.052).ignoresSafeArea()
            if roll.items.indices.contains(index) {
                let item = roll.items[index]
                VStack(spacing: 0) {
                    header(item)
                    GeometryReader { g in
                        let stride = g.size.width + 24
                        ZStack {
                            ForEach(nearby, id: \.self) { i in
                                let page = roll.items[i]
                                ZStack {
                                    if page.hasPreview {
                                        Photo(url: roll.thumbnailURL(for: page), fit: true, orientation: page.orientation,
                                              turns: rotations[page.id] ?? 0, trimBands: page.hasBands)
                                        if let full = roll.fullPhoto, full.handle == page.handle {
                                            Photo(url: full.url, fit: true, orientation: page.orientation,
                                                  turns: rotations[page.id] ?? 0, highResolution: true)
                                                .id(full.url)
                                        }
                                    } else if page.previewError != nil {
                                        Text("Preview unavailable")
                                    } else { ProgressView().controlSize(.large) }
                                }
                                .frame(width: g.size.width, height: g.size.height)
                                .scaleEffect(i == index && zoom ? 2 : 1)
                                .offset(i == index ? pan : .zero)
                                .clipped()
                                .offset(x: CGFloat(i - index) * stride + drag)
                                .accessibilityHidden(i != index)
                                .transition(.identity)
                            }
                        }
                        .frame(width: g.size.width, height: g.size.height)
                        .contentShape(Rectangle())
                        .clipped()
                        .onTapGesture(count: 2) {
                            withAnimation(spring) { zoom.toggle(); pan = .zero; origin = .zero }
                        }
                        .gesture(dragGesture(g.size))
                    }
                    .overlay(alignment: .leading) { arrow(-1) }
                    .overlay(alignment: .trailing) { arrow(1) }
                    filmstrip
                    actions(item)
                }
                .task(id: item.id) { roll.focus(item.handle) }
                .task(id: "\(item.id)-\(item.hasPreview)-\(autoDetail)-\(roll.downloading)") {
                    guard autoDetail, !roll.downloading, roll.canSelect(item) else { return }
                    try? await Task.sleep(nanoseconds: 850_000_000)
                    if !Task.isCancelled { roll.requestOriginal(item) }
                }
            }
        }
        .foregroundStyle(.white).preferredColorScheme(.dark)
        .onDisappear { roll.focus(nil) }
        .onChange(of: autoDetail) { if !$0 { roll.cancelPendingOriginal() } }
    }

    private func header(_ item: GalleryItem) -> some View {
        HStack(spacing: 16) {
            Button(action: close) { Image(systemName: "xmark").frame(width: 38, height: 38)
                    .background(.white.opacity(0.12), in: Circle()) }
                .keyboardShortcut(.escape, modifiers: []).accessibilityLabel("Close preview")
            VStack(alignment: .leading, spacing: 3) {
                Text(item.filename.isEmpty ? "Loading preview" : item.filename).font(.headline)
                Text("\(index + 1) of \(roll.items.count)").foregroundStyle(.white.opacity(0.65))
                    .monospacedDigit().font(.subheadline)
            }
            Spacer()
            if roll.isConnected && !roll.isDemo {
                Toggle("Auto HD", isOn: $autoDetail).toggleStyle(.switch).controlSize(.small)
                    .help("Fetch one full JPEG after a pause. A transfer already in progress will finish.")
            }
            Button { withAnimation(spring) { zoom.toggle(); pan = .zero; origin = .zero } } label: {
                Image(systemName: zoom ? "minus.magnifyingglass" : "plus.magnifyingglass").frame(width: 32, height: 38)
            }.accessibilityLabel(zoom ? "Zoom out" : "Zoom in").help("Double-click the photo to zoom")
            Button {
                withAnimation(spring) { rotations[item.id, default: 0] += 1; pan = .zero; origin = .zero }
            } label: { Image(systemName: "rotate.right").frame(width: 32, height: 38) }
                .keyboardShortcut("r", modifiers: []).accessibilityLabel("Rotate preview")
        }.font(.system(size: 17, weight: .semibold)).padding(.horizontal, 23).frame(height: 72)
    }

    private var filmstrip: some View {
        HStack(spacing: 6) {
            ForEach(-6...6, id: \.self) { delta in
                let i = index + delta
                if roll.items.indices.contains(i) {
                    let item = roll.items[i]
                    Button { move(to: i) } label: {
                        Photo(url: roll.thumbnailURL(for: item), orientation: item.orientation,
                              turns: rotations[item.id] ?? 0, trimBands: item.hasBands)
                            .id(item.id)
                            .frame(width: 48, height: 39)
                            .clipShape(RoundedRectangle(cornerRadius: 6))
                            .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(.white, lineWidth: delta == 0 ? 2 : 0))
                            .opacity(delta == 0 ? 1 : 0.58)
                    }.accessibilityLabel("Photo \(i + 1)")
                } else { Color.clear.frame(width: 48, height: 39) }
            }
        }.frame(height: 62)
    }

    private func actions(_ item: GalleryItem) -> some View {
        HStack(spacing: 14) {
            if roll.fullPhoto?.handle == item.handle {
                Label("Full JPEG", systemImage: "checkmark.circle")
            } else if roll.fetching == item.handle {
                ProgressView(value: roll.focusProgress).frame(width: 90)
                Text("HD \(Int(roll.focusProgress * 100))%").monospacedDigit()
            } else if !roll.isDemo && roll.canSelect(item) && !roll.downloading {
                Button { roll.requestOriginal(item) } label: { Label("Load HD", systemImage: "arrow.down.circle") }
            } else { Text(roll.downloading ? roll.downloadProgressText : "Preview") }
            Spacer()
            if roll.canSelect(item) {
                let picked = roll.selected.contains(item.id)
                Button { roll.toggle(item) } label: {
                    Label(picked ? "Selected" : "Select", systemImage: picked ? "checkmark.circle.fill" : "circle")
                        .padding(.horizontal, 17).frame(height: 38)
                        .background(picked ? Palette.shutter : .white.opacity(0.14), in: Capsule())
                }.keyboardShortcut(.space, modifiers: []).disabled(roll.downloading)
                if !roll.selected.isEmpty && !roll.downloading {
                    Button { roll.downloadSelection() } label: {
                        Label(roll.isDemo ? "Simulate import" : "Import \(roll.selected.count)", systemImage: "arrow.down.to.line")
                            .padding(.horizontal, 17).frame(height: 38)
                            .foregroundStyle(Palette.ink).background(.white, in: Capsule())
                    }.disabled(!roll.canDownload)
                }
            }
        }.font(.system(size: 14, weight: .semibold)).padding(.horizontal, 24).frame(height: 54).padding(.bottom, 10)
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

    private func dragGesture(_ size: CGSize) -> some Gesture {
        DragGesture(minimumDistance: 5).onChanged { value in
            if zoom {
                let x = min(size.width / 2, max(-size.width / 2, origin.width + value.translation.width))
                let y = min(size.height / 2, max(-size.height / 2, origin.height + value.translation.height))
                pan = CGSize(width: x, height: y)
            } else if !reduced {
                let x = value.translation.width
                drag = roll.items.indices.contains(index + (x < 0 ? 1 : -1)) ? x : x * 0.15
            }
        }.onEnded { value in
            if zoom { origin = pan; return }
            let x = value.predictedEndTranslation.width
            move(to: index + (abs(x) > min(110, size.width * 0.14) ? (x < 0 ? 1 : -1) : 0))
        }
    }

    private func move(to i: Int) {
        let destination = roll.items.indices.contains(i) ? i : index
        let animate = abs(destination - index) <= 1 && !reduced
        withAnimation(animate ? spring : nil) {
            index = destination; drag = 0; zoom = false; pan = .zero; origin = .zero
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

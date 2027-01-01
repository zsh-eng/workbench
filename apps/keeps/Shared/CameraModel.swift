import SwiftUI
import ImageIO

// These are illustrative screens. Only the connection callbacks in Roll can
// confirm that the physical camera is paired.
enum CameraGuide: Int, CaseIterable {
    case display, bluetooth, pairing, waiting, confirm

    var title: String {
        switch self {
        case .display: "Press DISP/BACK"
        case .bluetooth: "Select Bluetooth"
        case .pairing: "Select PAIRING"
        case .waiting: "Ready to pair?"
        case .confirm: "Match the numbers"
        }
    }

    var hint: String {
        switch self {
        case .display: "Start in shooting mode on your camera."
        case .bluetooth, .pairing: "Use the stick, then press MENU/OK."
        case .waiting: "Leave the pairing screen open."
        case .confirm: "Confirm only if both codes match."
        }
    }

    var control: String? {
        switch self {
        case .display: "DISP/BACK"
        case .bluetooth, .pairing: "MENU/OK"
        case .waiting, .confirm: nil
        }
    }
    var next: Self { control == nil ? self : Self(rawValue: rawValue + 1) ?? self }
}

// Decode while the model is mounted. All 96 angles share a fixed pivot
// and a transparent canvas. The two resting angles use higher resolution.
private enum CameraPoses {
    static let count = 96
    static let front = -6.0, back = 48.0

    static func load() async -> [CGImage] {
        let task = Task.detached(priority: .userInitiated) {
            var images = [CGImage]()
            images.reserveCapacity(count)
            for i in 0..<count {
                guard !Task.isCancelled,
                      let url = Bundle.main.url(forResource: String(i), withExtension: "webp", subdirectory: "Turntable"),
                      let file = CGImageSourceCreateWithURL(url as CFURL, nil),
                      let pixels = CGImageSourceCreateImageAtIndex(file, 0, [kCGImageSourceShouldCacheImmediately: true] as CFDictionary)
                else { return [CGImage]() }
                images.append(pixels)
            }
            return images
        }
        return await withTaskCancellationHandler { await task.value } onCancel: { task.cancel() }
    }
}

// Angles are in frame units and can wrap in either direction. A new touch
// interrupts the motor at the frame actually on screen.
struct CameraModel: View {
    let guide: CameraGuide?
    let showBack: Bool
    let advance: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduced
    @State private var images: [CGImage] = []
    @State private var angle = CameraPoses.front
    @State private var origin: Double?
    @State private var motor: Task<Void, Never>?
    @State private var settled = true
    private var frame: Int {
        let count = CameraPoses.count
        return (Int(angle.rounded()) % count + count) % count
    }
    private var rear: Bool { frame == 48 && settled && origin == nil }
    private var snap: Animation? { reduced ? nil : .easeOut(duration: 0.26) }

    var body: some View {
        GeometryReader { proxy in
            let w = min(proxy.size.width - 16, proxy.size.height * 1.25)
            ZStack {
                Group {
                    if images.isEmpty {
                        Image("Camera").resizable().scaledToFit().padding(w * 0.062)
                    } else {
                        Image(decorative: images[frame], scale: 1).resizable().scaledToFit()
                    }
                }
                .shadow(color: .black.opacity(0.19), radius: 12, y: 12)
                .frame(width: w, height: w * 0.8).contentShape(Rectangle())
                .simultaneousGesture(rotation)
                .onTapGesture { flip() }
                .accessibilityElement()
                .accessibilityIdentifier("cameraModel")
                .accessibilityLabel("Rotate X-T30 III")
                .accessibilityValue(rear ? "Back" : "Front or side")
                .accessibilityAddTraits(.isButton)
                .accessibilityAction { flip() }
                .accessibilityAdjustableAction { direction in
                    turn(to: direction == .increment ? CameraPoses.back : CameraPoses.front)
                }
                if rear, let guide, !images.isEmpty {
                    RearControls(step: guide, width: w, advance: advance)
                        .transition(.opacity)
                }
            }
            .frame(width: proxy.size.width, height: proxy.size.height)
            .animation(snap, value: rear)
        }
        .task {
            let poses = await CameraPoses.load()
            guard !Task.isCancelled else { return }
            images = poses
            if showBack { turn(to: CameraPoses.back) }
        }
        #if os(iOS)
        .onChange(of: showBack) { _, back in
            if origin == nil { turn(to: back ? CameraPoses.back : CameraPoses.front) }
        }
        .onChange(of: guide) { _, step in
            if step != nil && showBack && origin == nil && !rear { turn(to: CameraPoses.back) }
        }
        #else
        .onChange(of: showBack) { back in
            if origin == nil { turn(to: back ? CameraPoses.back : CameraPoses.front) }
        }
        .onChange(of: guide) { step in
            if step != nil && showBack && origin == nil && !rear { turn(to: CameraPoses.back) }
        }
        #endif
        .onDisappear { motor?.cancel() }
    }

    private func flip() {
        turn(to: rear ? CameraPoses.front : CameraPoses.back)
    }

    private var rotation: some Gesture {
        DragGesture(minimumDistance: 6, coordinateSpace: .global)
            .onChanged { value in
                guard abs(value.translation.width) > abs(value.translation.height) || origin != nil else { return }
                if origin == nil {
                    motor?.cancel()
                    settled = false
                    origin = angle
                }
                angle = (origin ?? angle) - value.translation.width / 3.5
            }
            .onEnded { value in
                guard origin != nil else { return }
                origin = nil
                let momentum = reduced ? 0 : min(12, max(-12, (value.predictedEndTranslation.width - value.translation.width) / 7))
                let release = angle - momentum
                let front = nearest(CameraPoses.front, to: release)
                let back = nearest(CameraPoses.back, to: release)
                turn(to: abs(front - release) < abs(back - release) ? front : back)
            }
    }

    private func nearest(_ target: Double, to current: Double) -> Double {
        let period = Double(CameraPoses.count)
        return target + ((current - target) / period).rounded() * period
    }

    private func turn(to pose: Double) {
        motor?.cancel()
        let start = angle, end = nearest(pose, to: angle)
        guard !reduced, abs(end - start) > 0.5 else {
            angle = end
            settled = true
            return
        }
        settled = false
        motor = Task { @MainActor in
            let began = CACurrentMediaTime()
            let duration = 0.20 + abs(end - start) * 0.014
            while !Task.isCancelled {
                let t = min(1, (CACurrentMediaTime() - began) / duration)
                angle = start + (end - start) * (t * t * (3 - 2 * t))
                if t == 1 { settled = true; return }
                try? await Task.sleep(for: .milliseconds(15))
            }
        }
    }
}

private struct RearControls: View {
    let step: CameraGuide
    let width: CGFloat
    let advance: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduced
    @State private var pulse = false

    // At yaw 180°, the ray camera looks along +Z. Project using the same
    // 2.36-unit viewport and 0.10-unit vertical center as render.cpp.
    private var unit: CGFloat { width / 2.36 }
    private var keyY: CGFloat { step == .display ? 0.496 : 0.294 }

    var body: some View {
        ZStack {
            screen.frame(width: unit * 1.31, height: unit * 0.69)
                .clipShape(RoundedRectangle(cornerRadius: 3))
                .offset(x: -0.20 * unit, y: 0.205 * unit)
                .accessibilityHidden(true)
                .allowsHitTesting(false)
            if let control = step.control {
                Button { advance() } label: {
                    ZStack {
                        if !reduced {
                            Circle().stroke(.white, lineWidth: 2).frame(width: 28, height: 28)
                                .scaleEffect(pulse ? 1.65 : 1).opacity(pulse ? 0 : 1)
                        }
                        Circle().fill(Palette.shutter).frame(width: 24)
                            .overlay(Circle().strokeBorder(.white, lineWidth: 2))
                            .shadow(color: .black.opacity(0.32), radius: 5)
                        Image(systemName: "hand.tap.fill").font(.system(size: 12, weight: .bold)).foregroundStyle(.white)
                    }.frame(width: 44, height: 44).contentShape(Circle())
                }
                .accessibilityIdentifier("cameraControl")
                .accessibilityLabel(control)
                .accessibilityHint("Next pairing instruction")
                .offset(x: 0.735 * unit, y: keyY * unit)
            }
        }.frame(width: width, height: width * 0.8)
        .onAppear {
            if !reduced { withAnimation(.easeOut(duration: 1.25).repeatForever(autoreverses: false)) { pulse = true } }
        }
    }

    @ViewBuilder private var screen: some View {
        switch step {
        case .display:
            ZStack {
                Palette.landscape
                Image(systemName: "mountain.2.fill").font(.system(size: unit * 0.40))
                    .foregroundStyle(.white.opacity(0.65)).offset(y: unit * 0.1)
                Image(systemName: "viewfinder").font(.system(size: unit * 0.27)).foregroundStyle(.white)
                VStack {
                    HStack { Text("P"); Spacer(); Image(systemName: "battery.100") }
                    Spacer()
                    HStack { Text("1/250"); Spacer(); Text("F2.8"); Spacer(); Text("ISO 160") }
                }.font(.system(size: 9, weight: .bold, design: .monospaced)).foregroundStyle(.white).padding(5)
            }
        case .bluetooth, .pairing:
            VStack(alignment: .leading, spacing: 4) {
                Text(step == .bluetooth ? "FUNCTION" : "Bluetooth").font(.system(size: 10, weight: .bold))
                HStack {
                    Text(step == .bluetooth ? "Bluetooth" : "PAIRING").font(.system(size: 14, weight: .bold))
                    Spacer()
                    Image(systemName: "chevron.right").font(.system(size: 10, weight: .bold))
                }.padding(5).background(Palette.shutter, in: RoundedRectangle(cornerRadius: 4))
                Text(step == .bluetooth ? "FUNCTION (Fn)" : "Bluetooth ON/OFF")
                    .font(.system(size: 9, weight: .medium)).opacity(0.6)
            }.foregroundStyle(.white).padding(5)
        case .waiting, .confirm:
            VStack(spacing: 6) {
                Image(systemName: step == .waiting ? "antenna.radiowaves.left.and.right" : "checkmark.shield.fill")
                    .font(.title3)
                Text(step == .waiting ? "PAIRING" : "Check code").font(.system(size: 12, weight: .bold))
            }.foregroundStyle(.white)
        }
    }
}

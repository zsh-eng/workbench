import SwiftUI

// The button walkthrough is self-paced. After it, a phone follows live
// connection events while the simulator rehearses the same prompts.
private enum Moment: Equatable {
    case ready, find, confirm, wifi, opening, photos, retry

    var title: String {
        switch self {
        case .ready: "Pair your X-T30 III"
        case .find: "Finding your camera"
        case .confirm: "Match the numbers"
        case .wifi: "Join camera Wi-Fi"
        case .opening: "Opening your roll"
        case .photos: "Ready to browse"
        case .retry: "Couldn’t connect"
        }
    }

    var symbol: String {
        switch self {
        case .ready: "sparkles"
        case .find: "antenna.radiowaves.left.and.right"
        case .confirm: "checkmark.bubble.fill"
        case .wifi: "wifi"
        case .opening: "photo.stack.fill"
        case .photos: "checkmark"
        case .retry: "exclamationmark"
        }
    }

    var progress: Int {
        switch self {
        case .ready, .find, .retry: 0
        case .confirm: 1
        case .wifi: 2
        case .opening, .photos: 3
        }
    }

    var busy: Bool { self != .ready && self != .photos && self != .retry }
}

struct CameraSetup: View {
    @ObservedObject var roll: Roll
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduced
    @State private var preview = Moment.ready
    @State private var entered = false
    @State private var instruction = CameraGuide.display
    @State private var reveal = false
    @State private var guiding = true
    @State private var replaying = false

    private var moment: Moment {
        if roll.manualNetwork != nil { return .wifi }
        if roll.isReplay { return preview }
        if roll.live { return .photos }
        if roll.setupError != nil { return .retry }
        switch roll.setupStep {
        case .searching, .pairing, .linking, .refreshing: return .find
        case .match, .registering: return .confirm
        case .reading, .starting, .join: return .wifi
        case .network, .opening: return .opening
        case nil: return .ready
        }
    }

    private var teaching: Bool { moment == .ready && guiding }
    private var guide: CameraGuide? {
        if teaching { return instruction }
        if moment == .confirm { return .confirm }
        if roll.setupStep == .pairing { return .waiting }
        return nil
    }

    private var title: String {
        teaching && reveal ? instruction.title : moment.title
    }

    private var hint: String {
        if teaching { return reveal ? instruction.hint : "Drag to rotate, or tap to flip." }
        switch moment {
        case .ready: return "Leave the pairing screen open."
        case .find: return roll.setupStep == .pairing ? "Select PAIRING on your camera." : "Keep your camera nearby."
        case .confirm:
            if roll.setupStep == .registering { return "Finish pairing on your camera." }
            return CameraGuide.confirm.hint
        case .wifi:
            if roll.manualNetwork != nil { return "Join the camera in Settings, then return here." }
            if roll.setupStep == .reading || roll.setupStep == .starting { return "Waiting for your camera’s network." }
            return "Tap Join when your iPhone asks."
        case .opening: return "Allow local network access if asked."
        case .photos:
            if roll.handles.isEmpty { return roll.isReplay ? "No cached previews yet." : "No photos on this card." }
            return roll.isReplay ? "\(roll.handles.count) cached previews" : "\(roll.handles.count) photos on your camera"
        case .retry: return roll.setupError ?? "Turn on your camera and try again."
        }
    }

    private var actionTitle: String {
        if teaching && instruction != .waiting { return reveal ? "Next" : "Show me how" }
        switch moment {
        case .ready: return roll.isReplay ? "Preview pairing" : "Find my camera"
        case .retry: return "Try again"
        case .photos: return roll.handles.isEmpty ? "Done" : "View photos"
        default: return roll.isReplay ? (roll.handles.isEmpty ? "End preview" : "Skip to photos") : "Cancel"
        }
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                ZStack {
                    if roll.isReplay {
                        Text("Simulator").font(.caption.bold()).foregroundStyle(Palette.ink)
                            .padding(.horizontal, 12).padding(.vertical, 6).background(.white.opacity(0.8), in: Capsule())
                    }
                    HStack {
                        if teaching && instruction != .display {
                            Button { instruction = CameraGuide(rawValue: instruction.rawValue - 1) ?? .display } label: {
                                Image(systemName: "chevron.left").font(.subheadline.bold())
                                    .frame(width: 34, height: 34).background(.white.opacity(0.85), in: Circle())
                                    .frame(width: 44, height: 44)
                            }.accessibilityLabel("Previous step").accessibilityIdentifier("guideBack")
                        }
                        Spacer()
                        Button { close() } label: {
                            Image(systemName: "xmark").font(.subheadline.bold())
                                .foregroundStyle(Palette.ink.opacity(0.67)).frame(width: 34, height: 34)
                                .background(.white.opacity(0.85), in: Circle()).frame(width: 44, height: 44)
                        }.accessibilityLabel(roll.connecting ? "Cancel connection" : "Close setup")
                            .accessibilityIdentifier("closeSetup")
                    }
                }.padding(.horizontal, 15).padding(.top, 11)
                if let network = roll.manualNetwork {
                    NetworkInstructions(network: network) {
                        roll.confirmManualJoin()
                        if roll.isReplay { dismiss() }
                    }
                } else {
                    standardPrompt
                }
            }
        }
        .scrollBounceBehavior(.basedOnSize)
        .buttonStyle(Pop()).foregroundStyle(Palette.ink).fontDesign(.rounded)
        .background(Palette.paper.ignoresSafeArea())
        .animation(reduced ? nil : .snappy(duration: 0.36), value: moment)
        .animation(reduced ? nil : .snappy(duration: 0.3), value: instruction)
        .animation(reduced ? nil : .snappy(duration: 0.3), value: reveal)
        .task {
            if reduced || UIAccessibility.isVoiceOverRunning { reveal = true; return }
            try? await Task.sleep(for: .milliseconds(1900))
            if !Task.isCancelled { reveal = true }
        }
        .onAppear {
            withAnimation(reduced ? nil : .bouncy(duration: 0.72)) { entered = true }
        }
        .sensoryFeedback(.success, trigger: moment == .photos) { _, done in done }
        .onChange(of: title) { _, label in
            UIAccessibility.post(notification: .announcement, argument: "\(label). \(hint)")
        }
        .task(id: roll.live) {
            guard roll.live else { return }
            if !Task.isCancelled { dismiss() }
        }
        #if targetEnvironment(simulator)
        .task(id: replaying) {
            guard replaying else { return }
            for (step, duration) in [(Moment.find, 1150), (.confirm, 1850), (.wifi, 1800), (.opening, 1150), (.photos, 0)] {
                guard !Task.isCancelled else { return }
                preview = step
                try? await Task.sleep(for: .milliseconds(duration))
            }
        }
        #endif
    }

    @ViewBuilder private var standardPrompt: some View {
        artwork
        VStack(spacing: 7) {
            Text(title).font(.title.weight(.heavy)).tracking(-0.8)
            Text(hint).font(.body.weight(.medium)).foregroundStyle(Palette.ink.opacity(0.64))
        }
        .multilineTextAlignment(.center).padding(.horizontal, 16)
        .fixedSize(horizontal: false, vertical: true)
        .frame(minHeight: 78).id(moment)
        .transition(reduced ? .opacity : .opacity.combined(with: .offset(y: 7)))
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
        .accessibilityIdentifier("setupPrompt")
        HStack(spacing: 6) {
            let progress = teaching ? instruction.rawValue : moment.progress
            ForEach(0..<4, id: \.self) { i in
                Capsule().fill(i <= progress ? Palette.shutter : Palette.ink.opacity(0.12))
                    .frame(width: progress == i ? 22 : 7, height: 7)
            }
        }.padding(.vertical, 17).accessibilityHidden(true)
        Button { proceed() } label: {
            HStack(spacing: 9) {
                if moment.busy && !roll.isReplay { ProgressView().tint(Palette.shutter) }
                Text(actionTitle).contentTransition(.opacity)
                if !moment.busy { Image(systemName: "arrow.right").font(.subheadline.bold()) }
            }.font(.headline.weight(.bold)).foregroundStyle(moment.busy ? Palette.ink : Color.white)
                .frame(maxWidth: .infinity, minHeight: 56)
                .background(moment.busy ? Color.white : Palette.ink, in: Capsule())
                .shadow(color: Palette.ink.opacity(moment.busy ? 0 : 0.10), radius: 10, y: 6)
        }.accessibilityLabel(actionTitle).accessibilityIdentifier("setupContinue").padding(.horizontal, 25)
        if !moment.busy && moment != .photos {
            HStack(spacing: 22) {
                if teaching && instruction != .waiting {
                    Button(roll.isReplay ? "Skip guide" : "Already in pairing") { begin() }
                        .frame(minHeight: 44).accessibilityIdentifier("skipGuide")
                }
                if !roll.handles.isEmpty {
                    Button("Browse cached photos") { close() }
                        .frame(minHeight: 44).accessibilityIdentifier("browseCache")
                }
            }.font(.subheadline.bold()).foregroundStyle(Palette.ink)
        }
    }

    private func close() {
        if roll.connecting { roll.disconnect() }
        dismiss()
    }

    private func proceed() {
        if moment.busy || moment == .photos { close(); return }
        if teaching && instruction != .waiting {
            if !reveal { reveal = true }
            else { instruction = instruction.next }
            return
        }
        begin()
    }

    private func begin() {
        guiding = false
        if roll.isReplay { replaying = true }
        else { roll.connect() }
    }

    private var artwork: some View {
        ZStack {
            if moment.busy {
                SignalRings().transition(.opacity)
            }
            if moment == .photos && !roll.handles.isEmpty {
                fan
            } else {
                CameraModel(guide: guide, showBack: (teaching && reveal) || moment == .confirm || roll.setupStep == .pairing) {
                    if teaching {
                        reveal = true
                        instruction = instruction.next
                    }
                }
                .frame(height: guide != nil ? 234 : 178)
                .sensoryFeedback(.selection, trigger: instruction)
            }
            if guide == nil && (moment != .ready || reveal) {
                Image(systemName: moment.symbol).font(.title3.bold())
                    .contentTransition(.symbolEffect(.replace))
                    .foregroundStyle(.white).frame(width: 50, height: 50)
                    .background(moment == .photos ? Color.green : moment == .retry ? Color.orange : Palette.ink, in: Circle())
                    .overlay(Circle().stroke(.white, lineWidth: 4))
                    .shadow(color: Palette.ink.opacity(0.15), radius: 7, y: 4)
                    .offset(x: 89, y: 46)
                    .transition(.scale.combined(with: .opacity))
                    .allowsHitTesting(false)
            }
        }
        .frame(maxWidth: .infinity).frame(height: 234)
        .scaleEffect(entered || reduced ? 1 : 0.7)
    }

    private var fan: some View {
        ZStack {
            let cards = Array(roll.handles.prefix(3).compactMap(roll.frame).filter(\.hasPreview))
            if cards.isEmpty {
                Image(systemName: "photo.stack.fill").font(.system(size: 88)).foregroundStyle(Palette.ink)
            }
            ForEach(Array(cards.enumerated()), id: \.element.id) { i, item in
                let offset = CGFloat(i) - CGFloat(cards.count - 1) / 2
                Preview(item: item, edit: roll.edits[item.handle], small: true)
                    .frame(width: 114, height: 114).clipShape(.rect(cornerRadius: 14))
                    .padding(5).background(.white, in: .rect(cornerRadius: 18))
                    .shadow(color: Palette.ink.opacity(0.19), radius: 8, y: 7)
                    .rotationEffect(.degrees(offset * 13)).offset(x: offset * 58, y: abs(offset) * 10)
                    .zIndex(-abs(offset))
            }
        }.transition(reduced ? .opacity : .opacity.combined(with: .scale(scale: 0.65)))
    }
}

private struct SignalRings: View {
    @Environment(\.accessibilityReduceMotion) private var reduced
    @State private var expanding = false

    var body: some View {
        ZStack {
            ForEach(0..<3, id: \.self) { i in
                Circle().stroke(Palette.ink, lineWidth: 1.5)
                    .frame(width: reduced ? CGFloat(126 + i * 34) : 208)
                    .scaleEffect(reduced || expanding ? 1 : 0.5)
                    .opacity(reduced ? 0.16 : expanding ? 0 : 0.45)
                    .animation(reduced ? nil : .linear(duration: 2.1).repeatForever(autoreverses: false)
                        .delay(Double(i) * 0.7), value: expanding)
            }
        }.onAppear { expanding = true }
    }
}

private struct NetworkInstructions: View {
    let network: CameraNetwork
    let resume: () -> Void
    @Environment(\.scenePhase) private var phase
    @State private var copied = false
    @State private var revealed = false

    var body: some View {
        VStack(spacing: 18) {
            Image(systemName: "wifi").font(.system(size: 32, weight: .bold))
                .foregroundStyle(.white).frame(width: 68, height: 68).background(Palette.shutter, in: Circle())
            Text("Join camera Wi-Fi").font(.title.weight(.heavy)).tracking(-0.8)
            Text("Open Settings → Wi-Fi and join this network. If it’s hidden, choose Other… and enter its name. Then return here.")
                .font(.body.weight(.medium)).foregroundStyle(Palette.ink.opacity(0.72))
                .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            VStack(spacing: 12) {
                Text(network.name).font(.system(.callout, design: .monospaced, weight: .bold))
                    .textSelection(.enabled).accessibilityIdentifier("joinSSID")
                Divider()
                HStack {
                    Button { revealed.toggle() } label: {
                        Image(systemName: revealed ? "eye.slash" : "eye").frame(width: 36, height: 44)
                    }.accessibilityLabel(revealed ? "Hide password" : "Show password")
                    Text(revealed && phase == .active ? network.password : "••••••••")
                        .font(.system(.callout, design: .monospaced)).privacySensitive()
                    Spacer(minLength: 0)
                    Button {
                        UIPasteboard.general.setItems([["public.utf8-plain-text": network.password]],
                            options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(90)])
                        copied = true
                    } label: {
                        Label(copied ? "Copied" : "Copy", systemImage: copied ? "checkmark" : "doc.on.doc")
                            .font(.subheadline.bold()).frame(minHeight: 44)
                    }.accessibilityLabel("Copy password")
                }
            }.padding(14).background(.white, in: .rect(cornerRadius: 20))
            Button(action: resume) {
                Text("I’ve joined").font(.headline.bold()).foregroundStyle(.white)
                    .frame(maxWidth: .infinity, minHeight: 52).background(Palette.ink, in: Capsule())
            }.accessibilityIdentifier("confirmWiFi")
        }.padding(.horizontal, 25).padding(.vertical, 10)
            .onChange(of: phase) { _, phase in if phase != .active { revealed = false } }
    }
}

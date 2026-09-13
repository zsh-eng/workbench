import AppKit
import Foundation
import ImageIO
import SwiftUI

private enum Palette {
    static let body = Color(red: 0.055, green: 0.059, blue: 0.061)
    static let panel = Color(red: 0.083, green: 0.087, blue: 0.089)
    static let raised = Color(red: 0.115, green: 0.119, blue: 0.120)
    static let line = Color.white.opacity(0.15)
    static let ink = Color(red: 0.91, green: 0.90, blue: 0.86)
    static let muted = Color(red: 0.52, green: 0.53, blue: 0.52)
    static let signal = Color(red: 0.96, green: 0.32, blue: 0.13)
}

private struct ContentView: View {
    @StateObject private var controller = GalleryController()

    var body: some View {
        HStack(spacing: 0) {
            statusRail
                .frame(width: 274)
            Rectangle()
                .fill(Palette.line)
                .frame(width: 1)
            galleryPanel
        }
        .background(Palette.body)
        .foregroundStyle(Palette.ink)
        .frame(minWidth: 980, minHeight: 640)
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.willTerminateNotification)) { _ in
            controller.disconnect()
        }
    }

    private var statusRail: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 9) {
                Image(systemName: "camera.aperture")
                    .font(.system(size: 20, weight: .medium))
                VStack(alignment: .leading, spacing: 1) {
                    Text("FRAME / LINK")
                        .font(.system(size: 13, weight: .bold, design: .monospaced))
                    Text(controller.isDemo ? "OFFLINE SIMULATION / NO RADIO" : "FUJIFILM PTP PROTOTYPE")
                        .font(.system(size: 8, weight: .medium, design: .monospaced))
                        .foregroundStyle(Palette.muted)
                        .tracking(1.2)
                }
            }
            .padding(.horizontal, 24)
            .frame(height: 76)

            Rectangle().fill(Palette.line).frame(height: 1)

            VStack(alignment: .leading, spacing: 16) {
                Text("CURRENT STATE")
                    .railLabel()
                HStack(alignment: .top, spacing: 11) {
                    Rectangle()
                        .fill(controller.phase == .error ? Palette.signal : Palette.ink)
                        .frame(width: 7, height: 7)
                        .padding(.top, 5)
                    VStack(alignment: .leading, spacing: 5) {
                        Text(controller.phase.code)
                            .font(.system(size: 17, weight: .bold, design: .monospaced))
                        Text(controller.phase.title)
                            .font(.system(size: 11, weight: .medium, design: .monospaced))
                            .foregroundStyle(Palette.muted)
                    }
                }
                Text(controller.detail)
                    .font(.system(size: 11, weight: .regular, design: .monospaced))
                    .foregroundStyle(Palette.muted)
                    .fixedSize(horizontal: false, vertical: true)
                    .lineSpacing(3)
                if controller.isBusy && !controller.isConnected {
                    SmoothProgressTrack(progress: nil, active: true)
                        .frame(height: 3)
                } else if controller.isConnected {
                    VStack(alignment: .leading, spacing: 7) {
                        SmoothProgressTrack(progress: controller.previewProgress,
                                            active: controller.phase == .loadingGallery)
                            .frame(height: 3)
                        Text(controller.galleryProgress)
                            .font(.system(size: 8, weight: .medium, design: .monospaced))
                            .foregroundStyle(Palette.muted)
                    }
                }
                HStack {
                    Text(controller.cameraName)
                    Spacer()
                    Text(controller.cameraPTPState.map { "PTP S\($0)" } ?? "PTP --")
                }
                .font(.system(size: 8, weight: .bold, design: .monospaced))
                .foregroundStyle(Palette.ink.opacity(0.65))
            }
            .padding(24)

            Rectangle().fill(Palette.line).frame(height: 1)

            VStack(alignment: .leading, spacing: 15) {
                Text("SIGNAL PATH")
                    .railLabel()
                ForEach(Array(["BLE", "CAM AP", "MAC WIFI", "PTP/IP", "THUMBNAILS", "READY"].enumerated()), id: \.offset) { index, label in
                    HStack(spacing: 10) {
                        Rectangle()
                            .fill(stepColor(index))
                            .frame(width: 5, height: 5)
                        Text(String(format: "%02d", index + 1))
                            .foregroundStyle(Palette.muted)
                        Text(label)
                            .foregroundStyle(stepColor(index))
                        Spacer()
                    }
                    .font(.system(size: 10, weight: .semibold, design: .monospaced))
                }
            }
            .padding(24)

            Spacer(minLength: 12)

            VStack(alignment: .leading, spacing: 10) {
                Button(action: {
                    if controller.hasLiveProcess { controller.disconnect() }
                    else { controller.connectAndLoad() }
                }) {
                    HStack {
                        Text(controller.hasLiveProcess ? "DISCONNECT / CANCEL" :
                                (controller.isDemo ? "START SIMULATION" : "CONNECT CAMERA"))
                        Spacer()
                        Image(systemName: "arrow.right")
                    }
                    .font(.system(size: 11, weight: .bold, design: .monospaced))
                    .padding(.horizontal, 14)
                    .frame(height: 42)
                    .background(Palette.ink)
                    .foregroundStyle(Palette.body)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                Text(controller.isDemo ? "NO ORIGINAL FILES WILL BE WRITTEN" : "CAMERA MUST BE ON")
                    .font(.system(size: 8, weight: .bold, design: .monospaced))
                    .foregroundStyle(Palette.signal)
                    .tracking(1.4)
            }
            .padding(24)
        }
        .background(Palette.panel)
    }

    private var galleryPanel: some View {
        VStack(spacing: 0) {
            HStack(alignment: .center) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("CAMERA ROLL")
                        .font(.system(size: 23, weight: .bold, design: .monospaced))
                    Text(gallerySubtitle)
                        .font(.system(size: 9, weight: .medium, design: .monospaced))
                        .foregroundStyle(Palette.muted)
                        .tracking(0.8)
                }
                Spacer()
                if !controller.items.isEmpty {
                    Button(!controller.selected.isEmpty && controller.selected.count == controller.selectableCount ? "CLEAR ALL" : "SELECT LOADED") {
                        controller.selectAll()
                    }
                    .buttonStyle(.plain)
                    .font(.system(size: 10, weight: .bold, design: .monospaced))
                    .foregroundStyle(Palette.ink)
                    .disabled(!controller.isConnected || controller.phase == .downloading)
                }
            }
            .padding(.horizontal, 26)
            .frame(height: 76)
            .background(Palette.panel)

            Rectangle().fill(Palette.line).frame(height: 1)

            if controller.items.isEmpty {
                emptyState
            } else {
                ScrollView {
                    LazyVGrid(
                        columns: [GridItem(.adaptive(minimum: 178, maximum: 240), spacing: 1)],
                        spacing: 1
                    ) {
                        ForEach(controller.items) { item in
                            thumbnailCard(item)
                        }
                    }
                    .padding(1)
                }
                .background(Palette.line)
            }

            Rectangle().fill(Palette.line).frame(height: 1)
            downloadBar
        }
    }

    private var emptyState: some View {
        VStack(spacing: 17) {
            ZStack {
                Rectangle()
                    .stroke(Palette.line, lineWidth: 1)
                    .frame(width: 118, height: 82)
                Circle()
                    .stroke(Palette.ink.opacity(0.7), lineWidth: 1)
                    .frame(width: 46, height: 46)
                Circle()
                    .fill(Palette.signal)
                    .frame(width: 6, height: 6)
                    .offset(x: 46, y: -27)
            }
            Text(controller.isConnected ? "CARD EMPTY" : "NO CAMERA INDEX")
                .font(.system(size: 13, weight: .bold, design: .monospaced))
            Text(controller.isConnected ? "The camera returned no picture handles." :
                    "Switch the camera on and connect to load its thumbnail roll.")
                .font(.system(size: 10, design: .monospaced))
                .foregroundStyle(Palette.muted)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Palette.body)
    }

    private func thumbnailCard(_ item: GalleryItem) -> some View {
        let isSelected = controller.selected.contains(item.id)
        return VStack(alignment: .leading, spacing: 0) {
            ZStack(alignment: .topTrailing) {
                ThumbnailImage(url: controller.thumbnailURL(for: item))
                ZStack {
                    Rectangle()
                        .fill(isSelected ? Palette.signal : Palette.body.opacity(0.75))
                    Rectangle()
                        .stroke(isSelected ? Palette.signal : Palette.ink.opacity(0.7), lineWidth: 1)
                    if isSelected {
                        Image(systemName: "checkmark")
                            .font(.system(size: 10, weight: .bold))
                            .foregroundStyle(.white)
                    }
                }
                .frame(width: 24, height: 24)
                .padding(8)
                .opacity(controller.canSelect(item) ? 1 : 0.25)
            }

            VStack(alignment: .leading, spacing: 5) {
                Text(item.filename)
                    .font(.system(size: 11, weight: .bold, design: .monospaced))
                    .lineLimit(1)
                HStack {
                    Text("#\(item.handle)")
                    Spacer()
                    Text(item.hasPreview ? "\(item.width)×\(item.height)" :
                            (item.previewError == nil ? "PREVIEW PENDING" : "PREVIEW UNAVAILABLE"))
                }
                .font(.system(size: 8, weight: .medium, design: .monospaced))
                .foregroundStyle(Palette.muted)
            }
            .padding(10)
        }
        .background(Palette.panel)
        .overlay(Rectangle().stroke(isSelected ? Palette.signal : Color.clear, lineWidth: 2))
        .contentShape(Rectangle())
        .onTapGesture { controller.toggle(item) }
        .onAppear { controller.setVisible(item, true) }
        .onDisappear { controller.setVisible(item, false) }
        .accessibilityLabel("\(item.filename), \(isSelected ? "selected" : "not selected")")
        .help(item.previewError ?? (controller.canSelect(item) ? "Select this JPEG" : "Cached or unverified frame"))
    }

    private var downloadBar: some View {
        HStack(spacing: 18) {
            VStack(alignment: .leading, spacing: 3) {
                Text("\(controller.selected.count) SELECTED")
                    .font(.system(size: 12, weight: .bold, design: .monospaced))
                Text(selectionSize)
                    .font(.system(size: 8, weight: .medium, design: .monospaced))
                    .foregroundStyle(Palette.muted)
            }
            Spacer()
            if controller.phase == .downloading || controller.downloadProgress == 1 {
                VStack(alignment: .trailing, spacing: 7) {
                    HStack(spacing: 12) {
                        Text(controller.galleryProgress)
                        Text(controller.downloadProgressText)
                            .foregroundStyle(Palette.ink)
                    }
                    .font(.system(size: 9, weight: .medium, design: .monospaced))
                    .foregroundStyle(Palette.muted)
                    SmoothProgressTrack(progress: controller.downloadProgress, active: true)
                    .frame(width: 250, height: 3)
                }
            } else if !controller.galleryProgress.isEmpty {
                Text(controller.galleryProgress)
                    .font(.system(size: 9, weight: .medium, design: .monospaced))
                    .foregroundStyle(Palette.muted)
                    .lineLimit(1)
            }
            Button(action: controller.downloadSelection) {
                HStack(spacing: 28) {
                    Text(controller.isDemo ? "SIMULATE DOWNLOAD" : "DOWNLOAD ORIGINALS")
                    Image(systemName: "arrow.down.to.line")
                }
                .font(.system(size: 11, weight: .bold, design: .monospaced))
                .padding(.horizontal, 16)
                .frame(height: 40)
                .background(controller.selected.isEmpty ? Palette.raised : Palette.signal)
                .foregroundStyle(controller.selected.isEmpty ? Palette.muted : Color.white)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(!controller.canDownload)
        }
        .padding(.horizontal, 22)
        .frame(height: 66)
        .background(Palette.panel)
    }

    private var gallerySubtitle: String {
        if controller.isConnected { return "\(controller.objectCount) OBJECTS / CAMERA ORDER / LIVE SESSION" }
        guard !controller.items.isEmpty else { return "CACHE EMPTY / CAMERA DISCONNECTED" }
        let count = controller.objectCount == 0 ? controller.items.count : controller.objectCount
        if let date = controller.lastUpdated {
            return "\(count) OBJECTS / CACHE \(date.formatted(date: .abbreviated, time: .shortened).uppercased())"
        }
        return "\(count) OBJECTS / LOCAL THUMBNAIL CACHE"
    }

    private var selectionSize: String {
        let bytes = controller.items
            .filter { controller.selected.contains($0.id) }
            .reduce(UInt64(0)) { $0 + $1.size }
        return ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file).uppercased()
    }

    private func stepColor(_ index: Int) -> Color {
        guard let current = controller.phase.progressIndex else { return Palette.muted.opacity(0.55) }
        if index < current { return Palette.ink.opacity(0.6) }
        if index == current { return Palette.signal }
        return Palette.muted.opacity(0.4)
    }
}

/// Animate only the displayed position. Counters still use confirmed work/bytes.
private struct SmoothProgressTrack: View {
    let progress: Double?
    let active: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        GeometryReader { geometry in
            ZStack(alignment: .leading) {
                Rectangle().fill(Palette.raised)
                if let progress {
                    Rectangle().fill(Palette.signal)
                        .frame(width: geometry.size.width * min(max(progress, 0), 1))
                        .animation(reduceMotion ? nil : .easeOut(duration: 0.45), value: progress)
                } else if active && !reduceMotion {
                    TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { context in
                        let cycle = context.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1.6) / 1.6
                        Rectangle().fill(Palette.signal)
                            .frame(width: geometry.size.width * 0.28)
                            .offset(x: geometry.size.width * (cycle * 1.28 - 0.28))
                    }
                } else if active {
                    Rectangle().fill(Palette.signal.opacity(0.6)).frame(width: geometry.size.width * 0.28)
                }
            }
            .clipped()
        }
        .accessibilityLabel(progress == nil ? "Connecting" : "Progress")
        .accessibilityValue(progress.map { "\(Int($0 * 100)) percent" } ?? "In progress")
    }
}

private struct ThumbnailImage: View {
    let url: URL?
    @State private var image: NSImage?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Rectangle().fill(Palette.raised)
            .aspectRatio(3 / 2, contentMode: .fit)
            .overlay {
                GeometryReader { geometry in
                    ZStack {
                        Image(systemName: "photo").foregroundStyle(Palette.muted)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                        if let image {
                            Image(nsImage: image).resizable().scaledToFill()
                                .frame(width: geometry.size.width, height: geometry.size.height)
                                .clipped()
                                .transition(.opacity)
                        }
                    }
                }
            }
            .clipped()
            .task(id: url) {
                guard let url else { image = nil; return }
                let decoded = await Task.detached(priority: .utility) { () -> CGImage? in
                    guard let data = try? Data(contentsOf: url),
                          let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
                    return CGImageSourceCreateThumbnailAtIndex(source, 0, [
                        kCGImageSourceCreateThumbnailFromImageAlways: true,
                        kCGImageSourceThumbnailMaxPixelSize: 960,
                        kCGImageSourceShouldCacheImmediately: true,
                    ] as CFDictionary)
                }.value
                guard !Task.isCancelled else { return }
                let loaded = decoded.map { NSImage(cgImage: $0, size: NSSize(width: $0.width, height: $0.height)) }
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.3)) { image = loaded }
            }
    }
}

private extension View {
    func railLabel() -> some View {
        font(.system(size: 8, weight: .bold, design: .monospaced))
            .foregroundStyle(Palette.muted)
            .tracking(1.4)
    }
}

@main
private struct FujiGalleryApp: App {
    var body: some Scene {
        Window("Fuji Gallery", id: "gallery") {
            ContentView()
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 1180, height: 760)
    }
}

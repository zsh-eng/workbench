import SwiftUI

struct Lightbox: View {
    @ObservedObject var roll: Roll
    let request: Inspection
    @Binding var destination: UInt32?
    @State private var page: UInt32?
    @State private var controls = true
    @State private var zoomed = false
    @State private var editor: GalleryItem?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduced
    private var position: UInt32 { page ?? request.id }

    init(roll: Roll, request: Inspection, destination: Binding<UInt32?>) {
        self.roll = roll
        self.request = request
        _destination = destination
        _page = State(initialValue: request.id)
    }

    var body: some View {
        let list = request.subset ?? roll.handles
        let offset = request.subset?.firstIndex(of: position) ?? roll.position(of: position) ?? 0
        let item = roll.frame(position)
        ZStack {
            Color.black.ignoresSafeArea()
            ScrollView(.horizontal) {
                LazyHStack(spacing: 0) {
                    ForEach(list, id: \.self) { handle in
                        ZStack {
                            if let frame = roll.frame(handle) {
                                LightboxPage(item: frame, edit: roll.edits[handle], active: handle == position,
                                             zoomed: $zoomed) {
                                    withAnimation(reduced ? nil : .easeOut(duration: 0.18)) { controls.toggle() }
                                }
                            }
                        }.containerRelativeFrame(.horizontal)
                    }
                }.scrollTargetLayout()
            }
            .scrollDisabled(zoomed)
            .scrollIndicators(.hidden).scrollTargetBehavior(.paging)
            .scrollPosition(id: $page, anchor: .center)
            .ignoresSafeArea()
            .accessibilityIdentifier("viewer")
            if controls {
                VStack(spacing: 10) {
                    HStack {
                        Button { dismiss() } label: {
                            Image(systemName: "xmark").frame(width: 46, height: 46).background(.thinMaterial, in: Circle())
                        }.accessibilityLabel("Close").accessibilityIdentifier("closeViewer")
                        Spacer()
                        VStack(spacing: 2) {
                            Text(item?.filename ?? "Photo").font(.headline).lineLimit(1).truncationMode(.middle)
                            Text("\(offset + 1) of \(list.count)").font(.footnote.bold()).monospacedDigit()
                                .foregroundStyle(.white.opacity(0.7))
                        }
                        Spacer()
                        Button { editor = item } label: {
                            Image(systemName: "crop.rotate").frame(width: 46, height: 46).background(.thinMaterial, in: Circle())
                        }.disabled(item?.hasPreview != true || roll.transfer != nil)
                            .accessibilityLabel("Crop and rotate").accessibilityIdentifier("editPhoto")
                    }.padding(.horizontal, 18).padding(.top, 6).font(.headline)
                        .background(LinearGradient(colors: [.black.opacity(0.7), .clear], startPoint: .top, endPoint: .bottom)
                            .padding(.bottom, -42).ignoresSafeArea())
                    Spacer()
                    VStack(spacing: 16) {
                        if let item {
                            HStack {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(item.stamp).font(.subheadline.bold())
                                    Text(roll.edits[position] == nil ? "Camera preview" : "Edited preview")
                                        .font(.caption.weight(.medium)).foregroundStyle(.white.opacity(0.7))
                                }
                                Spacer()
                                if roll.eligible(item) {
                                    let number = roll.selected[position]
                                    Button { roll.toggle(item) } label: {
                                        HStack(spacing: 7) {
                                            Image(systemName: number == nil ? "plus" : "checkmark")
                                            Text(number.map { "Pick \($0)" } ?? "Pick")
                                        }.font(.headline).padding(.horizontal, 19).frame(minHeight: 46)
                                            .background(number == nil ? .white.opacity(0.17) : Palette.shutter, in: Capsule())
                                    }.sensoryFeedback(.selection, trigger: roll.selected.count)
                                        .accessibilityLabel(number == nil ? "Select photo" : "Deselect photo")
                                        .accessibilityIdentifier("pickPhoto")
                                }
                            }.padding(.horizontal, 22)
                        }
                        if !list.isEmpty { strip(list, around: offset) }
                    }.padding(.bottom, 8)
                        .background(LinearGradient(colors: [.clear, .black.opacity(0.78), .black.opacity(0.92)],
                                                   startPoint: .top, endPoint: .bottom)
                            .padding(.top, -65).ignoresSafeArea())
                }.transition(.opacity)
            }
        }
        .fontDesign(.rounded).buttonStyle(Pop()).foregroundStyle(.white).preferredColorScheme(.dark)
        .statusBarHidden(!controls)
        .onChange(of: position, initial: true) { _, handle in
            destination = handle
            roll.focus(handle)
            zoomed = false
        }
        .onDisappear { roll.focus(nil) }
        .onChange(of: roll.live) { _, active in if !active { dismiss() } }
        .fullScreenCover(item: $editor, onDismiss: { roll.focus(position) }) { frame in
            EditLoader(roll: roll, item: frame)
        }
    }

    private func strip(_ list: [UInt32], around offset: Int) -> some View {
        GeometryReader { proxy in
            let capacity = max(1, Int(proxy.size.width / 46))
            let start = max(0, min(list.count - capacity, offset - capacity / 2))
            HStack(spacing: 0) {
                ForEach(list.dropFirst(start).prefix(capacity).compactMap(roll.frame)) { item in
                    let current = item.handle == position
                    Button { page = item.handle } label: {
                        Preview(item: item, edit: roll.edits[item.handle], small: true)
                            .frame(width: 40, height: 46).clipShape(.rect(cornerRadius: 10))
                            .overlay { if current { RoundedRectangle(cornerRadius: 10).strokeBorder(.white, lineWidth: 2) } }
                            .opacity(current ? 1 : 0.62)
                            .scaleEffect(current || reduced ? 1 : 0.83)
                            .frame(width: 46, height: 48).contentShape(Rectangle())
                    }
                    .accessibilityLabel(item.filename)
                    .accessibilityAddTraits(current ? .isSelected : [])
                }
            }.frame(maxWidth: .infinity).animation(reduced ? nil : .snappy(duration: 0.22), value: position)
        }.frame(height: 48)
    }
}

private struct EditLoader: View {
    @ObservedObject var roll: Roll
    let item: GalleryItem
    @State private var image: UIImage?
    @State private var failed = false
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        Group {
            if let image {
                CropEditor(image: image, initial: roll.edits[item.handle]) { roll.apply($0, to: item) }
            } else if failed {
                VStack { Text("Preview unavailable"); Button("Close") { dismiss() } }
            } else { ProgressView() }
        }.task {
            image = await Decoder.shared.photo(item, edit: nil)
            failed = image == nil
        }.preferredColorScheme(.dark)
    }
}

private struct LightboxPage: View {
    let item: GalleryItem
    let edit: Crop?
    let active: Bool
    @Binding var zoomed: Bool
    let toggleControls: () -> Void
    @State private var image: UIImage?
    @State private var unavailable = false
    var body: some View {
        ZStack {
            if let image {
                ZoomPhoto(image: image, active: active, zoomed: $zoomed, toggleControls: toggleControls)
                    .accessibilityLabel(item.filename)
            } else if unavailable || item.previewError != nil {
                Label("Preview unavailable", systemImage: "photo.badge.exclamationmark")
            } else { ProgressView() }
        }.task(id: RenderKey(url: item.url, edit: edit)) {
            guard item.hasPreview else { return }
            let result = await Decoder.shared.photo(item, edit: edit)
            guard !Task.isCancelled else { return }
            image = result
            unavailable = result == nil
        }
    }
}

// UIScrollView owns focal-point zooming, deceleration and edge bounce. At rest
// its pan recognizer defers to the horizontal pager and native zoom dismissal.
private struct ZoomPhoto: UIViewRepresentable {
    let image: UIImage
    let active: Bool
    @Binding var zoomed: Bool
    let toggleControls: () -> Void

    func makeUIView(context: Context) -> PhotoScroll {
        let scroll = PhotoScroll()
        scroll.delegate = context.coordinator
        scroll.backgroundColor = .clear
        scroll.maximumZoomScale = 6
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.showsVerticalScrollIndicator = false
        scroll.showsHorizontalScrollIndicator = false
        scroll.panGestureRecognizer.isEnabled = false
        scroll.addSubview(scroll.photo)
        let single = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.tap))
        let double = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.doubleTap(_:)))
        double.numberOfTapsRequired = 2
        single.require(toFail: double)
        scroll.addGestureRecognizer(single)
        scroll.addGestureRecognizer(double)
        return scroll
    }

    func updateUIView(_ view: PhotoScroll, context: Context) {
        context.coordinator.parent = self
        if view.photo.image !== image || !active {
            view.setZoomScale(1, animated: false)
            view.photo.image = image
            view.setNeedsLayout()
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    class Coordinator: NSObject, UIScrollViewDelegate {
        var parent: ZoomPhoto
        init(_ parent: ZoomPhoto) { self.parent = parent }
        func viewForZooming(in scrollView: UIScrollView) -> UIView? { (scrollView as? PhotoScroll)?.photo }
        func scrollViewDidZoom(_ scroll: UIScrollView) {
            let magnified = scroll.zoomScale > 1.001
            if scroll.panGestureRecognizer.isEnabled != magnified {
                scroll.panGestureRecognizer.isEnabled = magnified
                if parent.active { DispatchQueue.main.async { [weak self] in self?.parent.zoomed = magnified } }
            }
            scroll.setNeedsLayout()
        }
        @objc func tap() { parent.toggleControls() }
        @objc func doubleTap(_ tap: UITapGestureRecognizer) {
            guard let view = tap.view as? PhotoScroll else { return }
            let animated = !UIAccessibility.isReduceMotionEnabled
            if view.zoomScale > 1.001 { view.setZoomScale(1, animated: animated); return }
            let point = tap.location(in: view.photo)
            let size = CGSize(width: view.bounds.width / 2.5, height: view.bounds.height / 2.5)
            view.zoom(to: CGRect(x: point.x - size.width / 2, y: point.y - size.height / 2,
                                 width: size.width, height: size.height), animated: animated)
        }
    }
}

private final class PhotoScroll: UIScrollView {
    let photo = UIImageView()
    override func layoutSubviews() {
        super.layoutSubviews()
        guard let image = photo.image, bounds.width > 0, bounds.height > 0 else { return }
        let fit = min(bounds.width / image.size.width, bounds.height / image.size.height)
        let size = CGSize(width: image.size.width * fit, height: image.size.height * fit)
        if photo.bounds.size != size { photo.bounds.size = size }
        let extent = CGSize(width: size.width * zoomScale, height: size.height * zoomScale)
        if contentSize != extent { contentSize = extent }
        photo.center = CGPoint(x: max(bounds.width, extent.width) / 2, y: max(bounds.height, extent.height) / 2)
    }
}

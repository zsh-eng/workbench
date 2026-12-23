import SwiftUI

struct CropEditor: View {
    let image: UIImage
    let onSave: (Crop) -> Void
    @State private var edit: Crop
    @State private var start: Crop?
    @State private var resize: CGRect?
    @State private var dial: CGFloat?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduced
    @Environment(\.verticalSizeClass) private var vertical
    private var spring: Animation? { reduced ? nil : .snappy(duration: 0.32) }

    init(image: UIImage, initial: Crop?, onSave: @escaping (Crop) -> Void) {
        self.image = image
        self.onSave = onSave
        _edit = State(initialValue: initial ?? Crop(aspect: image.size.width / image.size.height))
    }

    var body: some View {
        VStack(spacing: 4) {
            HStack {
                Button("Cancel") { dismiss() }.frame(minHeight: 44)
                Spacer()
                Button("Reset") {
                    withAnimation(spring) { edit = Crop(aspect: edit.aspect) }
                }.foregroundStyle(.yellow).opacity(edit.isOriginal && !edit.locked ? 0.4 : 1)
                Spacer()
                Button {
                    onSave(edit)
                    dismiss()
                } label: {
                    Text("Done").foregroundStyle(.black).padding(.horizontal, 19)
                        .frame(height: 40).background(.yellow, in: Capsule())
                }.accessibilityIdentifier("saveCrop")
            }.padding(.horizontal, 20).font(.headline).zIndex(1)
            if vertical == .compact {
                HStack { canvas; tools.frame(maxWidth: 315) }
            } else {
                canvas
                tools.padding(.bottom, 8)
            }
        }
        .fontDesign(.rounded).foregroundStyle(.white).buttonStyle(.plain)
        .background(Color(white: 0.055).ignoresSafeArea()).preferredColorScheme(.dark)
        .interactiveDismissDisabled()
    }

    private var tools: some View {
        VStack(spacing: 11) {
            HStack(spacing: 12) {
                Button { withAnimation(spring) { edit.mirrored.toggle() } } label: {
                    Image(systemName: "arrow.left.and.right.righttriangle.left.righttriangle.right")
                        .frame(width: 46, height: 46).background(.white.opacity(0.1), in: Circle())
                }.accessibilityLabel("Flip horizontal")
                Spacer()
                VStack(spacing: 3) {
                    Text("\(edit.degrees * edit.sign, specifier: "%.1f")°")
                        .monospacedDigit().foregroundStyle(edit.degrees == 0 ? Color.white : .yellow)
                    Text("Straighten").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                }
                Spacer()
                Button { withAnimation(spring) { edit.turnRight() } } label: {
                    Image(systemName: "rotate.right").frame(width: 46, height: 46)
                        .background(.white.opacity(0.1), in: Circle())
                }.accessibilityLabel("Rotate right").accessibilityIdentifier("turnRight")
            }.padding(.horizontal, 24).font(.title3.bold())
            ruler
            HStack(spacing: 4) {
                preset("Free", nil)
                preset("1:1", 1)
                preset("4:5", 0.8)
                preset("3:2", 1.5)
                preset("16:9", 16.0 / 9)
                Button {
                    withAnimation(spring) { edit.setRatio(1 / edit.ratio) }
                } label: {
                    Image(systemName: "rectangle.portrait.rotate").frame(width: 44, height: 44)
                }.accessibilityLabel("Swap width and height")
            }.font(.subheadline.bold()).padding(.horizontal, 12)
        }
    }

    private func preset(_ title: String, _ ratio: CGFloat?) -> some View {
        let active = ratio.map { edit.locked && (abs($0 - edit.ratio) < 0.001 || abs(1 / $0 - edit.ratio) < 0.001) } ?? !edit.locked
        let label = active && ratio != nil && abs(edit.ratio - (ratio ?? 1)) > 0.001
            ? title.split(separator: ":").reversed().joined(separator: ":") : title
        return Button {
            withAnimation(spring) {
                edit.locked = ratio != nil
                if let ratio { edit.setRatio(ratio) }
            }
        } label: {
            Text(label).lineLimit(1).minimumScaleFactor(0.75).frame(maxWidth: .infinity, minHeight: 36)
                .foregroundStyle(active ? Color.black : .white)
                .background(active ? Color.white : .white.opacity(0.09), in: Capsule()).frame(minHeight: 44)
        }.accessibilityAddTraits(active ? .isSelected : [])
    }

    private var ruler: some View {
        Canvas { context, size in
            let mid = size.width / 2
            for i in -45...45 {
                let x = mid + (CGFloat(i) - edit.degrees * edit.sign) * 7
                let h: CGFloat = i == 0 ? 22 : i.isMultiple(of: 5) ? 16 : 8
                let alpha = min(0.85, max(0, (mid - abs(mid - x)) / 55))
                context.fill(Path(CGRect(x: x, y: 26 - h / 2, width: 1.5, height: h)),
                             with: .color(.white.opacity(alpha)))
            }
            context.fill(Path(roundedRect: CGRect(x: mid - 1.5, y: 9, width: 3, height: 34), cornerRadius: 2),
                         with: .color(.yellow))
        }.frame(height: 52).clipped().contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 0).onChanged { value in
                if dial == nil { dial = edit.degrees }
                edit.straighten((dial ?? 0) - value.translation.width * edit.sign / 7)
            }.onEnded { _ in dial = nil })
            .sensoryFeedback(.alignment, trigger: edit.degrees == 0) { _, level in level }
            .accessibilityElement().accessibilityLabel("Straighten").accessibilityIdentifier("ruler")
            .accessibilityValue("\(edit.degrees * edit.sign, specifier: "%.1f") degrees")
            .accessibilityAdjustableAction { direction in
                edit.straighten(edit.degrees + (direction == .increment ? 1 : -1) * edit.sign)
            }
    }

    private var canvas: some View {
        GeometryReader { proxy in
            let size = proxy.size
            let scale = max(1, min((size.width - 56) / edit.window.width, (size.height - 56) / edit.window.height))
            let box = CGRect(x: (size.width - edit.window.width * scale) / 2,
                             y: (size.height - edit.window.height * scale) / 2,
                             width: edit.window.width * scale, height: edit.window.height * scale)
            let center = edit.display(edit.center)
            ZStack {
                Image(uiImage: image).resizable()
                    .allowsHitTesting(false)
                    .frame(width: edit.aspect * scale, height: scale)
                    .rotationEffect(.radians(edit.radians)).scaleEffect(x: edit.sign, y: 1)
                    .position(x: size.width / 2 - center.x * scale, y: size.height / 2 - center.y * scale)
                CropGuide(box: resize ?? box, fine: dial != nil).allowsHitTesting(false)
                Color.clear.contentShape(Rectangle())
                    .gesture(MagnifyGesture().onChanged { value in
                        if start == nil { start = edit }
                        var result = start ?? edit
                        let x = (value.startAnchor.x * size.width - box.minX) / box.width
                        let y = (value.startAnchor.y * size.height - box.minY) / box.height
                        result.zoom(value.magnification, at: CGPoint(x: x, y: y))
                        edit = result
                    }.onEnded { _ in start = nil }
                    .exclusively(before: DragGesture().onChanged { drag in
                        if start == nil { start = edit }
                        var result = start ?? edit
                        result.move(drag.translation, scale: scale)
                        edit = result
                    }.onEnded { _ in start = nil }))
                ForEach(0..<8, id: \.self) { index in
                    handle(index, box: box)
                }
            }.frame(width: size.width, height: size.height)
                .contentShape(Rectangle()).clipped().accessibilityIdentifier("cropCanvas")
        }
    }

    private func handle(_ index: Int, box: CGRect) -> some View {
        let x: CGFloat = [-1, 0, 1, 1, 1, 0, -1, -1][index]
        let y: CGFloat = [-1, -1, -1, 0, 1, 1, 1, 0][index]
        let current = resize ?? box
        return Color.clear.frame(width: 44, height: 44).contentShape(Rectangle())
            .position(x: current.midX + x * current.width / 2, y: current.midY + y * current.height / 2)
            .gesture(DragGesture(minimumDistance: 1, coordinateSpace: .global).onChanged { drag in
                var width = min(box.width, max(min(72, box.width), box.width + x * drag.translation.width))
                var height = min(box.height, max(min(72, box.height), box.height + y * drag.translation.height))
                if edit.locked {
                    let f = min(width / box.width, height / box.height)
                    width = box.width * f
                    height = box.height * f
                }
                resize = CGRect(x: box.minX + (box.width - width) * (1 - x) / 2,
                                y: box.minY + (box.height - height) * (1 - y) / 2,
                                width: width, height: height)
            }.onEnded { _ in
                guard let rect = resize else { return }
                withAnimation(spring) { edit.crop(to: rect, inside: box); resize = nil }
            })
    }
}

private struct CropGuide: View, Animatable {
    var box: CGRect
    var fine: Bool
    var animatableData: CGRect.AnimatableData {
        get { box.animatableData }
        set { box.animatableData = newValue }
    }
    var body: some View {
        Canvas { ctx, size in
            var shade = Path(CGRect(origin: .zero, size: size))
            shade.addRect(box)
            ctx.fill(shade, with: .color(.black.opacity(0.68)), style: FillStyle(eoFill: true))
            ctx.stroke(Path(box), with: .color(.white), lineWidth: 1)
            let count = fine ? 9 : 3
            for i in 1..<count {
                let fraction = CGFloat(i) / CGFloat(count)
                let x = box.minX + fraction * box.width, y = box.minY + fraction * box.height
                var line = Path()
                line.move(to: CGPoint(x: x, y: box.minY)); line.addLine(to: CGPoint(x: x, y: box.maxY))
                line.move(to: CGPoint(x: box.minX, y: y)); line.addLine(to: CGPoint(x: box.maxX, y: y))
                ctx.stroke(line, with: .color(.white.opacity(0.58)), lineWidth: 0.7)
            }
            var handles = Path()
            for x: CGFloat in [-1, 1] {
                let side = box.midX + x * box.width / 2
                handles.move(to: CGPoint(x: side, y: box.midY - 11))
                handles.addLine(to: CGPoint(x: side, y: box.midY + 11))
                let edge = box.midY + x * box.height / 2
                handles.move(to: CGPoint(x: box.midX - 11, y: edge))
                handles.addLine(to: CGPoint(x: box.midX + 11, y: edge))
                for y: CGFloat in [-1, 1] {
                    let top = box.midY + y * box.height / 2
                    handles.move(to: CGPoint(x: side - x * 20, y: top))
                    handles.addLine(to: CGPoint(x: side, y: top))
                    handles.addLine(to: CGPoint(x: side, y: top - y * 20))
                }
            }
            ctx.stroke(handles, with: .color(.white), style: StrokeStyle(lineWidth: 4, lineCap: .round, lineJoin: .round))
        }
    }
}

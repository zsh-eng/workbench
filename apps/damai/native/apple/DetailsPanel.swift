#if os(iOS)
import UIKit

/// The host owns the note snapshot and navigation. Both scrolling the rows
/// and tracking a drag stay local, without resizing the editor.
@MainActor
final class DetailsPanel: UIView, UIGestureRecognizerDelegate, UITableViewDataSource, UITableViewDelegate {
    struct Model: Decodable, Equatable {
        struct Heading: Decodable, Equatable { let title: String; let level: Int }
        struct Link: Decodable, Equatable { let title: String; let muted: Bool? }
        struct Property: Decodable, Equatable { let label: String; let value: String }
        let headings: [Heading]
        let backlinks: [String]
        let outgoing: [Link]
        let properties: [Property]
        let history: Bool
    }

    var onAction: ((String, Int?) -> Void)?
    var isShowing: Bool { !isHidden }

    private weak var root: UIView?
    private weak var page: UIView?
    private let shade = UIButton(type: .custom)
    private let edge = UIView()
    private let pan = UIPanGestureRecognizer()
    private let sections = ["outline", "links", "properties"]
    private let picker = UISegmentedControl(items: ["Outline", "Links", "Info"])
    private let dismiss = UIButton(type: .system)
    private let table = UITableView(frame: .zero, style: .plain)
    private let loading = UIActivityIndicatorView(style: .medium)
    private var file = ""
    private var model: Model?
    private var tab = 0
    private var offsets: [Int: CGFloat] = [:]
    private var blocked = true
    private var open = false
    private var width: CGFloat = 0
    private var drag: CGFloat?
    private var animator: UIViewPropertyAnimator?

    init(in root: UIView, page: UIView) {
        self.root = root
        self.page = page
        super.init(frame: .zero)
        isHidden = true
        clipsToBounds = true
        accessibilityIdentifier = "details"
        accessibilityViewIsModal = true
        backgroundColor = UIColor { traits in
            traits.userInterfaceStyle == .dark
                ? UIColor(red: 0.087, green: 0.10, blue: 0.12, alpha: 1)
                : UIColor(red: 0.975, green: 0.975, blue: 0.968, alpha: 1)
        }
        root.insertSubview(self, belowSubview: page)
        edge.isUserInteractionEnabled = false
        edge.layer.shadowColor = UIColor.black.cgColor
        edge.layer.shadowRadius = 12
        edge.layer.shadowOffset = CGSize(width: 2, height: 0)
        root.insertSubview(edge, belowSubview: page)
        shade.isHidden = true
        shade.isAccessibilityElement = false
        shade.addTarget(self, action: #selector(close), for: .touchUpInside)
        root.addSubview(shade)

        picker.selectedSegmentIndex = tab
        picker.accessibilityIdentifier = "details.sections"
        picker.addTarget(self, action: #selector(changed), for: .valueChanged)
        dismiss.setImage(UIImage(systemName: "xmark", withConfiguration:
            UIImage.SymbolConfiguration(pointSize: 16, weight: .medium)), for: .normal)
        dismiss.tintColor = .secondaryLabel
        dismiss.accessibilityLabel = "Close details"
        dismiss.accessibilityIdentifier = "details.close"
        dismiss.addTarget(self, action: #selector(close), for: .touchUpInside)
        table.backgroundColor = .clear
        table.separatorStyle = .none
        table.sectionHeaderTopPadding = 0
        table.contentInsetAdjustmentBehavior = .never
        table.automaticallyAdjustsScrollIndicatorInsets = false
        table.insetsContentViewsToSafeArea = false
        table.scrollsToTop = false
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 46
        table.dataSource = self
        table.delegate = self
        table.register(UITableViewCell.self, forCellReuseIdentifier: "item")
        table.accessibilityIdentifier = "details.rows"
        loading.accessibilityLabel = "Loading note details"
        for view in [picker, dismiss, table, loading] as [UIView] { addSubview(view) }

        // The host grants a reveal only from an eligible editor touch.
        // Once revealed, closing can begin anywhere, even over a row.
        pan.maximumNumberOfTouches = 1
        pan.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
        pan.delegate = self
        pan.addTarget(self, action: #selector(swipe))
        root.addGestureRecognizer(pan)
        layout()
    }

    required init?(coder: NSCoder) { fatalError("Storyboard not supported") }

    func display(file: String, model: Model?, detail: String, open: Bool, blocked: Bool, dark: Bool) {
        let different = self.file != file
        self.file = file
        self.blocked = blocked
        overrideUserInterfaceStyle = dark ? .dark : .light
        let next = sections.firstIndex(of: detail) ?? 0
        let reload = different || self.model != model
        self.model = model
        if different { offsets.removeAll() }
        select(next, reload: reload, reset: different)
        let show = open && !blocked
        if show != self.open || ((different || blocked) && drag != nil) {
            drag = nil
            settle(show, velocity: 0)
        }
    }

    func reset() {
        blocked = true
        file = ""
        model = nil
        offsets.removeAll()
        select(0, reload: true, reset: true)
        guard isShowing else { return }
        open = false
        drag = nil
        interrupt()
        paint(0)
        rest()
    }

    func layout() {
        guard let root else { return }
        let size = root.bounds.size
        let next = SidebarTravel.width(in: root.bounds, leading: root.safeAreaInsets.right)
        if width != next || edge.bounds.size != size {
            interrupt()
            drag = nil
            width = next
            // Cover the maximum 14-point elastic overshoot behind the page.
            bounds.size = CGSize(width: width + 14, height: size.height)
            center = CGPoint(x: size.width - bounds.midX, y: size.height / 2)
            for view in [shade, edge] {
                view.bounds = root.bounds
                view.center = CGPoint(x: root.bounds.midX, y: root.bounds.midY)
            }
            edge.layer.shadowPath = UIBezierPath(roundedRect: root.bounds, cornerRadius: 30).cgPath
            if isShowing {
                paint(open ? width : 0)
                rest()
            }
        }
        // Read insets from the stationary window, including in landscape.
        let safe = root.safeAreaInsets
        let available = max(0, width - safe.right)
        let top = safe.top + 7
        picker.frame = CGRect(x: 30, y: top + 6, width: max(0, available - 74), height: 32)
        dismiss.frame = CGRect(x: 14 + available - 52, y: top, width: 44, height: 44)
        let y = top + 54
        table.frame = CGRect(x: 14, y: y, width: available, height: max(0, size.height - y))
        if table.contentInset.bottom != safe.bottom + 12 {
            table.contentInset.bottom = safe.bottom + 12
            table.verticalScrollIndicatorInsets.bottom = safe.bottom
        }
        loading.center = CGPoint(x: table.frame.midX, y: y + 44)
    }

    @objc private func changed() {
        guard !blocked, open else { return }
        select(picker.selectedSegmentIndex)
        onAction?(sections[tab], nil)
    }

    private func select(_ next: Int, reload: Bool = false, reset: Bool = false) {
        guard sections.indices.contains(next), next != tab || reload else { return }
        let switched = next != tab
        if switched && !reset { offsets[tab] = max(0, table.contentOffset.y) }
        tab = next
        picker.selectedSegmentIndex = next
        table.accessibilityLabel = picker.titleForSegment(at: next)
        table.reloadData()
        if switched || reset {
            table.setContentOffset(CGPoint(x: 0, y: offsets[next] ?? 0), animated: false)
        }
        if model != nil { loading.stopAnimating() }
        else if isShowing { loading.startAnimating() }
    }

    func numberOfSections(in tableView: UITableView) -> Int {
        model == nil ? 0 : (tab == 1 ? 2 : 1)
    }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        guard let model else { return 0 }
        switch tab {
        case 0: return max(1, model.headings.count)
        case 1: return max(1, section == 0 ? model.backlinks.count : model.outgoing.count)
        default: return model.properties.count + (model.history ? 1 : 0)
        }
    }

    func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        guard tab == 1 else { return nil }
        return section == 0 ? "Backlinks" : "Outgoing"
    }

    private func action(_ path: IndexPath) -> (String, Int?)? {
        guard let model else { return nil }
        let i = path.row
        switch tab {
        case 0: return model.headings.indices.contains(i) ? ("heading", i) : nil
        case 1 where path.section == 0: return model.backlinks.indices.contains(i) ? ("backlink", i) : nil
        case 1: return model.outgoing.indices.contains(i) ? ("outgoing", i) : nil
        default: return model.history && i == model.properties.count ? ("history", nil) : nil
        }
    }

    func tableView(_ tableView: UITableView, cellForRowAt path: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "item", for: path)
        guard let model else { return cell }
        let i = path.row
        let op = action(path)?.0
        let property = tab == 2 && op == nil
        var row = UIListContentConfiguration.cell()
        row.directionalLayoutMargins = .init(top: 12, leading: 20, bottom: 12, trailing: 18)
        row.textProperties.font = .preferredFont(forTextStyle: .callout)
        row.textProperties.numberOfLines = property || traitCollection.preferredContentSizeCategory.isAccessibilityCategory ? 0 : 2
        row.textProperties.color = op == nil ? .secondaryLabel : .label
        if property {
            row.text = model.properties[i].label
            row.textProperties.font = .preferredFont(forTextStyle: .footnote)
            row.secondaryText = model.properties[i].value
            row.secondaryTextProperties.font = .preferredFont(forTextStyle: .callout)
            row.secondaryTextProperties.color = .label
            row.secondaryTextProperties.numberOfLines = 0
            row.textToSecondaryTextVerticalPadding = 4
        } else if op == "heading" {
            let heading = model.headings[i]
            row.text = heading.title
            row.directionalLayoutMargins.leading += CGFloat(min(6, max(1, heading.level)) - 1) * 12
            if heading.level == 1 { row.textProperties.font = .preferredFont(forTextStyle: .headline) }
        } else if let op {
            let icon: String
            switch op {
            case "backlink":
                row.text = model.backlinks[i]
                icon = "arrow.up.left"
            case "outgoing":
                let link = model.outgoing[i]
                row.text = link.title
                if link.muted == true { row.textProperties.color = .secondaryLabel }
                icon = "arrow.down.right"
            default:
                row.text = "Version history"
                icon = "clock.arrow.circlepath"
            }
            row.image = UIImage(systemName: icon, withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .medium))
            row.imageProperties.tintColor = .secondaryLabel
            row.imageToTextPadding = 10
        } else {
            row.text = tab == 0 ? "No headings" : path.section == 0 ? "No incoming links" : "No outgoing links"
        }
        cell.contentConfiguration = row
        cell.backgroundColor = .clear
        cell.selectionStyle = op == nil ? .none : .default
        cell.accessibilityIdentifier = "details.\(op ?? (property ? "property" : "empty")).\(i)"
        cell.accessibilityTraits = op == nil ? .staticText : .button
        return cell
    }

    func tableView(_ tableView: UITableView, willSelectRowAt path: IndexPath) -> IndexPath? {
        open && !blocked && action(path) != nil ? path : nil
    }

    func tableView(_ tableView: UITableView, didSelectRowAt path: IndexPath) {
        table.deselectRow(at: path, animated: !UIAccessibility.isReduceMotionEnabled)
        guard open, !blocked, let (op, index) = action(path) else { return }
        onAction?(op, index)
    }

    @objc private func close() {
        guard open else { return }
        drag = nil
        settle(false, velocity: 0)
        onAction?("close", nil)
    }

    override func accessibilityPerformEscape() -> Bool {
        guard open else { return false }
        close()
        return true
    }

    // All travel is measured from the right edge. SidebarTravel expects
    // positive movement toward the reveal, so negate UIKit's x once.
    private var offset: CGFloat { max(0, -(page?.transform.tx ?? 0)) }

    private func reveal() {
        isHidden = false
        shade.isHidden = false
        page?.clipsToBounds = true
        if model == nil { loading.startAnimating() }
    }

    private func rest() {
        isHidden = !open
        accessibilityElementsHidden = !open
        shade.isHidden = !open
        page?.clipsToBounds = open
        page?.accessibilityElementsHidden = open
        if !open { loading.stopAnimating() }
    }

    private func paint(_ x: CGFloat) {
        let progress = min(1, x / max(1, width))
        let shift = CGAffineTransform(translationX: -x, y: 0)
        page?.transform = shift
        page?.layer.cornerRadius = 30 * min(1, progress * 3)
        edge.transform = shift
        edge.layer.shadowOpacity = Float(progress) * 0.13
        shade.transform = shift
        shade.backgroundColor = UIColor.black.withAlphaComponent(progress * 0.09)
        let behind = UIAccessibility.isReduceMotionEnabled ? 0 : 0.18 * width * (1 - progress)
        transform = CGAffineTransform(translationX: behind, y: 0)
    }

    private func interrupt() {
        guard let animator else { return }
        let x = page?.layer.presentation().map { -$0.affineTransform().tx } ?? offset
        self.animator = nil
        animator.stopAnimation(true)
        paint(max(0, x))
    }

    private func settle(_ to: Bool, velocity: CGFloat) {
        interrupt()
        let changed = open != to
        open = to
        if to && changed { page?.endEditing(true) }
        reveal()
        let x: CGFloat = to ? width : 0
        let distance = x - offset
        guard abs(distance) > 0.5, !UIAccessibility.isReduceMotionEnabled else {
            paint(x)
            rest()
            if changed { UIAccessibility.post(notification: .layoutChanged, argument: nil) }
            return
        }
        let initial = CGVector(dx: min(9, max(-4, velocity / distance)), dy: 0)
        let spring = UISpringTimingParameters(dampingRatio: 0.93, initialVelocity: initial)
        let motion = UIViewPropertyAnimator(duration: 0.37, timingParameters: spring)
        motion.isUserInteractionEnabled = true
        motion.addAnimations { [weak self] in self?.paint(x) }
        motion.addCompletion { [weak self, weak motion] _ in
            guard let self, animator === motion else { return }
            animator = nil
            rest()
            if changed { UIAccessibility.post(notification: .layoutChanged, argument: nil) }
        }
        animator = motion
        motion.startAnimation()
    }

    func begin(file: String) -> Bool {
        guard !blocked, file == self.file, !open, width > 0, drag == nil else { return false }
        start()
        return true
    }

    private func start() {
        interrupt()
        reveal()
        drag = offset
    }

    func move(_ delta: CGFloat) {
        guard let drag else { return }
        paint(SidebarTravel.offset(start: drag, delta: -delta, width: width))
    }

    func finish(velocity: CGFloat) {
        guard drag != nil else { return }
        drag = nil
        let target = SidebarTravel.settle(open: open, offset: offset, velocity: -velocity, width: width)
        let changed = target != open
        settle(target, velocity: -velocity)
        if changed { onAction?(target ? "open" : "close", nil) }
    }

    func cancel() {
        guard drag != nil else { return }
        drag = nil
        settle(open, velocity: 0)
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        (open || animator != nil) && drag == nil && !blocked && !UIAccessibility.isVoiceOverRunning
    }

    override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        guard gestureRecognizer === pan else { return super.gestureRecognizerShouldBegin(gestureRecognizer) }
        let velocity = pan.velocity(in: root)
        return (open || animator != nil) && drag == nil && abs(velocity.x) > abs(velocity.y) * 1.12
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        other === table.panGestureRecognizer
    }

    @objc private func swipe() {
        switch pan.state {
        case .began: start(); move(pan.translation(in: root).x)
        case .changed: move(pan.translation(in: root).x)
        case .ended:
            move(pan.translation(in: root).x)
            finish(velocity: pan.velocity(in: root).x)
        case .cancelled, .failed: cancel()
        default: break
        }
    }
}
#endif

#if os(iOS)
import UIKit

/// The host owns the note snapshot and navigation. Both scrolling the rows
/// and tracking a drag stay local, without resizing the editor.
@MainActor
final class DetailsPanel: SidebarDrawer, UITableViewDataSource, UITableViewDelegate {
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

    private let sections = ["outline", "links", "properties"]
    private let picker = UISegmentedControl(items: ["Outline", "Links", "Info"])
    private let dismiss = UIButton(type: .system)
    private let table = UITableView(frame: .zero, style: .plain)
    private let loading = UIActivityIndicatorView(style: .medium)
    private var model: Model?
    private var displayedFile = ""
    private var pending: (model: Model?, detail: String)?
    private var tab = 0
    private var offsets: [Int: CGFloat] = [:]

    init(in root: UIView, page: UIView) {
        super.init(in: root, page: page, right: true)
        accessibilityIdentifier = "details"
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

        layout()
    }

    required init?(coder: NSCoder) { fatalError("Storyboard not supported") }

    func display(file: String, model: Model?, detail: String, open: Bool, blocked: Bool, dark: Bool) {
        update(file: file, open: open, blocked: blocked, dark: dark)
        // An outgoing link opens another note. Keep the old details
        // visible until the moving page has covered them.
        if !open && isShowing && file != displayedFile {
            pending = (model, detail)
        } else {
            pending = nil
            render(model, detail: detail)
        }
    }

    private func render(_ model: Model?, detail: String) {
        let different = displayedFile != file
        displayedFile = file
        let next = sections.firstIndex(of: detail) ?? 0
        let reload = different || self.model != model
        self.model = model
        if different { offsets.removeAll() }
        select(next, reload: reload, reset: different)
    }

    override func reset() {
        pending = nil
        displayedFile = ""
        model = nil
        offsets.removeAll()
        select(0, reload: true, reset: true)
        super.reset()
    }

    override func visibilityChanged(_ visible: Bool) {
        if !visible, let pending {
            self.pending = nil
            render(pending.model, detail: pending.detail)
        }
        if visible && model == nil { loading.startAnimating() }
        else { loading.stopAnimating() }
    }

    override func placeContent(safe: UIEdgeInsets) {
        let available = max(0, width - safe.right)
        let top = safe.top + 7
        picker.frame = CGRect(x: 30, y: top + 6, width: max(0, available - 74), height: 32)
        dismiss.frame = CGRect(x: 14 + available - 52, y: top, width: 44, height: 44)
        let y = top + 54
        table.frame = CGRect(x: 14, y: y, width: available, height: max(0, bounds.height - y))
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
        visibilityChanged(isShowing)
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
}
#endif

#if os(iOS)
import UIKit

/// A native view of the workspace's already flattened tree. The workspace owns
/// disclosure and selection. Scrolling and touch feedback stay entirely local.
@MainActor
final class LibraryList: UIView, UITableViewDataSource, UITableViewDelegate {
    struct Row: Equatable {
        let name: String
        let depth: Int
        let expanded: Bool?
    }

    var onAction: ((String, Int?) -> Void)?

    private let vault = UIButton(type: .system)
    private let name = UILabel()
    private let warningDot = UIView()
    private let compose = UIButton(type: .system)
    private let close = UIButton(type: .system)
    private let search = UIButton(type: .system)
    private let empty = UIButton(type: .system)
    private let table = UITableView(frame: .zero, style: .plain)
    private var rows: [Row] = []
    private var selected: Int?
    var windowInsets = UIEdgeInsets.zero {
        didSet { if windowInsets != oldValue { setNeedsLayout() } }
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor { traits in
            traits.userInterfaceStyle == .dark
                ? UIColor(red: 0.087, green: 0.10, blue: 0.12, alpha: 1)
                : UIColor(red: 0.975, green: 0.975, blue: 0.968, alpha: 1)
        }
        clipsToBounds = true
        accessibilityIdentifier = "library"
        configureVault()
        configure(compose, "note.new", "New note", "square.and.pencil", size: 20)
        configure(close, "close", "Hide sidebar", "xmark", size: 16)
        configure(search, "view.quickOpen", "Quick open", "magnifyingglass", size: 16, showTitle: true)
        configure(empty, "vault.import", "Import folder", "folder.badge.plus", size: 18, showTitle: true)
        empty.isHidden = true
        table.dataSource = self
        table.delegate = self
        table.accessibilityIdentifier = "library.files"
        table.accessibilityLabel = "Vault files"
        table.backgroundColor = .clear
        table.separatorStyle = .none
        table.contentInsetAdjustmentBehavior = .never
        table.automaticallyAdjustsScrollIndicatorInsets = false
        table.insetsContentViewsToSafeArea = false
        table.estimatedRowHeight = 0
        table.sectionHeaderTopPadding = 0
        table.register(FileCell.self, forCellReuseIdentifier: "file")
        table.addGestureRecognizer(UILongPressGestureRecognizer(target: self, action: #selector(held(_:))))
        for item in [vault, compose, close, search, table, empty] as [UIView] {
            addSubview(item)
        }
        updateType()
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self, UITraitLegibilityWeight.self]) {
            (view: LibraryList, _: UITraitCollection) in
            view.updateType()
        }
    }

    required init?(coder: NSCoder) { fatalError("Storyboard not supported") }

    private func configureVault() {
        let icon = UIImage.SymbolConfiguration(pointSize: 12, weight: .semibold)
        let arrow = UIImageView(image: UIImage(systemName: "chevron.down", withConfiguration: icon))
        arrow.tintColor = .secondaryLabel
        arrow.setContentCompressionResistancePriority(.required, for: .horizontal)
        name.textColor = .label
        name.lineBreakMode = .byTruncatingTail
        name.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        warningDot.backgroundColor = .systemRed
        warningDot.layer.cornerRadius = 3.5
        warningDot.isHidden = true
        let dotWidth = warningDot.widthAnchor.constraint(equalToConstant: 7)
        dotWidth.priority = .defaultHigh // UIStackView collapses the hidden dot to zero.
        let title = UIStackView(arrangedSubviews: [name, arrow, warningDot])
        title.alignment = .center
        title.spacing = 6
        title.isUserInteractionEnabled = false
        title.translatesAutoresizingMaskIntoConstraints = false
        vault.configuration = .plain()
        vault.addSubview(title)
        let limit = title.trailingAnchor.constraint(lessThanOrEqualTo: vault.trailingAnchor, constant: -4)
        limit.priority = UILayoutPriority(999)
        NSLayoutConstraint.activate([
            title.leadingAnchor.constraint(equalTo: vault.leadingAnchor, constant: 8),
            limit,
            title.centerYAnchor.constraint(equalTo: vault.centerYAnchor),
            dotWidth,
            warningDot.heightAnchor.constraint(equalToConstant: 7),
        ])
        vault.accessibilityIdentifier = "library.vault"
        vault.accessibilityLabel = "Vault menu"
        vault.configurationUpdateHandler = { button in title.alpha = button.isHighlighted ? 0.48 : 1 }
        vault.addAction(UIAction { [weak self] _ in self?.onAction?("vault", nil) }, for: .touchUpInside)
    }

    private func configure(_ button: UIButton, _ action: String, _ label: String, _ icon: String,
                           size: CGFloat, showTitle: Bool = false) {
        var config = UIButton.Configuration.plain()
        config.baseForegroundColor = button === search || button === close ? .secondaryLabel : .label
        let symbol = UIImage.SymbolConfiguration(pointSize: size, weight: .medium)
        config.image = UIImage(systemName: icon, withConfiguration: symbol)
        config.contentInsets = .zero
        if showTitle {
            config.title = label
            config.titleLineBreakMode = .byTruncatingTail
            config.imagePadding = 9
            config.contentInsets = .init(top: 0, leading: 14, bottom: 0, trailing: 12)
            button.contentHorizontalAlignment = .leading
        }
        if button === search {
            config.background.backgroundColor = .quaternarySystemFill
            config.cornerStyle = .capsule
        }
        button.configuration = config
        button.accessibilityIdentifier = "library." + action
        button.accessibilityLabel = label
        button.addAction(UIAction { [weak self] _ in self?.onAction?(action, nil) }, for: .touchUpInside)
    }

    private func updateType() {
        name.font = UIFontMetrics(forTextStyle: .title2).scaledFont(
            for: .systemFont(ofSize: 22, weight: .semibold), compatibleWith: traitCollection
        )
        let font = UIFont.preferredFont(forTextStyle: .callout, compatibleWith: traitCollection)
        for button in [search, empty] {
            button.configuration?.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer {
                var attributes = $0
                attributes.font = font
                return attributes
            }
        }
        table.rowHeight = max(46, ceil(font.lineHeight) + 22)
        table.reloadData()
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let safe = bounds.inset(by: windowInsets)
        let top = max(58, ceil(name.font.lineHeight) + 18)
        vault.frame = CGRect(x: safe.minX + 12, y: safe.minY, width: max(0, safe.width - 108), height: top)
        compose.frame = CGRect(x: safe.maxX - 96, y: safe.minY, width: 44, height: top)
        close.frame = CGRect(x: safe.maxX - 52, y: safe.minY, width: 44, height: top)
        search.frame = CGRect(x: safe.minX + 14, y: vault.frame.maxY + 2, width: max(0, safe.width - 28),
                              height: max(44, table.rowHeight - 6))
        let y = search.frame.maxY + 8
        empty.frame = CGRect(x: search.frame.minX, y: y, width: search.frame.width, height: table.rowHeight)
        table.frame = CGRect(x: safe.minX, y: y, width: safe.width, height: max(0, bounds.maxY - y))
        let bottom = windowInsets.bottom + 12
        if table.contentInset.bottom != bottom {
            table.contentInset.bottom = bottom
            table.verticalScrollIndicatorInsets.bottom = windowInsets.bottom
        }
    }

    func display(title: String, rows: [Row], selected: Int?, warning: Bool) {
        name.text = title
        vault.accessibilityValue = warning ? "\(title), check sync settings" : title
        vault.accessibilityUserInputLabels = [title, "Vault menu"]
        warningDot.isHidden = !warning
        table.isHidden = rows.isEmpty
        empty.isHidden = !rows.isEmpty
        if self.rows != rows {
            self.rows = rows
            self.selected = selected
            table.reloadData()
        } else { select(selected) }
    }

    func select(_ index: Int?) {
        guard selected != index else { return }
        let previous = selected
        selected = index
        // Keep the pressed cell in place while the page is being prepared.
        // Offscreen cells read the same selection when they are dequeued.
        for row in [previous, index].compactMap({ $0 }) where rows.indices.contains(row) {
            let path = IndexPath(row: row, section: 0)
            (table.cellForRow(at: path) as? FileCell)?.show(rows[row], selected: row == index)
        }
    }

    func reveal(_ index: Int) {
        guard rows.indices.contains(index) else { return }
        layoutIfNeeded()
        table.scrollToRow(at: IndexPath(row: index, section: 0), at: .none, animated: false)
    }

    func clear() {
        display(title: "", rows: [], selected: nil, warning: false)
        table.setContentOffset(.zero, animated: false)
    }

    override func accessibilityPerformEscape() -> Bool {
        onAction?("close", nil)
        return true
    }

    @objc private func held(_ press: UILongPressGestureRecognizer) {
        guard press.state == .began, !table.isDragging,
              let index = table.indexPathForRow(at: press.location(in: table))?.row,
              rows.indices.contains(index) else { return }
        UIImpactFeedbackGenerator(style: .soft).impactOccurred()
        onAction?("actions", index)
    }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { rows.count }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: false)
        guard rows.indices.contains(indexPath.row) else { return }
        onAction?("select", indexPath.row)
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "file", for: indexPath) as! FileCell
        cell.show(rows[indexPath.row], selected: selected == indexPath.row)
        cell.accessibilityIdentifier = "library.row.\(indexPath.row)"
        cell.accessibilityCustomActions = [
            UIAccessibilityCustomAction(name: "Show actions") { [weak self, weak cell] _ in
                guard let self, let cell, let index = self.table.indexPath(for: cell)?.row,
                      self.rows.indices.contains(index) else { return false }
                self.onAction?("actions", index)
                return true
            }
        ]
        return cell
    }
}

@MainActor
private final class FileCell: UITableViewCell {
    private let shape = UIView()
    private let arrow = UIImageView()
    private let title = UILabel()
    private var depth = 0
    private var current = false

    override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
        super.init(style: style, reuseIdentifier: reuseIdentifier)
        selectionStyle = .none
        backgroundColor = .clear
        isAccessibilityElement = true
        shape.layer.cornerCurve = .continuous
        shape.layer.cornerRadius = 13
        arrow.contentMode = .center
        arrow.tintColor = .secondaryLabel
        title.textColor = .label
        title.lineBreakMode = .byTruncatingTail
        contentView.addSubview(shape)
        contentView.addSubview(arrow)
        contentView.addSubview(title)
    }

    required init?(coder: NSCoder) { fatalError("Storyboard not supported") }

    func show(_ row: LibraryList.Row, selected: Bool) {
        depth = min(7, max(0, row.depth))
        current = selected
        title.text = row.name
        let font = UIFont.preferredFont(forTextStyle: .callout, compatibleWith: traitCollection)
        title.font = selected || row.expanded != nil ? .systemFont(ofSize: font.pointSize, weight: .medium) : font
        accessibilityLabel = row.name
        accessibilityTraits = selected ? [.button, .selected] : .button
        if let expanded = row.expanded {
            let icon = UIImage.SymbolConfiguration(pointSize: 12, weight: .semibold)
            arrow.image = UIImage(systemName: expanded ? "chevron.down" : "chevron.forward", withConfiguration: icon)
            accessibilityValue = expanded ? "Expanded folder" : "Collapsed folder"
        } else {
            arrow.image = nil
            accessibilityValue = nil
        }
        updateHighlight()
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let frame = contentView.bounds
        shape.frame = frame.insetBy(dx: 10, dy: 1)
        let inset = min(CGFloat(depth) * 18, max(0, frame.width - 165))
        arrow.frame = CGRect(x: 18 + inset, y: 0, width: 20, height: frame.height)
        let x = 42 + inset
        title.frame = CGRect(x: x, y: 0, width: max(0, frame.width - x - 22), height: frame.height)
    }

    override func setHighlighted(_ highlighted: Bool, animated: Bool) {
        super.setHighlighted(highlighted, animated: animated)
        updateHighlight()
    }

    private func updateHighlight() {
        shape.backgroundColor = isHighlighted ? .secondarySystemFill : current ? .tertiarySystemFill : .clear
    }
}
#endif

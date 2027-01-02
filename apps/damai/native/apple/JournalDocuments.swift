#if os(iOS)
import UIKit

// A lightweight second presentation of the same bounded window. No file
// reads, text detection or Markdown rendering are needed to browse the index.
@MainActor
struct JournalDocuments {
    let title: UIFont
    let preview: UIFont
    let stamp: UIFont
    let date: UIFont
    let height: CGFloat
    let dateHeight: CGFloat
    let days: [String?]

    init(_ chronological: [JournalEntry], traits: UITraitCollection) {
        title = UIFontMetrics(forTextStyle: .body).scaledFont(for: .systemFont(ofSize: 17, weight: .medium), compatibleWith: traits)
        preview = .preferredFont(forTextStyle: .subheadline, compatibleWith: traits)
        stamp = UIFontMetrics(forTextStyle: .caption1).scaledFont(for: .systemFont(ofSize: 12), maximumPointSize: 17, compatibleWith: traits)
        date = .preferredFont(forTextStyle: .footnote, compatibleWith: traits)
        height = max(68, ceil(title.lineHeight) + ceil(preview.lineHeight) + 24)
        dateHeight = ceil(date.lineHeight) + 20
        var prior: Int64?
        days = chronological.reversed().map { item in
            let key = item.event.day
            defer { prior = key }
            return prior == key ? nil : JournalChrome.dateText(item.event)
        }
    }

    var total: CGFloat { CGFloat(days.count) * height + CGFloat(days.compactMap { $0 }.count) * dateHeight }
    func heading(at row: Int) -> CGFloat { days[row] == nil ? 0 : dateHeight }
    func size(at row: Int) -> CGFloat { height + heading(at: row) }
}

final class JournalDocumentRow: UITableViewCell {
    private let day = UILabel()
    private let title = UILabel()
    private let detail = UILabel()
    private let time = UIButton(type: .system)
    private var dayHeight: CGFloat = 0
    private weak var mark: CAShapeLayer?
    private var commands: (() -> Void)?
    private var open: (() -> Void)?

    override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
        super.init(style: style, reuseIdentifier: reuseIdentifier)
        selectionStyle = .none
        backgroundColor = .clear
        for part in [day, title, detail, time] { contentView.addSubview(part) }
        day.textColor = .secondaryLabel
        detail.textColor = .secondaryLabel
        time.contentHorizontalAlignment = .trailing
        time.accessibilityLabel = "Document actions"
        time.addAction(UIAction { [weak self] _ in self?.commands?() }, for: .touchUpInside)
        title.isAccessibilityElement = false
        detail.isAccessibilityElement = false
        isAccessibilityElement = true
        accessibilityTraits = .button
        accessibilityIdentifier = "journal.documentRow"
        accessibilityCustomActions = [UIAccessibilityCustomAction(name: "Document actions") { [weak self] _ in
            self?.commands?()
            return true
        }]
        let tap = UITapGestureRecognizer(target: self, action: #selector(activate(_:)))
        tap.cancelsTouchesInView = false
        let press = UILongPressGestureRecognizer(target: self, action: #selector(held(_:)))
        tap.require(toFail: press)
        contentView.addGestureRecognizer(press)
        contentView.addGestureRecognizer(tap)
    }
    required init?(coder: NSCoder) { fatalError() }
    @objc private func held(_ gesture: UILongPressGestureRecognizer) {
        if gesture.state == .began { commands?() }
    }
    @objc private func activate(_ gesture: UITapGestureRecognizer) {
        let point = gesture.location(in: contentView)
        if point.y >= dayHeight && !time.frame.contains(point) { open?() }
    }
    override func accessibilityActivate() -> Bool { open?(); return true }
    override func setHighlighted(_ highlighted: Bool, animated: Bool) {
        super.setHighlighted(highlighted, animated: animated)
        contentView.alpha = highlighted ? 0.55 : 1
    }

    func indicate() {
        let frame = contentView.bounds.inset(by: UIEdgeInsets(top: dayHeight+1, left: 9, bottom: 1, right: 9))
        let path = UIBezierPath(roundedRect: frame, cornerRadius: 13)
        mark?.removeFromSuperlayer()
        mark = JournalChrome.indicate(in: contentView, path: path.cgPath, focus: self)
    }

    override func prepareForReuse() {
        super.prepareForReuse()
        mark?.removeFromSuperlayer()
    }

    func show(_ entry: JournalEntry, index: Int, style: JournalDocuments,
              open: @escaping () -> Void, commands: @escaping () -> Void) {
        self.open = open
        self.commands = commands
        day.text = style.days[index]
        day.font = style.date
        dayHeight = style.heading(at: index)
        title.font = style.title
        title.text = entry.body.title
        detail.font = style.preview
        detail.text = entry.body.text
        time.titleLabel?.font = style.stamp
        time.setTitle(entry.conflict ? "Versions" : JournalChrome.clock(entry.event), for: .normal)
        time.setTitleColor(entry.conflict ? JournalChrome.action : .secondaryLabel, for: .normal)
        accessibilityLabel = [title.text, detail.text, JournalChrome.dateText(entry.event), time.currentTitle]
            .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let bounds = contentView.bounds
        let inset = max(21, floor((bounds.width - 700) / 2))
        day.frame = CGRect(x: inset, y: 5, width: max(1, bounds.width - 2*inset), height: dayHeight)
        let clock = max(48, ceil(time.intrinsicContentSize.width))
        let y = dayHeight + (bounds.height - dayHeight) / 2
        let width = max(1, bounds.width - 2*inset - clock - 14)
        let name = ceil(title.font.lineHeight), excerpt = ceil(detail.font.lineHeight)
        title.frame = CGRect(x: inset, y: floor(y - name/2 - ((detail.text ?? "").isEmpty ? 0 : (excerpt+3)/2)),
                             width: width, height: name)
        detail.frame = CGRect(x: inset, y: title.frame.maxY + 3, width: width, height: excerpt)
        time.frame = CGRect(x: bounds.width-inset-clock, y: floor(y-22), width: clock, height: 44)
    }
}
#endif

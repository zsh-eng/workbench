import Foundation

#if !os(iOS)
// The app models are nested in UIKit views. Mirror just their initializers
// for the native index test without a simulator.
enum LibraryList {
    struct Row { let name: String; let depth: Int; let expanded: Bool? }
}
enum DetailsPanel {
    struct Model {
        struct Heading { let title: String; let level: Int }
        struct Link { let title: String; let muted: Bool? }
        struct Property { let label: String; let value: String }
        let headings: [Heading]
        let backlinks: [String]
        let outgoing: [Link]
        let properties: [Property]
        let history: Bool
    }
}
#endif

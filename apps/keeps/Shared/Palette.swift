import SwiftUI

// Shared by the Mac gallery and iOS. Match the small red shutter release
// on the camera for focus, selection and progress.
enum Palette {
    static let ink = Color(white: 0.115)
    static let paper = Color(red: 0.961, green: 0.957, blue: 0.941)
    static let shutter = Color(red: 0.79, green: 0.20, blue: 0.105)
    static let landscape = Color(red: 0.34, green: 0.40, blue: 0.365)
}

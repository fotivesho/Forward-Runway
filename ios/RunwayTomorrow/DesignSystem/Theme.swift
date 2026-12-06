import SwiftUI
import UIKit

/// Runway's palette: the same greens as the web app, tuned for light and dark.
/// Colour only carries meaning: green is money in and "fine", red is short, amber is tight.
enum Theme {
    static let brand = Color(light: 0x2E7346, dark: 0x7FD39A)
    static let brandStrong = Color(light: 0x255D39, dark: 0x9BE0B1)
    static let inflow = Color(light: 0x2E7346, dark: 0x7FD39A)
    static let outflow = Color(light: 0xA8502A, dark: 0xF0A37A)
    static let warn = Color(light: 0x865D00, dark: 0xE8C26A)
    static let danger = Color(light: 0xB3261E, dark: 0xFF9A90)
    /// Savings and other money set aside (charts only; never a status).
    static let info = Color(light: 0x2F6690, dark: 0x8EC3EA)
    static let display = Color(light: 0x1F4531, dark: 0xF1E9CF)
    /// Text and symbols on a brand (or amber, red) fill: white on deep green in light mode, deep green-black
    /// on the bright mint of dark mode, so it always reads.
    static let onBrand = Color(light: 0xFFFFFF, dark: 0x0B2014)

    /// The page: warm paper in light mode, deep green-black in dark.
    static let background = Color(light: 0xF6F1E4, dark: 0x0E1611)
    /// Grouped content on the page.
    static let surface = Color(light: 0xFFFCF4, dark: 0x172119)
    static let hairline = Color(light: 0xE2D9C3, dark: 0x2B3B31)

    static func tone(_ tone: RunwayTone) -> Color {
        switch tone {
        case .calm: return brand
        case .tight: return warn
        case .short: return danger
        }
    }
}

/// Mirrors `RunwaySummary.Tone` without importing the engine into every view.
enum RunwayTone {
    case calm, tight, short
}

extension Color {
    /// A colour that follows light and dark mode.
    /// Nonisolated on purpose: SwiftUI can resolve colours on its background render thread (e.g. while
    /// animating a mesh gradient), and a main-actor closure there crashes.
    nonisolated init(light: UInt32, dark: UInt32) {
        self.init(uiColor: UIColor { @Sendable traits in
            UIColor(rgb: traits.userInterfaceStyle == .dark ? dark : light)
        })
    }
}

extension UIColor {
    /// Follows light and dark mode; safe to resolve on any thread (see `Color(light:dark:)`).
    nonisolated static func dynamic(light: UInt32, dark: UInt32) -> UIColor {
        UIColor { @Sendable traits in UIColor(rgb: traits.userInterfaceStyle == .dark ? dark : light) }
    }

    nonisolated convenience init(rgb: UInt32) {
        self.init(
            red: CGFloat((rgb >> 16) & 0xFF) / 255,
            green: CGFloat((rgb >> 8) & 0xFF) / 255,
            blue: CGFloat(rgb & 0xFF) / 255,
            alpha: 1
        )
    }
}

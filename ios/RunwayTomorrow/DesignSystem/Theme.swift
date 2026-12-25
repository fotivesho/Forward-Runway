import SwiftUI
import UIKit

/// Runway's palette: the same greens as the web app, tuned for light and dark.
/// Colour only carries meaning: green is money in and "fine", red is short, amber is tight.
enum Theme {
    static let brand = Color(light: 0x0F743A, dark: 0x63DC8E)
    /// Fills (buttons, bars, lights, chart marks): the vivid green. `brand` stays the deeper green for words.
    static let brandFill = Color(light: 0x4FD47F, dark: 0x63DC8E)
    /// Amber as a fill (bars, dots); `warn` is for words.
    static let warnFill = Color(light: 0xF5A623, dark: 0xFFB547)
    /// The pill on the chosen tab: the logo's deep green in light mode, cream in dark; and the text on it.
    static let ink = Color(light: 0x1F4531, dark: 0xF6F1E4)
    static let onInk = Color(light: 0xFFFFFF, dark: 0x0C110E)
    /// Everyday text: near-black in light mode, cream (never pure white) in dark.
    static let text = Color(light: 0x0F1210, dark: 0xF6F1E4)
    static let brandStrong = Color(light: 0x0B6431, dark: 0x86E6A6)
    static let inflow = Color(light: 0x0F743A, dark: 0x63DC8E)
    static let outflow = Color(light: 0xA24C28, dark: 0xF0A37A)
    /// Money out in "In vs out": neutral, so it isn't read as a category (web --color-flow-out).
    static let flowOut = Color(light: 0xA89C84, dark: 0xA8A08C)
    /// Fixed-cost bars: present, never louder than the green.
    static let barNeutral = Color(light: 0x84998E, dark: 0x7FA08C)
    static let warn = Color(light: 0x8A5300, dark: 0xFFB547)
    static let danger = Color(light: 0xB3261E, dark: 0xFF9A90)
    /// Savings and other money set aside (charts only; never a status).
    static let info = Color(light: 0x2F6690, dark: 0x8EC3EA)
    static let display = Color(light: 0x0F1210, dark: 0xF6F1E4)
    /// Text and symbols on a brand (or amber, red) fill: white on deep green in light mode, deep green-black
    /// on the bright mint of dark mode, so it always reads.
    static let onBrand = Color(light: 0x06140B, dark: 0x06140B)

    /// The page: cream in light mode, a green-leaning near-black in dark.
    static let background = Color(light: 0xF6F1E4, dark: 0x0C110E)
    /// Grouped content on the page.
    static let surface = Color(light: 0xFFFFFF, dark: 0x141B16)
    /// Soft grey for pills, tracks and quiet buttons (web --color-surface-2).
    static let surface2 = Color(light: 0xECE5D3, dark: 0x1C2620)
    static let hairline = Color(light: 0xE6DCC6, dark: 0x26322B)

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

/// The dark green hero card (Activity, Budget, Insights, Plan, Accounts), the same in light and dark mode.
enum HeroInk {
    static let bg = Color(red: 0.122, green: 0.271, blue: 0.192)
    static let line = Color(red: 0.208, green: 0.400, blue: 0.294)
    static let cream = Color(light: 0xFFFFFF, dark: 0xF6F1E4)
    static let soft = Color(red: 0.702, green: 0.722, blue: 0.706)
    static let mint = Color(red: 0.388, green: 0.863, blue: 0.557)
    static let over = Color(red: 1, green: 0.541, blue: 0.478)
    // The group colours (web GROUP_COLOR): home, bills, subscriptions, savings.
    static let home = Color(red: 0.784, green: 0.396, blue: 0.227)
    static let bills = Color(red: 0.851, green: 0.643, blue: 0.255)
    static let subs = Color(red: 0.647, green: 0.545, blue: 0.878)
    static let save = Color(red: 0.435, green: 0.639, blue: 0.839)
}

extension View {
    /// Sets content on the dark green hero card. Everything inside reads in dark mode colours,
    /// so `.secondary`, Theme colours and charts all stay legible.
    func heroCard(padding: CGFloat = 18) -> some View {
        self
            .padding(padding)
            .background(HeroInk.bg, in: .rect(cornerRadius: 28, style: .continuous))
            .environment(\.colorScheme, .dark)
    }
}


// MARK: - Text that follows the iPhone's text size

/// A fixed design size that still grows (and shrinks) with Settings › Display & Brightness › Text Size.
/// Big display numbers grow less, so a hero amount never wraps or pushes the layout apart.
private struct ScaledFont: ViewModifier {
    @ScaledMetric private var size: CGFloat
    private let base: CGFloat
    private let weight: Font.Weight
    private let design: Font.Design

    init(base: CGFloat, weight: Font.Weight, design: Font.Design) {
        self.base = base
        self.weight = weight
        self.design = design
        _size = ScaledMetric(wrappedValue: base, relativeTo: base >= 28 ? .largeTitle : base >= 17 ? .title3 : .body)
    }

    func body(content: Content) -> some View {
        let cap: CGFloat = base >= 28 ? 1.3 : 1.6
        // Titles and big numbers (once the serif) are a heavy, tight sans, as on the website.
        let display = design == .serif
        content.font(.system(size: min(max(size, base * 0.85), base * cap), weight: display ? .heavy : weight, design: display ? .default : design))
            .tracking(display ? -base * 0.03 : 0)
    }
}

extension View {
    /// `.font(.system(size:…))` that respects the user's text size.
    func scaledFont(_ size: CGFloat, weight: Font.Weight = .regular, design: Font.Design = .default) -> some View {
        modifier(ScaledFont(base: size, weight: weight, design: design))
    }
}

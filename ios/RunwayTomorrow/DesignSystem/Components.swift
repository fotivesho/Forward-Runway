import SwiftUI
import RunwayKit

/// A tinted SF Symbol in a soft rounded square, the same shape as every row's `Glyph`.
struct IconBadge: View {
    let symbol: String
    let tint: Color
    var size: CGFloat = 38

    var body: some View {
        Glyph(style: GlyphStyle(symbol: symbol, tint: tint), size: size)
    }
}

/// Rounded "surface" card used for grouped content on every screen.
struct SurfaceCard<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        VStack(spacing: 0) { content }
            .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))
    }
}

/// A section title in the app's display colour.
struct SectionTitle: View {
    let text: String
    var trailing: String? = nil

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(text)
                .font(.title3.weight(.bold))
                .tracking(-0.4)
                .foregroundStyle(Theme.display)
            Spacer()
            if let trailing {
                Text(trailing)
                    .font(.subheadline.weight(.semibold))
                    .monospacedDigit()
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.horizontal, 4)
    }
}

/// Hairline between rows, inset past the icon.
struct RowDivider: View {
    var body: some View {
        Divider().overlay(Theme.hairline).padding(.leading, 64)
    }
}

struct Choice<Value: Hashable>: Identifiable {
    let value: Value
    let label: String
    let symbol: String
    var id: Value { value }
}

/// Icon chips for picking one option: brand-filled when chosen, with a selection tick.
struct ChoiceChips<Value: Hashable>: View {
    let choices: [Choice<Value>]
    @Binding var selection: Value

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal) {
                HStack(spacing: 8) {
                    ForEach(choices) { choice in
                        chip(choice).id(choice.value)
                    }
                }
                .padding(.vertical, 2)
            }
            .scrollIndicators(.hidden)
            // The chosen one is always in view when the editor opens (a card's chip sits past the edge).
            .onAppear { proxy.scrollTo(selection, anchor: .center) }
        }
        .sensoryFeedback(.selection, trigger: selection)
    }

    private func chip(_ choice: Choice<Value>) -> some View {
        let isOn = choice.value == selection
        return Button {
            withAnimation(.snappy(duration: 0.25)) { selection = choice.value }
        } label: {
            Label(choice.label, systemImage: choice.symbol)
                .font(.subheadline.weight(.semibold))
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                .foregroundStyle(isOn ? Theme.onInk : Theme.display)
                .background(isOn ? AnyShapeStyle(Theme.ink) : AnyShapeStyle(Theme.surface2), in: .capsule)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn ? .isSelected : [])
    }
}

/// The big amount at the top of an editor: type dollars, see them large. Updates live as you type.
struct AmountField: View {
    let caption: String
    @Binding var amount: Decimal
    var tint: Color = Theme.display
    /// Bring up the keyboard as soon as it appears.
    var autofocus = false
    @State private var text = ""
    @FocusState private var focused: Bool

    var body: some View {
        VStack(spacing: 6) {
            Text(caption)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.secondary)
            HStack(alignment: .firstTextBaseline, spacing: 2) {
                Text("$")
                    .scaledFont(34, weight: .semibold, design: .serif)
                    .foregroundStyle(.secondary)
                TextField("0", text: $text)
                    .scaledFont(56, weight: .bold, design: .serif)
                    .monospacedDigit()
                    .foregroundStyle(tint)
                    .keyboardType(.decimalPad)
                    .focused($focused)
                    .fixedSize()
            }
            .frame(maxWidth: .infinity)
            .contentShape(.rect)
            .onTapGesture { focused = true }
        }
        .padding(.vertical, 8)
        .onAppear {
            if text.isEmpty, amount != 0 { text = Self.string(amount) }
        }
        .task {
            guard autofocus else { return }
            try? await Task.sleep(for: .milliseconds(400))
            focused = true
        }
        .onChange(of: text) { _, new in
            let clean = Self.sanitize(new)
            if clean != new { text = clean; return }
            let value = Decimal(string: clean) ?? 0
            if value != amount { amount = value }
        }
        .onChange(of: amount) { _, new in
            if (Decimal(string: text) ?? 0) != new { text = new == 0 ? "" : Self.string(new) }
        }
    }

    private static func string(_ value: Decimal) -> String {
        NSDecimalNumber(decimal: value).stringValue
    }

    /// Digits and one decimal point, at most two decimals, no leading zeros. A comma is a decimal point when
    /// two or fewer digits follow it ("12,5"), otherwise a thousands separator ("1,000").
    static func sanitize(_ raw: String) -> String {
        var whole = ""
        var fraction: String?
        let chars = Array(raw)
        for (i, ch) in chars.enumerated() {
            if ch == ",", chars[(i + 1)...].prefix(while: { $0.isNumber }).count > 2 { continue }
            if ch.isASCII, ch.isNumber {
                if fraction != nil {
                    if fraction!.count < 2 { fraction!.append(ch) }
                } else if whole.count < 9 {
                    whole.append(ch)
                }
            } else if (ch == "." || ch == ","), fraction == nil {
                fraction = ""
            }
        }
        while whole.count > 1, whole.hasPrefix("0") { whole.removeFirst() }
        if let fraction { return (whole.isEmpty ? "0" : whole) + "." + fraction }
        return whole
    }
}

/// A soft, glowing backdrop for hero cards, tinted by meaning (brand, amber, red).
struct HeroGlow: View {
    let tint: Color

    var body: some View {
        MeshGradient(
            width: 3, height: 3,
            points: [
                SIMD2<Float>(0, 0), SIMD2<Float>(0.5, 0), SIMD2<Float>(1, 0),
                SIMD2<Float>(0, 0.5), SIMD2<Float>(0.62, 0.38), SIMD2<Float>(1, 0.5),
                SIMD2<Float>(0, 1), SIMD2<Float>(0.5, 1), SIMD2<Float>(1, 1),
            ],
            colors: [
                tint.opacity(0.30), tint.opacity(0.14), Theme.surface,
                tint.opacity(0.12), Theme.surface, tint.opacity(0.10),
                Theme.surface, tint.opacity(0.06), Theme.surface,
            ]
        )
        .overlay(alignment: .topTrailing) {
            Circle()
                .fill(tint.opacity(0.10))
                .frame(width: 180, height: 180)
                .blur(radius: 40)
                .offset(x: 50, y: -60)
        }
        .animation(.smooth, value: tint)
        // Only decoration: the glow spills past its card (clipping hides it, not its touch area),
        // so it must never take taps meant for what sits above it, like Budget's month arrows.
        .allowsHitTesting(false)
    }
}

extension Decimal {
    /// Dollars → whole cents, rounded.
    var cents: Cents {
        Int(NSDecimalNumber(decimal: self * 100).doubleValue.rounded())
    }

    init(cents: Cents) {
        self = Decimal(cents) / 100
    }
}

extension View {
    /// Branded grouped form: warm page, surface rows.
    func runwayForm() -> some View {
        scrollContentBackground(.hidden)
            .background(Theme.background.ignoresSafeArea())
    }
}

/// A brand pill that slides between a few options, on a glass track (like the forecast's 1M / 2M / 3M).
struct PillOption<Value: Hashable>: Hashable {
    let value: Value
    let label: String
}

struct PillSwitch<Value: Hashable>: View {
    let options: [PillOption<Value>]
    @Binding var selection: Value

    @Namespace private var pill

    var body: some View {
        HStack(spacing: 4) {
            ForEach(options, id: \.value) { option in
                let isOn = option.value == selection
                Button {
                    selection = option.value
                } label: {
                    Text(option.label)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(isOn ? Theme.onInk : Color.secondary)
                        .frame(maxWidth: .infinity, minHeight: 36)
                        .background {
                            if isOn {
                                Capsule()
                                    .fill(Theme.ink)
                                    .matchedGeometryEffect(id: "pill", in: pill)
                            }
                        }
                        .contentShape(.capsule)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(isOn ? .isSelected : [])
            }
        }
        .padding(4)
        .glassEffect(.regular, in: .capsule)
        .animation(.spring(response: 0.35, dampingFraction: 0.8), value: selection)
        .sensoryFeedback(.selection, trigger: selection)
    }
}

/// The main action: a brand pill with dark-on-mint (or white-on-green) text, readable in light and dark mode.
/// Replaces the system's prominent glass, whose light text washes out on the mint brand colour in dark mode.
struct BrandButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .fontWeight(.bold)
            .foregroundStyle(Theme.onBrand)
            .padding(.horizontal, 20)
            .padding(.vertical, 13)
            .background(Theme.brandFill, in: .capsule)
            .opacity(isEnabled ? 1 : 0.4)
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .brightness(configuration.isPressed ? -0.05 : 0)
            .animation(.snappy(duration: 0.15), value: configuration.isPressed)
            .contentShape(.capsule)
    }
}

extension ButtonStyle where Self == BrandButtonStyle {
    static var brand: BrandButtonStyle { BrandButtonStyle() }
}

/// A screen with nothing on it yet: what will show here, and the one thing to do about it.
struct EmptyCard: View {
    let symbol: String
    let title: String
    let detail: String
    var action: String? = nil
    var run: (() -> Void)? = nil

    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: symbol)
                .font(.system(size: 24, weight: .semibold))
                .foregroundStyle(Theme.brand)
                .frame(width: 56, height: 56)
                .background(Theme.surface2, in: .circle)
            Text(title)
                .font(.title3.weight(.bold))
                .tracking(-0.4)
                .foregroundStyle(Theme.display)
            Text(detail)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            if let action, let run {
                Button(action, action: run)
                    .buttonStyle(BrandButtonStyle())
                    .padding(.top, 4)
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity)
        .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))
    }
}

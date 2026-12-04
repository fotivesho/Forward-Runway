import SwiftUI
import RunwayKit

/// A tinted SF Symbol in a soft circle: the leading mark on every row.
struct IconBadge: View {
    let symbol: String
    let tint: Color
    var size: CGFloat = 38

    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: size * 0.42, weight: .semibold))
            .foregroundStyle(tint)
            .frame(width: size, height: size)
            .background(tint.opacity(0.14), in: .circle)
            .accessibilityHidden(true)
    }
}

/// Rounded "surface" card used for grouped content on every screen.
struct SurfaceCard<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        VStack(spacing: 0) { content }
            .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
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
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                ForEach(choices) { choice in
                    chip(choice)
                }
            }
            .padding(.vertical, 2)
        }
        .scrollIndicators(.hidden)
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
                .foregroundStyle(isOn ? Color.white : Theme.display)
                .background(isOn ? AnyShapeStyle(Theme.brand.gradient) : AnyShapeStyle(Theme.background), in: .capsule)
                .overlay(Capsule().strokeBorder(isOn ? Color.clear : Theme.hairline, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn ? .isSelected : [])
    }
}

/// The big amount at the top of an editor: type dollars, see them large.
struct AmountField: View {
    let caption: String
    @Binding var amount: Decimal
    var tint: Color = Theme.display
    @FocusState private var focused: Bool

    var body: some View {
        VStack(spacing: 6) {
            Text(caption)
                .font(.footnote.weight(.semibold))
                .textCase(.uppercase)
                .tracking(0.6)
                .foregroundStyle(.secondary)
            HStack(alignment: .firstTextBaseline, spacing: 2) {
                Text("$")
                    .font(.system(size: 34, weight: .semibold, design: .rounded))
                    .foregroundStyle(.secondary)
                TextField("0", value: $amount, format: .number.precision(.fractionLength(0...2)).grouping(.automatic))
                    .font(.system(size: 56, weight: .bold, design: .rounded))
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

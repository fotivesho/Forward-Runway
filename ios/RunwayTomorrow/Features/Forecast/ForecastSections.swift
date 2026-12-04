import SwiftUI
import RunwayKit

/// Three facts under the chart: the low point, the next payday, where you end up.
struct StatTiles: View {
    let model: ForecastViewModel

    var body: some View {
        if let s = model.summary, let today = model.today {
            HStack(spacing: 10) {
                tile(
                    title: "Lowest",
                    value: Format.dollars(s.lowest.cents),
                    detail: Format.relative(s.lowest.date, from: today),
                    tint: s.lowest.cents < s.floorCents ? Theme.danger : nil
                )
                tile(
                    title: "Next pay",
                    value: s.nextPayday.map { Format.shortDate($0) } ?? "None",
                    detail: s.nextPayday.map { "in \(today.days(until: $0)) days" } ?? "in \(s.horizonDays) days"
                )
                tile(
                    title: model.horizon.endLabel,
                    value: Format.dollars(s.endingCashCents),
                    detail: Format.signedDollars(s.endingCashCents - s.startingCashCents)
                )
            }
        }
    }

    private func tile(title: String, value: String, detail: String, tint: Color? = nil) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
            Text(value)
                .font(.system(.title3, design: .rounded).weight(.bold))
                .monospacedDigit()
                .foregroundStyle(tint ?? Theme.display)
                .contentTransition(.numericText())
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            Text(detail)
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

/// What's next: one row shape (icon, name, a few words, amount).
struct ComingUpList: View {
    let items: [ForecastItem]
    let today: Day
    @State private var expanded = false

    private var shown: [ForecastItem] { expanded ? items : Array(items.prefix(8)) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Coming up")
                .font(.title3.weight(.bold))
                .foregroundStyle(Theme.display)
                .padding(.horizontal, 4)

            if items.isEmpty {
                Text("Nothing scheduled.")
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(16)
                    .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
            } else {
                VStack(spacing: 0) {
                    ForEach(Array(shown.enumerated()), id: \.element.id) { index, item in
                        row(item)
                        if index < shown.count - 1 {
                            Divider().overlay(Theme.hairline).padding(.leading, 64)
                        }
                    }
                    if items.count > 8 {
                        Divider().overlay(Theme.hairline)
                        Button {
                            withAnimation(.snappy) { expanded.toggle() }
                        } label: {
                            Label(expanded ? "Show less" : "Show more", systemImage: expanded ? "chevron.up" : "chevron.down")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(Theme.brand)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 12)
                                .contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                        .sensoryFeedback(.selection, trigger: expanded)
                    }
                }
                .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
            }
        }
    }

    private func caption(_ item: ForecastItem) -> String {
        let when = Format.relative(item.date, from: today)
        if item.kind == .cardPurchase { return when + " · on card, paid with the statement" }
        if item.sourceId == "everyday" { return when }
        return item.isEstimate && item.source != .oneTime ? when + " · estimate" : when
    }

    private func row(_ item: ForecastItem) -> some View {
        HStack(spacing: 12) {
            Image(systemName: item.symbolName)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(item.tint)
                .frame(width: 38, height: 38)
                .background(item.tint.opacity(0.14), in: .circle)
            VStack(alignment: .leading, spacing: 2) {
                Text(item.label)
                    .font(.body.weight(.semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                Text(caption(item))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            Spacer(minLength: 8)
            if item.kind == .cardPurchase {
                Text(Format.dollars(abs(item.postings.first?.deltaCents ?? 0)))
                    .font(.body.weight(.semibold))
                    .monospacedDigit()
                    .foregroundStyle(.secondary)
            } else {
                Text(Format.signedDollars(item.cashEffectCents))
                    .font(.body.weight(.semibold))
                    .monospacedDigit()
                    .foregroundStyle(item.cashEffectCents > 0 ? Theme.inflow : .primary)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .accessibilityElement(children: .combine)
    }
}

/// 1M / 2M / 3M: a brand-coloured pill that slides between options, on a glass track.
struct HorizonSwitch: View {
    let selection: Horizon
    let onChange: (Horizon) -> Void

    @Namespace private var pill

    var body: some View {
        HStack(spacing: 4) {
            ForEach(Horizon.allCases) { h in
                let isOn = h == selection
                Button {
                    onChange(h)
                } label: {
                    Text(h.label)
                        .font(.subheadline.weight(.semibold))
                        .monospacedDigit()
                        .foregroundStyle(isOn ? Color.white : Color.secondary)
                        .frame(maxWidth: .infinity, minHeight: 36)
                        .background {
                            if isOn {
                                Capsule()
                                    .fill(Theme.brand.gradient)
                                    .shadow(color: Theme.brand.opacity(0.3), radius: 6, y: 2)
                                    .matchedGeometryEffect(id: "pill", in: pill)
                            }
                        }
                        .contentShape(.capsule)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(h.endLabel.replacingOccurrences(of: "In ", with: ""))
                .accessibilityAddTraits(isOn ? .isSelected : [])
            }
        }
        .padding(4)
        .glassEffect(.regular, in: .capsule)
        .animation(.spring(response: 0.35, dampingFraction: 0.8), value: selection)
    }
}

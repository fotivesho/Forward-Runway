import SwiftUI
import RunwayKit

/// The hero: the lowest your cash gets ahead, and how far that is from your minimum. While you scrub the chart it becomes that day's balance.
struct RunwayHeadline: View {
    let model: ForecastViewModel

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let point = model.selectedPoint, let today = model.today {
                scrubbing(point, today: today)
            } else if let runway = model.runway {
                runwayView(runway)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .animation(.snappy(duration: 0.25), value: model.selectedDay)
    }

    // MARK: Lowest ahead (same as the website's Plan hero)

    @ViewBuilder
    private func runwayView(_ s: RunwaySummary) -> some View {
        if let low = model.lowestPoint {
            let below = low.cents < model.floorCents
            Text("Lowest in \(model.horizon.rawValue) days")
                .font(.footnote.weight(.semibold))
                .textCase(.uppercase)
                .tracking(0.6)
                .foregroundStyle(.secondary)

            Text(Format.dollars(low.cents))
                .scaledFont(64, weight: .bold, design: .serif)
                .monospacedDigit()
                .contentTransition(.numericText(value: low.dollars))
                .foregroundStyle(below ? Theme.warn : Theme.display)
                .minimumScaleFactor(0.6)
                .lineLimit(1)

            HStack(spacing: 4) {
                Text(below ? "\(Format.dollars(model.floorCents - low.cents)) under your minimum" : "\(Format.dollars(low.cents - model.floorCents)) above your minimum")
                    .fontWeight(.semibold)
                    .foregroundStyle(below ? Theme.warn : Theme.brand)
                Text("· \(Format.shortDate(low.day))").foregroundStyle(.secondary)
            }
            .font(.callout)
            if model.lowWhy.count > 1 { whyLow(low, below: below) }
        }
    }

    /// The same breakdown as the website's Plan hero: from today's cash to the lowest day, adding up exactly.
    private func whyLow(_ low: BalancePoint, below: Bool) -> some View {
        DisclosureGroup {
            VStack(spacing: 6) {
                ForEach(model.lowWhy, id: \.key) { r in
                    HStack {
                        Text(r.label + (r.key == "everyday" ? " (estimate)" : "")).foregroundStyle(.secondary)
                        Spacer(minLength: 8)
                        Text((r.key == "start" ? "" : r.cents > 0 ? "+" : "−") + Format.dollars(abs(r.cents)))
                            .fontWeight(.semibold)
                            .monospacedDigit()
                            .foregroundStyle(r.key != "start" && r.cents > 0 ? Theme.brand : Theme.display)
                    }
                }
                Divider().overlay(Theme.hairline)
                HStack {
                    Text("Lowest, \(Format.shortDate(low.day))").fontWeight(.bold)
                    Spacer()
                    Text(Format.dollars(model.lowWhy.reduce(0) { $0 + $1.cents }))
                        .fontWeight(.bold)
                        .monospacedDigit()
                        .foregroundStyle(below ? Theme.warn : Theme.display)
                }
            }
            .font(.footnote)
            .padding(.top, 8)
        } label: {
            Text("Why it gets this low by \(Format.shortDate(low.day))")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Theme.display)
        }
        .tint(.secondary)
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(Theme.surface.opacity(0.6), in: .rect(cornerRadius: 16, style: .continuous))
        .padding(.top, 6)
    }

    // MARK: Scrubbing

    @ViewBuilder
    private func scrubbing(_ p: BalancePoint, today: Day) -> some View {
        Text(today == p.day ? "Today" : Format.weekdayDate(p.day))
            .font(.footnote.weight(.semibold))
            .textCase(.uppercase)
            .tracking(0.6)
            .foregroundStyle(.secondary)

        Text(Format.dollars(p.cents))
            .scaledFont(64, weight: .bold, design: .serif)
            .monospacedDigit()
            .contentTransition(.numericText(value: p.dollars))
            .foregroundStyle(p.cents < model.floorCents ? Theme.danger : Theme.display)
            .minimumScaleFactor(0.6)
            .lineLimit(1)

        Text(dayLine(p))
            .font(.callout)
            .foregroundStyle(.secondary)
            .lineLimit(1)
    }

    private func dayLine(_ p: BalancePoint) -> String {
        if p.items.isEmpty { return "No bills or pay" }
        let parts = p.items.prefix(2).map { "\($0.label) \(Format.signedDollars($0.cashEffectCents))" }
        let more = p.items.count > 2 ? " · +\(p.items.count - 2) more" : ""
        return parts.joined(separator: " · ") + more
    }
}

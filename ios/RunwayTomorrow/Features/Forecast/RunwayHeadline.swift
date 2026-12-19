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
        }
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

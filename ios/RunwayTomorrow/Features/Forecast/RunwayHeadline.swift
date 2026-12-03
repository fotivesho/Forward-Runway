import SwiftUI
import RunwayKit

/// The hero: how many days of runway you have. While you scrub the chart it becomes that day's balance.
struct RunwayHeadline: View {
    let model: ForecastViewModel

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let point = model.selectedPoint, let today = model.today {
                scrubbing(point, today: today)
            } else if let summary = model.summary {
                runway(summary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .animation(.snappy(duration: 0.25), value: model.selectedDay)
    }

    // MARK: Runway

    @ViewBuilder
    private func runway(_ s: RunwaySummary) -> some View {
        Text(eyebrow(s))
            .font(.footnote.weight(.semibold))
            .textCase(.uppercase)
            .tracking(0.6)
            .foregroundStyle(Theme.tone(model.tone))

        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(daysText(s))
                .font(.system(size: 64, weight: .bold, design: .rounded))
                .monospacedDigit()
                .contentTransition(.numericText(value: Double(s.daysAboveFloor ?? s.horizonDays)))
                .foregroundStyle(Theme.display)
            Text(s.daysAboveFloor == 1 ? "day" : "days")
                .font(.title2.weight(.semibold))
                .foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(daysText(s)) days of runway")

        Text(sentence(s))
            .font(.callout)
            .foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func eyebrow(_ s: RunwaySummary) -> String {
        switch s.tone {
        case .calm: return "Runway"
        case .tight: return "Runway · getting tight"
        case .short: return "Runway · cash runs short"
        }
    }

    private func daysText(_ s: RunwaySummary) -> String {
        if let days = s.daysAboveFloor { return "\(days)" }
        return "\(s.horizonDays)+"
    }

    private func sentence(_ s: RunwaySummary) -> String {
        let cushion = Format.dollars(s.floorCents)
        if let out = s.firstNegative {
            return "Cash runs out \(Format.shortDate(out)) unless something changes."
        }
        if let under = s.firstBelowFloor {
            return "Then it dips under your \(cushion) cushion on \(Format.shortDate(under)). Lowest \(Format.dollars(s.lowest.cents))."
        }
        return "Above your \(cushion) cushion the whole way. Lowest \(Format.dollars(s.lowest.cents)) on \(Format.shortDate(s.lowest.date))."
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
            .font(.system(size: 64, weight: .bold, design: .rounded))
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

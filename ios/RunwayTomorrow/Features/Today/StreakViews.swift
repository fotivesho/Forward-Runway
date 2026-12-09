import SwiftUI
import RunwayKit

/// Your last days against each morning's limit, as the website's row under Day by day: a ✓ for a day
/// under (gold for a lean day kept), "+$" for a day over, today dashed until it's over.
struct StreakRow: View {
    let past: [Streaks.DayResult]
    let best: Int
    @State private var showingInfo = false
    @State private var picked: Streaks.DayResult?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                Text(past.count >= 3 ? "Last \(past.count)" : "Streak")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                HStack(spacing: 5) {
                    ForEach(past) { r in
                        Button { withAnimation(.snappy) { picked = picked == r ? nil : r } } label: { box(r) }
                            .buttonStyle(.plain)
                    }
                    if past.count < 7 {
                        Text("today")
                            .font(.system(size: 9, weight: .semibold))
                            .foregroundStyle(Theme.brand)
                            .frame(maxWidth: .infinity, minHeight: 28)
                            .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Theme.brand.opacity(0.5), style: StrokeStyle(lineWidth: 1, dash: [3, 3])))
                    }
                    ForEach(0..<max(0, 6 - past.count), id: \.self) { _ in
                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .fill(Theme.surface)
                            .frame(maxWidth: .infinity, minHeight: 28)
                    }
                }
                if best >= 5 {
                    Text("best \(best)")
                        .font(.caption2)
                        .foregroundStyle(.tertiary)
                }
                Button { showingInfo = true } label: {
                    Image(systemName: "info.circle").font(.footnote).foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("About your last days")
                .popover(isPresented: $showingInfo) {
                    Text("A ✓ is a day you stayed under that morning's limit (gold: a lean day kept). Bills, plans already set aside and excluded charges don't count. A day over is spread across the next ones, and a single day never resets the count.")
                        .font(.footnote)
                        .padding()
                        .frame(width: 280)
                        .presentationCompactAdaptation(.popover)
                }
            }
            if let r = picked {
                let diff = abs(r.limitCents - r.spentCents)
                HStack(spacing: 6) {
                    Text("\(r.date.date().formatted(.dateTime.weekday(.abbreviated))) \(r.date.short)").fontWeight(.semibold).foregroundStyle(.primary)
                    Text("·").foregroundStyle(.tertiary)
                    Text("limit \(Text(Format.dollars(r.limitCents)).fontWeight(.semibold).foregroundStyle(.primary))")
                    Text("·").foregroundStyle(.tertiary)
                    Text("spent \(Text(Format.dollars(r.spentCents)).fontWeight(.semibold).foregroundStyle(.primary))")
                    Text("·").foregroundStyle(.tertiary)
                    Text(r.under ? "\(Format.dollars(diff)) under\(r.lean ? " · lean day kept" : "")" : "\(Format.dollars(diff)) over")
                        .fontWeight(.semibold)
                        .foregroundStyle(r.under ? (r.lean ? Theme.warn : Theme.brand) : Theme.outflow)
                }
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.surface, in: .rect(cornerRadius: 12, style: .continuous))
                .transition(.opacity)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Your last days")
    }

    private func box(_ r: Streaks.DayResult) -> some View {
        let color: Color = r.under ? (r.lean ? Theme.warn : Theme.brand) : Theme.outflow
        let over = ForecastEngine.jsRound(Double(r.spentCents - r.limitCents) / 100)
        return Text(r.under ? "✓" : "+\(over)")
            .font(.system(size: 11, weight: .bold))
            .monospacedDigit()
            .foregroundStyle(color)
            .frame(maxWidth: .infinity, minHeight: 28)
            .background(color.opacity(0.16), in: .rect(cornerRadius: 8, style: .continuous))
            .overlay {
                if picked == r { RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(color, lineWidth: 1.5) }
            }
            .accessibilityLabel("\(r.date.short): \(r.under ? "under" : "over") (spent \(Format.dollars(r.spentCents)) of \(Format.dollars(r.limitCents)))")
    }
}

/// Sundays: the week in one card, as on the website. Days under, Monday to Sunday, and what you kept.
struct WeekRecapCard: View {
    let week: Streaks.WeekRecap
    let today: Day
    /// The week's good news from "noticed", if any.
    var win: Noticed? = nil

    private let letters = ["M", "T", "W", "T", "F", "S", "S"]

    var body: some View {
        if week.days.count >= 3 {
            let kept = week.limitCents - week.spentCents
            VStack(spacing: 12) {
                HStack(alignment: .firstTextBaseline) {
                    Text("Your week").font(.headline).foregroundStyle(Theme.display)
                    Spacer()
                    Text("\(week.from.short) – \(today.short)").font(.caption).foregroundStyle(.secondary)
                }
                VStack(spacing: 2) {
                    Text("Days under your limit").font(.caption).foregroundStyle(.secondary)
                    Text("\(week.under) of \(week.days.count)")
                        .font(.system(size: 44, weight: .bold, design: .serif))
                        .monospacedDigit()
                        .foregroundStyle(Theme.display)
                }
                HStack(spacing: 6) {
                    ForEach(0..<7, id: \.self) { i in
                        let r = week.days.first { ($0.date.weekday + 6) % 7 == i }
                        let color: Color? = r.map { $0.under ? ($0.lean ? Theme.warn : Theme.brand) : Theme.outflow }
                        Text(letters[i])
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(color ?? Color.secondary.opacity(0.6))
                            .frame(maxWidth: .infinity, minHeight: 30)
                            .background((color ?? Theme.hairline).opacity(color == nil ? 0.5 : 0.16), in: .rect(cornerRadius: 9, style: .continuous))
                    }
                }
                .frame(maxWidth: 300)
                if week.limitCents > 0 {
                    HStack(spacing: 4) {
                        Text("Spent \(Format.dollars(week.spentCents)) of \(Format.dollars(week.limitCents))")
                            .foregroundStyle(.secondary)
                        if kept > 0 {
                            Text("· \(Format.dollars(kept)) kept").foregroundStyle(Theme.brand)
                        }
                    }
                    .font(.caption)
                }
                if let win {
                    HStack(spacing: 8) {
                        Text(win.title).font(.subheadline).foregroundStyle(.primary)
                        Spacer(minLength: 8)
                        Text(win.stat)
                            .font(.system(.subheadline, design: .serif).weight(.bold))
                            .monospacedDigit()
                            .foregroundStyle(Theme.brand)
                    }
                    .padding(.top, 10)
                    .overlay(alignment: .top) { Rectangle().fill(Theme.hairline).frame(height: 0.5) }
                }
            }
            .padding(18)
            .frame(maxWidth: .infinity)
            .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
        }
    }
}

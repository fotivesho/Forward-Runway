import SwiftUI
import RunwayKit

/// Your last days against each morning's limit, as the website's row under Day by day: a ✓ for a day
/// under (gold for under on a needs-only day), "+$" for a day over, today dashed until it's over.
struct StreakRow: View {
    let past: [Streaks.DayResult]
    let best: Int
    /// A day, tapped: opens it (by category, against its limit) with every day further back.
    var open: (Day) -> Void = { _ in }
    @State private var showingInfo = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                // The days the strip covers, so its ticks never read as days still to come.
                Text(past.count >= 3 ? "\(past[0].date.short)–\(past[0].date.month == past[past.count - 1].date.month ? "\(past[past.count - 1].date.dayOfMonth)" : past[past.count - 1].date.short)" : "Streak")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                HStack(spacing: 5) {
                    ForEach(past) { r in
                        Button { open(r.date) } label: { box(r) }
                            .buttonStyle(.plain)
                    }
                    if past.count < 7 {
                        Text("today")
                            .scaledFont(9, weight: .semibold)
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
                    Text("best \(best) days")
                        .font(.caption2)
                        .foregroundStyle(.tertiary)
                }
                Button { showingInfo = true } label: {
                    Image(systemName: "info.circle").font(.footnote).foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("About your last days")
                .popover(isPresented: $showingInfo) {
                    Text("A ✓ is a day you stayed under that morning's limit (gold: under on a needs-only day). Bills, plans already set aside and excluded charges don't count. A day over is spread across the next ones, and a single day never resets the count.")
                        .font(.footnote)
                        .padding()
                        .frame(width: 280)
                        .presentationCompactAdaptation(.popover)
                }
            }
            if past.contains(where: { $0.lean || !$0.under }) {
                HStack(spacing: 10) {
                    Text("✓ under").foregroundStyle(Theme.brand)
                    if past.contains(where: { $0.under && $0.lean }) {
                        Text("✓ under, on a needs-only day").foregroundStyle(Theme.warn)
                    }
                    if past.contains(where: { !$0.under }) {
                        Text("+$ over").foregroundStyle(Theme.outflow)
                    }
                }
                .font(.caption2.weight(.medium))
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Your last days")
    }

    private func box(_ r: Streaks.DayResult) -> some View {
        let color: Color = r.under ? (r.lean ? Theme.warn : Theme.brand) : Theme.outflow
        let over = ForecastEngine.jsRound(Double(r.spentCents - r.limitCents) / 100)
        return Text(r.under ? "✓" : "+\(over)")
            .scaledFont(11, weight: .bold)
            .monospacedDigit()
            .foregroundStyle(color)
            .frame(maxWidth: .infinity, minHeight: 28)
            .background(color.opacity(0.16), in: .rect(cornerRadius: 8, style: .continuous))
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
                        .scaledFont(44, weight: .bold, design: .serif)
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

/// A day of your streak, opened (the website's StreakSheet): what you spent it on, by category, against that
/// morning's limit, and every day further back (about six months) to tap through.
struct StreakSheet: View {
    struct Start: Identifiable { let day: Day; var id: Day { day } }

    let input: EngineInput
    let logs: [LimitLog]
    let run: Int
    @State var date: Day
    @Environment(\.dismiss) private var dismiss
    @State private var history: Streaks.History?
    @State private var openCategory: String?

    private static let months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    dayCard
                    if let history { everyDay(history) } else { ProgressView().frame(maxWidth: .infinity) }
                }
                .padding(20)
            }
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle("Your streak")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .task {
            // Six months of days: worked out off the main thread.
            let input = input, logs = logs
            history = await Task.detached(priority: .userInitiated) { Streaks.history(input, logs: logs) }.value
        }
    }

    // MARK: The day

    private var dayCard: some View {
        let day = history?.results.first { $0.date == date }
        let parts = Streaks.daySpend(input, date: date)
        let spent = day?.spentCents ?? parts.reduce(0) { $0 + $1.cents }
        let limit = day?.limitCents ?? 0
        let scale = Double(max(limit, spent, 1))
        return VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                Text("\(date.date().formatted(.dateTime.weekday(.abbreviated))) \(date.short)").font(.subheadline.weight(.bold))
                Spacer()
                if let day {
                    Text(day.under ? "✓ \(Format.dollars(max(0, day.limitCents - day.spentCents))) under\(day.lean ? " · needs-only day" : "")" : "\(Format.dollars(day.spentCents - day.limitCents)) over")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(day.under ? (day.lean ? Theme.warn : Theme.brand) : Theme.outflow)
                }
            }
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(Format.dollars(spent)).scaledFont(30, weight: .bold, design: .serif).monospacedDigit().foregroundStyle(Theme.display)
                Text(day != nil ? "of \(Format.dollars(limit)) limit" : "spent · no limit written down that day")
                    .font(.subheadline).foregroundStyle(.secondary)
            }
            // Each category's share, against that morning's limit (the line).
            GeometryReader { g in
                ZStack(alignment: .leading) {
                    Capsule().fill(Theme.hairline.opacity(0.5))
                    HStack(spacing: 2) {
                        ForEach(parts) { p in
                            Rectangle().fill(tint(p.category))
                                .frame(width: max(2, g.size.width * Double(spent) / scale * Double(p.cents) / Double(max(spent, 1)) - 2))
                        }
                    }
                    .clipShape(Capsule())
                    if day != nil {
                        Capsule().fill(Theme.display).frame(width: 2, height: 18).offset(x: g.size.width * Double(limit) / scale - 1)
                    }
                }
            }
            .frame(height: 12)
            if parts.isEmpty {
                Text("No everyday spending that day.").font(.subheadline).foregroundStyle(.secondary)
            } else {
                VStack(spacing: 0) {
                    ForEach(parts) { p in
                        categoryRow(p, limit: limit)
                        if p.id != parts.last?.id { Divider().overlay(Theme.hairline) }
                    }
                }
            }
            Text("Only everyday spending counts. Bills, plans already set aside and excluded charges don't.")
                .font(.caption2).foregroundStyle(.tertiary)
        }
        .padding(16)
        .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
    }

    private func categoryRow(_ p: Streaks.DaySpend, limit: Cents) -> some View {
        let open = openCategory == p.category
        return VStack(alignment: .leading, spacing: 6) {
            Button { withAnimation(.snappy) { openCategory = open ? nil : p.category } } label: {
                HStack(spacing: 10) {
                    Glyph(style: CategoryStyle.of(p.category) ?? CategoryStyle.shopping, size: 26)
                    Text(p.category).font(.subheadline.weight(.semibold)).lineLimit(1)
                    Spacer(minLength: 4)
                    Text([p.items.count > 1 ? "\(p.items.count) buys" : nil, limit > 0 ? "\(Int((Double(p.cents) / Double(limit) * 100).rounded()))% of limit" : nil].compactMap { $0 }.joined(separator: " · "))
                        .font(.caption).foregroundStyle(.tertiary)
                    Text(Format.dollars(p.cents)).font(.subheadline.weight(.semibold)).monospacedDigit()
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            if open {
                ForEach(p.items) { it in
                    HStack {
                        Text(it.description).lineLimit(1)
                        Spacer()
                        Text(Format.dollars(it.cents)).monospacedDigit()
                    }
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .padding(.leading, 36)
                }
            }
        }
        .padding(.vertical, 8)
    }

    private func tint(_ category: String) -> Color { (CategoryStyle.of(category) ?? CategoryStyle.shopping).tint }

    // MARK: Every day

    private func everyDay(_ h: Streaks.History) -> some View {
        let byDate = Dictionary(h.results.map { ($0.date, $0) }, uniquingKeysWith: { a, _ in a })
        let today = input.today
        var months: [Day] = []
        var m = Day(year: today.year, month: today.month, day: 1)
        let first = h.results.first?.date ?? today.adding(days: -1)
        while m.year * 12 + m.month >= first.year * 12 + first.month {
            months.append(m)
            m = m.adding(months: -1)
        }
        let columns = Array(repeating: GridItem(.flexible(), spacing: 4), count: 7)
        return VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                Text("Every day").font(.headline)
                Spacer()
                Text("\(h.under) of \(h.of) days under · best \(h.best)").font(.caption).foregroundStyle(.secondary)
            }
            LazyVGrid(columns: columns, spacing: 4) {
                ForEach(Array(["M", "T", "W", "T", "F", "S", "S"].enumerated()), id: \.offset) { _, d in
                    Text(d).font(.caption2.weight(.semibold)).foregroundStyle(.tertiary)
                }
            }
            ForEach(months, id: \.self) { start in
                let inMonth = h.results.filter { $0.date.year == start.year && $0.date.month == start.month }
                let lead = (start.weekday + 6) % 7
                let count = start.adding(months: 1).adding(days: -1).dayOfMonth
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text(Self.months[start.month - 1] + (start.year != today.year ? " \(start.year)" : "")).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                        Spacer()
                        if !inMonth.isEmpty, months.count > 1 {
                            Text("\(inMonth.filter(\.under).count) of \(inMonth.count) under").font(.caption).foregroundStyle(.tertiary)
                        }
                    }
                    LazyVGrid(columns: columns, spacing: 4) {
                        ForEach(0..<(lead + count), id: \.self) { i in
                            if i < lead {
                                Color.clear.frame(height: 1)
                            } else {
                                let d = Day(year: start.year, month: start.month, day: i - lead + 1)
                                dayCell(d, byDate[d], today: today)
                            }
                        }
                    }
                }
            }
            Text("A ✓ is a day under that morning's limit (gold: under on a needs-only day). A number with no colour is a day with no limit written down.")
                .font(.caption2).foregroundStyle(.tertiary)
        }
    }

    private func dayCell(_ d: Day, _ r: Streaks.DayResult?, today: Day) -> some View {
        let color: Color = r.map { $0.under ? ($0.lean ? Theme.warn : Theme.brand) : Theme.outflow } ?? .secondary
        return Button { withAnimation(.snappy) { date = d; openCategory = nil } } label: {
            Text(r?.under == true ? "✓" : "\(d.dayOfMonth)")
                .scaledFont(11, weight: .bold)
                .foregroundStyle(r == nil ? Color.secondary : color)
                .frame(maxWidth: .infinity)
                .aspectRatio(1, contentMode: .fit)
                .background((r == nil ? Theme.surface : color.opacity(0.16)), in: .rect(cornerRadius: 7, style: .continuous))
                .overlay { if d == date { RoundedRectangle(cornerRadius: 7, style: .continuous).strokeBorder(Theme.display, lineWidth: 2) } }
        }
        .buttonStyle(.plain)
        .disabled(d >= today)
        .opacity(d >= today ? 0.3 : 1)
        .accessibilityLabel("\(d.short)\(r.map { $0.under ? ": under" : ": over" } ?? "")")
    }
}

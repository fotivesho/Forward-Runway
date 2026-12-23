import Foundation
import SwiftData
import SwiftUI
import RunwayKit

/// Plan › Days, as on the website: every day ahead, one quiet line each (the day, its limit, and where your
/// balance lands if you keep to your limits). Tap a day for the rest: why the limit is what it is, bills
/// and paychecks, how your last six of that weekday went, and where you'd land at your usual pace.
/// Every number comes from PlanDays (the web's plan-days.ts).
struct DayByDayCard: View {
    let days: PlanDays
    let forecastDays: [BalancePoint]
    let floorCents: Cents
    let today: Day
    let transactions: [OneTimeTransaction]
    /// The chart's lowest day (usual pace), so the table marks the same day.
    var lowDate: Day? = nil
    /// Pay periods and plans, to say where a small limit's pay period went (as on the website).
    var limits: DayLimits? = nil
    /// Card bills as the card's sheet says them (forecast-view.tsx sheetBills).
    var sheetBills: [SheetBill] = []
    /// Cash in checking now, for the Today row's note.
    var startingCash: Cents? = nil
    /// The card bill and the month's budgets, as pills (the website's nudges).
    var nudges: [BudgetPill] = []

    @Environment(\.modelContext) private var context
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @AppStorage("rt.low") private var lowMemory = Data()
    @AppStorage(PlanStore.key) private var plansData = Data()
    @AppStorage(DayRoomStore.key) private var roomData = Data()
    @State private var roomDone: String?
    @State private var open: Day?
    @State private var all = false
    @State private var showInfo = false
    @State private var slip: Cents?
    @State private var moved: String?

    private var shown: [PlanDayRow] {
        if all { return days.rows }
        let short = Set(days.short)
        return days.rows.filter { short.contains($0.date) }
    }

    private func isLow(_ r: PlanDayRow) -> Bool { lowDate.map { r.date == $0 } ?? r.low }

    /// forecast-view.tsx RoomCard / RoomUndo: a weekday that keeps running over is offered more room from the
    /// other days (nothing changes unless you say yes), and a weekday you gave more room can go back to even.
    @ViewBuilder private var roomCard: some View {
        let room = DayRoomStore.decode(roomData)
        var input = EngineInput(today: today, transactions: transactions)
        let _ = input.dayRoom = room
        let names = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"]
        if let roomDone {
            Text(roomDone).font(.footnote).foregroundStyle(.secondary)
                .padding(14).frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.surface, in: .rect(cornerRadius: 18, style: .continuous))
        } else if let s = RoomSuggestion.of(input, today: today, rows: days.rows) {
            VStack(alignment: .leading, spacing: 10) {
                Label("Give \(s.dayName) more room?", systemImage: "lightbulb")
                    .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.display)
                HStack(spacing: 8) {
                    Button("More room on \(s.dayName)") {
                        withAnimation(.smooth) { DayRoomStore.set(s.weekday, mult: s.mult) }
                        roomDone = "\(s.dayName) get more room now. The other days give a little."
                    }
                    .buttonStyle(.borderedProminent)
                    Button("Keep it even") {
                        withAnimation(.smooth) { DayRoomStore.set(s.weekday, mult: 1) }
                        roomDone = "Kept even. We won't ask about \(s.dayName) again."
                    }
                    .buttonStyle(.bordered)
                }
                .font(.footnote.weight(.semibold))
                .buttonBorderShape(.capsule)
                .controlSize(.regular)
                .tint(Theme.brand)
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.surface, in: .rect(cornerRadius: 18, style: .continuous))
            .sensoryFeedback(.selection, trigger: roomData)
        }
        let roomy = room.filter { $0.value > 1 }.keys.compactMap(Int.init).sorted()
        if !roomy.isEmpty {
            HStack(spacing: 8) {
                Text("More room on \(roomy.map { names[$0] }.joined(separator: " and ")), by your choice.")
                    .font(.caption).foregroundStyle(.secondary)
                Button("Back to even") {
                    withAnimation(.smooth) { for d in roomy { DayRoomStore.set(d, mult: 1) } }
                    roomDone = nil
                }
                .font(.caption.weight(.semibold))
                .foregroundStyle(Theme.brand)
                .buttonStyle(.plain)
                .frame(minHeight: 44)
            }
            .padding(.horizontal, 4)
        }
    }

    /// Lumpy categories (gifts, a big buy) aren't on any day: said behind the info button.
    private var asideNote: String {
        let aside = (limits?.budgetDays?.reserves ?? []).filter { $0.month == today.startOfMonth && $0.cents >= 500 }
        guard !aside.isEmpty else { return "" }
        return "\n\nSet aside this month, not in any day's limit: " + aside.map { "\($0.category) \(Format.dollars($0.cents))" }.joined(separator: " · ") + ". It's there when it comes up."
    }

    /// The lights, as on Today and the website: one capsule per day; tap one to open its day below.
    private var lights: some View {
        let amount: (PlanDayRow) -> Cents = { r in
            guard let l = r.limit else { return 0 }
            return max(0, l.cents - r.plans.reduce(0) { $0 + $1.capCents }) + (r.date == today ? l.spent : 0)
        }
        // Scaled to a high-but-ordinary day, so one huge day doesn't flatten the rest.
        let sorted = days.rows.map(amount).sorted()
        let tallest = max(1, sorted.isEmpty ? 1 : sorted[Int(Double(sorted.count - 1) * 0.9)])
        return ScrollView(.horizontal) {
            HStack(alignment: .bottom, spacing: 3) {
                ForEach(days.rows) { r in
                    let h: CGFloat = 12 + 40 * min(1, CGFloat(amount(r)) / CGFloat(tallest))
                    let tone: Color = r.lean ? Theme.warn : Theme.brand
                    Button {
                        withAnimation(.snappy) { all = true; open = r.date }
                    } label: {
                        VStack(spacing: 4) {
                            Circle().fill(r.plans.isEmpty ? Color.clear : Color.primary).frame(width: 4, height: 4)
                            if r.limit?.firm == true {
                                Capsule().fill(tone).frame(width: 8, height: h)
                            } else {
                                Capsule().strokeBorder(tone.opacity(0.55), lineWidth: 1.25).frame(width: 8, height: h)
                            }
                        }
                        .frame(height: 64, alignment: .bottom)
                        .padding(.horizontal, 1)
                        .overlay(alignment: .bottom) { if open == r.date { Capsule().fill(Color.primary).frame(width: 8, height: 2).offset(y: 5) } }
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(Text("\(r.date.short)\(r.limit.map { ", \(Format.dollars($0.cents))" } ?? "")\(r.limit?.firm == true ? "" : ", first look")\(r.plans.isEmpty ? "" : ", plan")"))
                }
            }
            .padding(.horizontal, 4)
            .padding(.bottom, 8)
        }
        .scrollIndicators(.hidden)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                Text("Day by day").font(.title3.weight(.bold)).foregroundStyle(Theme.display)
                Button { showInfo = true } label: {
                    Image(systemName: "info.circle").font(.footnote).foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("About day by day")
                Spacer()
            }
            .padding(.horizontal, 4)
            if let slip, abs(slip) >= 2_500 {
                Text("\(slip < 0 ? "↓" : "↑") Your low point is \(Format.dollars(abs(slip))) \(slip < 0 ? "lower" : "higher") than last time\(slip < 0 ? ": spending ran over your limits" : "")")
                    .font(.caption)
                    .foregroundStyle(slip < 0 ? Theme.warn : Theme.brand)
                    .padding(.horizontal, 4)
            }
            roomCard
            lights
            // The nudges, as small pills: the card bill against what cash can pay, and the month's budgets. Detail behind each info button.
            BudgetPillRow(pills: nudges).padding(.horizontal, 4)
            VStack(spacing: 0) {
                HStack {
                    Text("Day")
                    Spacer()
                    Text("Limit").frame(width: 70, alignment: .trailing)
                    Text("In checking").frame(width: 96, alignment: .trailing)
                }
                .font(.caption.weight(.medium))
                .foregroundStyle(.tertiary)
                .padding(.horizontal, 16)
                .padding(.top, 12)
                .padding(.bottom, 6)
                ForEach(Array(shown.enumerated()), id: \.element.id) { i, r in
                    if i > 0 { Divider().overlay(Theme.hairline).padding(.leading, 16) }
                    row(r)
                    if r.moveHere { moveLine }
                    if open == r.date { detail(r).transition(.opacity.combined(with: .move(edge: .top))) }
                }
                if days.rows.count > 14 {
                    Divider().overlay(Theme.hairline)
                    Button { withAnimation(.snappy) { all.toggle() } } label: {
                        Label(all ? "Show fewer" : "Show all \(days.rows.count) days", systemImage: all ? "chevron.up" : "chevron.down")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Theme.brand)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 12)
                            .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                }
            }
            .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
        }
        .sensoryFeedback(.selection, trigger: open)
        .onAppear(perform: rememberLow)
        .alert("Day by day", isPresented: $showInfo) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("Each day's limit (a reasonable most to spend that day, the same as on Today) and your checking balance at the end of the day at your usual pace (the line above), after bills, paychecks and plans. Card purchases count when their statement is paid. Tap a day to see how your last few of that weekday went, and where you'd end up if you keep to your limits. Limits after your next payday are a first look (~).\n\nThe lights: taller means more room that day. Solid is known, outlined is a first look, and a dot above is a plan.\n\nIn the list, a green dot is money in, a red dot a bill, a blue dot a plan, and a bulb a likely shop. \u{201C}Needs only\u{201D}: bills, savings and plans use up that pay period's spare cash." + asideNote)
        }
    }

    // MARK: Row

    private func row(_ r: PlanDayRow) -> some View {
        let isOpen = open == r.date
        return Button {
            withAnimation(.snappy) { open = isOpen ? nil : r.date }
        } label: {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 5) {
                        Text(r.date == today ? "Today" : Self.weekday(r.date))
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(r.date == today ? Theme.brand : .primary)
                        Text(Format.shortDate(r.date)).font(.caption).foregroundStyle(.secondary)
                        if !r.plans.isEmpty { dot(Theme.info) }
                        if r.hasIn { dot(Theme.inflow) }
                        if r.hasOut { dot(Theme.outflow) }
                        if r.tripLikely {
                            Image(systemName: "lightbulb.fill").scaledFont(11).foregroundStyle(Theme.warn)
                                .accessibilityLabel("usual trip likely")
                        }
                        if r.lean { Text("needs only").font(.caption2.weight(.medium)).foregroundStyle(Theme.warn.opacity(0.85)) }
                        if isLow(r) {
                            Text("LOWEST").scaledFont(11, weight: .heavy).foregroundStyle(Theme.warn)
                        }
                    }
                    .lineLimit(1)
                    if let label = r.label {
                        Text(label).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                    } else if let cards = forecastDays.first(where: { $0.day == r.date })?.cardItems, !cards.isEmpty {
                        // Card purchases that day: named in the row, so it never reads as an empty day.
                        Text(cards.map(\.label).joined(separator: ", ") + " · on card").font(.caption).foregroundStyle(.secondary).lineLimit(2)
                    }
                }
                Spacer(minLength: 4)
                VStack(alignment: .trailing, spacing: 0) {
                    if let l = r.limit {
                        // The day's number includes its plan's money; the caption says how much of it is the plan.
                        Text("\(l.firm ? "" : "~")\(r.date != today || shown(r) % 100 == 0 ? Format.dollars(shown(r)) : Format.exact(shown(r)))")
                            .font(.system(.body, design: .serif).weight(.semibold))
                            .monospacedDigit()
                            .foregroundStyle(Theme.display)
                        if l.spent > 0 { Text("left").font(.caption2).foregroundStyle(.tertiary) }
                        if planTake(r) > 0 { Text("\(Format.dollars(planTake(r))) plan").font(.caption2.weight(.medium)).foregroundStyle(Theme.info) }
                    } else {
                        Text("—").foregroundStyle(.tertiary)
                    }
                }
                .frame(width: 70, alignment: .trailing)
                HStack(spacing: 4) {
                    if let land = r.usualLand ?? r.land {
                        VStack(alignment: .trailing, spacing: 0) {
                            Text(Format.dollars(land))
                                .font(.caption.weight(.medium))
                                .monospacedDigit()
                                .foregroundStyle(land < floorCents ? Theme.warn : Color.secondary)
                                .lineLimit(1)
                                .minimumScaleFactor(0.8)
                            if r.date == today { Text("tonight").font(.caption2).foregroundStyle(.tertiary) }
                        }
                    }
                    Image(systemName: "chevron.down")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.tertiary)
                        .rotationEffect(.degrees(isOpen ? 180 : 0))
                }
                .frame(width: 96, alignment: .trailing)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background(isLow(r) ? Theme.warn.opacity(0.1) : .clear)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityHint(isOpen ? "Closes this day" : "Opens this day")
    }

    private func dot(_ c: Color) -> some View {
        Circle().fill(c).frame(width: 6, height: 6)
    }

    private func keyItem(_ c: Color, _ text: String) -> some View {
        HStack(spacing: 4) { dot(c); Text(text) }
    }

    private static let weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    private static let longWeekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
    private static func weekday(_ d: Day) -> String { weekdays[d.weekday] }

    // MARK: Below your minimum

    private var moveLine: some View {
        HStack(spacing: 8) {
            Image(systemName: "exclamationmark.triangle.fill").font(.caption)
            Text("Below your minimum · move \(Format.dollars(days.need))\(days.from.map { " from \($0.name)" } ?? "") by \(Format.shortDate(days.moveBy))")
                .font(.caption)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 4)
            if let moved {
                Text(moved).font(.caption.weight(.semibold)).foregroundStyle(Theme.brand)
            } else if days.from != nil {
                Button(action: planMove) {
                    Text("Plan it")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(Theme.onBrand)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(Theme.brand.gradient, in: .capsule)
                }
                .buttonStyle(.plain)
            }
        }
        .foregroundStyle(Theme.warn)
        .padding(.horizontal, 16)
        .padding(.bottom, 10)
    }

    /// Same as the website: a planned move from that savings account to checking, on the day it's needed.
    private func planMove() {
        guard let from = days.from else { return }
        let live = accounts.filter { !$0.archived }
        guard let to = live.first(where: { $0.isSpendable && $0.kindRaw == "checking" }) ?? live.first(where: { $0.isSpendable && $0.kindRaw != "savings" }) else {
            moved = "Couldn't find checking"
            return
        }
        let date = days.moveBy >= today ? days.moveBy : today
        context.insert(TransferRecord(dateISO: date.iso, fromAccountId: from.id, toAccountId: to.id, amountCents: days.need, note: "Cover the shortfall"))
        try? context.save()
        withAnimation(.smooth) { moved = "✓ Planned" }
    }

    // MARK: Detail

    /// A small limit on a quiet day: where that pay period's spare cash went (forecast-view.tsx).
    private func smallWhy(_ r: PlanDayRow) -> String? {
        guard let limits, let l = r.limit,
              let per = limits.payPeriods.first(where: { $0.start <= r.date && r.date <= $0.end }),
              per.perDayCents < 1_500, l.cents < 1_500 || r.lean else { return nil }
        let big = limits.events.filter { $0.duplicate == nil && $0.plannedCents > 0 && $0.event.date >= per.start && $0.event.date <= per.end }
            .sorted { $0.plannedCents > $1.plannedCents }.prefix(3)
        let span = "\(per.start.short) – \(per.end.short)"
        let each = per.perDayCents < 500 ? "these days have almost nothing left for everyday things" : "these days get about \(Format.dollars(per.perDayCents)) each"
        let head = big.isEmpty
            ? "The paycheck that covers \(span) has little left after bills and savings, so \(each)."
            : "The paycheck that covers \(span) is mostly set aside for your plans (\(big.map { "\($0.event.title) \(Format.dollars($0.plannedCents))" }.joined(separator: ", "))), so \(each)."
        return head + " Checking still holds extra money above your minimum; these limits just keep that paycheck from running short."
    }

    /// The everyday limit, as Today's chips show it: a plan's money is the blue dot and its own line.
    /// How a plan is paid, as the website's Day by day says it (forecast-view.tsx onCardPlan).
    private func payNote(_ id: String) -> String? {
        let pay = PlanStore.decode(plansData).events.first { $0.id == id }?.paymentAccountId
        if let pay { return accounts.contains { $0.id == pay && $0.kindRaw == "credit_card" } ? "On a card: leaves checking with that card's bill" : nil }
        return accounts.contains { $0.kindRaw == "credit_card" && $0.archived != true } ? "Card or debit not picked: counted the way you usually pay" : nil
    }

    private func planTake(_ r: PlanDayRow) -> Cents { r.plans.reduce(0) { $0 + $1.capCents } }
    private func everyday(_ r: PlanDayRow) -> Cents { max(0, (r.limit?.cents ?? 0) - planTake(r)) }
    private func shown(_ r: PlanDayRow) -> Cents { everyday(r) + planTake(r) }

    private func detail(_ r: PlanDayRow) -> some View {
        let items = forecastDays.first { $0.day == r.date }?.items ?? []
        let cardItems = forecastDays.first { $0.day == r.date }?.cardItems ?? []
        return VStack(alignment: .leading, spacing: 12) {
            if r.date == today, let now = startingCash, let land = r.usualLand ?? r.land {
                Text("\(Text(Format.dollars(now)).fontWeight(.semibold).foregroundStyle(.primary)) in checking now. \(Text(Format.dollars(land)).fontWeight(.semibold).foregroundStyle(.primary)) is where today ends, after \((r.limit?.spent ?? 0) > 0 ? "what you've spent today and " : "")your usual spending for the rest of it.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            if let l = r.limit, l.spent > 0 {
                HStack(spacing: 6) {
                    Text("Limit \(Format.dollars(everyday(r) + l.spent))")
                    Text("·").foregroundStyle(.tertiary)
                    Text("spent \(Format.exact(l.spent))")
                    Text("·").foregroundStyle(.tertiary)
                    Text("\(Format.dollars(everyday(r))) left").foregroundStyle(Theme.brand).fontWeight(.semibold)
                }
                .font(.footnote)
                .foregroundStyle(.secondary)
            }
            if r.limit != nil, planTake(r) > 0 {
                Text("\(Format.dollars(everyday(r))) everyday, plus \(Format.dollars(planTake(r))) set aside for \(r.plans.filter { $0.capCents > 0 }.map(\.title).joined(separator: " and ")).")
                    .font(.footnote).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            // A $0 day says why: the month's budgets are used up, or none of them lands on this weekday.
            if r.limit != nil, everyday(r) == 0, !r.lean, let b = limits?.budgetDays,
               let note = CategoryDays.emptyDayNote(b, date: r.date, monthName: r.date.date().formatted(.dateTime.month(.wide))) {
                Text(note).font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            if let l = r.limit {
                // "Groceries likely" says nothing new on a day that already has a groceries bill scheduled.
                // "Tuesdays run quiet" only when most of the last six Tuesdays agree (4 of 6), the same days the chart below shows.
                let past = PastWeekdays.of(transactions, today: today, date: r.date, everydayLimit: r.everydayLimit)
                let kept = l.reasons.filter { reason in
                    guard !reason.hasPrefix("Usually") else { return false }
                    if let past, reason.hasSuffix("run quiet"), past.within < 4 { return false }
                    if let past, reason.hasSuffix("run high"), past.within > 2 { return false }
                    guard let r = reason.range(of: " likely") else { return true }
                    let what = reason[..<r.lowerBound].lowercased()
                    return !(items + cardItems).contains { ($0.category ?? "").lowercased() == what || $0.label.lowercased().contains(what) }
                }
                // Most of the last six of this weekday went over this day's limit: say so on the day, with the chart's own number.
                let overUsual = past.map { $0.within <= 1 && $0.typical > r.everydayLimit + 500 } ?? false
                let reasons = kept + (overUsual && !kept.contains { $0.hasSuffix("run high") } ? ["Your last 6 \(Self.longWeekdays[r.date.weekday])s ran about \(Format.dollars(past!.typical)), over this day's limit"] : [])
                if !reasons.isEmpty { ReasonRows(reasons: reasons, date: r.date, today: today) }
            }
            // The 1st of a month where the limit steps: say why, as Today does.
            if let l = r.limit, r.date.dayOfMonth == 1, r.date != today,
               let prev = days.rows.first(where: { $0.date == r.date.adding(days: -1) })?.limit, abs(l.cents - prev.cents) >= 500 {
                Text("New month: from \(r.date.short), limits follow \(r.date.date().formatted(.dateTime.month(.wide)))'s budgets.")
                    .font(.footnote).foregroundStyle(.secondary)
            }
            if let why = smallWhy(r) {
                Text(why).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            } else if items.isEmpty && cardItems.isEmpty && r.plans.isEmpty {
                Text("Nothing scheduled. Just everyday life.").font(.caption).foregroundStyle(.secondary)
            }
            if !r.plans.isEmpty {
                VStack(spacing: 6) {
                    ForEach(r.plans, id: \.id) { p in
                        HStack(spacing: 10) {
                            Glyph(style: CategoryStyle.plan, size: 26)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(p.title).font(.subheadline).lineLimit(2)
                                if let how = payNote(p.id) {
                                    Text(how).font(.caption2).foregroundStyle(.secondary)
                                }
                            }
                            Spacer(minLength: 6)
                            Text(Format.signedDollars(-p.cents))
                                .font(.subheadline.weight(.semibold))
                                .monospacedDigit()
                        }
                    }
                }
            }
            if !cardItems.isEmpty {
                VStack(spacing: 6) {
                    ForEach(cardItems) { it in
                        HStack(spacing: 10) {
                            Glyph(style: it.glyph, size: 26)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(it.label).font(.subheadline).lineLimit(2)
                                Text("On a card: leaves checking with that card's bill").font(.caption2).foregroundStyle(.secondary)
                            }
                            Spacer(minLength: 6)
                            Text(Format.signedDollars(it.postings.reduce(0) { $0 + min(0, $1.deltaCents) }))
                                .font(.subheadline.weight(.semibold))
                                .monospacedDigit()
                        }
                    }
                }
            }
            if !items.isEmpty {
                VStack(spacing: 6) {
                    ForEach(items) { it in
                        // A card bill that hasn't closed: at your limits, like the end of day.
                        let card = days.cardAtLimits[it.id]
                        // Paid the next business day when due on a weekend: the bill due up to 3 days before.
                        let sheet = card == nil ? nil : sheetBills.first { b in it.postings.contains { $0.accountId == b.accountId } && b.due <= r.date && b.due.days(until: r.date) <= 3 }
                        HStack(spacing: 10) {
                            Glyph(style: it.glyph, size: 26)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(it.label).font(.subheadline).lineLimit(2)
                                if let card {
                                    Text(sheet.map { "Due \($0.due.short)\($0.due != r.date ? ", paid the next business day" : "") (\($0.onCard > 0 ? "\(Format.dollars($0.onCard)) on it so far + ~\(Format.dollars(max(0, $0.cents - $0.onCard))) still to come" : "nothing on it yet")). The balance already counts your usual card spending day by day, so it drops by less on this day." } ?? "\(Format.dollars(card.onCard)) on it now + ~\(Format.dollars(card.toCome)) at your limits until it closes")
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                        .fixedSize(horizontal: false, vertical: true)
                                }
                            }
                            Spacer(minLength: 6)
                            Text(card.map { "~" + Format.signedDollars(-(sheet?.cents ?? ($0.onCard + $0.toCome))) } ?? (it.cashEffectCents % 100 == 0 ? Format.signedDollars(it.cashEffectCents) : (it.cashEffectCents < 0 ? "\u{2212}" : "+") + Format.exact(abs(it.cashEffectCents))))
                                .font(.subheadline.weight(.semibold))
                                .monospacedDigit()
                                .foregroundStyle(it.cashEffectCents > 0 ? Theme.inflow : card != nil ? Theme.outflow : .primary)
                        }
                    }
                }
            }
            if r.limit != nil, let past = PastWeekdays.of(transactions, today: today, date: r.date, everydayLimit: r.everydayLimit) {
                Divider().overlay(Theme.hairline)
                PastWeekdaysChart(past: past, limit: r.everydayLimit, name: Self.longWeekdays[r.date.weekday])
            }
            if let usual = r.usualLand, let land = r.land, land - usual >= 1_000 {
                Text("Keep to your limits and you'd end the day at \(Text(Format.dollars(land)).fontWeight(.semibold).foregroundStyle(land < floorCents ? Theme.warn : Color.secondary))")
                    .font(.caption)
                    .foregroundStyle(.tertiary)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.background.opacity(0.6), in: .rect(cornerRadius: 18, style: .continuous))
        .padding(.horizontal, 10)
        .padding(.bottom, 10)
    }

    // MARK: Slipping

    /// How the low point at your limits moved since you last looked (yesterday or before), as on the website.
    private func rememberLow() {
        struct Saved: Codable {
            struct Prev: Codable { var date: String; var low: Int }
            var date: String
            var low: Int
            var prev: Prev?
        }
        let low = days.limitsLow.cents
        let saved = try? JSONDecoder().decode(Saved.self, from: lowMemory)
        let prev: Saved.Prev? = saved.flatMap { $0.date == today.iso ? $0.prev : Saved.Prev(date: $0.date, low: $0.low) }
        if let prev { slip = low - prev.low }
        lowMemory = (try? JSONEncoder().encode(Saved(date: today.iso, low: low, prev: prev))) ?? Data()
    }
}

/// Why a day's limit is what it is (the website's ReasonRows): each line as a row with its category's
/// symbol, a few words and the amount. A lean day says so once. A likely trip (groceries, a haircut) isn't
/// a bill: "Not today" moves it to the next day.
/// Nudges as small coloured pills, a few words each. Nothing when there's nothing to say.
struct BudgetPillRow: View {
    let pills: [BudgetPill]

    var body: some View {
        if !pills.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(pills, id: \.label) { BudgetPillView(pill: $0) }
            }
        }
    }
}

/// One small coloured pill; what's behind it opens from the info button.
struct BudgetPillView: View {
    let pill: BudgetPill
    @State private var showing = false

    var body: some View {
        let tint = pill.tone == .red ? Theme.danger : Theme.warn
        HStack {
            Button { showing.toggle() } label: {
                HStack(spacing: 6) {
                    Circle().fill(tint).frame(width: 6, height: 6)
                    Text(pill.label).font(.caption.weight(.semibold))
                    Image(systemName: "info.circle").font(.caption)
                }
                .foregroundStyle(tint)
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(tint.opacity(0.15), in: Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(pill.label). More info")
            .popover(isPresented: $showing) {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(pill.details, id: \.self) { Text($0) }
                }
                .font(.footnote)
                .padding()
                .frame(maxWidth: 320, alignment: .leading)
                .presentationCompactAdaptation(.popover)
            }
            Spacer(minLength: 0)
        }
    }
}

struct ReasonRows: View {
    static let weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
    let reasons: [String]
    /// The day: its likely trips get "Not today".
    var date: Day?
    var today: Day = Day.today()
    var compact = false
    /// The day's limit: when its usual spending is more, say by how much (as on the website).
    var capCents: Cents? = nil
    @AppStorage(TripLaterStore.key) private var laterData = Data()

    struct Row: Hashable {
        var cat: String
        var name: String
        var note: String?
        var cents: Cents?
        var trip = false
        /// How often it usually comes (days), so "Skip this time" can jump to the next usual one.
        var every: Int?
    }

    /// A trip whose "Pick a day" sheet is open.
    private struct Picking: Identifiable {
        var cat: String
        var id: String { cat }
    }
    @State private var picking: Picking?
    @State private var pickDay = Date()

    private static func dollars(_ s: String) -> Cents { (Int(s.replacingOccurrences(of: ",", with: "")) ?? 0) * 100 }

    /// reason-rows.tsx parse.
    static func parse(_ r: String) -> [Row] {
        if let m = RowRX.match("^Usually: (.+)$", r) {
            return m[1]!.components(separatedBy: " · ").compactMap { x in
                guard let k = RowRX.match("^(.+?) \\$([\\d,]+)$", x) else { return nil }
                return Row(cat: k[1]!, name: k[1]!, note: "usual for this day", cents: dollars(k[2]!))
            }
        }
        if let m = RowRX.match("^(.+?) \\$([\\d,]+) · usual for (\\w+?)s$", r) { return [Row(cat: m[1]!, name: m[1]!, note: "usual \(m[3]!)", cents: dollars(m[2]!))] }
        if let m = RowRX.match("^(.+?) \\$([\\d,]+) · (?:due, usually|likely, you go about) every (\\d+) days$", r) {
            return [Row(cat: m[1]!, name: m[1]!, note: "likely · about every \(m[3]!) days", cents: dollars(m[2]!), trip: true, every: Int(m[3]!))]
        }
        if let m = RowRX.match("^Small needs \\$([\\d,]+) · (.+)$", r) { return [Row(cat: "Groceries", name: "Small needs", note: m[2]!, cents: dollars(m[1]!))] }
        if let m = RowRX.match("^(.+?) \\$([\\d,]+) · (.+)$", r) { return [Row(cat: m[1]!, name: m[1]!, note: m[3]!, cents: dollars(m[2]!))] }
        if let m = RowRX.match("^(.+?) likely: last time was (\\d+) days ago, usually every (\\d+)$", r) {
            return [Row(cat: m[1]!, name: "\(m[1]!) likely", note: "it's been \(m[2]!) days · usually every \(m[3]!)", trip: true, every: Int(m[3]!))]
        }
        if let m = RowRX.match("^(.+?) likely \\(about every (\\d+) days\\)$", r) { return [Row(cat: m[1]!, name: "\(m[1]!) likely", note: "about every \(m[2]!) days", trip: true, every: Int(m[2]!))] }
        return []
    }

    var body: some View {
        let lean = reasons.contains { $0.hasPrefix("Lean: needs only") }
        let rest = reasons.filter { !$0.hasPrefix("Lean: needs only") }
        let rows = rest.flatMap(Self.parse)
        let loose = rest.filter { Self.parse($0).isEmpty }
        VStack(alignment: .leading, spacing: 8) {
            if lean {
                HStack(spacing: 8) {
                    Text("Lean day")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(Theme.warn)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(Theme.warn.opacity(0.15), in: .capsule)
                    Text(rows.isEmpty ? "needs only · nothing routine today" : "needs only")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            ForEach(rows, id: \.self) { x in
                HStack(spacing: 10) {
                    Glyph(style: CategoryStyle.of(x.cat) ?? CategoryStyle.of(kind: .expense, category: x.cat), size: 26)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(x.name).font(.subheadline).foregroundStyle(.primary)
                        if let note = x.note, !compact || x.name == "Small needs" || note == "usual for this day" {
                            Text(note == "usual for this day" && date != nil ? "usual on \(Self.weekdays[date!.weekday])s" : note).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                        }
                    }
                    Spacer(minLength: 6)
                    if x.trip, let date {
                        Menu {
                            Button("Tomorrow", systemImage: "arrow.right") { later(x.cat, until: date.adding(days: 1)) }
                            Button("Pick a day…", systemImage: "calendar") {
                                pickDay = date.adding(days: 1).date()
                                picking = Picking(cat: x.cat)
                            }
                            if let every = x.every, every > 1 {
                                let next = date.adding(days: every)
                                Button("Skip this time · next ~\(next.short)", systemImage: "forward.end") { later(x.cat, until: next) }
                            }
                        } label: {
                            HStack(spacing: 3) {
                                Text("Not today")
                                Image(systemName: "chevron.down").font(.caption2.weight(.bold))
                            }
                            .font(.caption.weight(.semibold))
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                            .glassEffect(.regular.interactive(), in: .capsule)
                        }
                        .buttonStyle(.plain)
                        .accessibilityHint("Move \(x.cat.lowercased()) to another day or skip it this time")
                    }
                    if let c = x.cents {
                        Text(Format.dollars(c)).font(.subheadline.weight(.semibold)).monospacedDigit().foregroundStyle(.secondary)
                    }
                }
            }
            let usual = rows.filter { $0.note == "usual for this day" }.reduce(0) { $0 + ($1.cents ?? 0) }
            let over = capCents.map { usual - $0 } ?? 0
            if let date, over > 500 {
                Text("Expected this \(Self.weekdays[date.weekday]), from your habits: about \(Format.dollars(usual)), \(Format.dollars(over)) more than this limit.")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Theme.warn)
            }
            ForEach(over > 500 ? loose.filter { !$0.hasSuffix("run high") } : loose, id: \.self) { r in
                Label(r, systemImage: "circle.fill").labelStyle(ReasonLabelStyle())
            }
        }
        .sheet(item: $picking) { p in
            if let date {
                PickTripDay(category: p.cat, from: date.adding(days: 1), day: $pickDay) {
                    later(p.cat, until: Day(pickDay))
                    picking = nil
                }
                .presentationDetents([.medium, .large])
            }
        }
    }
}

extension ReasonRows {
    /// actions.ts laterTrip: not expected before `until`.
    fileprivate func later(_ cat: String, until: Day) {
        withAnimation(.smooth) { TripLaterStore.later(cat, until: until, today: today) }
        laterData = UserDefaults.standard.data(forKey: TripLaterStore.key) ?? Data()
    }
}

/// "Pick a day" for a likely trip: a calendar from the day after.
private struct PickTripDay: View {
    let category: String
    let from: Day
    @Binding var day: Date
    let done: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            DatePicker("Day", selection: $day, in: from.date()..., displayedComponents: .date)
                .datePickerStyle(.graphical)
                .tint(Theme.brand)
                .padding(.horizontal)
                .navigationTitle("\(category) on…")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel", role: .cancel) { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) { Button("Move", action: done) }
                }
        }
    }
}

/// JS-style regex matching for the reason rows (the same patterns as reason-rows.tsx).
enum RowRX {
    static func match(_ p: String, _ s: String) -> [String?]? {
        guard let re = try? NSRegularExpression(pattern: p),
              let m = re.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) else { return nil }
        return (0..<m.numberOfRanges).map { i in Range(m.range(at: i), in: s).map { String(s[$0]) } }
    }
}

/// A reason line: a small icon, then the words.
private struct ReasonLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            configuration.icon.scaledFont(11).foregroundStyle(Theme.brand)
            configuration.title.font(.footnote).foregroundStyle(.secondary)
        }
    }
}

/// Your last six of a weekday: needs (green) and extras (gold) each time, against the day's everyday limit.
private struct PastWeekdaysChart: View {
    let past: PastWeekdays
    let limit: Cents
    let name: String

    private static let extras = Color(light: 0xB7822A, dark: 0xD6A136)
    private let barHeight: CGFloat = 64

    private func frac(_ c: Cents) -> CGFloat { CGFloat(min(1, Double(c) / past.scale)) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Your last 6 \(name)s").font(.footnote.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.8)
                Spacer()
                HStack(spacing: 3) {
                    Line().stroke(.secondary, style: StrokeStyle(lineWidth: 1, dash: [3, 2])).frame(width: 10, height: 1)
                    Text("everyday limit \(Format.dollars(limit))").font(.caption2).foregroundStyle(.secondary)
                }
                legend(Theme.brand, "needs")
                legend(Self.extras, "extras")
            }
            VStack(spacing: 3) {
                columns { d in
                    Text(ForecastEngine.jsRound(Double(d.total) / 100) > 0 ? "$\(ForecastEngine.jsRound(Double(d.total) / 100))" : "–")
                        .font(.system(size: 9, weight: Double(d.total) > past.scale ? .bold : .regular))
                        .monospacedDigit()
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                }
                // The bars, with the day's everyday limit as a dashed line across them.
                columns { d in bar(d) }
                    .frame(height: barHeight)
                    .overlay(alignment: .bottom) {
                        Line()
                            .stroke(.secondary.opacity(0.7), style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
                            .frame(height: 1)
                            .offset(y: -barHeight * frac(limit))
                    }
                columns { d in
                    Text("\(d.date.month)/\(d.date.dayOfMonth)").scaledFont(11).foregroundStyle(.tertiary)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(past.days.map { "\(Format.shortDate($0.date)): \(Format.dollars($0.total))" }.joined(separator: ", "))
            HStack {
                Text("Middle of these 6 \(Text(Format.dollars(past.typical)).fontWeight(.semibold).foregroundStyle(Color.primary))")
                    .foregroundStyle(.secondary)
                Spacer()
                // No score against a $0 limit: "0 of 6" reads as a scolding.
                if limit > 0 { Text("within the limit \(past.within) of 6").foregroundStyle(.tertiary) }
            }
            .font(.caption)
        }
    }

    /// One cell per day, evenly spaced, so the amounts, bars and dates line up.
    private func columns<C: View>(@ViewBuilder _ cell: @escaping (PastWeekdays.Entry) -> C) -> some View {
        HStack(alignment: .bottom, spacing: 8) {
            ForEach(past.days) { d in cell(d).frame(maxWidth: .infinity) }
        }
    }

    private func bar(_ d: PastWeekdays.Entry) -> some View {
        let h = d.total > 0 ? max(6, barHeight * frac(d.total)) : 2
        let needH = d.total > 0 ? h * CGFloat(d.needs) / CGFloat(d.total) : 0
        return VStack(spacing: 0) {
            Spacer(minLength: 0)
            VStack(spacing: 0) {
                Self.extras.frame(height: max(0, h - needH))
                Theme.brand.frame(height: needH)
            }
            .frame(width: 16, height: h)
            .background(Theme.hairline)
            .clipShape(.capsule)
        }
    }

    private func legend(_ c: Color, _ text: String) -> some View {
        HStack(spacing: 3) {
            RoundedRectangle(cornerRadius: 2).fill(c).frame(width: 7, height: 7)
            Text(text).font(.caption2).foregroundStyle(.secondary)
        }
    }
}

/// A straight horizontal line, for the dashed limit.
nonisolated private struct Line: Shape {
    func path(in rect: CGRect) -> Path {
        Path { p in
            p.move(to: CGPoint(x: rect.minX, y: rect.midY))
            p.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        }
    }
}

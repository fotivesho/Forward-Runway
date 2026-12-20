import Foundation

/// "Can I afford it?" in plain words, the same sentences as the website (src/lib/view/afford-text.ts),
/// with whole-dollar numbers.
public enum AffordText {
    /// Estimates read better in whole dollars: "$1,234", "−$12".
    /// The verdict as shown (afford-text.ts shownVerdict): a yes that only holds on your daily limits, dipping
    /// under your minimum at your usual pace, reads as needing a change, not as a clean fit.
    public static func shownVerdict(_ check: AffordCheck) -> AffordVerdict {
        if check.verdict != .yes || check.headline == "Yes, it's already planned." { return check.verdict }
        return (check.lowestUsual ?? check.lowest).after.cents < check.floorCents || leavesTooLittle(check) ? .yesWithPlan : .yes
    }

    /// In cash, a yes that leaves less than half of what you usually spend on everyday things before the pay
    /// period ends: it only holds if you spend a lot less (afford-text.ts leavesTooLittle).
    public static func leavesTooLittle(_ check: AffordCheck) -> Bool {
        guard check.verdict == .yes, check.headline != "Yes, it's already planned.", check.room.cushion == nil, let usual = check.room.usualAhead else { return false }
        return check.room.after * 2 < usual
    }

    /// Fits with room to spare: yes, and even at your usual pace the balance stays at or above your minimum
    /// (afford-text.ts fitsOutright). The bar for suggesting another way to pay (a card) as the easy answer.
    public static func fitsOutright(_ check: AffordCheck) -> Bool {
        shownVerdict(check) == .yes && (check.lowestUsual ?? check.lowest).after.cents >= check.floorCents
    }

    /// What a purchase today does to today's limit, in whole dollars (afford-text.ts todayLine).
    public static func todayLine(_ check: AffordCheck, amountCents: Cents, leftTodayCents: Cents, budgetDaysLeft: Int? = nil) -> String? {
        let left = Cents(ForecastEngine.jsRound(Double(leftTodayCents) / 100))
        let amt = Cents(ForecastEngine.jsRound(Double(amountCents) / 100))
        if left <= 0 || amt <= 0 || shownVerdict(check) != .yes { return nil }
        // Past spare cash, into the extra already in checking: just say how far over today it is (the answer says the rest).
        if check.room.cushion != nil { return amt > left ? "That's \(dollars((amt - left) * 100)) more than the \(dollars(left * 100)) left today." : nil }
        if amt <= left { return "Leaves \(dollars((left - amt) * 100)) of the \(dollars(left * 100)) left today." }
        // Over it: the rest comes off the days until payday, said as a number.
        let over = amt - left
        // When your budgets set today's limit, the rest of the month's days share it; otherwise the days until payday.
        if let daysLeft = budgetDaysLeft {
            let rest = max(0, daysLeft - 1)
            let ahead = rest > 0
                ? ", so your budgets give the other \(rest == 1 ? "day" : "\(rest) days") this month about \(dollars(max(1, Cents(ForecastEngine.jsRound(Double(over) / Double(rest)))) * 100))\(rest == 1 ? "" : " a day") less"
                : ", so it comes out of this month's budgets"
            return "That's \(dollars(over * 100)) more than the \(dollars(left * 100)) left today\(ahead)."
        }
        let days = max(0, check.room.start.days(until: check.room.end))
        let ahead = days > 0
            ? ", so \(days == 1 ? "tomorrow gets" : "the next \(days) days, through \(check.room.end.short), get") about \(dollars(max(1, Cents(ForecastEngine.jsRound(Double(over) / Double(days)))) * 100))\(days == 1 ? "" : " a day") less"
            : ", so it comes from your spare cash"
        return "That's \(dollars(over * 100)) more than the \(dollars(left * 100)) left today\(ahead)."
    }

    /// Under $500 above your minimum at the lowest point after this.
    static func nearFloor(_ check: AffordCheck) -> Bool {
        (check.lowestUsual ?? check.lowest).after.cents - check.floorCents < 50_000
    }

    /// The small label over an amber yes (afford-text.ts yesEyebrow): tight before payday, or past spare cash.
    public static func yesEyebrow(_ check: AffordCheck) -> String? {
        guard shownVerdict(check) == .yes, check.headline != "Yes, it's already planned." else { return nil }
        // Close to your minimum says the most, so it comes first.
        if nearFloor(check) { return "Fits, but close to your minimum" }
        guard let cushion = check.room.cushion else { return nil }
        let keepOnly = !(check.card != nil && !check.cash.beyondHorizon) && cushion - (check.room.keep ?? 0) <= 0
        return keepOnly ? "Little spare until payday" : "Fits from extra cash"
    }

    /// The answer in one plain line, before any detail (afford-text.ts answerLine).
    public static func answerLine(_ check: AffordCheck, amountCents: Cents? = nil, leftTodayCents: Cents? = nil) -> String {
        switch shownVerdict(check) {
        case .yes:
            if check.headline == "Yes, it's already planned." { return "Yes, it's already planned." }
            // From the extra money already in checking, with little left above your minimum: still a yes, said plainly.
            // Tight: say how tight, in the headline (the margin above your minimum at the lowest point).
            let tight = "Yes, but it leaves you \(dollars(max(0, (check.lowestUsual ?? check.lowest).after.cents - check.floorCents))) above your minimum."
            if check.room.cushion != nil && (check.lowestUsual ?? check.lowest).after.cents - check.floorCents < 25_000 { return tight }
            // Any yes that leaves under $500 above your minimum at the lowest point is tight too.
            if check.room.cushion == nil && nearFloor(check) { return tight }
            // Within spare cash, but it leaves less than your usual spending until payday (the extra money in checking covers that).
            if let cushion = check.room.cushion, !(check.card != nil && !check.cash.beyondHorizon), cushion - (check.room.keep ?? 0) <= 0 { return "Yes, but it leaves less than you usually spend before payday." }
            // Past this pay period's spare cash (or the max card bill): a yes, but never the same yes as a coffee.
            if check.room.cushion != nil { return check.cash.viaCard != nil && !check.cash.beyondHorizon ? "Yes, but the bill goes past your spare cash." : "Yes, but it's over your spare cash." }
            // Bought today and more than today's limit (within spare cash): the days ahead get a little less, so say so.
            if let amountCents, let leftTodayCents, todayLine(check, amountCents: amountCents, leftTodayCents: leftTodayCents)?.hasPrefix("That's") == true {
                return "Yes, but it's over today's limit."
            }
            return "Yes, you can."
        case .yesWithPlan: return check.action.kind == .move ? "Only with savings." : "Only with a change."
        case .notYet: return "Not yet."
        }
    }

    /// A purchase and a goal that's behind (afford-text.ts goalSlowText).
    /// What a plan does to the days around it, in cash (afford-text.ts daysLine).
    public static func daysLine(_ check: AffordCheck) -> String? {
        let r = check.room
        if (check.card != nil && !check.cash.beyondHorizon) || shownVerdict(check) != .yes || r.before <= 0 { return nil }
        let take = r.before - max(0, r.after)
        let days = max(1, r.start.days(until: r.end) + 1)
        if take < 100 || days < 2 { return nil }
        // All of it: never a per-day cut bigger than the days' own limits.
        if r.after <= 0 { return "Takes all \(dollars(take)) of your spare cash for \(span(r.start, r.end)), so those days have nothing left for everyday things." }
        return "Takes \(dollars(take)) of your spare cash for \(span(r.start, r.end)), about \(dollars(Cents((Double(take) / Double(days) / 100).rounded(.up)) * 100)) a day less those days."
    }

    public static func goalSlowText(_ g: GoalFit.Slowdown) -> String {
        let after = g.afterCents > 0 ? "\(dollars(g.afterCents)) after this" : "nothing after this"
        return "Slows your \(g.name) goal: you could add up to \(dollars(g.beforeCents)) more a month to it now, \(after)."
    }

    public static func dollars(_ c: Cents) -> String {
        let r = ForecastEngine.jsRound(Double(c) / 100)
        return (c < 0 ? "\u{2212}$" : "$") + Money.grouped(UInt(abs(r)))
    }

    /// "Nov 25–28" within a month, "Nov 29–Dec 12" across months.
    public static func span(_ a: Day, _ b: Day) -> String {
        if a == b { return a.short }
        if a.year == b.year && a.month == b.month { return "\(a.short)–\(b.dayOfMonth)" }
        return "\(a.short)–\(b.short)"
    }

    /// One answer word: Fits, Planned, With savings, With a change, Not yet.
    public static func word(_ c: AffordCheck) -> String {
        switch c.verdict {
        case .yes: c.headline == "Yes, it's already planned." ? "Fits · planned" : "Fits"
        case .yesWithPlan: c.action.kind == .move ? "With savings" : "With a change"
        case .notYet: "Not yet"
        }
    }

    /// "$81.40" → "$81".
    static func wholeText(_ x: String) -> String {
        let n = Double(x.replacingOccurrences(of: "$", with: "").replacingOccurrences(of: ",", with: "")) ?? 0
        return "$" + Money.grouped(UInt(abs(ForecastEngine.jsRound(n))))
    }

    static func groups(_ pattern: String, _ s: String) -> [String]? {
        guard let re = try? NSRegularExpression(pattern: pattern),
              let m = re.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) else { return nil }
        return (0..<m.numberOfRanges).map { i in
            Range(m.range(at: i), in: s).map { String(s[$0]) } ?? ""
        }
    }

    /// Why checking goes under $0 that day: ", when the $3,295 Visa Rewards bill is paid".
    public static func zeroWhen(_ check: AffordCheck) -> String {
        guard let c = check.zeroCause, let z = check.belowZero else { return "" }
        let name = c.label.range(of: " statement payment").map { String(c.label[..<$0.lowerBound]) } ?? c.label
        let what = c.kind == "card_payment" ? "the \(dollars(c.cents)) \(name) bill" : "\(c.label) (\(dollars(c.cents)))"
        if let d = c.date, d != z.date { return ", after \(what) on \(d.short)" }
        return c.kind == "card_payment" ? ", when \(what) is paid" : ", when \(what) comes out"
    }

    /// The change it takes, as one short sentence from the main option.
    public static func doableTitle(_ a: AffordAction) -> String {
        let amt = groups(#"\$[\d,]+(?:\.\d\d)?"#, a.title)?.first
        switch a.kind {
        case .move:
            // Name the account when it all comes from one ("Needs $1,186 from Emergency fund.").
            let from = groups(#"^Move \$[\d,.]+ from (.+?) by [A-Z][a-z]{2} \d+$"#, a.title)?[1]
            let src = from.flatMap { $0.contains(" and ") ? nil : $0 } ?? "savings"
            let buf = a.detail.contains("includes $100") ? ", including a $100 buffer" : ""
            return amt.map { "Needs \(wholeText($0)) from \(src)\(buf)." } ?? "Needs money from savings."
        case .skipPlan:
            // Name the plan ("Needs you to skip Ski weekend."), in whole dollars.
            guard a.title.hasPrefix("Skip ") else { return "Needs you to skip another plan." }
            var rest = String(a.title.dropFirst(5))
            if let re = try? NSRegularExpression(pattern: #"\$[\d,]+(?:\.\d\d)?"#) {
                for m in re.matches(in: rest, range: NSRange(rest.startIndex..., in: rest)).reversed() {
                    if let r = Range(m.range, in: rest) { rest.replaceSubrange(r, with: wholeText(String(rest[r]))) }
                }
            }
            return "Needs you to skip \(rest)."
        case .lean:
            if a.title.hasPrefix("Keep to about ") { return "Fits if you keep to about \(a.title.dropFirst(14))." }
            if let m = groups(#"^Spend nothing extra until ([^.]+)\. After that, keep everyday spending about (\$[\d,.]+) a day lower until ([^.]+)\."#, a.detail) {
                return "Fits if you spend $0 on everyday things through \(m[1]), then about \(wholeText(m[2])) a day less until \(m[3])."
            }
            if let m = groups(#"^Run lean until (.*)$"#, a.title) { return "Needs smaller daily limits until \(m[1])." }
            return a.title
        case .wait:
            return "Needs you to wait a little."
        case .cheaper:
            return amt.map { "Fits at \(wholeText($0))." } ?? "Fits for less."
        default:
            return "Needs a change."
        }
    }

    public struct Said: Codable, Sendable, Hashable {
        public var title: String
        public var why: String
    }

    /// The answer in plain words: a short headline and one sentence of why, with the real numbers.
    public static func explain(_ check: AffordCheck, reservedCents: Cents = 0, fixLabel: String? = nil) -> Said {
        let r = check.room
        let period = span(r.start, r.end)
        let floor = check.floorCents
        let lows = check.lowestUsual ?? check.lowest
        let after = lows.after.cents
        let afterDate = lows.after.date
        let already = lows.before.cents < floor
        // Under your minimum because of this plan, not because money was already short.
        let below = after < floor && !already
        let card = check.cash.beyondHorizon ? nil : check.card

        if check.verdict == .yes {
            if reservedCents > 0 && check.headline == "Yes, it's already planned." {
                return Said(title: "Fits · planned", why: "\(dollars(reservedCents)) already set aside for this. \(r.after > 0 ? "With it, \(dollars(r.after)) of spare cash is left for \(period)." : "It uses the rest of your spare cash for \(period).")")
            }
            // It fits your limits, but at your usual pace the balance dips under your minimum.
            if after < floor {
                return Said(title: "Only on your limits", why: "Only if you keep to your daily limits. At your usual pace your balance dips to \(dollars(after)) on \(afterDate.short), \(dollars(floor - after)) under your \(dollars(floor)) minimum.")
            }
            // Past this pay period's spare cash, covered by the extra money already in checking.
            if let cushion = r.cushion {
                let past = cushion - (r.keep ?? 0)
                // Named in dollars: how far above your minimum checking already sits at its lowest point.
                let xtra = "your \(dollars((check.lowestUsual ?? check.lowest).before.cents - floor)) cushion above your minimum"
                let stays = "Your balance stays at least \(dollars(after - floor)) above your \(dollars(floor)) minimum."
                if let card {
                    return Said(title: "Fits", why: "\(card.name) bill \(card.due.short) becomes \(dollars(card.withCents)), \(dollars(Cents((Double(cushion) / 100).rounded(.up)) * 100)) more than checking can cover by then, and \(xtra) covers it. \(stays)")
                }
                if past <= 0 { return Said(title: "Fits", why: "It leaves \(dollars(r.after)) of your spare cash for \(period); \(xtra) covers the rest of your usual spending. \(stays)") }
                // Spare cash and what's past it add up to the price exactly, and spare cash is said the way the
                // spare cash tile says it (to the nearest dollar).
                let beforeD = Cents((Double(r.before) / 100).rounded()) * 100
                return Said(title: "Fits", why: beforeD > 0 ? "It's past your \(dollars(beforeD)) spare cash for \(period), so it comes out of \(xtra), which already counts that spare cash. \(stays)" : "Your plans already use the spare cash for \(period), so this comes from \(xtra). \(stays)")
            }
            if leavesTooLittle(check) {
                return Said(title: "With a change", why: "Fits if you spend less until \(r.end.short): it leaves \(dollars(r.after)) for everyday things, and you usually spend about \(dollars(r.usualAhead ?? 0)).")
            }
            if let card {
                return Said(title: "Fits", why: "\(card.name) bill \(card.due.short) becomes \(dollars(card.withCents)), payable in full.")
            }
            if r.borrowed > 0 {
                return Said(title: "Fits", why: "Just: uses \(dollars(r.borrowed)) of next pay period's money.")
            }
            return Said(title: "Fits", why: "Your spare cash for \(period) goes from \(dollars(r.before)) to \(dollars(r.after)).")
        }
        // Spare cash as said beside a shortfall: whatever is past it (rounded up) and it add up to the price exactly.
        let spare = dollars(r.before + r.shortfall - Cents((Double(r.shortfall) / 100).rounded(.up)) * 100)
        // Under $0 is an overdraft: say it in those words.
        // Under $0: name the first day it happens (and how low it gets, when that's later).
        let zero = check.belowZero
        let when = zeroWhen(check)
        let zeroAt = zero.map { $0.date != afterDate } == true
            ? "on \(zero!.date.short)\(when), down to \(dollars(Advisor.floorDiv(after, 100) * 100)) on \(afterDate.short)"
            : "(to \(dollars(Advisor.floorDiv(after, 100) * 100))) on \(afterDate.short)\(when)"
        let dip = after < 0
            ? "checking would go below $0 \(zeroAt): you could be charged an overdraft fee."
            // Rounded down, so it never reads as "dip to $500, under your $500 minimum".
            : "your balance would dip to \(dollars(Advisor.floorDiv(after, 100) * 100)) on \(afterDate.short), under your \(dollars(floor)) minimum."
        let gap: String
        if below {
            gap = "Without a change, \(dip)"
        } else if let card {
            gap = "\(card.name) bill would be \(dollars(Cents((Double(card.withCents - card.capCents) / 100).rounded(.up)) * 100)) more than you can pay."
        } else {
            let up = Cents((Double(r.shortfall) / 100).rounded(.up)) * 100
            gap = "That's \(dollars(up)) more than your spare cash for \(period) (\(spare))."
        }
        // With a change: one reason, the one the change answers (as on the website).
        if check.verdict == .yesWithPlan {
            let without = check.action.kind == .move ? "If you don't move savings," : "Without the change,"
            let why: String
            let extraUp = dollars(Cents((Double(r.shortfall) / 100).rounded(.up)) * 100)
            // Half your usual everyday spending until payday is kept too: say how much of the move that is.
            let usual = r.usualAhead.map { " (you usually spend about \(dollars($0)) until \(r.end.short))" } ?? ""
            if check.action.kind == .move, r.cushion != nil, below || zero != nil {
                // Savings tops up the extra money already in checking, just enough to keep your minimum.
                // An overdraft leads with its date; the move is just what keeps your minimum.
                why = zero != nil ? "Move it first: without it, \(dip)" : "\(without) \(dip) The move keeps you $100 above it."
            } else if check.action.kind == .move, let keep = r.keep, keep > 0, card == nil {
                why = r.shortfall > 0
                    ? "That's \(extraUp) past your \(spare) spare cash for \(period), plus \(dollars(keep)) so you keep about half of what you usually spend on everyday things\(usual)."
                    : "It would leave \(dollars(r.after)) for everyday things; moving this much keeps \(dollars(r.after + keep)) for them\(usual)."
            } else if r.shortfall == 0, card == nil, !below, let u = r.usualAhead, r.after * 2 < u {
                why = "It leaves \(dollars(r.after)) for everyday things until \(r.end.short), and you usually spend about \(dollars(u))."
            } else if r.shortfall > 0 && card == nil {
                let extra = dollars(Cents((Double(r.shortfall) / 100).rounded(.up)) * 100)
                why = check.action.kind == .move
                    ? "That's the part past your \(spare) spare cash for \(period)."
                    : "Your spare cash for \(period) is \(spare), so the other \(extra) \(check.action.kind == .lean ? "comes from your next pay periods" : "needs the change")."
            } else if below {
                why = "\(without) \(dip)"
            } else {
                why = gap
            }
            // Savings fixes it, but only if it's moved first: say when checking would go under $0 without it.
            let overdraft = zero.map { z in card == nil && check.action.kind == .move && !why.contains("below $0")
                ? " Move it first: without it, checking goes below $0 on \(z.date.short)\(zeroWhen(check)) (to \(dollars(z.cents))) and you could be charged an overdraft fee."
                : "" } ?? ""
            return Said(title: word(check), why: "\(fixLabel.map { "\($0)." } ?? doableTitle(check.action)) \(why)\(overdraft)")
        }
        // Both reasons when both apply, so a savings amount bigger than the dip still adds up.
        let both = below && r.shortfall > 0 && card == nil
            ? "It's more than your spare cash for \(period) (\(spare)), and \(dip)"
            : gap
        return Said(title: "Not yet", why: "\(both) Savings can't cover it yet.")
    }
}

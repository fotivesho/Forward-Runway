import Foundation

// Port of src/lib/view/spend.ts monthBuckets and cashFlow: money in vs money out per month.
// Card purchases count once, when you buy; card payments and transfers between your own accounts never
// count (that would count the same money twice).

public struct FlowBucket: Sendable, Hashable {
    public var label: String
    public var start: Day
    public var end: Day
    /// Contains today: the rest of it is still to come.
    public var current: Bool
    public var inCents: Cents = 0
    public var outCents: Cents = 0
    /// Part of `outCents` that went to savings: still yours, just set aside.
    public var savingsCents: Cents = 0
}

public enum CashFlow {
    static let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

    static func monthLabel(_ d: Day, _ today: Day) -> String {
        let name = months[d.month - 1]
        return d.year == today.year ? name : "\(name) ’\(String(String(d.year).suffix(2)))"
    }

    /// The last `count` months, this one last.
    public static func monthBuckets(_ today: Day, count: Int = 6) -> [FlowBucket] {
        stride(from: count - 1, through: 0, by: -1).map { i in
            let start = today.startOfMonth.adding(months: -i).startOfMonth
            let end = start.endOfMonth
            return FlowBucket(label: monthLabel(start, today), start: start, end: end, current: today >= start && today <= end)
        }
    }

    /// Money in vs money out per bucket. Past: what happened. Current bucket: so far plus what's scheduled.
    public static func of(_ input: EngineInput, today: Day, buckets: [FlowBucket]) -> [FlowBucket] {
        // A connected bank shows what actually happened, so its accounts' past bills come from it, not the schedule.
        let bankAccounts = Set(input.accounts.filter { $0.balanceSource == .bank }.map(\.id))
        return buckets.map { b in
            var b = b
            var inC = 0, outC = 0, saved = 0
            for r in input.rules {
                if r.active == false || r.kind == .cardPayment || r.kind == .transfer { continue }
                // A planned spending estimate is replaced by what you actually logged once it's past.
                let pastSkipsEstimate = r.kind == .expense
                for o in Scheduler.occurrences(of: r, overrides: input.overrides, from: b.start, to: b.end) {
                    if o.date < b.start || o.date > b.end { continue }
                    if pastSkipsEstimate && o.date < today { continue }
                    if o.date < today && bankAccounts.contains(r.accountId) { continue }
                    if o.posted && bankAccounts.contains(r.accountId) { continue }
                    if r.kind == .income { inC += o.amountCents } else {
                        outC += o.amountCents
                        if r.kind == .savingsTransfer { saved += o.amountCents }
                    }
                }
            }
            for t in input.transactions {
                if t.date < b.start || t.date > b.end { continue }
                if t.status == .planned && t.date < today { continue }
                if t.status != .planned && t.date > today { continue }
                if Patterns.notSpendingTxn(t) { continue }
                // A refund lowers spending; it isn't income.
                if Budget.isRefund(t) { outC -= t.amountCents } else if t.direction == .inflow { inC += t.amountCents } else { outC += t.amountCents }
            }
            b.inCents = inC
            b.outCents = outC
            b.savingsCents = saved
            return b
        }
    }
}

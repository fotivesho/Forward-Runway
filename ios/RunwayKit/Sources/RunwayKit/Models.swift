import Foundation

// The forecast's inputs. Field names and values match the web app's engine types
// (src/lib/engine/types.ts), so the same JSON decodes on both sides.
//
// Sign conventions (same as the web):
// - Amounts are integer cents. Rule, transaction and transfer amounts are always positive; direction is explicit.
// - Inside the engine every account has a "value": assets positive, cards and loans negative (−owed).
//   A card purchase lowers the card's value; paying the card is an ordinary transfer.
// - Only spendable accounts make up "cash". A purchase on a card only touches cash when the card is paid.

public enum AccountKind: String, Codable, Sendable, CaseIterable {
    case checking, savings, cash
    case creditCard = "credit_card"
    case loan

    public var isLiability: Bool { self == .creditCard || self == .loan }
}

public enum BalanceSource: String, Codable, Sendable {
    case manual, statement, onboarding, bank
    case imported = "import"
}

public struct Account: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var name: String
    public var kind: AccountKind
    /// Assets: amount held. Cards and loans: amount owed (positive). nil = unknown.
    public var balanceCents: Cents?
    /// The balance is the opening balance at the start of this day.
    public var balanceAsOf: Day?
    public var balanceSource: BalanceSource
    public var balanceUpdatedAt: String?
    /// Counts toward spendable cash. Never true in effect for cards and loans.
    public var isSpendable: Bool
    public var creditLimitCents: Cents?
    /// 1–31, −1 = last day.
    public var statementCloseDay: Int?
    /// 1–31, −1 = last day.
    public var paymentDueDay: Int?
    /// The cash account that pays this card.
    public var paymentAccountId: String?
    /// Default true.
    public var payInFull: Bool?
    /// 2499 = 24.99%
    public var aprBps: Int?
    public var minimumPaymentCents: Cents?
    public var archived: Bool?
    public var bankConnectionId: String?

    public init(
        id: String, name: String, kind: AccountKind, balanceCents: Cents?, balanceAsOf: Day?,
        balanceSource: BalanceSource = .manual, balanceUpdatedAt: String? = nil, isSpendable: Bool,
        creditLimitCents: Cents? = nil, statementCloseDay: Int? = nil, paymentDueDay: Int? = nil,
        paymentAccountId: String? = nil, payInFull: Bool? = nil, aprBps: Int? = nil,
        minimumPaymentCents: Cents? = nil, archived: Bool? = nil, bankConnectionId: String? = nil
    ) {
        self.id = id
        self.name = name
        self.kind = kind
        self.balanceCents = balanceCents
        self.balanceAsOf = balanceAsOf
        self.balanceSource = balanceSource
        self.balanceUpdatedAt = balanceUpdatedAt
        self.isSpendable = isSpendable
        self.creditLimitCents = creditLimitCents
        self.statementCloseDay = statementCloseDay
        self.paymentDueDay = paymentDueDay
        self.paymentAccountId = paymentAccountId
        self.payInFull = payInFull
        self.aprBps = aprBps
        self.minimumPaymentCents = minimumPaymentCents
        self.archived = archived
        self.bankConnectionId = bankConnectionId
    }

    var isArchived: Bool { archived == true }
}

public enum Frequency: String, Codable, Sendable, CaseIterable {
    case once, weekly, biweekly, monthly, semimonthly
}

public enum WeekendAdjust: String, Codable, Sendable {
    /// Keep the date even on a weekend.
    case stay = "none"
    /// Move to the Friday before.
    case before
    /// Move to the Monday after.
    case after
}

public struct Schedule: Codable, Sendable, Hashable {
    public var frequency: Frequency
    /// First possible occurrence (the anchor for weekly and biweekly).
    public var startDate: Day
    public var endDate: Day?
    /// Monthly: day of month (−1 = last). Defaults to the start date's day. Semimonthly: first day (default 1).
    public var dayOfMonth: Int?
    /// Semimonthly: second day (default 15, −1 = last).
    public var secondDayOfMonth: Int?
    public var weekendAdjust: WeekendAdjust?

    public init(frequency: Frequency, startDate: Day, endDate: Day? = nil, dayOfMonth: Int? = nil, secondDayOfMonth: Int? = nil, weekendAdjust: WeekendAdjust? = nil) {
        self.frequency = frequency
        self.startDate = startDate
        self.endDate = endDate
        self.dayOfMonth = dayOfMonth
        self.secondDayOfMonth = secondDayOfMonth
        self.weekendAdjust = weekendAdjust
    }
}

public enum RuleKind: String, Codable, Sendable, CaseIterable {
    case income, bill, subscription
    case loanPayment = "loan_payment"
    case savingsTransfer = "savings_transfer"
    case cardPayment = "card_payment"
    case transfer, expense
}

public struct RecurringRule: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var name: String
    public var kind: RuleKind
    public var amountCents: Cents
    /// Income: the account receiving. Everything else: the account the money leaves (may be a card).
    public var accountId: String
    /// Set for transfers, savings transfers, loan payments and card payments.
    public var toAccountId: String?
    public var category: String?
    public var schedule: Schedule
    public var isEstimate: Bool?
    public var active: Bool?

    public init(id: String, name: String, kind: RuleKind, amountCents: Cents, accountId: String, toAccountId: String? = nil, category: String? = nil, schedule: Schedule, isEstimate: Bool? = nil, active: Bool? = nil) {
        self.id = id
        self.name = name
        self.kind = kind
        self.amountCents = amountCents
        self.accountId = accountId
        self.toAccountId = toAccountId
        self.category = category
        self.schedule = schedule
        self.isEstimate = isEstimate
        self.active = active
    }

    var isActive: Bool { active != false }
    /// The account it moves money into, if any (an empty id counts as none, as on the web).
    var destination: String? {
        guard let to = toAccountId, !to.isEmpty else { return nil }
        return to
    }
}

public enum OverrideAction: String, Codable, Sendable {
    /// Drop this occurrence.
    case skip
    /// Change its date and/or amount.
    case modify
    /// Already reflected in the balance.
    case posted
}

public struct OccurrenceOverride: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var ruleId: String
    /// The scheduled date before weekend adjustment: the occurrence's identity.
    public var originalDate: Day
    public var action: OverrideAction
    public var newDate: Day?
    public var amountCents: Cents?
    public var note: String?

    public init(id: String, ruleId: String, originalDate: Day, action: OverrideAction, newDate: Day? = nil, amountCents: Cents? = nil, note: String? = nil) {
        self.id = id
        self.ruleId = ruleId
        self.originalDate = originalDate
        self.action = action
        self.newDate = newDate
        self.amountCents = amountCents
        self.note = note
    }
}

public enum TxnDirection: String, Codable, Sendable {
    case inflow = "in"
    case outflow = "out"
}

public enum TxnStatus: String, Codable, Sendable {
    /// Expected.
    case planned
    /// It happened.
    case posted
}

public struct OneTimeTransaction: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var date: Day
    public var amountCents: Cents
    /// Relative to the account: on a card, "out" is a purchase and "in" a refund or payment.
    public var direction: TxnDirection
    public var accountId: String
    public var description: String
    public var category: String?
    public var status: TxnStatus
    /// Already reflected in the account balance: ignored by the forecast.
    public var cleared: Bool?
    public var isEstimate: Bool?
    public var flexible: Bool?
    public var pending: Bool?
    public var externalId: String?
    public var excluded: Bool?
    public var note: String?
    /// Part of a trip or a one-off buy you confirmed ("Italy trip"): still money spent, but it never
    /// shapes what's usual (limits, estimates, averages, insights).
    public var oneOff: String?

    /// Set when this charge is a calendar plan's actual cost (kept out of the learned everyday rate).
    public var calendarEventId: String?

    public init(id: String, date: Day, amountCents: Cents, direction: TxnDirection, accountId: String, description: String, category: String? = nil, status: TxnStatus, cleared: Bool? = nil, isEstimate: Bool? = nil, flexible: Bool? = nil, pending: Bool? = nil, externalId: String? = nil, excluded: Bool? = nil, note: String? = nil, calendarEventId: String? = nil, oneOff: String? = nil) {
        self.calendarEventId = calendarEventId
        self.oneOff = oneOff
        self.id = id
        self.date = date
        self.amountCents = amountCents
        self.direction = direction
        self.accountId = accountId
        self.description = description
        self.category = category
        self.status = status
        self.cleared = cleared
        self.isEstimate = isEstimate
        self.flexible = flexible
        self.pending = pending
        self.externalId = externalId
        self.excluded = excluded
        self.note = note
    }
}

public struct Transfer: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var date: Day
    public var fromAccountId: String
    public var toAccountId: String
    public var amountCents: Cents
    public var note: String?
    public var cleared: Bool?
    public var status: TxnStatus?

    public init(id: String, date: Day, fromAccountId: String, toAccountId: String, amountCents: Cents, note: String? = nil, cleared: Bool? = nil, status: TxnStatus? = nil) {
        self.id = id
        self.date = date
        self.fromAccountId = fromAccountId
        self.toAccountId = toAccountId
        self.amountCents = amountCents
        self.note = note
        self.cleared = cleared
        self.status = status
    }
}

public enum StatementStatus: String, Codable, Sendable {
    case unpaid, partial, paid
}

public struct CardStatement: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var accountId: String
    public var closingDate: Day
    public var statementBalanceCents: Cents
    public var minimumDueCents: Cents?
    public var dueDate: Day
    public var paidCents: Cents
    public var status: StatementStatus

    public init(id: String, accountId: String, closingDate: Day, statementBalanceCents: Cents, minimumDueCents: Cents? = nil, dueDate: Day, paidCents: Cents, status: StatementStatus) {
        self.id = id
        self.accountId = accountId
        self.closingDate = closingDate
        self.statementBalanceCents = statementBalanceCents
        self.minimumDueCents = minimumDueCents
        self.dueDate = dueDate
        self.paidCents = paidCents
        self.status = status
    }
}

public enum GoalKind: String, Codable, Sendable {
    case wedding, emergency, debt, other
}

public struct SavingsGoal: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var name: String
    public var kind: GoalKind
    public var accountId: String?
    public var targetCents: Cents
    public var targetDate: Day?
    /// Planned per month. If no transfer rule funds it, the forecast sets it aside on the 1st.
    public var monthlyContributionCents: Cents?
    /// Protected goals are never suggested as a source of money.
    public var protected: Bool?

    public init(id: String, name: String, kind: GoalKind, accountId: String?, targetCents: Cents, targetDate: Day? = nil, monthlyContributionCents: Cents? = nil, protected: Bool? = nil) {
        self.id = id
        self.name = name
        self.kind = kind
        self.accountId = accountId
        self.targetCents = targetCents
        self.targetDate = targetDate
        self.monthlyContributionCents = monthlyContributionCents
        self.protected = protected
    }
}

public struct ForecastSettings: Codable, Sendable, Hashable {
    /// The cushion: cash below this is "below your minimum".
    public var cashFloorCents: Cents
    public var defaultHorizonDays: Int
    /// Spendable balances older than this many days are stale.
    public var staleAfterDays: Int
    /// Pay each statement on its due date when no payment is scheduled.
    public var autoPayStatements: Bool
    public var unseenPlansBufferPct: Int

    public init(cashFloorCents: Cents = 50_000, defaultHorizonDays: Int = 90, staleAfterDays: Int = 3, autoPayStatements: Bool = true, unseenPlansBufferPct: Int = 15) {
        self.cashFloorCents = cashFloorCents
        self.defaultHorizonDays = defaultHorizonDays
        self.staleAfterDays = staleAfterDays
        self.autoPayStatements = autoPayStatements
        self.unseenPlansBufferPct = unseenPlansBufferPct
    }
}

public struct EngineInput: Codable, Sendable, Hashable {
    public var today: Day
    public var accounts: [Account]
    public var rules: [RecurringRule]
    public var overrides: [OccurrenceOverride]
    public var transactions: [OneTimeTransaction]
    public var transfers: [Transfer]
    public var statements: [CardStatement]
    public var goals: [SavingsGoal]
    public var settings: ForecastSettings
    /// How everyday purchases are paid: "debit", "auto" (learned from history), or a card's id. Default auto.
    public var everydayPay: String?
    /// Calendar plans ahead with their cost, and the card they're going on (if any).
    public var plans: [PlanCost]?
    /// "Not today" on a likely trip: category → the day it starts again (the web keeps these as
    /// corrections "trip_later:<category>"; the phone keeps them with its own settings).
    public var tripLater: [String: Day]?
    /// "More room on Saturdays": weekday (0 = Sunday, as text) → how much more of a share it gets; 1 = you said
    /// no. The web keeps these as corrections "day_room:<weekday>" (day-shape.ts dayRoom).
    public var dayRoom: [String: Double]?
    /// Your own monthly budgets by category, and your budget choices (the web reads these from its own
    /// settings): daily limits place each category's budget on the days it happens (category-days.ts).
    public var budgets: [String: Cents]?
    public var budgetPrefs: Budget.Prefs?
    /// "Only say yes from spare cash": a purchase past this pay period's spare cash (or the max card bill) is
    /// never a plain yes from the extra money already in checking; it needs savings or a change.
    public var strictYes: Bool?

    public struct PlanCost: Codable, Sendable, Hashable {
        /// The calendar plan it comes from, so checking that plan can leave it out (never counted twice).
        public var id: String? = nil
        public var date: Day
        public var cents: Cents
        public var paymentAccountId: String?

        public init(id: String? = nil, date: Day, cents: Cents, paymentAccountId: String? = nil) {
            self.id = id
            self.date = date
            self.cents = cents
            self.paymentAccountId = paymentAccountId
        }
    }

    public init(today: Day, accounts: [Account] = [], rules: [RecurringRule] = [], overrides: [OccurrenceOverride] = [], transactions: [OneTimeTransaction] = [], transfers: [Transfer] = [], statements: [CardStatement] = [], goals: [SavingsGoal] = [], settings: ForecastSettings = ForecastSettings(), everydayPay: String? = nil, plans: [PlanCost]? = nil) {
        self.everydayPay = everydayPay
        self.plans = plans
        self.today = today
        self.accounts = accounts
        self.rules = rules
        self.overrides = overrides
        self.transactions = transactions
        self.transfers = transfers
        self.statements = statements
        self.goals = goals
        self.settings = settings
    }
}

// MARK: - The forecast's output

public enum ItemSource: String, Codable, Sendable {
    case rule
    case oneTime = "one_time"
    case transfer
    case cardStatement = "card_statement"
    case cardProjected = "card_projected"
    case goalReserve = "goal_reserve"
    case scenario
}

public enum ItemKind: String, Codable, Sendable {
    case income, bill, subscription
    case loanPayment = "loan_payment"
    case savingsTransfer = "savings_transfer"
    case cardPayment = "card_payment"
    case transfer, expense
    case cardPurchase = "card_purchase"
    case refund
    case goalReserve = "goal_reserve"

    public init(_ kind: RuleKind) {
        self = ItemKind(rawValue: kind.rawValue)!
    }
}

public struct Posting: Codable, Sendable, Hashable {
    public var accountId: String
    /// Change in the account's value (see the sign conventions above).
    public var deltaCents: Cents

    public init(accountId: String, deltaCents: Cents) {
        self.accountId = accountId
        self.deltaCents = deltaCents
    }
}

public struct ForecastItem: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var date: Day
    public var label: String
    public var kind: ItemKind
    public var source: ItemSource
    public var sourceId: String
    public var category: String?
    public var postings: [Posting]
    /// Net effect on spendable cash (the postings on spendable accounts).
    public var cashEffectCents: Cents
    public var isEstimate: Bool
    /// The originally scheduled date, when an override moved it.
    public var movedFrom: Day?
    public var note: String?

    public init(id: String, date: Day, label: String, kind: ItemKind, source: ItemSource, sourceId: String, category: String? = nil, postings: [Posting], cashEffectCents: Cents = 0, isEstimate: Bool, movedFrom: Day? = nil, note: String? = nil) {
        self.id = id
        self.date = date
        self.label = label
        self.kind = kind
        self.source = source
        self.sourceId = sourceId
        self.category = category
        self.postings = postings
        self.cashEffectCents = cashEffectCents
        self.isEstimate = isEstimate
        self.movedFrom = movedFrom
        self.note = note
    }
}

public struct ForecastDay: Sendable, Hashable, Identifiable {
    public var date: Day
    public var openingCents: Cents
    public var inflowsCents: Cents
    /// A positive number.
    public var outflowsCents: Cents
    public var closingCents: Cents
    /// Items that change cash today.
    public var items: [ForecastItem]
    /// Items today that don't change cash (card purchases, moves between cash accounts…).
    public var nonCashItems: [ForecastItem]
    public var belowFloor: Bool
    public var negative: Bool

    public var id: Day { date }
}

public enum IssueSeverity: String, Codable, Sendable {
    case critical, warning, info

    var rank: Int {
        switch self {
        case .critical: return 0
        case .warning: return 1
        case .info: return 2
        }
    }
}

public enum IssueCode: String, Codable, Sendable {
    case noCashAccount = "no_cash_account"
    case missingBalance = "missing_balance"
    case staleBalance = "stale_balance"
    case noIncome = "no_income"
    case cardMissingDates = "card_missing_dates"
    case cardNoStatement = "card_no_statement"
    case cardStaleBalance = "card_stale_balance"
    case goalNoAccount = "goal_no_account"
    case estimatesPresent = "estimates_present"
    case balanceGap = "balance_gap"
}

public struct ForecastIssue: Codable, Sendable, Hashable {
    public var code: IssueCode
    public var severity: IssueSeverity
    /// True when this means the forecast can't be trusted as complete.
    public var makesIncomplete: Bool
    public var message: String
    /// The one focused question the app can ask to resolve it.
    public var question: String?
    public var accountId: String?
    public var goalId: String?
}

public enum CardStatementState: String, Codable, Sendable {
    case unpaid, partial, paid, projected
}

public struct CardStatementProjection: Sendable, Hashable {
    public var closingDate: Day
    public var dueDate: Day
    /// When the payment actually leaves checking: the due date, or the next business day.
    public var payDate: Day
    public var balanceCents: Cents
    public var paidOrScheduledCents: Cents
    public var autoPaymentCents: Cents
    public var isProjected: Bool
    public var status: CardStatementState
    public var statementId: String?
}

public struct CardProjection: Sendable, Hashable {
    public var accountId: String
    public var name: String
    public var currentOwedCents: Cents
    public var creditLimitCents: Cents?
    public var statements: [CardStatementProjection]
    /// Purchases charged to this card within the horizon (never subtracted from cash).
    public var projectedChargesCents: Cents
}

public struct LowPoint: Codable, Sendable, Hashable {
    public var date: Day
    public var cents: Cents

    public init(date: Day, cents: Cents) {
        self.date = date
        self.cents = cents
    }
}

public struct Forecast: Sendable, Hashable {
    public var startDate: Day
    public var endDate: Day
    public var horizonDays: Int
    public var cashAccountIds: [String]
    public var startingCashCents: Cents
    public var endingCashCents: Cents
    public var totalInflowsCents: Cents
    public var totalOutflowsCents: Cents
    public var lowest: LowPoint
    public var firstBelowFloor: Day?
    public var firstNegative: Day?
    public var floorCents: Cents
    public var days: [ForecastDay]
    /// Every account's opening value on the start date.
    public var openingByAccount: [String: Cents]
    /// Every account's closing value on the end date.
    public var closingByAccount: [String: Cents]
    public var cards: [CardProjection]
    public var assumptions: [String]
    public var issues: [ForecastIssue]
    /// False when any issue makes the forecast incomplete.
    public var complete: Bool
}

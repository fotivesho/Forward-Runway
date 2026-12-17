import Foundation
import SwiftData

// Local storage (SwiftData). Records keep plain values (raw strings for enums, ISO strings for days) so the
// schema stays simple to migrate and ready for iCloud sync later: no unique constraints, every property
// optional or defaulted. `EngineMapping` turns them into the engine's types.

@Model
final class AccountRecord {
    var id: String = UUID().uuidString
    var name: String = ""
    var kindRaw: String = "checking"
    var balanceCents: Int?
    var balanceAsOfISO: String?
    var isSpendable: Bool = true
    var creditLimitCents: Int?
    var statementCloseDay: Int?
    var paymentDueDay: Int?
    var paymentAccountId: String?
    var payInFull: Bool = true
    var aprBps: Int?
    var minimumPaymentCents: Int?
    var archived: Bool = false
    var sortOrder: Int = 0
    /// Where the balance comes from ("bank" when your bank keeps it), as your account on the website says.
    var balanceSourceRaw: String?
    /// Set when the account is connected to your bank.
    var bankConnectionId: String?

    init(id: String, name: String, kindRaw: String, balanceCents: Int?, balanceAsOfISO: String?, isSpendable: Bool, sortOrder: Int) {
        self.id = id
        self.name = name
        self.kindRaw = kindRaw
        self.balanceCents = balanceCents
        self.balanceAsOfISO = balanceAsOfISO
        self.isSpendable = isSpendable
        self.sortOrder = sortOrder
    }
}

@Model
final class RuleRecord {
    var id: String = UUID().uuidString
    var name: String = ""
    var kindRaw: String = "bill"
    var amountCents: Int = 0
    var accountId: String = ""
    var toAccountId: String?
    var category: String?
    var frequencyRaw: String = "monthly"
    var startISO: String = ""
    var endISO: String?
    var dayOfMonth: Int?
    var secondDayOfMonth: Int?
    var weekendAdjustRaw: String?
    var isEstimate: Bool = false
    var active: Bool = true

    init(id: String, name: String, kindRaw: String, amountCents: Int, accountId: String, frequencyRaw: String, startISO: String) {
        self.id = id
        self.name = name
        self.kindRaw = kindRaw
        self.amountCents = amountCents
        self.accountId = accountId
        self.frequencyRaw = frequencyRaw
        self.startISO = startISO
    }
}

@Model
final class TransactionRecord {
    var id: String = UUID().uuidString
    var dateISO: String = ""
    var amountCents: Int = 0
    /// "in" or "out"
    var directionRaw: String = "out"
    var accountId: String = ""
    var title: String = ""
    var category: String?
    /// "planned" or "posted"
    var statusRaw: String = "planned"
    var cleared: Bool = false
    var isEstimate: Bool?
    /// Everyday spending you could trim (groceries, dining), as opposed to fixed costs.
    var flexible: Bool?
    /// Not counted as spending.
    var excluded: Bool?
    var note: String?
    /// Set when this charge is a calendar plan's actual cost.
    var calendarEventId: String?
    /// A trip or one-time buy you kept out of your usual (its label): still spent, just not everyday.
    var oneOff: String?
    /// Your bank hasn't settled it yet.
    var pending: Bool?
    /// The day your bank posted it, when you moved it to the day it really happened (the website's "txn_date:<id>").
    var postedISO: String?

    init(id: String, dateISO: String, amountCents: Int, directionRaw: String, accountId: String, title: String, statusRaw: String) {
        self.id = id
        self.dateISO = dateISO
        self.amountCents = amountCents
        self.directionRaw = directionRaw
        self.accountId = accountId
        self.title = title
        self.statusRaw = statusRaw
    }
}

@Model
final class StatementRecord {
    var id: String = UUID().uuidString
    var accountId: String = ""
    var closingISO: String = ""
    var balanceCents: Int = 0
    var minimumDueCents: Int?
    var dueISO: String = ""
    var paidCents: Int = 0
    var statusRaw: String = "unpaid"

    init(id: String, accountId: String, closingISO: String, balanceCents: Int, dueISO: String, paidCents: Int, statusRaw: String) {
        self.id = id
        self.accountId = accountId
        self.closingISO = closingISO
        self.balanceCents = balanceCents
        self.dueISO = dueISO
        self.paidCents = paidCents
        self.statusRaw = statusRaw
    }
}

/// One date of a repeating item changed by hand: skipped, or moved and/or a different amount.
@Model
final class OverrideRecord {
    var id: String = UUID().uuidString
    var ruleId: String = ""
    /// The scheduled date before weekend adjustment: which occurrence this is.
    var originalDateISO: String = ""
    /// "skip" or "modify".
    var actionRaw: String = "modify"
    var newDateISO: String?
    var amountCents: Int?

    init(ruleId: String, originalDateISO: String, actionRaw: String, newDateISO: String? = nil, amountCents: Int? = nil) {
        self.ruleId = ruleId
        self.originalDateISO = originalDateISO
        self.actionRaw = actionRaw
        self.newDateISO = newDateISO
        self.amountCents = amountCents
    }
}

/// Money moved between your own accounts on a date, planned or done (e.g. from savings to cover a shortfall).
@Model
final class TransferRecord {
    var id: String = UUID().uuidString
    var dateISO: String = ""
    var fromAccountId: String = ""
    var toAccountId: String = ""
    var amountCents: Int = 0
    var note: String?
    /// "planned" or "posted".
    var statusRaw: String = "planned"
    var cleared: Bool = false

    init(dateISO: String, fromAccountId: String, toAccountId: String, amountCents: Int, note: String? = nil, statusRaw: String = "planned") {
        self.dateISO = dateISO
        self.fromAccountId = fromAccountId
        self.toAccountId = toAccountId
        self.amountCents = amountCents
        self.note = note
        self.statusRaw = statusRaw
    }
}

@Model
final class GoalRecord {
    var id: String = UUID().uuidString
    var name: String = ""
    var kindRaw: String = "other"
    var accountId: String?
    var targetCents: Int = 0
    var targetISO: String?
    var monthlyContributionCents: Int?
    var isProtected: Bool = false

    init(id: String, name: String, kindRaw: String, accountId: String?, targetCents: Int) {
        self.id = id
        self.name = name
        self.kindRaw = kindRaw
        self.accountId = accountId
        self.targetCents = targetCents
    }
}

/// One row: your forecast preferences.
@Model
final class SettingsRecord {
    var cashFloorCents: Int = 50_000
    var everydayPerDayCents: Int = 0
    var horizonDays: Int = 90
    var staleAfterDays: Int = 3
    var autoPayStatements: Bool = true

    init(cashFloorCents: Int, everydayPerDayCents: Int, horizonDays: Int) {
        self.cashFloorCents = cashFloorCents
        self.everydayPerDayCents = everydayPerDayCents
        self.horizonDays = horizonDays
    }
}

/// A monthly budget you set for one everyday category (from now on).
@Model
final class CategoryBudgetRecord {
    var name: String = ""
    var monthlyCents: Int = 0

    init(name: String, monthlyCents: Int) {
        self.name = name
        self.monthlyCents = monthlyCents
    }
}

enum AppSchema {
    static let models: [any PersistentModel.Type] = [
        AccountRecord.self, RuleRecord.self, TransactionRecord.self, StatementRecord.self, GoalRecord.self, SettingsRecord.self,
        CategoryBudgetRecord.self, OverrideRecord.self, TransferRecord.self,
    ]
}

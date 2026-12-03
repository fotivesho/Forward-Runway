import Foundation

/// A fictional household for first launch, previews and tests. Dates are relative to `today`, so the
/// forecast always has a payday, rent and a card bill ahead. Mirrors the web app's demo.
public enum SampleHousehold {
    public enum ID {
        public static let checking = "sample-checking"
        public static let savings = "sample-savings"
        public static let wedding = "sample-wedding"
        public static let visa = "sample-visa"
        public static let carLoan = "sample-car-loan"
    }

    /// Everyday spending the sample assumes, per day.
    public static let everydayPerDayCents: Cents = 4_500

    public static func input(today: Day) -> EngineInput {
        // The card closes on the 20th and is due on the 15th; the last statement closed on the most recent 20th.
        let thisMonth20 = Day.clamped(year: today.year, month: today.month, day: 20)
        let lastClose = thisMonth20 < today ? thisMonth20 : thisMonth20.adding(months: -1)
        let lastDue = Day.nextDayOfMonth(after: lastClose, day: 15)
        let lastPaid = lastDue < today

        return EngineInput(
            today: today,
            accounts: [
                Account(id: ID.checking, name: "Everyday Checking", kind: .checking, balanceCents: 284_000, balanceAsOf: today, isSpendable: true),
                Account(id: ID.savings, name: "Emergency Savings", kind: .savings, balanceCents: 420_000, balanceAsOf: today, isSpendable: false),
                Account(id: ID.wedding, name: "Wedding Fund", kind: .savings, balanceCents: 960_000, balanceAsOf: today, isSpendable: false),
                Account(id: ID.visa, name: "Visa Rewards", kind: .creditCard, balanceCents: 124_000, balanceAsOf: today, balanceSource: .statement, isSpendable: false, creditLimitCents: 800_000, statementCloseDay: 20, paymentDueDay: 15, paymentAccountId: ID.checking, payInFull: true, aprBps: 2499),
                Account(id: ID.carLoan, name: "Car Loan", kind: .loan, balanceCents: 1_120_000, balanceAsOf: today, balanceSource: .statement, isSpendable: false, aprBps: 690, minimumPaymentCents: 32_000),
            ],
            rules: [
                RecurringRule(id: "sample-pay", name: "Paycheck", kind: .income, amountCents: 250_000, accountId: ID.checking, category: "Salary", schedule: Schedule(frequency: .biweekly, startDate: today.adding(days: 4 - 14 * 13))),
                RecurringRule(id: "sample-rent", name: "Rent", kind: .bill, amountCents: 165_000, accountId: ID.checking, category: "Housing", schedule: Schedule(frequency: .monthly, startDate: today.adding(days: -200), dayOfMonth: 1, weekendAdjust: .before)),
                RecurringRule(id: "sample-power", name: "Electric & gas", kind: .bill, amountCents: 14_000, accountId: ID.checking, category: "Utilities", schedule: Schedule(frequency: .monthly, startDate: today.adding(days: -200), dayOfMonth: 18), isEstimate: true),
                RecurringRule(id: "sample-phone", name: "Phone", kind: .bill, amountCents: 6_500, accountId: ID.visa, category: "Utilities", schedule: Schedule(frequency: .monthly, startDate: today.adding(days: -200), dayOfMonth: 8)),
                RecurringRule(id: "sample-stream", name: "Streaming", kind: .subscription, amountCents: 1_799, accountId: ID.visa, category: "Subscriptions", schedule: Schedule(frequency: .monthly, startDate: today.adding(days: -200), dayOfMonth: 22)),
                RecurringRule(id: "sample-gym", name: "Gym", kind: .subscription, amountCents: 4_000, accountId: ID.visa, category: "Fitness", schedule: Schedule(frequency: .monthly, startDate: today.adding(days: -200), dayOfMonth: 3)),
                RecurringRule(id: "sample-car", name: "Car loan payment", kind: .loanPayment, amountCents: 32_000, accountId: ID.checking, toAccountId: ID.carLoan, category: "Debt", schedule: Schedule(frequency: .monthly, startDate: today.adding(days: -200), dayOfMonth: 12)),
                RecurringRule(id: "sample-save", name: "Wedding savings", kind: .savingsTransfer, amountCents: 30_000, accountId: ID.checking, toAccountId: ID.wedding, category: "Savings", schedule: Schedule(frequency: .semimonthly, startDate: today.adding(days: -200), dayOfMonth: 15, secondDayOfMonth: -1)),
                RecurringRule(id: "sample-groceries", name: "Groceries", kind: .expense, amountCents: 10_000, accountId: ID.visa, category: "Groceries", schedule: Schedule(frequency: .weekly, startDate: today.adding(days: 2)), isEstimate: true),
            ],
            transactions: [
                OneTimeTransaction(id: "sample-flights", date: today.adding(days: 38), amountCents: 120_000, direction: .outflow, accountId: ID.visa, description: "Flights to Mia's wedding", category: "Travel", status: .planned),
                OneTimeTransaction(id: "sample-concert", date: today.adding(days: 8), amountCents: 8_000, direction: .outflow, accountId: ID.checking, description: "Concert tickets", category: "Entertainment", status: .planned),
            ],
            statements: [
                CardStatement(id: "sample-statement", accountId: ID.visa, closingDate: lastClose, statementBalanceCents: 86_000, minimumDueCents: 3_500, dueDate: lastDue, paidCents: lastPaid ? 86_000 : 0, status: lastPaid ? .paid : .unpaid),
            ],
            goals: [
                SavingsGoal(id: "sample-goal-wedding", name: "Wedding", kind: .wedding, accountId: ID.wedding, targetCents: 2_500_000, targetDate: today.adding(days: 300), monthlyContributionCents: 80_000, protected: true),
                SavingsGoal(id: "sample-goal-emergency", name: "Emergency fund", kind: .emergency, accountId: ID.savings, targetCents: 600_000, protected: false),
            ],
            settings: ForecastSettings(cashFloorCents: 50_000, defaultHorizonDays: 90)
        )
    }
}

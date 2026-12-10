import SwiftData
import SwiftUI
import RunwayKit

/// Today's "one question", as on the website (advisor.tsx QuestionCard): the most important thing
/// missing, asked once, answered right here where it can be (a balance, a payday), otherwise one tap
/// to where it's fixed. Which question comes from the web's own pickQuestion (Question.pick).
struct QuestionCard: View {
    let question: Question
    let accounts: [AccountRecord]
    let today: Day

    @Environment(\.modelContext) private var context
    @AppStorage("rt.tab") private var tab = "today"
    @State private var amount: Decimal = 0
    @State private var asOf = Date()
    @State private var showingWhy = false
    @State private var addingPayday = false
    @State private var editingAccount: AccountRecord?
    @State private var addingAccount = false

    private var account: AccountRecord? { accounts.first { $0.id == question.accountId } }
    /// The account a paycheck lands in: the first spendable one that isn't a card or loan.
    private var cash: AccountRecord? {
        accounts.first { $0.isSpendable && !$0.archived && $0.kindRaw != AccountKind.creditCard.rawValue && $0.kindRaw != AccountKind.loan.rawValue }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 6) {
                Image(systemName: "questionmark.bubble.fill")
                Text("One question")
                    .textCase(.uppercase)
                    .tracking(0.6)
                Spacer()
                Button { showingWhy = true } label: {
                    Image(systemName: "info.circle")
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Why we ask")
                .popover(isPresented: $showingWhy) {
                    Text("\(question.why) Until you answer, we fill the gap with a careful guess, and the forecast shows as incomplete.")
                        .font(.footnote)
                        .padding()
                        .frame(width: 280)
                        .presentationCompactAdaptation(.popover)
                }
            }
            .font(.caption.weight(.bold))
            .foregroundStyle(Theme.warn)

            Text(question.text)
                .font(.system(.title3, design: .serif).weight(.semibold))
                .foregroundStyle(Theme.display)
                .fixedSize(horizontal: false, vertical: true)

            answer
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.warn.opacity(0.12), in: .rect(cornerRadius: 22, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(Theme.warn.opacity(0.25), lineWidth: 0.5))
        .sheet(isPresented: $addingPayday) {
            if let cash {
                RuleEditor(rule: nil, prefill: .init(name: "Paycheck", amountCents: 0, kind: .income, accountId: cash.id, next: today))
            }
        }
        .sheet(item: $editingAccount) { AccountEditor(account: $0) }
        .onAppear {
            if question.kind == .balance, amount == 0, let cents = account?.balanceCents { amount = Decimal(cents: cents) }
        }
        .sheet(isPresented: $addingAccount) { AccountEditor(account: nil) }
    }

    @ViewBuilder private var answer: some View {
        switch question.kind {
        case .balance:
            if let account {
                VStack(spacing: 12) {
                    AmountField(caption: account.kindRaw == AccountKind.creditCard.rawValue ? "Amount owed" : "Current balance", amount: $amount, tint: Theme.display)
                    // The last balance you saved, ready to confirm or change (an empty box read like "$0").
                    if account.balanceCents != nil, let iso = account.balanceAsOfISO, let saved = Day(iso: iso) {
                        Text("Last saved \(saved.short). Still right? Just save. Otherwise type what it says now.")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: .infinity)
                    }
                    DatePicker("As of (start of day)", selection: $asOf, in: ...Date(), displayedComponents: .date)
                        .font(.subheadline)
                    Button { saveBalance(account) } label: {
                        Text("Save").font(.headline).foregroundStyle(Theme.onBrand).frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.brand)
                    .tint(Theme.brand)
                }
            } else {
                action("Add an account", "building.columns.fill") { addingAccount = true }
            }
        case .income:
            if cash != nil {
                action("Add your payday", "banknote.fill") { addingPayday = true }
            } else {
                action("Add an account first", "building.columns.fill") { addingAccount = true }
            }
        case .card, .statement:
            if let account {
                action("Answer this", "creditcard.fill") { editingAccount = account }
            } else {
                action("Answer this", "arrow.right") { tab = "accounts" }
            }
        case .goal, .other, .eventEstimate:
            action("Answer this", "arrow.right") { tab = "accounts" }
        }
    }

    private func action(_ title: String, _ symbol: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            Label(title, systemImage: symbol)
                .font(.headline)
                .foregroundStyle(Theme.onBrand)
                .padding(.horizontal, 4)
        }
        .buttonStyle(.brand)
        .tint(Theme.brand)
    }

    private func saveBalance(_ account: AccountRecord) {
        account.balanceCents = amount.cents
        account.balanceAsOfISO = Day(asOf).iso
        try? context.save()
    }
}

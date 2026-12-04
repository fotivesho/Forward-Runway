import SwiftData
import SwiftUI
import RunwayKit

/// Where your money sits: cash you can spend, and what you owe on cards and loans.
struct AccountsScreen: View {
    @Query(filter: #Predicate<AccountRecord> { !$0.archived }, sort: \AccountRecord.sortOrder)
    private var accounts: [AccountRecord]

    @State private var editing: AccountRecord?
    @State private var adding = false
    private let today = Day.today()

    private var cash: [AccountRecord] { accounts.filter { !kind($0).isLiability } }
    private var owed: [AccountRecord] { accounts.filter { kind($0).isLiability } }
    private var spendableCents: Cents {
        cash.filter(\.isSpendable).reduce(0) { $0 + ($1.balanceCents ?? 0) }
    }
    private var owedCents: Cents { owed.reduce(0) { $0 + ($1.balanceCents ?? 0) } }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 28) {
                    hero
                    if !cash.isEmpty { group("Cash", cash) }
                    if !owed.isEmpty { group("Cards and loans", owed) }
                    if accounts.isEmpty {
                        EmptyPrompt(
                            symbol: "building.columns.fill",
                            title: "Add your first account",
                            message: "Start with the account your bills come out of.",
                            action: "Add account"
                        ) { adding = true }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 32)
            }
            .scrollIndicators(.hidden)
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle("Accounts")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { adding = true } label: { Label("Add account", systemImage: "plus") }
                }
            }
            .sheet(item: $editing) { AccountEditor(account: $0) }
            .sheet(isPresented: $adding) { AccountEditor(account: nil) }
        }
    }

    private var hero: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Spendable cash")
                .font(.footnote.weight(.semibold))
                .textCase(.uppercase)
                .tracking(0.6)
                .foregroundStyle(Theme.brand)
            Text(Format.dollars(spendableCents))
                .font(.system(size: 52, weight: .bold, design: .serif))
                .monospacedDigit()
                .foregroundStyle(Theme.display)
                .contentTransition(.numericText(value: Double(spendableCents)))
                .minimumScaleFactor(0.6)
                .lineLimit(1)
            if owedCents > 0 {
                Text("\(Format.dollars(owedCents)) owed on cards and loans")
                    .font(.callout)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.top, 4)
        .accessibilityElement(children: .combine)
    }

    private func group(_ title: String, _ rows: [AccountRecord]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionTitle(text: title)
            SurfaceCard {
                ForEach(Array(rows.enumerated()), id: \.element.id) { index, account in
                    Button { editing = account } label: { row(account) }
                        .buttonStyle(.plain)
                    if index < rows.count - 1 { RowDivider() }
                }
            }
        }
    }

    private func row(_ a: AccountRecord) -> some View {
        let k = kind(a)
        return HStack(spacing: 12) {
            Glyph(style: CategoryStyle.of(account: k))
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 5) {
                    Text(a.name)
                        .font(.body.weight(.semibold))
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                    if !k.isLiability && !a.isSpendable {
                        // Set aside: not counted as spendable cash.
                        Image(systemName: "lock.fill")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.tertiary)
                            .accessibilityLabel("Set aside")
                    }
                }
                Text(detail(a, kind: k))
                    .font(.footnote)
                    .foregroundStyle(isStale(a) ? Theme.warn : .secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 2) {
                Text(a.balanceCents.map(Format.dollars) ?? "—")
                    .font(.body.weight(.semibold))
                    .monospacedDigit()
                    .foregroundStyle(.primary)
                if k.isLiability {
                    Text("owed")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            Image(systemName: "chevron.right")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.tertiary)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
        .accessibilityHint("Edit")
    }

    private func detail(_ a: AccountRecord, kind: AccountKind) -> String {
        if kind == .creditCard, let due = a.paymentDueDay {
            return isStale(a) ? Format.updated(a.balanceAsOfISO.flatMap(Day.init(iso:)), today: today) : "Due the \(Format.ordinal(due))"
        }
        return Format.updated(a.balanceAsOfISO.flatMap(Day.init(iso:)), today: today)
    }

    private func isStale(_ a: AccountRecord) -> Bool {
        guard let day = a.balanceAsOfISO.flatMap(Day.init(iso:)) else { return true }
        return day.days(until: today) > 7
    }

    private func kind(_ a: AccountRecord) -> AccountKind {
        AccountKind(rawValue: a.kindRaw) ?? .checking
    }
}

/// A friendly empty state with one clear next step.
struct EmptyPrompt: View {
    let symbol: String
    let title: String
    let message: String
    let action: String
    let onTap: () -> Void

    var body: some View {
        VStack(spacing: 14) {
            IconBadge(symbol: symbol, tint: Theme.brand, size: 64)
            Text(title)
                .font(.title3.weight(.bold))
                .foregroundStyle(Theme.display)
            Text(message)
                .font(.callout)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            Button(action: onTap) {
                Label(action, systemImage: "plus")
                    .font(.headline)
                    .foregroundStyle(Theme.onBrand)
                    .padding(.horizontal, 8)
            }
            .buttonStyle(.glassProminent)
            .controlSize(.large)
            .padding(.top, 4)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 32)
        .padding(.horizontal, 20)
        .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))
    }
}

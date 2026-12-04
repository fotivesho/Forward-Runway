import SwiftUI
import RunwayKit

/// A symbol and its colour: the look of one category, account or kind of money.
struct GlyphStyle: Hashable {
    let symbol: String
    let tint: Color
}

/// Every category's icon and colour, the same set as the website (src/components/icon.tsx).
/// Dark mode uses the web's colours; light mode uses deeper shades of the same hues so they read on paper.
enum CategoryStyle {
    private static func c(_ symbol: String, _ light: UInt32, _ dark: UInt32) -> GlyphStyle {
        GlyphStyle(symbol: symbol, tint: Color(light: light, dark: dark))
    }

    static let dining = c("fork.knife", 0xB5612B, 0xF59E6B)
    static let groceries = c("cart.fill", 0x2C8C53, 0x7DD3A0)
    static let coffee = c("cup.and.saucer.fill", 0x8E5B29, 0xD4A373)
    static let shopping = c("bag.fill", 0xB8336E, 0xF28BB5)
    static let transport = c("bus.fill", 0x1367A5, 0x6CB8F0)
    static let entertainment = c("ticket.fill", 0x6A4BC4, 0xB49CF7)
    static let gifts = c("gift.fill", 0xB8394F, 0xF37A8C)
    static let personalCare = c("scissors", 0x9A3C9C, 0xE58CE6)
    static let health = c("heart.fill", 0xB53A3A, 0xF87171)
    static let travel = c("airplane", 0x18709F, 0x5FB8E8)
    static let celebrations = c("party.popper.fill", 0xA07A10, 0xF5C94F)
    static let home = c("house.fill", 0x2C8B7D, 0x5EC8B8)
    static let car = c("car.fill", 0x385780, 0x8FA8C8)
    static let utilities = c("bolt.fill", 0xA07A10, 0xF5C94F)
    static let subscriptions = c("repeat", 0x4A57C9, 0x8F9CF7)
    static let insurance = c("shield.fill", 0x385780, 0x8FA8C8)
    static let fitness = c("dumbbell.fill", 0x569127, 0xA3D977)
    static let debt = c("building.columns.fill", 0x7F4C39, 0xC49A8A)
    static let savings = c("lifepreserver.fill", 0x9F7819, 0xE9C46A)
    static let income = c("banknote.fill", 0x2B8C55, 0x7AD3A0)
    static let card = c("creditcard.fill", 0x4F667D, 0x9AA7B4)
    static let transfer = c("arrow.left.arrow.right", 0x4F667D, 0x9AA7B4)
    static let fees = c("doc.text.fill", 0x7F4C39, 0xC49A8A)
    static let services = c("wrench.and.screwdriver.fill", 0x385780, 0x8FA8C8)
    static let other = c("circle.grid.2x2.fill", 0x4F667D, 0x9AA7B4)
    static let bill = c("doc.text.fill", 0xB5612B, 0xF59E6B)
    static let plan = c("calendar", 0x1367A5, 0x6CB8F0)
    static let goal = c("target", 0xB8394F, 0xF37A8C)
    static let wallet = c("wallet.bifold.fill", 0x2B8C55, 0x7AD3A0)
    static let bank = c("building.columns.fill", 0x2B8C55, 0x7AD3A0)
    static let creditCard = c("creditcard.fill", 0x9F7819, 0xE9C46A)

    static let byName: [String: GlyphStyle] = [
        "Dining": dining, "Groceries": groceries, "Coffee": coffee, "Shopping": shopping, "Transport": transport,
        "Entertainment": entertainment, "Gifts": gifts, "Personal care": personalCare, "Health": health, "Travel": travel,
        "Celebrations": celebrations, "Home": home, "Housing": home, "Car": car, "Utilities": utilities,
        "Subscriptions": subscriptions, "Insurance": insurance, "Fitness": fitness, "Debt": debt, "Savings": savings,
        "Salary": income, "Income": income, "Card payment": card, "Transfer": transfer, "Fees": fees, "Services": services,
    ]

    static func of(_ category: String?) -> GlyphStyle? {
        category.flatMap { byName[$0] }
    }

    /// A money movement: its category when it has one, otherwise its kind.
    static func of(kind: ItemKind, category: String?) -> GlyphStyle {
        if kind == .loanPayment { return debt }
        if kind == .savingsTransfer || kind == .goalReserve { return savings }
        if kind == .cardPayment { return card }
        if kind == .transfer { return transfer }
        if let known = of(category) { return known }
        switch kind {
        case .income, .refund: return income
        case .bill: return bill
        case .subscription: return subscriptions
        case .cardPurchase: return creditCard
        default: return other
        }
    }

    static func of(account kind: AccountKind) -> GlyphStyle {
        switch kind {
        case .checking: return bank
        case .savings: return savings
        case .cash: return wallet
        case .creditCard: return creditCard
        case .loan: return debt
        }
    }
}

/// A tinted rounded square with a symbol: the leading mark on every row, as on the website.
struct Glyph: View {
    let style: GlyphStyle
    var size: CGFloat = 38

    var body: some View {
        Image(systemName: style.symbol)
            .font(.system(size: size * 0.44, weight: .semibold))
            .foregroundStyle(style.tint)
            .frame(width: size, height: size)
            .background(style.tint.opacity(0.15), in: .rect(cornerRadius: size * 0.3, style: .continuous))
            .accessibilityHidden(true)
    }
}

enum ItemStyle {
    static func symbol(kind: ItemKind, category: String?) -> String {
        CategoryStyle.of(kind: kind, category: category).symbol
    }

    static func symbol(account kind: AccountKind) -> String {
        CategoryStyle.of(account: kind).symbol
    }

    static func name(account kind: AccountKind) -> String {
        switch kind {
        case .checking: return "Checking"
        case .savings: return "Savings"
        case .cash: return "Cash"
        case .creditCard: return "Credit card"
        case .loan: return "Loan"
        }
    }
}

extension ForecastItem {
    var glyph: GlyphStyle { CategoryStyle.of(kind: kind, category: category) }
    var symbolName: String { glyph.symbol }

    /// Money colour: green in, clay out.
    var tint: Color {
        cashEffectCents > 0 ? Theme.inflow : Theme.outflow
    }
}

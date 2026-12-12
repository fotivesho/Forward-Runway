import SwiftUI
import RunwayKit

/// A symbol and its colour: the look of one category, account or kind of money.
struct GlyphStyle: Hashable {
    let symbol: String
    let tint: Color
}

/// Every category's icon and colour, the same set as the website (src/components/icon.tsx).
/// One solid palette, shared with the Autopilot groups; dark mode is a touch lighter.
enum CategoryStyle {
    private static func c(_ symbol: String, _ light: UInt32, _ dark: UInt32) -> GlyphStyle {
        GlyphStyle(symbol: symbol, tint: Color(light: light, dark: dark))
    }

    static let dining = c("fork.knife", 0xE58A3C, 0xE99F5F)
    static let groceries = c("cart.fill", 0x3F8F5A, 0x61A377)
    static let coffee = c("cup.and.saucer.fill", 0x8E5B29, 0xA2784F)
    static let shopping = c("bag.fill", 0xD9708F, 0xDF89A3)
    static let transport = c("bus.fill", 0x4F8FC9, 0x6EA3D2)
    static let entertainment = c("ticket.fill", 0x8A6FD1, 0x9F88D9)
    static let gifts = c("gift.fill", 0xE0607A, 0xE57C91)
    static let personalCare = c("scissors", 0xB86FB5, 0xC488C2)
    static let health = c("heart.fill", 0xD65F5F, 0xDD7B7B)
    static let travel = c("airplane", 0x3AA0B8, 0x5DB1C4)
    static let celebrations = c("party.popper.fill", 0xD9A441, 0xDFB463)
    static let home = c("house.fill", 0xC8653A, 0xD1805D)
    static let car = c("car.fill", 0x6D7F99, 0x8796AB)
    static let utilities = c("bolt.fill", 0xD9A441, 0xDFB463)
    static let subscriptions = c("repeat", 0xA58BE0, 0xB59FE5)
    static let insurance = c("shield.fill", 0x6D7F99, 0x8796AB)
    static let fitness = c("dumbbell.fill", 0x7FAE45, 0x96BC66)
    static let debt = c("building.columns.fill", 0x8A5A48, 0x9F7768)
    static let savings = c("lifepreserver.fill", 0x6FA3D6, 0x88B3DD)
    static let income = c("banknote.fill", 0x2E7346, 0x538C67)
    static let card = c("creditcard.fill", 0x8F9C8C, 0xA3ADA0)
    static let transfer = c("arrow.left.arrow.right", 0x8F9C8C, 0xA3ADA0)
    static let fees = c("doc.text.fill", 0x8A5A48, 0x9F7768)
    static let services = c("wrench.and.screwdriver.fill", 0x6D7F99, 0x8796AB)
    static let other = c("circle.grid.2x2.fill", 0x8F9C8C, 0xA3ADA0)
    static let bill = c("doc.text.fill", 0xD9A441, 0xDFB463)
    static let plan = c("calendar", 0x4F8FC9, 0x6EA3D2)
    static let goal = c("target", 0xE0607A, 0xE57C91)
    static let wallet = c("wallet.bifold.fill", 0x2E7346, 0x538C67)
    static let bank = c("building.columns.fill", 0x2E7346, 0x538C67)
    static let creditCard = c("creditcard.fill", 0x6FA3D6, 0x88B3DD)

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

/// A solid coloured rounded square with a symbol: the leading mark on every row, as on the website.
struct Glyph: View {
    let style: GlyphStyle
    var size: CGFloat = 38
    @Environment(\.self) private var env

    /// Dark ink on light tiles (gold, sand, white), white on the rest, as the website's inkOn.
    private var ink: Color {
        let c = style.tint.resolve(in: env)
        let l = 0.2126 * Double(c.linearRed) + 0.7152 * Double(c.linearGreen) + 0.0722 * Double(c.linearBlue)
        return l > 0.36 ? Color(red: 0.23, green: 0.165, blue: 0.027) : .white
    }

    var body: some View {
        Image(systemName: style.symbol)
            .font(.system(size: size * 0.44, weight: .semibold))
            .foregroundStyle(ink)
            .frame(width: size, height: size)
            .background(style.tint, in: .rect(cornerRadius: size * 0.3, style: .continuous))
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

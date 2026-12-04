import SwiftUI
import RunwayKit

/// One SF Symbol per kind of money movement, used everywhere money appears (forecast, bills, accounts).
enum ItemStyle {
    static func symbol(kind: ItemKind, category: String?) -> String {
        switch kind {
        case .income: return "arrow.down.circle.fill"
        case .bill:
            if category == "Housing" { return "house.fill" }
            if category == "Utilities" { return "bolt.fill" }
            return "doc.text.fill"
        case .subscription: return "repeat.circle.fill"
        case .loanPayment: return "car.fill"
        case .savingsTransfer, .goalReserve: return "banknote.fill"
        case .cardPayment, .cardPurchase: return "creditcard.fill"
        case .transfer: return "arrow.left.arrow.right.circle.fill"
        case .refund: return "arrow.uturn.backward.circle.fill"
        case .expense: return "cart.fill"
        }
    }

    static func symbol(account kind: AccountKind) -> String {
        switch kind {
        case .checking: return "building.columns.fill"
        case .savings: return "banknote.fill"
        case .cash: return "dollarsign.circle.fill"
        case .creditCard: return "creditcard.fill"
        case .loan: return "percent"
        }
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
    var symbolName: String {
        if sourceId == "everyday" { return "bag.fill" }
        return ItemStyle.symbol(kind: kind, category: category)
    }

    var tint: Color {
        cashEffectCents > 0 ? Theme.inflow : Theme.outflow
    }
}

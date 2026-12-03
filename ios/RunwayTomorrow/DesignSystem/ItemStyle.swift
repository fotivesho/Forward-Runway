import SwiftUI
import RunwayKit

/// The SF Symbol and tint for each kind of money movement.
extension ForecastItem {
    var symbolName: String {
        if sourceId == "everyday" { return "bag.fill" }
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

    var tint: Color {
        cashEffectCents > 0 ? Theme.inflow : Theme.outflow
    }
}

import Foundation

/// Money is always a whole number of US cents. Never floating point.
public typealias Cents = Int

public enum Money {
    /// "$1,234.56", "−$5.00" (true minus sign), and "+$12.00" with `sign`. Matches the web app's `formatCents`.
    public static func format(_ cents: Cents, sign: Bool = false) -> String {
        let negative = cents < 0
        let abs = cents.magnitude
        let whole = abs / 100
        let frac = abs % 100
        let body = "$" + grouped(whole) + "." + (frac < 10 ? "0" : "") + String(frac)
        if negative { return "\u{2212}" + body }
        if sign && cents > 0 { return "+" + body }
        return body
    }

    /// 1234567 → "1,234,567"
    static func grouped(_ value: UInt) -> String {
        let digits = Array(String(value))
        var out = ""
        for (i, ch) in digits.enumerated() {
            if i > 0 && (digits.count - i) % 3 == 0 { out.append(",") }
            out.append(ch)
        }
        return out
    }
}

extension Money {
    /// Split `total` cents into parts proportional to `weights`, using the largest-remainder method so the
    /// parts always add back to exactly `total`. Port of `allocate` in src/lib/money.ts.
    public static func allocate(_ total: Cents, weights: [Double]) -> [Cents] {
        if weights.isEmpty { return [] }
        let sumW = weights.reduce(0) { $0 + max(0, $1) }
        let safe = sumW > 0 ? weights.map { max(0, $0) } : weights.map { _ in 1.0 }
        let denom = sumW > 0 ? sumW : Double(weights.count)
        let sign = total < 0 ? -1 : 1
        let abs = Swift.abs(total)
        let raw = safe.map { Double(abs) * $0 / denom }
        var floors = raw.map { Int($0.rounded(.down)) }
        var remainder = abs - floors.reduce(0, +)
        let order = raw.enumerated()
            .map { (i: $0.offset, frac: $0.element - $0.element.rounded(.down)) }
            .stableSorted { a, b in a.frac != b.frac ? a.frac > b.frac : a.i < b.i }
        var k = 0
        while remainder > 0 {
            floors[order[k].i] += 1
            remainder -= 1
            k = (k + 1) % order.count
        }
        return floors.map { $0 * sign }
    }

    /// Round up to a "friendly" cap: nearest $5 under $100, nearest $10 above.
    public static func friendlyRoundUp(_ cents: Cents) -> Cents {
        if cents <= 0 { return 0 }
        let step = cents < 10_000 ? 500 : 1_000
        return (cents + step - 1) / step * step
    }

    public static func friendlyRoundDown(_ cents: Cents) -> Cents {
        if cents <= 0 { return 0 }
        let step = cents < 10_000 ? 500 : 1_000
        return cents / step * step
    }
}

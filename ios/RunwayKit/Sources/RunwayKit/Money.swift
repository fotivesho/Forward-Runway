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

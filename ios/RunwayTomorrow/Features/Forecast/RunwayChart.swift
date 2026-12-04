import Charts
import SwiftUI
import RunwayKit

/// Cash day by day. Drag across it to see any day's balance; the line draws itself in on first appear.
struct RunwayChart: View {
    let points: [BalancePoint]
    let floorCents: Cents
    let lowest: BalancePoint?
    let selected: BalancePoint?
    /// Show the dashed "bills and pay only" line under the main one.
    let showScheduled: Bool
    let tint: Color
    let onSelect: (Date?) -> Void

    @State private var rawSelection: Date?
    @State private var reveal: Double = 0

    private var floorDollars: Double { Double(floorCents) / 100 }
    private var startDollars: Double { points.first?.dollars ?? 0 }

    /// Grows each value from the starting balance, so the line unfurls from flat.
    private func drawn(_ value: Double) -> Double {
        startDollars + (value - startDollars) * reveal
    }

    private var lineValues: [Double] {
        var values = points.map(\.dollars)
        if showScheduled { values += points.map(\.scheduledDollars) }
        return values
    }

    /// The cushion line only earns space when the balance comes near it; otherwise the chart zooms to the balances.
    private var showsCushion: Bool {
        guard floorCents > 0, let lo = lineValues.min(), let hi = lineValues.max() else { return false }
        return lo - floorDollars < max(hi - lo, 1) * 0.5
    }

    private var domain: ClosedRange<Double> {
        var values = lineValues
        if showsCushion { values.append(floorDollars) }
        let lo = values.min() ?? 0
        let hi = values.max() ?? 1
        let pad = max((hi - lo) * 0.14, 50)
        return (lo - pad)...(hi + pad)
    }

    private var xDomain: ClosedRange<Date> {
        let first = points.first?.date ?? .now
        let last = points.last?.date ?? first
        return first...max(first, last)
    }

    var body: some View {
        Chart {
            ForEach(points) { p in
                AreaMark(
                    x: .value("Day", p.date, unit: .day),
                    yStart: .value("Base", domain.lowerBound),
                    yEnd: .value("Cash", drawn(p.dollars))
                )
                .interpolationMethod(.monotone)
                .foregroundStyle(
                    LinearGradient(colors: [tint.opacity(0.28), tint.opacity(0.02)], startPoint: .top, endPoint: .bottom)
                )

                LineMark(
                    x: .value("Day", p.date, unit: .day),
                    y: .value("Cash", drawn(p.dollars)),
                    series: .value("Line", "Expected")
                )
                .interpolationMethod(.monotone)
                .foregroundStyle(tint)
                .lineStyle(StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round))
            }

            if showScheduled {
                ForEach(points) { p in
                    LineMark(
                        x: .value("Day", p.date, unit: .day),
                        y: .value("Cash", drawn(p.scheduledDollars)),
                        series: .value("Line", "Bills and pay only")
                    )
                    .interpolationMethod(.monotone)
                    .foregroundStyle(Color.secondary.opacity(0.45))
                    .lineStyle(StrokeStyle(lineWidth: 1.5, lineCap: .round, dash: [2, 5]))
                }
            }

            if showsCushion {
                RuleMark(y: .value("Cushion", floorDollars))
                    .foregroundStyle(Theme.warn.opacity(0.55))
                    .lineStyle(StrokeStyle(lineWidth: 1, dash: [4, 4]))
                    .annotation(position: .top, alignment: .leading, spacing: 3) {
                        Text("Cushion \(Format.dollars(floorCents))")
                            .font(.caption2.weight(.medium))
                            .foregroundStyle(.secondary)
                            .fixedSize()
                    }
            }

            if let selected {
                RuleMark(x: .value("Selected", selected.date, unit: .day))
                    .foregroundStyle(Color.primary.opacity(0.22))
                    .lineStyle(StrokeStyle(lineWidth: 1))
                PointMark(x: .value("Day", selected.date, unit: .day), y: .value("Cash", selected.dollars))
                    .symbol { Dot(color: selected.cents < floorCents ? Theme.danger : tint, size: 16) }
            } else if let lowest, reveal >= 1 {
                PointMark(x: .value("Day", lowest.date, unit: .day), y: .value("Cash", lowest.dollars))
                    .symbol { Dot(color: lowest.cents < floorCents ? Theme.danger : tint, size: 11) }
                    .annotation(position: .bottom, spacing: 6) {
                        Text("Low \(Format.dollars(lowest.cents))")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .fixedSize()
                    }
            }
        }
        .chartXScale(domain: xDomain)
        .chartYScale(domain: domain)
        .chartXSelection(value: $rawSelection)
        .chartXAxis {
            AxisMarks(values: .automatic(desiredCount: 4)) { _ in
                AxisValueLabel(format: .dateTime.month(.abbreviated).day())
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        }
        .chartYAxis {
            AxisMarks(position: .trailing, values: .automatic(desiredCount: 3)) { value in
                AxisGridLine(stroke: StrokeStyle(lineWidth: 0.5, dash: [2, 4]))
                    .foregroundStyle(Theme.hairline)
                AxisValueLabel {
                    if let dollars = value.as(Double.self) {
                        Text(Format.compact(dollars))
                    }
                }
                .font(.caption2)
                .foregroundStyle(.secondary)
            }
        }
        .chartLegend(.hidden)
        .frame(height: 280)
        .overlay(alignment: .top) {
            if let selected {
                ScrubCallout(point: selected)
                    .transition(.opacity.combined(with: .scale(scale: 0.92, anchor: .top)))
            }
        }
        .animation(.snappy(duration: 0.2), value: selected?.day)
        .onChange(of: rawSelection) { _, newValue in
            onSelect(newValue)
        }
        .onAppear {
            guard reveal == 0 else { return }
            withAnimation(.spring(response: 1.1, dampingFraction: 0.88)) { reveal = 1 }
        }
        .accessibilityLabel("Cash forecast")
        .accessibilityValue(accessibilitySummary)
    }

    private var accessibilitySummary: String {
        guard let first = points.first, let last = points.last else { return "" }
        var text = "From \(Format.dollars(first.cents)) today to \(Format.dollars(last.cents)) on \(Format.shortDate(last.day))."
        if let lowest { text += " Lowest \(Format.dollars(lowest.cents)) on \(Format.shortDate(lowest.day))." }
        return text
    }
}

/// A dot with a ring that reads on any background.
private struct Dot: View {
    let color: Color
    let size: CGFloat

    var body: some View {
        Circle()
            .fill(color)
            .frame(width: size, height: size)
            .overlay(Circle().strokeBorder(Theme.surface, lineWidth: size > 12 ? 3 : 2))
            .shadow(color: color.opacity(0.35), radius: 6)
    }
}

/// What lands on the scrubbed day, floating over the chart on Liquid Glass.
private struct ScrubCallout: View {
    let point: BalancePoint

    var body: some View {
        HStack(spacing: 10) {
            if point.items.isEmpty {
                Label("No bills or pay", systemImage: "moon.zzz.fill")
                    .foregroundStyle(.secondary)
            } else {
                ForEach(point.items.prefix(2)) { item in
                    HStack(spacing: 5) {
                        Image(systemName: item.symbolName)
                            .foregroundStyle(item.glyph.tint)
                        Text(Format.signedDollars(item.cashEffectCents))
                            .monospacedDigit()
                    }
                }
                if point.items.count > 2 {
                    Text("+\(point.items.count - 2)")
                        .foregroundStyle(.secondary)
                }
            }
        }
        .font(.footnote.weight(.semibold))
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .glassEffect(.regular, in: .capsule)
        .padding(.top, 4)
        .allowsHitTesting(false)
    }
}

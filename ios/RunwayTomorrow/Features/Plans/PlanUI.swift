import SwiftUI
import RunwayKit

/// How a plan reads everywhere (advisor.tsx EventCard): its category glyph, the amount it counts at, and
/// the same answer as "Can I afford it?" (Fits / With a change / Not yet), or "Add a price".
extension EventView {
    /// Costs nothing (a meeting, "not spending"): kept out of the way.
    var isFree: Bool { plannedCents == 0 && !estimate.needsInput }
    /// No basis for a cost yet: ask, don't invent.
    var needsCost: Bool { duplicate == nil && estimate.needsInput && event.capCents == nil }
    var category: String? { SmartEstimate.planCategory(title: event.title, category: event.category, estimateCategory: estimate.category) }
    var glyph: GlyphStyle { CategoryStyle.of(category) ?? CategoryStyle.plan }
    /// The amount shown: what you plan to spend, or the advisor's cap without an answer.
    var shownCents: Cents { check != nil ? plannedCents : (advice?.capCents ?? estimate.cents) }

    /// "Planned", "Fits", "With a change", "Not yet".
    var verdictLabel: String? {
        guard let c = check else { return nil }
        // A yes from the cushion says so, amber, as its sheet leads (advisor.tsx verdictLabel).
        if let eyebrow = AffordText.yesEyebrow(c) { return eyebrow }
        switch c.verdict {
        // Its whole amount already set aside in your limits: "Fits · planned" (advisor.tsx setAside).
        case .yes: return c.headline == "Yes, it's already planned." || ((advice?.capCents ?? 0) > 0 && (advice?.capCents ?? 0) >= plannedCents) ? "Fits" : "Fits"
        case .yesWithPlan: return c.action.kind == .move ? "With savings" : "With a change"
        case .notYet: return "Not yet"
        }
    }

    /// One short status for the row.
    var status: String? {
        if needsCost { return "Add a price" }
        if let label = verdictLabel, advice?.userDecided != true { return label }
        if let a = advice, duplicate == nil { return (a.userDecided ? "✓ " : "") + Self.recLabel(a.recommendation) }
        if duplicate != nil { return "Duplicate?" }
        return nil
    }

    var tint: Color {
        if needsCost { return Theme.info }
        if advice?.userDecided != true, let c = check { return AffordText.yesEyebrow(c) != nil ? Theme.warn : PlanTone.color(c.verdict) }
        switch advice?.recommendation {
        case .proceed?: return Theme.brand
        case .cheaper?: return Theme.warn
        case .postpone?: return Theme.info
        case .skip?: return Theme.danger
        case nil: return .secondary
        }
    }

    static func recLabel(_ r: Recommendation) -> String {
        switch r {
        case .proceed: "Go ahead"
        case .cheaper: "Cheaper version"
        case .postpone: "Postpone"
        case .skip: "Skip"
        }
    }
}

enum PlanTone {
    static func color(_ v: AffordVerdict) -> Color {
        switch v {
        case .yes: Theme.brand
        case .yesWithPlan: Theme.warn
        case .notYet: Theme.danger
        }
    }
}

/// One plan on one line: glyph, title (and date), amount and status.
struct PlanLine: View {
    let view: EventView
    let today: Day
    var showDate = true
    var size: CGFloat = 38
    /// The plan tips its budget this month: "puts Entertainment $24 over" (advisor.tsx overNote).
    var over: Budget.Over? = nil
    /// A row in the calendar's one card (advisor.tsx flat): the date and, unless it simply fits, the status
    /// sit on one muted line under the title; the amount stands alone on the right.
    var flat = false
    /// "Today", "Tomorrow" or "Thu Dec 24" for a flat row; nil when the day is already said above the list.
    var dateLabel: String? = nil

    /// The status a flat row shows: nothing when it's the calm answer.
    private var flatStatus: (text: String, tint: Color)? {
        let overBudget = over != nil && !view.needsCost
        let shown: String? = overBudget ? "Over budget" : view.status
        guard let status = shown, status != "Fits" else { return nil }
        return (status, overBudget ? Theme.warn : view.tint)
    }

    var body: some View {
        HStack(spacing: 12) {
            Glyph(style: view.glyph, size: size)
                .overlay(alignment: .topTrailing) {
                    if view.category == nil {
                        Text("?")
                            .scaledFont(11, weight: .heavy)
                            .foregroundStyle(Theme.onBrand)
                            .frame(width: 15, height: 15)
                            .background(Theme.info, in: .circle)
                            .offset(x: 4, y: -4)
                    }
                }
            VStack(alignment: .leading, spacing: 2) {
                Text(view.event.title)
                    .font(flat || size < 34 ? Font.subheadline.weight(.semibold) : Font.body.weight(.semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                if flat {
                    if let dateLabel {
                        if let s = flatStatus {
                            Text("\(dateLabel) · \(Text(s.text).fontWeight(.semibold).foregroundStyle(s.tint))")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        } else {
                            Text(dateLabel)
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                    } else if let s = flatStatus {
                        Text(s.text)
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(s.tint)
                            .lineLimit(1)
                    }
                }
                if showDate {
                    Text(Format.relative(view.event.date, from: today))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                if let over, !view.needsCost {
                    Text("Puts \(over.category) \(Format.dollars(over.cents)) over")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Theme.warn)
                }
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 2) {
                if !view.needsCost && view.shownCents > 0 {
                    Text(Format.dollars(view.shownCents))
                        .font(size < 34 ? Font.subheadline.weight(.semibold) : Font.body.weight(.semibold))
                        .monospacedDigit()
                        .foregroundStyle(.primary)
                }
                if !flat, let status = view.status {
                    // Over its budget: "Planned", never "Fits" beside the amber note (as on the website).
                    Text(over != nil && !view.needsCost ? "Over budget" : status)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(over != nil && !view.needsCost ? Theme.warn : view.tint)
                }
            }
            Image(systemName: "chevron.right")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.tertiary)
        }
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
    }
}

/// Today: the next month of plans, with + Add.
struct UpcomingPlansCard: View {
    let plans: [EventView]
    let today: Day
    var overs: [String: Budget.Over] = [:]
    let open: (EventView) -> Void
    let add: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                SectionTitle(text: "Plans")
                Button(action: add) {
                    Label("Add", systemImage: "plus")
                        .font(.subheadline.weight(.semibold))
                }
                .buttonStyle(.glass)
                .tint(Theme.brand)
            }
            if plans.isEmpty {
                Button(action: add) {
                    HStack(spacing: 12) {
                        IconBadge(symbol: "calendar.badge.plus", tint: Theme.info)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Add a plan").font(.body.weight(.semibold))
                            Text("A dinner, a trip, a gift: see if it fits before you go.")
                                .font(.footnote).foregroundStyle(.secondary)
                        }
                        Spacer()
                    }
                    .padding(14)
                    .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
                }
                .buttonStyle(.plain)
            } else {
                SurfaceCard {
                    ForEach(Array(plans.prefix(4).enumerated()), id: \.element.id) { i, v in
                        if i > 0 { RowDivider() }
                        Button { open(v) } label: { PlanLine(view: v, today: today, over: overs[v.event.id]).padding(14) }
                            .buttonStyle(.plain)
                    }
                }
                if plans.count > 4 {
                    Text("\(plans.count - 4) more in the next month on Plan › Calendar")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 4)
                }
            }
        }
    }
}

/// − 2 people +
struct PeopleStepper: View {
    @Binding var value: Int
    var max = 12

    var body: some View {
        HStack(spacing: 4) {
            Button { value = Swift.max(1, value - 1) } label: { Image(systemName: "minus").frame(width: 32, height: 32) }
                .disabled(value <= 1)
            Text("\(value) \(value == 1 ? "person" : "people")")
                .font(.subheadline.weight(.bold))
                .monospacedDigit()
                .frame(minWidth: 80)
                .contentTransition(.numericText(value: Double(value)))
            Button { value = Swift.min(max, value + 1) } label: { Image(systemName: "plus").frame(width: 32, height: 32) }
                .disabled(value >= max)
        }
        .font(.subheadline.weight(.bold))
        .foregroundStyle(Theme.display)
        .buttonStyle(.plain)
        .padding(3)
        .background(Theme.background, in: .capsule)
        .overlay(Capsule().strokeBorder(Theme.hairline, lineWidth: 1))
        .animation(.snappy, value: value)
        .sensoryFeedback(.selection, trigger: value)
    }
}

/// The estimate in a card (estimate-ui.tsx EstimateLine): "~$92 · usually $84–$110", how sure, and the
/// usual / nicer / treat amounts to tap.
struct EstimateCard: View {
    let estimate: PlanEstimate
    var selected: Cents? = nil
    var onPick: ((Cents) -> Void)? = nil
    @State private var showingWhy = false

    private var dot: Color {
        switch estimate.confidence {
        case .high: Theme.brand
        case .medium: Theme.warn
        case .starter: Theme.info
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("Likely cost")
                    .font(.caption.weight(.bold))
                    .textCase(.uppercase)
                    .tracking(0.6)
                    .foregroundStyle(.secondary)
                Text("~\(Format.dollars(estimate.cents))")
                    .font(.system(.title2, design: .serif).weight(.bold))
                    .monospacedDigit()
                    .foregroundStyle(Theme.display)
                    .contentTransition(.numericText())
                Spacer(minLength: 0)
                Button { showingWhy.toggle() } label: { Image(systemName: "info.circle") }
                    .foregroundStyle(Theme.brand)
                    .popover(isPresented: $showingWhy) {
                        VStack(alignment: .leading, spacing: 6) {
                            ForEach(estimate.reasons, id: \.self) { Text("• \($0)") }
                            Text("\(estimate.confidence.label). It's an estimate, not a quote: the more plans you finish, the closer it gets.")
                                .foregroundStyle(.secondary)
                        }
                        .font(.footnote)
                        .padding()
                        .frame(maxWidth: 320)
                        .presentationCompactAdaptation(.popover)
                    }
            }
            HStack(spacing: 6) {
                Circle().fill(dot).frame(width: 6, height: 6)
                Text(estimate.confidence.label + (estimate.basedOn > 0 ? ": \(estimate.basedOn) past purchase\(estimate.basedOn == 1 ? "" : "s")" : ""))
            }
            .font(.caption2)
            .foregroundStyle(.secondary)
            if let onPick {
                HStack(spacing: 6) {
                    ForEach(estimate.options, id: \.label) { o in
                        let on = selected == o.cents
                        Button { onPick(o.cents) } label: {
                            Text("\(o.label) \(Format.dollars(o.cents))")
                                .font(.caption.weight(.semibold))
                                .monospacedDigit()
                                .padding(.horizontal, 12)
                                .padding(.vertical, 7)
                                .foregroundStyle(on ? Theme.onBrand : Theme.display)
                                .background(on ? AnyShapeStyle(Theme.brand.gradient) : AnyShapeStyle(Theme.surface), in: .capsule)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .sensoryFeedback(.selection, trigger: selected)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.brand.opacity(0.08), in: .rect(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Theme.brand.opacity(0.25), lineWidth: 1))
    }
}

/// Debit or a credit card, as a sliding pill (one card reads "Credit").
struct PayWithSwitch: View {
    let cards: [(id: String, name: String)]
    @Binding var selection: String

    var body: some View {
        PillSwitch(
            options: [PillOption(value: "", label: "Debit")] + cards.map { PillOption(value: $0.id, label: cards.count == 1 ? "Credit" : $0.name) },
            selection: $selection
        )
    }
}

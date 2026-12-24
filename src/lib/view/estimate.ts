/**
 * Smart estimates: what a plan will realistically cost, with a range, the reasons, and how sure we
 * are. Phase 1 uses only what the app already knows: your own history (by kind of plan and by
 * place), words in the plan's title ("with Sam", "for 4", "at Lucia's"), the number of people, and
 * tax and tip where they apply. Built so a smarter reader (AI, later and opt-in) can fill the same
 * `PlanFacts` from a sentence, and everything downstream stays the same.
 */
import type { Cents } from "../money";
import type { ExploreData, Txn } from "./explore";

export interface PlanFacts {
  /** "Dining", "Travel", … (see KINDS). */
  category: string;
  people: number;
  /** A place or venue, if we know one ("Lucia's"). */
  place?: string | null;
  /** Nights away, for trips. */
  nights?: number | null;
  /** Dining, more exactly: a dinner costs more than a lunch, a coffee less. */
  meal?: Meal | null;
  /** The title said what kind of plan it is (or we know the place). False: we'd only be guessing. */
  known?: boolean;
}

export type Meal = "dinner" | "lunch" | "brunch" | "drinks" | "dessert" | "coffee";
/** Typical cost per person, and the band of past purchases that look like one (dollars). */
const MEAL: Record<Meal, { per: number; band: [number, number] }> = {
  dinner: { per: 45, band: [25, 250] },
  drinks: { per: 30, band: [12, 150] },
  brunch: { per: 30, band: [15, 120] },
  lunch: { per: 18, band: [8, 45] },
  dessert: { per: 14, band: [6, 50] },
  coffee: { per: 6, band: [3, 20] },
};

export type Confidence = "high" | "medium" | "starter";

export interface Estimate {
  cents: Cents;
  low: Cents;
  high: Cents;
  perPersonCents: Cents;
  people: number;
  confidence: Confidence;
  /** One short line each, in plain words, for "How we estimated". */
  reasons: string[];
  /** How many past purchases it's based on (0 = typical amounts). */
  basedOn: number;
  /** Based on your own visits to this exact place. */
  fromPlace?: boolean;
  /** Based on what your past plans with this person or place really cost. */
  fromPlans?: boolean;
  /** Suggestions to tap: usual, nicer, treat (already for this many people). */
  options: Array<{ label: string; cents: Cents }>;
}

/** Typical per-person amounts (dollars) when there's no history: small / usual / treat. */
const TYPICAL: Record<string, [number, number, number]> = {
  Dining: [25, 40, 75],
  Entertainment: [35, 80, 150],
  Celebrations: [40, 80, 160],
  Travel: [180, 300, 550],
  Gifts: [30, 55, 120],
  Shopping: [40, 80, 180],
  "Personal care": [30, 55, 110],
  Home: [40, 120, 300],
  Health: [30, 75, 180],
  Car: [80, 250, 600],
  Coffee: [5, 7, 12],
  Other: [25, 60, 150],
};
/** "for Maya", "for mom": for a person (not "for 4", "for the house", "for work"). */
const FOR_SOMEONE = /\bfor (?!the |a |an |my |our |me |us |work |home |fun |now |sure |real |free |sale |rent |\d)[a-z]+ /;
const OCCASION = /\b(birthday|anniversary|date night|valentine)/;
/** One-off occasions: your everyday charges in the category say nothing about what one costs. */
const EVENT_KINDS = new Set(["Entertainment", "Celebrations", "Travel", "Gifts"]);
/** Per person, the cost scales with people; for these it doesn't (it's one purchase). */
const SHARED = new Set(["Home", "Car", "Health", "Shopping", "Personal care"]);
/** Tax and tip on top of the menu price (history already includes them). */
const TAX_TIP: Record<string, number> = { Dining: 0.28 };

const round5 = (c: Cents) => Math.max(500, Math.round(c / 500) * 500);

/** Per person or one purchase: false for kinds of plan that are one purchase whatever the number of people. */
export const scalesWithPeople = (category: string) => !SHARED.has(category);

/**
 * A typical amount that one odd charge can't drag around.
 * - 1 or 2 amounts: their average.
 * - 3 or 4: the middle one (the median).
 * - 5 or more: the average once anything far outside the usual range is pulled back to its edge
 *   (winsorized). The usual range is the middle half of the amounts, widened by 1.5× its width each way;
 *   that width counts as at least a quarter of the median, so a run of equal amounts doesn't flag every
 *   small difference.
 * `trimmedHigh` / `trimmedLow`: how many were pulled in.
 */
export interface Typical {
  cents: Cents;
  n: number;
  trimmedHigh: number;
  trimmedLow: number;
}

/** The p-quantile of sorted amounts, read between neighbours. */
function quantile(sorted: number[], p: number): number {
  const h = (sorted.length - 1) * p;
  const lo = Math.floor(h);
  const hi = Math.min(sorted.length - 1, lo + 1);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (h - lo);
}

export function typicalAmount(xs: Cents[]): Typical {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  if (n === 0) return { cents: 0, n, trimmedHigh: 0, trimmedLow: 0 };
  if (n <= 2) return { cents: Math.round(s.reduce((a, c) => a + c, 0) / n), n, trimmedHigh: 0, trimmedLow: 0 };
  if (n <= 4) return { cents: Math.round(quantile(s, 0.5)), n, trimmedHigh: 0, trimmedLow: 0 };
  const q1 = quantile(s, 0.25);
  const q3 = quantile(s, 0.75);
  const spread = Math.max(q3 - q1, quantile(s, 0.5) * 0.25);
  const lo = q1 - 1.5 * spread;
  const hi = q3 + 1.5 * spread;
  let sum = 0;
  let trimmedHigh = 0;
  let trimmedLow = 0;
  for (const c of s) {
    if (c > hi) trimmedHigh++;
    if (c < lo) trimmedLow++;
    sum += Math.min(hi, Math.max(lo, c));
  }
  return { cents: Math.round(sum / n), n, trimmedHigh, trimmedLow };
}

/** Above this, an amount is far outside the usual range (typicalAmount's upper edge); null under 5 amounts. */
export function highFence(xs: Cents[]): number | null {
  if (xs.length < 5) return null;
  const s = [...xs].sort((a, b) => a - b);
  const q1 = quantile(s, 0.25);
  const q3 = quantile(s, 0.75);
  return q3 + 1.5 * Math.max(q3 - q1, quantile(s, 0.5) * 0.25);
}

/** "Evened out one unusually big amount so it doesn't skew this", or null when nothing was. */
export function trimNote(t: Pick<Typical, "trimmedHigh" | "trimmedLow">): string | null {
  const k = t.trimmedHigh + t.trimmedLow;
  if (!k) return null;
  const what = t.trimmedHigh && t.trimmedLow ? "unusual" : t.trimmedHigh ? "unusually big" : "unusually small";
  return k === 1 ? `Evened out one ${what} amount so it doesn't skew this` : `Evened out ${k} ${what} amounts so they don't skew this`;
}

/** A word that only says what kind of plan it is ("dinner", "concert"), not who or where. */
export function isKindWord(w: string): boolean {
  const t = ` ${w} `;
  return MEAL_WORDS.some(([re]) => re.test(t)) || KIND_WORDS.some(([re]) => re.test(t));
}

/**
 * What past plans with the same person or place really cost (actuals.ts learnedCost), per person where
 * the cost grows with people. Put first in an estimate when there are 2 or more.
 */
export interface LearnedCost {
  /** The shared word ("sam", "nove"). */
  word: string;
  /** It's a place ("at Nove"), not a person ("with Sam"). */
  at: boolean;
  count: number;
  perPersonCents: Cents;
  lowCents: Cents;
  highCents: Cents;
  trimmedHigh: number;
  trimmedLow: number;
}
const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * p)))] ?? 0;
};
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

/** Words that say which meal (checked before the general kinds below). */
const MEAL_WORDS: Array<[RegExp, Meal]> = [
  [/\b(coffee|cafe|espresso|latte)\b/, "coffee"],
  [/\b(dessert|ice cream|gelato|bakery|cake)\b/, "dessert"],
  [/\b(brunch|breakfast)\b/, "brunch"],
  [/\b(lunch)\b/, "lunch"],
  [/\b(drinks|bar|wine|vin|vino|cocktails?|happy hour|pub|tavern|brewery|beers?)\b/, "drinks"],
  [/\b(dinner|restaurant|tasting|omakase|steakhouse|steak|sushi|ramen|tapas|trattoria|italiano|italian|bistro|brasserie|grill|kitchen|osteria|pizzeria|pizza|bbq|tacos?|taqueria|mexican|thai|indian|french|korean|date night)\b/, "dinner"],
];

/** Words in a title that tell us what kind of plan it is. */
const KIND_WORDS: Array<[RegExp, string]> = [
  [/\b(flight|flights|trip|weekend away|getaway|hotel|airbnb|vacation|travel)\b/, "Travel"],
  [/\b(concert|show|tickets?|game|movie|theat(er|re)|festival|museum|comedy)\b/, "Entertainment"],
  [/\b(birthday|wedding|shower|party|anniversary|graduation|bachelor(ette)?)\b/, "Celebrations"],
  [/\b(gift|present)\b/, "Gifts"],
  [/\b(haircut|nails|spa|massage|salon)\b/, "Personal care"],
  [/\b(dentist|doctor|physio|therapy|pharmacy)\b/, "Health"],
  [/\b(oil change|tires?|car|mechanic|service)\b/, "Car"],
];

/** "Dinner with Sam and Priya at Lucia's" → { category: Dining, people: 3, place: "lucia s" }. */
export function readTitle(title: string, fallbackCategory?: string | null): PlanFacts {
  // "w Sam", "w/ Sam" read as "with Sam"; "(confirmed, 2)" and "x2" as two people.
  const raw = title.toLowerCase();
  const t = ` ${norm(raw.replace(/\bw\/\s?/g, "with ").replace(/\bw\s+(?=[a-z])/g, "with "))} `;
  // What the title says wins over a category guessed elsewhere ("Coffee with Bobby" is coffee).
  const meal = MEAL_WORDS.find(([re]) => re.test(t))?.[1] ?? null;
  const fromWords = meal ? (meal === "coffee" ? "Coffee" : "Dining") : KIND_WORDS.find(([re]) => re.test(t))?.[1] ?? null;
  const category = fromWords || fallbackCategory || "Other";
  let people = 1;
  const forN = t.match(/\b(?:for|party of|x)\s?(\d{1,2})\b/) ?? raw.match(/[(,]\s*(\d{1,2})\s*(?:ppl|people|guests)?\s*\)/) ?? raw.match(/\b(\d{1,2})\s*(?:ppl|people|guests)\b/);
  const withPart = t.match(/\bwith ([a-z ]+?)(?: at | on | in | for |$)/);
  if (forN) people = Math.min(20, Math.max(1, Number(forN[1])));
  else if (withPart) {
    const names = withPart[1]!.split(/\band\b|,/).map((x) => x.trim()).filter(Boolean);
    const group = /\b(friends|family|team|everyone|crew|guys|girls)\b/.test(withPart[1]!);
    people = group ? 4 : 1 + Math.max(1, names.length);
  } else if ((category === "Dining" || category === "Coffee") && (FOR_SOMEONE.test(t) || OCCASION.test(t))) {
    // "Birthday dinner for Maya", "Anniversary dinner": you and at least one more.
    people = 2;
  }
  const place = t.match(/\bat ([a-z0-9 ]{2,30}?)(?: on | with | for |$)/)?.[1]?.trim() ?? null;
  const nights = Number(t.match(/\b(\d)\s?nights?\b/)?.[1] ?? 0) || (/\bweekend\b/.test(t) && category === "Travel" ? 2 : null);
  return { category, people, place, nights, meal: category === "Dining" || category === "Coffee" ? meal : null, known: !!fromWords || !!fallbackCategory };
}

/** The everyday spending history for one kind of plan (and one place, if we know it). */
function history(x: ExploreData | null, f: PlanFacts): { cat: Txn[]; place: Txn[] } {
  if (!x) return { cat: [], place: [] };
  const band = f.meal ? MEAL[f.meal].band : null;
  const cat = x.txns.filter((t) => (t.cat === f.category || (f.meal === "coffee" && t.cat === "Coffee")) && (!band || (t.c >= band[0] * 100 && t.c <= band[1] * 100)));
  // The place itself: every word of its name, as whole words, in charges of the same kind
  // ("The Capital Grille" is not The Home Depot or a Capital One payment).
  const key = f.place ? norm(f.place).split(" ").filter((w) => w.length > 2 && w !== "the" && w !== "and") : [];
  const sameKind = (t: Txn) => t.cat === f.category || (f.meal === "coffee" && t.cat === "Coffee") || !t.cat || t.cat === "Uncategorized" || t.cat === "Other";
  const place = key.length ? x.txns.filter((t) => sameKind(t) && key.every((w) => norm(t.desc).split(" ").includes(w))) : [];
  return { cat, place };
}

/**
 * `bias`: how your finished plans of this kind compared with their estimates (1.06 = they usually
 * ran 6% over). New estimates are adjusted by it.
 * `learned`: what your past plans with the same person or place really cost (actuals.ts learnedCost);
 * first when there are 2 or more. Otherwise the place's history, then the kind's. Each one's typical
 * amount (typicalAmount), so one unusual charge doesn't skew it.
 */
export function estimatePlan(f: PlanFacts, x: ExploreData | null, bias = 1, learned: LearnedCost | null = null): Estimate {
  const people = Math.max(1, Math.round(f.people || 1));
  const scales = !SHARED.has(f.category);
  const { cat, place } = history(x, f);
  const reasons: string[] = [];
  let per: Cents;
  let low: Cents;
  let high: Cents;
  let confidence: Confidence;
  let basedOn = 0;
  const typical: [number, number, number] = f.meal ? [Math.round(MEAL[f.meal].per * 0.6), MEAL[f.meal].per, Math.round(MEAL[f.meal].per * 1.8)] : (TYPICAL[f.category] ?? TYPICAL.Other!);

  let trim: string | null = null;
  // A past charge at the place was the whole bill: it isn't multiplied by the people again.
  let whole = false;
  if (learned && learned.count >= 2) {
    // What your past plans with this person or place really came to: the most specific evidence there is.
    per = learned.perPersonCents;
    low = learned.lowCents;
    high = learned.highCents;
    confidence = "high";
    basedOn = learned.count;
    reasons.push(`Your last ${learned.count} plans ${learned.at ? "at" : "with"} ${titleCase(learned.word)} came to about $${Math.round(per / 100)}${scales ? " a person" : ""}`);
    trim = trimNote(learned);
  } else if (place.length >= 2) {
    const a = place.map((t) => t.c);
    const t = typicalAmount(a);
    per = t.cents;
    low = pct(a, 0.2);
    high = pct(a, 0.85);
    confidence = "high";
    basedOn = place.length;
    whole = true;
    reasons.push(`You've been to ${titleCase(f.place!)} ${place.length}×, usually about $${Math.round(per / 100)}`);
    trim = trimNote(t);
  } else if (!EVENT_KINDS.has(f.category) && cat.length >= 3) {
    // Only for everyday kinds: a concert isn't priced from streaming charges, or a trip from one cab.
    const a = cat.map((t) => t.c);
    const t = typicalAmount(a);
    per = t.cents;
    low = pct(a, 0.3);
    high = pct(a, 0.75);
    confidence = cat.length >= 8 ? "high" : "medium";
    basedOn = cat.length;
    reasons.push(`Your last ${cat.length} ${f.category.toLowerCase()} purchases were usually about $${Math.round(per / 100)}`);
    trim = trimNote(t);
  } else {
    per = typical[1] * 100;
    low = typical[0] * 100;
    high = typical[2] * 100;
    confidence = "starter";
    reasons.push(`No ${f.category.toLowerCase()} history yet, so this starts from typical amounts`);
    const tip = TAX_TIP[f.category];
    if (tip) {
      per = Math.round(per * (1 + tip));
      low = Math.round(low * (1 + tip));
      high = Math.round(high * (1 + tip));
      reasons.push("Tax and tip included");
    }
  }
  if (trim) reasons.push(trim);
  if (basedOn && TAX_TIP[f.category]) reasons.push("Tax and tip are already in your past totals");

  // Learned from your plans' real charges already: the estimate-vs-actual adjustment would count it twice.
  if (bias !== 1 && !(learned && learned.count >= 2)) {
    per = Math.round(per * bias);
    low = Math.round(low * bias);
    high = Math.round(high * bias);
    reasons.push(`Your ${f.category.toLowerCase()} plans usually end up ${Math.abs(Math.round((bias - 1) * 100))}% ${bias > 1 ? "over" : "under"} the estimate, so this is adjusted ${bias > 1 ? "up" : "down"}`);
  }
  const n = scales && !whole ? people : 1;
  if (scales && !whole && people > 1) reasons.push(`${people} people, so about $${Math.round(per / 100)} a person × ${people}`);
  if (f.category === "Travel" && f.nights) reasons.push(`${f.nights} night${f.nights === 1 ? "" : "s"} away`);
  // The usual amount is a two-night trip: one night is less, more nights are more.
  const travelMult = f.category === "Travel" && f.nights ? (f.nights === 1 ? 0.6 : Math.max(1, f.nights / 2)) : 1;
  const cents = round5(per * n * travelMult);
  const lo = round5(Math.max(low, per * 0.6) * n * travelMult);
  const hi = round5(Math.min(Math.max(high, per * 1.2), per * 1.8) * n * travelMult);
  return {
    cents,
    low: Math.min(lo, cents),
    high: Math.max(hi, cents),
    perPersonCents: per,
    people,
    confidence,
    reasons,
    basedOn,
    fromPlace: !(learned && learned.count >= 2) && place.length >= 2,
    fromPlans: !!(learned && learned.count >= 2),
    options: dedupe([
      { label: "Usual", cents },
      { label: "Nicer", cents: round5(Math.max(hi, cents * 1.4)) },
      { label: "Treat", cents: round5(Math.max(hi * 1.5, cents * 2)) },
    ]),
  };
}

export const CONFIDENCE_LABEL: Record<Confidence, string> = {
  high: "Based on your own spending",
  medium: "Based on a few past purchases",
  starter: "Starting from typical amounts",
};

function dedupe(xs: Array<{ label: string; cents: Cents }>) {
  return xs.filter((o, i) => i === 0 || o.cents > xs[i - 1]!.cents);
}
function titleCase(s: string) {
  return s.replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/ S\b/, "'s");
}

/**
 * Which budget category a plan counts in: the one you chose, else the one its estimate found, else
 * what its title says ("Dinner with Sam" → Dining). Null when there's no clue (it goes in Other).
 */
export function planCategory(v: { event: { title: string; category?: string | null }; estimate?: { category?: string | null } | null }): string | null {
  if (v.event.category) return v.event.category;
  if (v.estimate?.category && v.estimate.category !== "Not spending") return v.estimate.category;
  const f = readTitle(v.event.title, null);
  return f.known ? f.category : null;
}

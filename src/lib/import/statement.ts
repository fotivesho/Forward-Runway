/**
 * Reading a card or bank statement exported as CSV (American Express, Apple Card, or a generic bank
 * layout) into transactions. No prompts: the format is recognised from the header row, categories
 * come from the file where it has them, and each row gets a stable id so importing an overlapping
 * file again skips what's already in.
 */

export type ImportFormat = "amex" | "apple" | "generic";

export interface ImportedRow {
  /** Stable across files: the same purchase always gets the same id. */
  externalId: string;
  date: string;
  amountCents: number;
  direction: "in" | "out";
  description: string;
  category: string;
  kind: "spending" | "card_payment" | "refund" | "income";
}

export interface ImportResult {
  format: ImportFormat;
  rows: ImportedRow[];
  /** Lines that couldn't be read (no date or amount). */
  skipped: number;
}

/** Splits CSV text into rows, handling quoted fields with commas, quotes and line breaks. */
export function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((f) => f.trim() !== "")) out.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) out.push(row);
  return out;
}

const norm = (h: string) => h.trim().toLowerCase().replace(/[^a-z]/g, "");

/** "11/28/2026", "2026-11-28", "11/28/26" → "2026-11-28" (null if it isn't a date). */
export function toIsoDate(v: string): string | null {
  const t = v.trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}`;
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) {
    const y = m[3]!.length === 2 ? `20${m[3]}` : m[3]!;
    return `${y}-${m[1]!.padStart(2, "0")}-${m[2]!.padStart(2, "0")}`;
  }
  return null;
}

/** "$1,234.56", "-12.50", "(12.50)" → signed cents (null if it isn't a number). */
export function toCents(v: string): number | null {
  const t = v.trim();
  if (!t) return null;
  const neg = /^\(.*\)$/.test(t) || /^-|-\$|^\$-/.test(t);
  const n = Number(t.replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(n) || t.replace(/[^0-9]/g, "") === "") return null;
  return Math.round(n * 100) * (neg ? -1 : 1);
}

/** The file's own category, in the app's words. */
export function mapCategory(raw: string, description: string): string {
  const c = `${raw} ${description}`.toLowerCase();
  const has = (...w: string[]) => w.some((x) => c.includes(x));
  if (has("grocery", "groceries", "supermarket")) return "Groceries";
  if (has("coffee", "starbucks")) return "Coffee";
  if (has("restaurant", "dining", "bar & café", "bar & cafe", "fast food", "food & drink")) return "Dining";
  if (raw.trim().toLowerCase() === "gas" || has("fuel", "gas station", "parking", "automotive", "auto service", "car wash")) return "Car";
  if (has("rideshare", "uber", "lyft", "taxi", "transit", "transportation")) return "Transport";
  if (has("airline", "travel", "hotel", "lodging")) return "Travel";
  if (has("entertainment", "movie", "theatre", "theater", "music", "event")) return "Entertainment";
  if (has("health", "pharmacy", "medical", "doctor")) return "Health";
  if (has("utilities", "internet", "phone", "wireless", "cable")) return "Utilities";
  if (has("subscription", "streaming")) return "Subscriptions";
  if (has("merchandise", "shopping", "retail", "clothing", "department", "electronics", "general merchandise")) return "Shopping";
  if (has("personal care", "salon", "spa", "beauty")) return "Personal care";
  if (has("fitness", "gym")) return "Fitness";
  if (has("home", "hardware", "furniture")) return "Home";
  return "Other";
}

const PAYMENT = /payment|autopay|thank you|ach pmt|online pmt/i;

/** Short fingerprint for a row (not cryptographic: just stable and compact). */
function fingerprint(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/**
 * Reads a statement. `card`: the account is a credit card (a charge is money out, a credit or
 * payment is money in), otherwise a bank account.
 */
export function readStatement(text: string, card: boolean, accountKey = ""): ImportResult {
  const all = parseCsv(text);
  // The header is the first row that names a date and an amount (some banks put a title above it).
  const hi = all.findIndex((r) => r.some((h) => /date/i.test(h)) && r.some((h) => /amount|debit|credit/i.test(h)));
  if (hi < 0) return { format: "generic", rows: [], skipped: all.length };
  const head = all[hi]!.map(norm);
  // The first name listed wins (Apple's clean "Merchant" over its raw "Description").
  const col = (...names: string[]) => {
    for (const n of names) {
      const i = head.indexOf(n);
      if (i >= 0) return i;
    }
    return -1;
  };
  const format: ImportFormat =
    head.includes("clearingdate") && head.includes("merchant") ? "apple" : col("date") >= 0 && col("description") >= 0 && col("amount") >= 0 && (head.includes("appearsonyourstatementas") || head.includes("extendeddetails") || head.length <= 5) && card ? "amex" : "generic";

  const iDate = format === "apple" ? col("transactiondate") : col("transactiondate", "date", "posteddate", "postingdate", "transdate");
  const iDesc = format === "apple" ? col("merchant", "description") : col("description", "merchant", "name", "payee", "memo");
  const iAmt = format === "apple" ? col("amountusd", "amount") : col("amount", "amountusd", "transactionamount");
  const iDebit = col("debit", "withdrawal", "withdrawals", "moneyout");
  const iCredit = col("credit", "deposit", "deposits", "moneyin");
  const iCat = col("category");
  const iType = col("type", "transactiontype");
  const iRef = col("reference", "referencenumber", "transactionid");

  const body = all.slice(hi + 1);
  // A single amount column: which sign is spending? Amex and Apple: positive. A generic file: the
  // sign most rows have (most lines on a statement are purchases).
  // Bank files: negative is money out. Card files from other banks differ, so go by the sign most
  // rows have (most lines on a card statement are purchases).
  let positiveIsOut = format !== "generic";
  if (format === "generic" && iAmt >= 0 && card) {
    const signs = body.map((r) => toCents(r[iAmt] ?? "") ?? 0).filter((v) => v !== 0);
    positiveIsOut = signs.filter((v) => v > 0).length >= signs.length / 2;
  }

  const rows: ImportedRow[] = [];
  const seen = new Map<string, number>();
  let skipped = 0;
  for (const r of body) {
    const date = toIsoDate(r[iDate] ?? "");
    let signed: number | null = null; // positive: money out
    if (iAmt >= 0) {
      const v = toCents(r[iAmt] ?? "");
      if (v != null) signed = positiveIsOut ? v : -v;
    } else if (iDebit >= 0 || iCredit >= 0) {
      const d = toCents(r[iDebit] ?? "") ?? 0;
      const c = toCents(r[iCredit] ?? "") ?? 0;
      if (d || c) signed = Math.abs(d) - Math.abs(c);
    }
    const description = (r[iDesc] ?? "").replace(/\s+/g, " ").trim().slice(0, 120) || "Imported transaction";
    if (!date || signed == null || signed === 0) {
      skipped++;
      continue;
    }
    const type = (r[iType] ?? "").trim().toLowerCase();
    const rawCat = (r[iCat] ?? "").trim();
    const out = signed > 0;
    const isPayment = !out && (type === "payment" || PAYMENT.test(description) || /payment/i.test(rawCat));
    const kind: ImportedRow["kind"] = out ? "spending" : isPayment ? (card ? "card_payment" : "income") : card ? "refund" : "income";
    const category = kind === "card_payment" ? "Card payment" : kind === "income" ? (isPayment ? "Transfer" : "Income") : mapCategory(rawCat, description);
    const key = `${date}|${Math.abs(signed)}|${description.toLowerCase()}`;
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    const ref = (r[iRef] ?? "").replace(/[^A-Za-z0-9]/g, "");
    rows.push({
      externalId: ref ? `import:${accountKey}:${ref}` : `import:${accountKey}:${fingerprint(key)}:${n}`,
      date,
      amountCents: Math.abs(signed),
      direction: out ? "out" : "in",
      description,
      category,
      kind,
    });
  }
  return { format, rows, skipped };
}

/**
 * Rows read from a PDF or photo of a statement (by smart help) into the same shape as a CSV import,
 * with the same ids, so importing the CSV of the same month later skips them. Only lines with a real
 * date and amount are kept; the type decides direction and category the way the CSV reader does.
 */
export function rowsFromRead(
  items: Array<{ date: string; description: string; amountDollars: number; direction: "in" | "out"; type: "purchase" | "fee" | "payment" | "refund" | "income" | "transfer"; category: string }>,
  card: boolean,
  accountKey = "",
): ImportResult {
  const rows: ImportedRow[] = [];
  const seen = new Map<string, number>();
  let skipped = 0;
  for (const it of items) {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(it.date) ? it.date : null;
    const cents = Math.round(Math.abs(Number(it.amountDollars)) * 100);
    const description = String(it.description ?? "").replace(/\s+/g, " ").trim().slice(0, 120) || "Imported transaction";
    if (!date || !Number.isFinite(cents) || cents <= 0 || cents > 100_000_000 || (it.direction !== "in" && it.direction !== "out")) {
      skipped++;
      continue;
    }
    const out = it.direction === "out";
    // A card payment: money in on the card, money out of the bank. Both are "Card payment", never spending.
    const kind: ImportedRow["kind"] = it.type === "payment" ? "card_payment" : out ? "spending" : it.type === "refund" ? "refund" : "income";
    const category =
      it.type === "payment" ? "Card payment" : it.type === "transfer" ? "Transfer" : kind === "income" ? "Income" : mapCategory(it.category ?? "", description);
    const key = `${date}|${cents}|${description.toLowerCase()}`;
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    rows.push({ externalId: `import:${accountKey}:${fingerprint(key)}:${n}`, date, amountCents: cents, direction: out ? "out" : "in", description, category, kind });
  }
  return { format: "generic", rows, skipped };
}

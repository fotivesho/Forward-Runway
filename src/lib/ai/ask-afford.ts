/**
 * Ask runs a What if: "can I afford a $600 couch on Friday?" is answered by the same forecast check as
 * Can I afford it? (checkAffordability), and smart help only puts it into words. Pure and deterministic.
 */
import { addDays, type ISODate } from "../dates";
import { checkAffordability } from "../engine";
import type { Snapshot } from "../data/snapshot";
import { toEngineInput } from "../data/snapshot";
import { buildDashboard } from "../view/dashboard";
import { answerLine, dollars, explain, shownVerdict } from "../view/afford-text";
import { goalDelays, goalTime } from "../view/accounts";

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** The amount and day in an afford question, or null when it isn't one ("can I afford $600 on Friday?"). */
export function affordAsk(question: string, today: ISODate): { amountCents: number; date: ISODate } | null {
  const q = question.toLowerCase();
  if (!/\b(afford|can i (buy|spend|get|do)|should i (buy|spend|get)|what if i (buy|spend))\b/.test(q)) return null;
  const m = q.match(/\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?|(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s?(?:dollars|bucks)\b/);
  if (!m) return null;
  const whole = Number((m[1] ?? m[3])!.replace(/,/g, ""));
  const cents = Number(((m[2] ?? m[4]) ?? "").padEnd(2, "0") || 0);
  const amountCents = whole * 100 + cents;
  if (!(amountCents > 0) || amountCents > 5_000_000) return null;
  let date = today;
  if (/\btomorrow\b/.test(q)) date = addDays(today, 1);
  else if (/\bnext week\b/.test(q)) date = addDays(today, 7);
  else {
    const day = DAYS.findIndex((d) => new RegExp(`\\b${d}\\b`).test(q));
    if (day >= 0) {
      const now = new Date(`${today}T12:00:00Z`).getUTCDay();
      date = addDays(today, ((day - now + 7) % 7) || 7);
    } else {
      const md = q.match(new RegExp(`\\b(${MONTHS.join("|")})[a-z]*\\.?\\s+(\\d{1,2})\\b`));
      if (md) {
        const month = MONTHS.indexOf(md[1]!) + 1;
        let year = Number(today.slice(0, 4));
        const pad = (n: number) => String(n).padStart(2, "0");
        let d = `${year}-${pad(month)}-${pad(Math.min(31, Number(md[2])))}` as ISODate;
        if (d < today) d = `${++year}-${pad(month)}-${pad(Math.min(31, Number(md[2])))}` as ISODate;
        date = d;
      }
    }
  }
  return { amountCents, date };
}

/** The check's answer as facts for smart help, with the exact numbers the app shows; null when it isn't an afford question. */
export function affordFacts(s: Snapshot, today: ISODate, question: string, now = new Date()): string | null {
  const ask = affordAsk(question, today);
  if (!ask || !s.accounts.some((a) => !a.archived && a.isSpendable)) return null;
  const input = toEngineInput(s, today);
  const m = buildDashboard(s, today, 30, now);
  const check = checkAffordability({ input, events: m.planned, calendarIncomplete: m.coverage.incomplete, nextPayday: m.nextPayday, usualByDay: m.usualByDay }, { amountCents: ask.amountCents, date: ask.date });
  const said = explain(check);
  const low = check.lowestUsual ?? check.lowest;
  const goals = goalDelays(s, m.forecast90.openingByAccount, ask.amountCents).slice(0, 2);
  return [
    `CAN I AFFORD IT? (the app's own forecast check for ${dollars(ask.amountCents)} on ${ask.date}; use these exact numbers and this verdict, never your own math):`,
    `- Verdict: ${shownVerdict(check)}. Answer: ${answerLine(check)}`,
    `- Why: ${said.why}`,
    `- Lowest balance after it: ${dollars(low.after.cents)} on ${low.after.date} (minimum ${dollars(check.floorCents)})`,
    ...(goals.length ? [`- In goal time: ${goals.map((g) => `${goalTime(g.days)} of their ${g.name}`).join(", ")}`] : []),
    `End by saying they can try other amounts or days in Can I afford it?.`,
  ].join("\n");
}

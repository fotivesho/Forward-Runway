/**
 * Your cash with real life in it: the forecast (pay, bills, plans) minus the everyday spending you
 * usually do, taken out of cash when it actually leaves (debit the same day, card purchases when their
 * statement is paid). The line Plan draws, and its lowest point.
 */
import type { ISODate } from "../dates";
import type { Cents } from "../money";
import { everydayCash, type EngineInput, type Forecast } from "../engine";
import { toEngineInput, type Snapshot } from "../data/snapshot";
import { predict, spendModel } from "./patterns";

export interface RealLine {
  /** Each forecast day's closing cash, less everyday life. */
  real: Cents[];
  /** Everyday spending expected over the forecast. */
  everyday: Cents;
  low: { cents: Cents; date: ISODate };
  /** False with under three weeks of history: the line is the forecast alone. */
  hasModel: boolean;
  byDay: Record<ISODate, Cents>;
}

export function realLine(s: Snapshot, today: ISODate, f: Forecast, input: EngineInput = toEngineInput(s, today)): RealLine {
  const model = spendModel(s, today);
  const p = model ? predict(model, today, f.endDate) : null;
  const everyday = f.days.reduce((t, d) => t + (p?.byDay[d.date] ?? 0), 0);
  const cash = everydayCash(input, f, (d) => p?.byDay[d] ?? 0);
  const real = f.days.map((d, i) => d.closingCents - cash.cumulative[i]!);
  const low = real.reduce((b, c, i) => (c < real[b]! ? i : b), 0);
  return { real, everyday, low: { cents: real[low]!, date: f.days[low]!.date }, hasModel: !!p, byDay: p?.byDay ?? {} };
}

import * as z from "zod/v4";

export const monthStory = z.object({
  headline: z.string().describe("At most 8 words: the one thing to know about this month."),
  story: z.string().describe("2 to 4 short sentences connecting what's going on, using only the given numbers."),
  next: z.string().describe("One short, practical next step, or an empty string if nothing is needed."),
});

export const answer = z.object({
  answer: z.string().describe("A direct answer in 1 to 5 short sentences, with the numbers that back it."),
  followUps: z.array(z.string()).describe("Up to 2 short follow-up questions they might ask next."),
});

export const planRead = z.object({
  found: z.boolean().describe("False if there's no plan or purchase to read."),
  title: z.string().describe("A short name for it, like 'Weekend in Austin' or 'Dentist'."),
  date: z.string().describe("YYYY-MM-DD, or an empty string if no date is given or shown."),
  amountDollars: z.number().describe("The cost in dollars if given or shown. If not, your ballpark for the likely total: the actual place named (its price level), the party size, tax and tip. 0 only if it costs nothing."),
  estimated: z.boolean().describe("True if amountDollars is your ballpark, not a number they gave or the photo shows."),
  basis: z.string().describe("For a ballpark, at most 12 words on why, like 'Wine bar, about $70 a person, 2 people'. Otherwise empty."),
  category: z.string().describe("One of the given categories, or an empty string."),
});

export const tidyNames = z.object({
  names: z.array(
    z.object({
      raw: z.string().describe("Exactly as given."),
      name: z.string().describe("The clean business name people would recognize, like 'Blue Bottle Coffee'. Keep the raw text if unsure."),
      category: z.string().describe("One of the given categories, or an empty string if unsure."),
    }),
  ),
});

export const eventGuesses = z.object({
  events: z.array(
    z.object({
      title: z.string().describe("Exactly as given."),
      spending: z.boolean().describe("False for things that usually cost nothing (a work call, a reminder)."),
      specific: z.boolean().describe("True if you priced the actual place, venue, show or trip named, not just the kind of plan."),
      dollars: z.number().describe("The likely total for everyone the title mentions (party size), with tax and tip, in whole dollars; 0 if not spending."),
      basis: z.string().describe("At most 12 words, like 'Wine bar, about $70 a person, 2 people'. Empty if not spending."),
      category: z.string().describe("One of the given categories, or an empty string."),
    }),
  ),
});

export const draft = z.object({
  subject: z.string(),
  message: z.string().describe("A short, polite message, ready to send, with [brackets] only for details they must fill in."),
});

export const oneOffs = z.object({
  groups: z.array(
    z.object({
      kind: z.enum(["trip", "one_off"]).describe("trip: several charges while away (hotel, flights, meals in another city). one_off: one big purchase that won't repeat."),
      label: z.string().describe("A short name, like 'Italy trip' or 'New laptop'."),
      why: z.string().describe("One short reason, like 'Hotels and restaurants in Rome, Nov 1–20'."),
      refs: z.array(z.string()).describe("The refs (t1, t2, …) of every charge in it."),
    }),
  ),
});

export const smartInsights = z.object({
  items: z.array(
    z.object({
      id: z.string().describe("The id exactly as given."),
      title: z.string().describe("At most 8 words: what's going on, in plain words."),
      detail: z.string().describe("1 or 2 short sentences: what it means for them, using only amounts that appear in the facts."),
    }),
  ).describe("The findings worth showing, most useful first. Merge findings that are one story by keeping one id and dropping the others."),
  drop: z.array(z.string()).describe("Ids to hide: repeats of another finding, or misleading given their trips and one-offs."),
});

export const todayNote = z.object({
  note: z.string().describe("Today's game plan from their coach: up to 4 short sentences in order (where they stand, today, the next few days with the one move that makes them work, then any cash issue last). Only amounts from the facts."),
});

export const budgetNotes = z.object({
  headline: z.string().describe("At most 2 short sentences: where the month stands and why, then what's ahead or the one choice that matters. Name real places and plans. Only amounts from the facts."),
  notes: z.array(
    z.object({
      category: z.string().describe("The category exactly as given."),
      note: z.string().describe("At most 14 words: what they'd want to know about it this month (pace, a plan inside, the place driving it, the season). Only amounts from the facts."),
    }),
  ).describe("Notes only for categories with something worth knowing (up to 6). Skip the rest."),
});

export const categoryFixes = z.object({
  fixes: z.array(
    z.object({
      merchant: z.string().describe("The merchant key exactly as given."),
      name: z.string().describe("The business as a person would say it, like 'Trader Joe's'."),
      category: z.string().describe("The better category, one of the given ones."),
      why: z.string().describe("At most 8 words, like 'It's a grocery store'."),
    }),
  ).describe("Only merchants that are clearly in the wrong category. An empty list is fine."),
});

export const guardNote = z.object({
  note: z.string().describe("One or two short, calm sentences: why money is tight right now and the one thing that fixes it, in plain words. Only amounts from the facts."),
});

export const weekNote = z.object({
  headline: z.string().describe("At most 8 words: how the week went, kindly."),
  note: z.string().describe("2 or 3 short sentences: what stood out this week and what's coming next week. Only amounts from the facts."),
});

export const planMatches = z.object({
  matches: z.array(
    z.object({
      plan: z.string().describe("The plan's ref (p1, p2, …) exactly as given."),
      charge: z.string().describe("The ref (c1, c2, …) of the charge it most likely was, from that plan's own list."),
      why: z.string().describe("At most 12 words, like 'Delta flight, booked 3 weeks before the wedding'."),
    }),
  ).describe("Only plans where one charge clearly fits. Leave a plan out when none does; an empty list is fine."),
});

export const trendsRead = z.object({
  profile: z.string().describe("2 to 5 words naming who they are with money, warm and specific to them, no numbers, like 'Weekend foodie, quiet saver'."),
  summary: z.string().describe("2 short sentences describing them with money: their rhythm and the big picture of the last few months, kindly. Only amounts from the facts."),
  move: z.string().describe("1 short sentence selling the best move from the facts with its dollars, gently and optionally. Empty string if the facts have no best move."),
  observations: z.array(
    z.object({
      kind: z.enum(["up", "down", "steady", "pattern", "win"]).describe("up/down: a category trending; steady: reliably the same; pattern: a rhythm (a weekday, payday); win: something going well."),
      title: z.string().describe("At most 8 words, like 'Groceries up three months running'."),
      detail: z.string().describe("1 short sentence with the numbers behind it, only amounts from the facts."),
      category: z.string().describe("The category it's about, exactly as given, or an empty string."),
    }),
  ).describe("3 to 5 trends and patterns worth knowing, most useful first. Skip what's obvious or tiny."),
  suggestions: z.array(
    z.object({
      title: z.string().describe("At most 8 words: a gentle idea, like 'Plan Friday dinners ahead'."),
      detail: z.string().describe("1 short sentence on why it might help, only amounts from the facts."),
    }),
  ).describe("Up to 3 small, optional ideas tied to what you saw. Never tell them to cut a budget, never shame. An empty list is fine."),
});

export const statementRead = z.object({
  found: z.boolean().describe("False if this isn't a bank or card statement (or its activity can't be read)."),
  transactions: z.array(
    z.object({
      date: z.string().describe("YYYY-MM-DD. Use the statement's year; for a statement spanning Dec–Jan, December lines are the earlier year."),
      description: z.string().describe("The merchant or line exactly as printed."),
      amountDollars: z.number().describe("The amount as a positive number."),
      direction: z.enum(["in", "out"]).describe("out: money leaving this account (a purchase, a fee; on a bank statement also a payment to a card or a transfer out). in: money coming into it (a deposit, a refund; on a card statement also a payment to the card)."),
      type: z.enum(["purchase", "fee", "payment", "refund", "income", "transfer"]).describe("purchase/fee: money spent. payment: a payment to a credit card (on either statement). refund: money back from a merchant. income: a paycheck or deposit. transfer: between their own accounts."),
      category: z.string().describe("A short spending category for purchases (Groceries, Dining, Travel…), or an empty string."),
    }),
  ).describe("Every transaction line in the activity section, in order. Skip totals, balances, interest summaries and headings."),
});

export const merchantGroups = z.object({
  groups: z.array(
    z.object({
      name: z.string().describe("The company as a person would say it, like 'Netflix' or 'Dept. of Education'."),
      keys: z.array(z.string()).describe("Two or more merchant keys exactly as given that are this same company or the same bill."),
    }),
  ).describe("Only names that are clearly the same company. An empty list is fine."),
});

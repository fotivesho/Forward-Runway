"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { ArrowUp, Camera, Check, Copy, Lightbulb, Minus, Package, Plane, RefreshCw, Repeat, Sparkles, TrendingDown, TrendingUp, Trophy, Undo2, Wand2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { checkPlan, markOneOff, unmatchPlan } from "@/app/app/actions";
import type { PlanMatch } from "@/lib/ai/match";
import type { TrendsRead } from "@/lib/ai/trends";
import { Glyph } from "./icon";
import { formatShort } from "@/lib/dates";
import type { OneOffGroup } from "@/lib/ai/oneoffs";
import type { CategoryFix } from "@/lib/ai/categories";
import { AI_VOICES, type AiVoice } from "@/lib/ai/voice";
import {
  answerCategoryFix, askMoney, matchMerchants, checkCategories, draftMessage, explainBudget, explainMonth, guardrailNote, guessPlanCosts, matchPlans, matchSuggestions, morningNote, readTrends, weekNote, readPlan, setAiVoice, setSmartHelp, smartenInsights, spotOneOffs, tidyBankNames,
  type Answer, type Draft, type MonthStory, type PlanDraft,
} from "@/app/app/ai-actions";
import { Modal } from "./modal";

/** The small label every AI answer carries, so it's never mistaken for the app's own math. */
export function SmartTag({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full bg-brand/12 px-2 py-0.5 text-[12px] font-semibold uppercase tracking-wide text-brand ${className}`}>
      <Sparkles size={11} aria-hidden /> Smart help
    </span>
  );
}

/** Settings: turn smart help on or off, with exactly what it sends. */
export function SmartHelpSwitch({ configured, on: initial }: { configured: boolean; on: boolean }) {
  const [on, setOn] = useState(initial);
  const [busy, start] = useTransition();
  if (!configured) return <p className="text-sm text-muted">Smart help isn&apos;t set up on this site yet.</p>;
  const flip = () =>
    start(async () => {
      const r = await setSmartHelp(!on);
      if (r.ok) setOn(!on);
    });
  return (
    <div className="space-y-3">
      <ul className="space-y-1.5 text-sm text-muted">
        {["A short note each morning, your month explained in plain words, and answers to questions about your spending.", "Explains your budget, spots trips and one-offs, and suggests better categories where your bank got them wrong.", "Prices plans down to the place, reads a plan from a sentence or a photo, tidies bank names and drafts cancel messages."].map((t) => (
          <li key={t} className="flex items-start gap-2"><Check size={15} className="mt-0.5 shrink-0 text-brand" aria-hidden />{t}</li>
        ))}
      </ul>
      <p className="text-xs leading-relaxed text-faint">
        When you use it, a summary of the numbers it needs (categories, amounts, dates, merchant names, account names, plan titles) is sent to Anthropic, the company that makes Claude, to write the answer. No bank logins or account numbers. Under Anthropic&apos;s terms for apps like this one, it isn&apos;t used to train their models. Your forecast and limits never depend on it.
      </p>
      <button type="button" role="switch" aria-checked={on} disabled={busy} onClick={flip} className={`btn btn-sm ${on ? "btn-secondary" : "btn-primary"}`}>
        <Sparkles size={14} aria-hidden /> {on ? "Turn off smart help" : "Turn on smart help"}
      </button>
    </div>
  );
}

/** How smart help writes: three styles, each with a sample. Notes already written are rewritten in the new one. */
export function AiVoicePicker({ initial }: { initial: AiVoice }) {
  const [style, setStyle] = useState<AiVoice>(initial);
  const [busy, start] = useTransition();
  const pick = (v: AiVoice) =>
    start(async () => {
      const before = style;
      setStyle(v);
      const r = await setAiVoice(v);
      if (!r.ok) setStyle(before);
    });
  const shown = AI_VOICES.find((v) => v.id === style) ?? AI_VOICES[0]!;
  return (
    <div className="mt-4 border-t border-line pt-4">
      <p className="text-sm font-semibold text-ink">How it writes</p>
      <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="How smart help writes">
        {AI_VOICES.map((v) => (
          <button key={v.id} type="button" role="radio" aria-checked={style === v.id} disabled={busy} onClick={() => pick(v.id)}
            className={`rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition ${style === v.id ? "bg-brand text-brand-ink" : "bg-surface-2 text-muted hover:text-ink"}`}>
            {v.label}
          </button>
        ))}
      </div>
      <p className="mt-2.5 rounded-xl bg-surface-2/60 px-3 py-2 text-sm italic text-muted">“{shown.sample}”</p>
    </div>
  );
}

/** When it's available but off: one quiet card pointing to the switch. */
export function SmartInvite({ base }: { base: string }) {
  return (
    <Link href={`${base}/settings#smart-help`} className="panel flex items-center gap-3 p-4 transition hover:border-brand/40">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand/12 text-brand"><Sparkles size={18} aria-hidden /></span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-ink">Get your month explained</span>
        <span className="block text-xs text-muted">Turn on smart help to have your spending explained and ask questions about it.</span>
      </span>
    </Link>
  );
}

/** "Your month, explained": the insights, connected into a few sentences. */
export function SmartMonth({ initial = null }: { initial?: MonthStory | null }) {
  const [story, setStory] = useState<MonthStory | null>(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const load = (fresh: boolean) =>
    start(async () => {
      setError(null);
      const r = await explainMonth(fresh);
      if (r.ok) setStory(r.data);
      else setError(r.message);
    });
  useEffect(() => {
    if (!initial) load(false);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section aria-labelledby="month-story" className="panel overflow-hidden">
      <div className="bg-gradient-to-br from-brand/12 to-transparent p-5">
        <div className="flex items-center justify-between gap-2">
          <SmartTag />
          <button type="button" onClick={() => load(true)} disabled={busy} className="btn btn-ghost btn-sm" aria-label="Explain again">
            <RefreshCw size={14} className={busy ? "animate-spin" : ""} aria-hidden />
          </button>
        </div>
        {story ? (
          <>
            <h2 id="month-story" className="mt-3 font-serif text-xl font-bold leading-snug text-ink">{story.headline}</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">{story.story}</p>
            {story.next && (
              <p className="mt-3 flex items-start gap-2 rounded-xl bg-surface/70 px-3 py-2 text-sm text-ink">
                <Check size={15} className="mt-0.5 shrink-0 text-brand" aria-hidden /> {story.next}
              </p>
            )}
          </>
        ) : error ? (
          <p id="month-story" className="mt-3 text-sm text-muted">{error}</p>
        ) : (
          <div id="month-story" className="mt-3 space-y-2" aria-busy="true" aria-label="Explaining your month">
            <div className="h-5 w-2/3 animate-pulse rounded bg-line" />
            <div className="h-3 w-full animate-pulse rounded bg-line/70" />
            <div className="h-3 w-5/6 animate-pulse rounded bg-line/70" />
          </div>
        )}
      </div>
    </section>
  );
}

const STARTERS = ["Where did most of my money go last month?", "How much do I spend on coffee?", "What are all my subscriptions?"];

/** "Ask your money": questions about your own spending, answered from your numbers. */
export function AskMoney({ starters = STARTERS }: { starters?: string[] } = {}) {
  const [q, setQ] = useState("");
  const [asked, setAsked] = useState<string | null>(null);
  const [a, setA] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const ask = (question: string) =>
    start(async () => {
      const text = question.trim();
      if (!text) return;
      setAsked(text);
      setA(null);
      setError(null);
      setQ("");
      const r = await askMoney(text);
      if (r.ok) setA(r.data);
      else setError(r.message);
    });
  // Other cards can ask here: dispatch "runway:ask" with the question.
  const askRef = useRef(ask);
  askRef.current = ask;
  useEffect(() => {
    const on = (e: Event) => {
      const text = (e as CustomEvent<string>).detail;
      if (typeof text === "string") askRef.current(text);
    };
    window.addEventListener("runway:ask", on);
    return () => window.removeEventListener("runway:ask", on);
  }, []);
  return (
    <section id="ask" aria-labelledby="ask-title" className="panel scroll-mt-20 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 id="ask-title" className="text-[15px] font-semibold text-ink">Ask about your money</h2>
        <SmartTag />
      </div>
      {asked && (
        <div className="mt-3 space-y-2" aria-live="polite">
          <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-brand px-3 py-2 text-sm text-[var(--color-brand-ink)]">{asked}</p>
          {busy && !a && <div className="h-10 w-2/3 animate-pulse rounded-2xl bg-line/70" aria-label="Thinking" />}
          {a && <p className="w-fit max-w-[92%] whitespace-pre-line rounded-2xl rounded-bl-md bg-surface px-3 py-2 text-sm leading-relaxed text-ink">{a.answer}</p>}
          {error && <p className="text-sm text-muted">{error}</p>}
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {(a?.followUps.length ? a.followUps : asked ? [] : starters).map((s) => (
          <button key={s} type="button" disabled={busy} onClick={() => ask(s)} className="rounded-full border border-line px-3 py-1.5 text-left text-xs text-muted transition hover:border-brand/40 hover:text-ink">{s}</button>
        ))}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); ask(q); }} className="mt-3 flex items-center gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={300} placeholder="Ask anything about your spending" aria-label="Your question" className="input flex-1 rounded-full" />
        <button type="submit" disabled={busy || q.trim().length < 3} className="btn btn-primary grid h-10 w-10 place-items-center rounded-full p-0" aria-label="Ask">
          <ArrowUp size={18} aria-hidden />
        </button>
      </form>
    </section>
  );
}

/** Shrink a photo before sending: plenty to read a bill, far fewer bytes. */
async function photoToJpeg(file: File): Promise<{ mediaType: "image/jpeg"; base64: string }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1_600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL("image/jpeg", 0.82);
  return { mediaType: "image/jpeg", base64: url.slice(url.indexOf(",") + 1) };
}

/** "Describe it or snap it": fills in a plan from a sentence or a photo. The forecast checks it as usual. */
export function PlanReader({ onRead }: { onRead: (p: PlanDraft) => void }) {
  const [text, setText] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const file = useRef<HTMLInputElement>(null);
  const run = (image?: File) =>
    start(async () => {
      setNote(null);
      const r = await readPlan(text, image ? await photoToJpeg(image) : undefined);
      if (!r.ok) return setNote(r.message);
      onRead(r.data);
      setText("");
      setNote(r.data.estimate ? `Estimated ${r.data.cents ? `$${Math.round(r.data.cents / 100).toLocaleString("en-US")}` : ""}: ${r.data.estimate}. Change it below if you know better.` : `Filled in from ${image ? "your photo" : "what you wrote"}. Check it below.`);
    });
  return (
    <div className="rounded-2xl border border-brand/25 bg-brand/[0.06] p-3">
      <div className="flex items-center gap-2">
        <Wand2 size={15} className="shrink-0 text-brand" aria-hidden />
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (text.trim()) run(); } }}
          maxLength={400}
          placeholder="“Dinner at Carbone for 4 on Friday”"
          aria-label="Describe the plan"
          className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-faint"
        />
        <button type="button" onClick={() => file.current?.click()} disabled={busy} className="btn btn-ghost btn-sm" aria-label="Read from a photo">
          <Camera size={16} aria-hidden />
        </button>
        <button type="button" onClick={() => run()} disabled={busy || !text.trim()} className="btn btn-primary btn-sm">{busy ? "Reading…" : "Fill in"}</button>
        <input ref={file} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) run(f); }} />
      </div>
      {note && <p className="mt-2 text-xs text-muted" aria-live="polite">{note}</p>}
    </div>
  );
}

/** Activity: tidy messy bank names in one tap. */
export function TidyNames({ count }: { count: number }) {
  const [done, setDone] = useState<string | null>(null);
  const [busy, start] = useTransition();
  if (count <= 0 && !done) return null;
  return (
    <div className="panel flex items-center gap-3 p-3">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand/12 text-brand"><Wand2 size={16} aria-hidden /></span>
      <p className="min-w-0 flex-1 text-sm text-ink">{done ?? `${count} bank name${count === 1 ? "" : "s"} could be clearer`}</p>
      {!done && (
        <button type="button" disabled={busy} className="btn btn-secondary btn-sm" onClick={() => start(async () => {
          const r = await tidyBankNames();
          setDone(r.ok ? (r.data.renamed || r.data.categorized ? `Tidied ${r.data.renamed} name${r.data.renamed === 1 ? "" : "s"}${r.data.categorized ? `, sorted ${r.data.categorized}` : ""}.` : "They're as clear as they get.") : r.message);
        })}>{busy ? "Tidying…" : "Tidy them"}</button>
      )}
    </div>
  );
}

/** Plans that name a real place, or have no cost yet, are priced on their own as soon as they show up. */
export function GuessCosts({ count }: { count: number }) {
  const [done, setDone] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const ran = useRef(false);
  useEffect(() => {
    if (count <= 0 || ran.current) return;
    ran.current = true;
    start(async () => {
      const r = await guessPlanCosts();
      setDone(r.ok && r.data.guessed ? `Priced ${r.data.guessed} plan${r.data.guessed === 1 ? "" : "s"} from the place${r.data.guessed === 1 ? "" : "s"} you named. Tap one to change it.` : "");
    });
  }, [count]);
  if (!busy && !done) return null;
  return (
    <div className="panel flex items-center gap-3 p-3" role="status">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand/12 text-brand"><Sparkles size={16} aria-hidden className={busy ? "animate-pulse" : ""} /></span>
      <p className="min-w-0 flex-1 text-sm text-ink">{busy ? `Looking up ${count} plan${count === 1 ? "" : "s"}…` : done}</p>
    </div>
  );
}

/** A ready-to-send message to cancel a subscription or ask for the old price. */
export function DraftButton({ kind, name, cents, oldCents, label }: { kind: "cancel" | "price"; name: string; cents: number; oldCents?: number; label?: string }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, start] = useTransition();
  const open = () =>
    start(async () => {
      setError(null);
      const r = await draftMessage(kind, name, cents, oldCents);
      if (r.ok) setDraft(r.data);
      else setError(r.message);
    });
  return (
    <>
      <button type="button" onClick={open} disabled={busy} className="btn btn-secondary btn-sm"><Wand2 size={14} aria-hidden /> {busy ? "Writing…" : label ?? (kind === "cancel" ? "Draft a cancel message" : "Ask for the old price")}</button>
      {error && <span className="text-xs text-muted">{error}</span>}
      <Modal open={!!draft} onClose={() => setDraft(null)} title={draft?.subject ?? ""}>
        {draft && (
          <div className="space-y-3">
            <SmartTag />
            <p className="whitespace-pre-line rounded-xl bg-surface p-3 text-sm leading-relaxed text-ink">{draft.message}</p>
            <button type="button" className="btn btn-primary btn-sm" onClick={async () => { try { await navigator.clipboard.writeText(`${draft.subject}\n\n${draft.message}`); setCopied(true); } catch {} }}>
              {copied ? <><Check size={14} aria-hidden /> Copied</> : <><Copy size={14} aria-hidden /> Copy</>}
            </button>
          </div>
        )}
      </Modal>
    </>
  );
}

const dollars = (c: number) => `$${Math.round(c / 100).toLocaleString("en-US")}`;
const span = (from: string, to: string) => (from === to ? formatShort(from) : `${formatShort(from)} – ${formatShort(to)}`);

/**
 * Trips and one-off buys: smart help suggests them, you confirm, and they stop shaping what's usual
 * (they're still spent). Below, what you've kept out, each with an undo.
 */
export function OneOffReview({ smart, initial, confirmed, demo = false }: {
  smart: boolean;
  initial: OneOffGroup[] | null;
  confirmed: Array<{ label: string; ids: string[]; from: string; to: string; cents: number; count: number }>;
  demo?: boolean;
}) {
  const router = useRouter();
  const [groups, setGroups] = useState<OneOffGroup[] | null>(initial);
  const [note, setNote] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const asked = useRef(false);
  useEffect(() => {
    if (!smart || demo || initial || asked.current) return;
    asked.current = true;
    spotOneOffs().then((r) => setGroups(r.ok ? r.data.groups : []));
  }, [smart, demo, initial]);

  const act = (g: OneOffGroup, yes: boolean) =>
    start(async () => {
      setGroups((x) => (x ?? []).filter((y) => y.key !== g.key));
      if (demo) return;
      const r = yes ? await markOneOff(g.ids, g.label) : await markOneOff([], null, g.key);
      setNote(r.ok ? (yes ? `${g.label} is left out of your usual now.` : "Got it. It won't be suggested again.") : "Couldn't save that. Try again.");
      router.refresh();
    });
  const undo = (c: { label: string; ids: string[] }) =>
    start(async () => {
      if (demo) return;
      const r = await markOneOff(c.ids, null);
      setNote(r.ok ? `${c.label} counts as usual again.` : "Couldn't save that. Try again.");
      router.refresh();
    });

  const open = groups ?? [];
  if (!open.length && !confirmed.length && !note) return null;
  return (
    <section className="space-y-3" aria-label="Trips and one-offs">
      {open.length > 0 && (
        <div className="panel p-4">
          <div className="mb-1 flex items-center justify-between gap-3">
            <p className="text-[15px] font-semibold text-ink">Not your usual?</p>
            <SmartTag />
          </div>
          <p className="mb-2 text-sm text-muted">These look like a trip or a one-time buy. Keep them out, and your limits, averages and insights reflect everyday life. They still count as spent.</p>
          <ul className="divide-y divide-line">
            {open.map((g) => (
              <li key={g.key} className="flex flex-wrap items-center gap-3 py-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-brand/12 text-brand">{g.kind === "trip" ? <Plane size={17} aria-hidden /> : <Package size={17} aria-hidden />}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-ink">{g.label} <span className="font-serif tabular-nums text-muted">· {dollars(g.cents)}</span></p>
                  <p className="text-xs text-muted">{span(g.from, g.to)}{g.count > 1 ? ` · ${g.count} charges` : ""}{g.why ? ` · ${g.why}` : ""}</p>
                </div>
                <div className="flex gap-2">
                  <button type="button" disabled={busy} onClick={() => act(g, false)} className="btn btn-ghost btn-sm">Not really</button>
                  <button type="button" disabled={busy} onClick={() => act(g, true)} className="btn btn-primary btn-sm">Keep it out</button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {confirmed.length > 0 && (
        <details className="px-1 text-sm">
          <summary className="cursor-pointer list-none text-muted transition hover:text-ink">
            Left out of your usual: {confirmed.slice(0, 2).map((c) => c.label).join(", ")}{confirmed.length > 2 ? ` and ${confirmed.length - 2} more` : ""}
          </summary>
          <ul className="mt-2 space-y-1.5">
            {confirmed.map((c) => (
              <li key={c.label} className="flex items-center gap-3">
                <span className="min-w-0 flex-1 text-ink">{c.label} <span className="text-muted">· {span(c.from, c.to)} · {dollars(c.cents)}</span></span>
                <button type="button" disabled={busy} onClick={() => undo(c)} className="inline-flex items-center gap-1 text-xs font-semibold text-muted transition hover:text-ink"><Undo2 size={13} aria-hidden />Count as usual</button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {note && <p className="px-1 text-xs text-muted" aria-live="polite">{note}</p>}
    </section>
  );
}

/** Asks smart help to read today's insights together, then shows its version (once a day). */
export function SmartInsightsLoader() {
  const router = useRouter();
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    smartenInsights().then((r) => {
      if (r.ok) router.refresh();
    });
  }, [router]);
  return null;
}

/** Writes a missing smart note in the background (the morning note, the budget in words), then shows it. */
export function SmartNoteLoader({ kind }: { kind: "today" | "budget" | "guard" | "week" | "trends" }) {
  const router = useRouter();
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    (kind === "today" ? morningNote() : kind === "guard" ? guardrailNote() : kind === "week" ? weekNote() : kind === "trends" ? readTrends() : explainBudget()).then((r) => {
      // Only when something new was written, so a page can never refresh itself in a loop.
      if (r.ok && r.data.fresh) router.refresh();
    });
  }, [kind, router]);
  return null;
}

/** Matches merchant names that are the same company in the background (once a month), then refreshes if it found any. */
export function MerchantMatchLoader() {
  const router = useRouter();
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    matchMerchants().then((r) => {
      if (r.ok && r.data.fresh) router.refresh();
    });
  }, [router]);
  return null;
}

/** "Better categories?": where your bank filed a merchant oddly. Nothing moves until you say yes. */
export function CategoryFixReview({ smart, initial }: { smart: boolean; initial: CategoryFix[] | null }) {
  const router = useRouter();
  const [fixes, setFixes] = useState<CategoryFix[] | null>(initial);
  const [note, setNote] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const asked = useRef(false);
  useEffect(() => {
    if (!smart || initial || asked.current) return;
    asked.current = true;
    checkCategories().then((r) => setFixes(r.ok ? r.data.fixes : []));
  }, [smart, initial]);

  const act = (f: CategoryFix, yes: boolean) =>
    start(async () => {
      setFixes((x) => (x ?? []).filter((y) => y.key !== f.key));
      const r = await answerCategoryFix(f.key, yes ? f.to : null);
      setNote(r.ok ? (yes ? `${f.name} is in ${f.to} now, and new charges will be too.` : "Got it. It stays where it is.") : "Couldn't save that. Try again.");
      if (yes) router.refresh();
    });

  const open = fixes ?? [];
  if (!open.length && !note) return null;
  return (
    <section className="panel p-4" aria-label="Better categories">
      <div className="mb-1 flex items-center justify-between gap-3">
        <p className="text-[15px] font-semibold text-ink">{open.length ? `${open.length === 1 ? "One place looks" : `${open.length} places look`} miscategorized` : "Categories"}</p>
        <SmartTag />
      </div>
      {open.length > 0 && <p className="text-sm text-muted">Your bank filed these somewhere odd. Move them and your budget reads truer.</p>}
      <ul className="mt-1 divide-y divide-line">
        {open.map((f) => (
          <li key={f.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-ink">{f.name}</p>
              <p className="text-xs text-muted"><span className="line-through decoration-faint/60">{f.from}</span> → <b className="font-semibold text-ink">{f.to}</b>{f.why ? ` · ${f.why}` : ""}</p>
            </div>
            <div className="flex gap-2">
              <button type="button" disabled={busy} onClick={() => act(f, false)} className="btn btn-ghost btn-sm">Leave it</button>
              <button type="button" disabled={busy} onClick={() => act(f, true)} className="btn btn-primary btn-sm">Move {f.ids.length > 1 ? `all ${f.ids.length}` : "it"}</button>
            </div>
          </li>
        ))}
      </ul>
      {note && <p role="status" className="mt-2 text-sm text-muted">{note}</p>}
    </section>
  );
}

/**
 * "Was it this charge?": for finished plans the app couldn't match by name, smart help's best guess at
 * the charge that paid for it, and why. Nothing is matched until you say so.
 */
export function PlanMatchReview() {
  const router = useRouter();
  const [items, setItems] = useState<PlanMatch[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    matchSuggestions().then((saved) => {
      if (saved) return setItems(saved.matches);
      matchPlans().then((r) => setItems(r.ok ? r.data.matches : []));
    });
  }, []);
  const act = (m: PlanMatch, yes: boolean) =>
    start(async () => {
      setItems((x) => (x ?? []).filter((y) => y.eventId !== m.eventId));
      const r = yes ? await checkPlan(m.eventId, true, m.txnId) : await unmatchPlan(m.eventId, m.txnId);
      setNote(r.ok ? (yes ? `Matched: ${m.title} cost ${dollars(m.cents)}.` : "Got it. It'll keep looking.") : "Couldn't save that. Try again.");
      router.refresh();
    });
  const open = items ?? [];
  if (!open.length && !note) return null;
  return (
    <section className="panel p-4" aria-label="Smart matches">
      <div className="mb-1 flex items-center justify-between gap-3">
        <p className="text-[15px] font-semibold text-ink">{open.length ? `Was it this charge?` : "Plans"}</p>
        <SmartTag />
      </div>
      {open.length > 0 && <p className="text-sm text-muted">These plans didn&apos;t match a charge by name. Here&apos;s our best guess for each.</p>}
      <ul className="mt-1 divide-y divide-line">
        {open.map((m) => {
          const d = m.cents - m.plannedCents;
          return (
            <li key={m.eventId} className="py-3">
              <p className="font-semibold text-ink">{m.title} <span className="text-xs font-normal text-faint">· {formatShort(m.date)} · planned {dollars(m.plannedCents)}</span></p>
              <div className="mt-1.5 flex items-center gap-3 rounded-2xl bg-surface-2/70 px-3 py-2">
                <Glyph name="card" size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-ink">{m.description}</span>
                  <span className="block text-[12px] text-faint">{formatShort(m.txnDate)}{m.why ? ` · ${m.why}` : ""}</span>
                </span>
                <span className="text-right">
                  <span className="block text-sm font-bold tabular text-ink">{dollars(m.cents)}</span>
                  <span className={`block text-[12px] font-semibold ${d > 0 ? "text-warn" : "text-brand"}`}>{Math.abs(d) < 100 ? "on plan" : d > 0 ? `+${dollars(d)} over` : `${dollars(-d)} under`}</span>
                </span>
              </div>
              <div className="mt-2 flex justify-end gap-2">
                <button type="button" disabled={busy} onClick={() => act(m, false)} className="btn btn-ghost btn-sm">Not this one</button>
                <button type="button" disabled={busy} onClick={() => act(m, true)} className="btn btn-primary btn-sm">That&apos;s it</button>
              </div>
            </li>
          );
        })}
      </ul>
      {note && <p role="status" className="mt-2 text-sm text-muted">{note}</p>}
    </section>
  );
}

const TREND_LOOK: Record<TrendsRead["observations"][number]["kind"], { Icon: typeof Sparkles; tone: string; label: string }> = {
  up: { Icon: TrendingUp, tone: "bg-warn/12 text-warn", label: "Rising" },
  down: { Icon: TrendingDown, tone: "bg-brand/12 text-brand", label: "Easing" },
  steady: { Icon: Minus, tone: "bg-info/12 text-info", label: "Steady" },
  pattern: { Icon: Repeat, tone: "bg-info/12 text-info", label: "Pattern" },
  win: { Icon: Trophy, tone: "bg-brand/12 text-brand", label: "Going well" },
};

/** "Your trends, read": a summary of the last few months, the trends and patterns behind it, and a few gentle ideas. */
export function SmartTrends({ read, patterns = false }: { read: TrendsRead; patterns?: boolean }) {
  return (
    <section className="panel overflow-hidden p-0" aria-labelledby="trends-read-title">
      <div className={`bg-gradient-to-br from-brand/[0.10] via-transparent to-transparent ${patterns ? "px-5 pb-1 pt-4" : "p-5"}`}>
        <div className="flex items-center justify-between gap-3">
          <h2 id="trends-read-title" className={patterns ? "flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-[0.1em] text-brand" : "text-sm font-bold text-muted"}>
            {patterns ? <><Sparkles size={12} aria-hidden /> Patterns I noticed</> : "Your trends, read"}
          </h2>
          {!patterns && <SmartTag />}
        </div>
        {!patterns && <p className="mt-2 font-display text-[22px] leading-snug text-ink">{read.summary}</p>}
      </div>
      {read.observations.length > 0 && (
        <ul className="divide-y divide-line px-5">
          {read.observations.map((o, i) => {
            const look = TREND_LOOK[o.kind] ?? TREND_LOOK.pattern;
            return (
              <li key={i} className="flex items-start gap-3 py-3.5">
                <span className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${look.tone}`}><look.Icon size={17} aria-hidden /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="text-[15px] font-semibold leading-snug text-ink">{o.title}</span>
                    {o.category && <span className="inline-flex items-center gap-1 text-[12px] text-faint"><Glyph name={o.category} size="xs" bare />{o.category}</span>}
                  </span>
                  <span className="mt-0.5 block text-[13px] leading-snug text-muted">{o.detail}</span>
                </span>
                <span className="sr-only">{look.label}</span>
              </li>
            );
          })}
        </ul>
      )}
      {read.suggestions.length > 0 && (
        <div className="border-t border-line bg-surface-2/50 px-5 py-4">
          <p className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wide text-faint"><Lightbulb size={12} aria-hidden /> Ideas, if you like</p>
          <ul className="space-y-2.5">
            {read.suggestions.map((x, i) => (
              <li key={i} className="text-[13px] leading-snug">
                <span className="font-semibold text-ink">{x.title}.</span> <span className="text-muted">{x.detail}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

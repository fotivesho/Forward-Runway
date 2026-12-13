"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname } from "next/navigation";
import { ArrowUp, Sparkles } from "lucide-react";
import { askMoney } from "@/app/app/ai-actions";
import { useSmart } from "./smart-ctx";
import { Modal } from "./modal";

type Turn = { q: string; a: string | null; error?: string; followUps: string[] };

/** What you're looking at, and questions worth asking there. */
function screenFor(path: string): { name: string; chips: string[] } {
  const p = path.replace(/^\/(app|demo)/, "") || "/";
  if (p.startsWith("/spend/bills")) return { name: "Autopilot", chips: ["What are all my subscriptions?", "Which bills went up lately?", "How much goes out on autopilot each month?"] };
  if (p.startsWith("/spend/trends") || p.startsWith("/spend/patterns") || p.startsWith("/spend/reports") || p.startsWith("/spend/flow"))
    return { name: "Insights", chips: ["What kind of spender am I?", "Why do my weekends cost more?", "What's one easy thing I could change?"] };
  if (p.startsWith("/spend/transactions") || p.startsWith("/activity")) return { name: "Activity", chips: ["What did I spend most on this week?", "Any charges that look unusual?", "How much do I spend on coffee?"] };
  if (p.startsWith("/spend")) return { name: "Budget", chips: ["Which budget am I furthest over?", "How does this month compare to usual?", "Where is most of my money going?"] };
  if (p.startsWith("/plan") || p.startsWith("/plans") || p.startsWith("/what-if") || p.startsWith("/calendar"))
    return { name: "Plan", chips: ["What's my biggest cost coming up?", "When is my tightest week?", "How much have I set aside for plans?"] };
  if (p.startsWith("/accounts")) return { name: "Accounts", chips: ["How is my net worth changing?", "Which card should I pay down first?", "How long would my savings last?"] };
  if (p.startsWith("/forecast")) return { name: "Forecast", chips: ["When is my lowest balance?", "Why does my balance dip?", "What's coming out before payday?"] };
  if (p.startsWith("/settings")) return { name: "Settings", chips: ["What can smart help do?", "What are all my subscriptions?"] };
  return { name: "Today", chips: ["Why is today's limit this number?", "What's coming up this week?", "Am I on track this month?"] };
}

/**
 * Ask, from anywhere: a floating button on every screen (when smart help is on) that opens a chat about
 * your own money, with questions that fit the screen you're on. Other cards can ask here too: dispatch
 * "runway:ask" with the question. Answers come from your numbers; nothing changes unless you change it.
 */
export function AskFab() {
  const on = useSmart();
  const path = usePathname();
  const screen = screenFor(path);
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState("");
  const [busy, start] = useTransition();
  const end = useRef<HTMLDivElement>(null);

  const ask = (question: string) => {
    const text = question.trim();
    if (text.length < 3) return;
    setOpen(true);
    setQ("");
    const prior = turns.at(-1);
    setTurns((t) => [...t, { q: text, a: null, followUps: [] }]);
    start(async () => {
      const r = await askMoney(text, { screen: screen.name, before: prior?.a ? { q: prior.q, a: prior.a } : undefined });
      setTurns((t) => t.map((x, i) => (i === t.length - 1 ? (r.ok ? { ...x, a: r.data.answer, followUps: r.data.followUps } : { ...x, error: r.message }) : x)));
    });
  };
  const askRef = useRef(ask);
  askRef.current = ask;

  useEffect(() => {
    const onAsk = (e: Event) => {
      const text = (e as CustomEvent<string>).detail;
      if (typeof text === "string") askRef.current(text);
    };
    window.addEventListener("runway:ask", onAsk);
    return () => window.removeEventListener("runway:ask", onAsk);
  }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: "end", behavior: "smooth" }); }, [turns]);

  if (!on) return null;
  const last = turns.at(-1);
  const chips = last?.followUps.length ? last.followUps : turns.length ? [] : screen.chips;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed right-4 z-40 flex items-center gap-1.5 rounded-full bg-brand px-4 py-2.5 text-sm font-semibold text-[var(--color-brand-ink)] shadow-[0_10px_30px_-10px_rgba(0,0,0,0.55)] transition hover:brightness-110 active:scale-95 bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] lg:bottom-6 lg:right-6"
        aria-label={`Ask about your money (${screen.name})`}
      >
        <Sparkles size={16} aria-hidden /> Ask
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Ask about your money" subtitle={`From ${screen.name}. Answers come from your own numbers.`} iconNode={<Sparkles size={18} className="text-brand" aria-hidden />}>
        <div className="space-y-3" aria-live="polite">
          {turns.length === 0 && <p className="text-sm text-muted">Ask anything, or start with one of these.</p>}
          {turns.map((t, i) => (
            <div key={i} className="space-y-2">
              <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-brand px-3 py-2 text-sm text-[var(--color-brand-ink)]">{t.q}</p>
              {t.a && <p className="w-fit max-w-[92%] whitespace-pre-line rounded-2xl rounded-bl-md bg-surface-2 px-3 py-2 text-sm leading-relaxed text-ink">{t.a}</p>}
              {!t.a && !t.error && busy && i === turns.length - 1 && <div className="h-10 w-2/3 animate-pulse rounded-2xl bg-line/70" aria-label="Thinking" />}
              {t.error && <p className="text-sm text-muted">{t.error}</p>}
            </div>
          ))}
          {chips.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {chips.map((c) => (
                <button key={c} type="button" disabled={busy} onClick={() => ask(c)} className="rounded-full border border-line px-3 py-1.5 text-left text-xs text-muted transition hover:border-brand/40 hover:text-ink">{c}</button>
              ))}
            </div>
          )}
          <div ref={end} />
        </div>
        <form onSubmit={(e) => { e.preventDefault(); ask(q); }} className="mt-4 flex items-center gap-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={300} placeholder="Ask anything about your money" aria-label="Your question" className="input flex-1 rounded-full" />
          <button type="submit" disabled={busy || q.trim().length < 3} className="btn btn-primary grid h-10 w-10 place-items-center rounded-full p-0" aria-label="Ask">
            <ArrowUp size={18} aria-hidden />
          </button>
        </form>
        <p className="mt-2 text-[11px] text-faint">Just answers and ideas. Nothing in your budget changes unless you change it.</p>
      </Modal>
    </>
  );
}

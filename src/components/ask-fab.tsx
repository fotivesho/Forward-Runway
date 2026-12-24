"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname } from "next/navigation";
import { ArrowUp, Sparkles } from "lucide-react";
import { askMoney } from "@/app/app/ai-actions";
import { useSmart } from "./smart-ctx";
import { Modal } from "./modal";
import { builtinChips, closestBuiltin, screenFor } from "@/lib/ai/ask-chips";
import { askDemo } from "@/app/demo/ask-action";
import { AskWhatIfChart } from "./ask-whatif-chart";
import type { AskWhatIf } from "@/lib/ai/ask-whatif";

type Turn = { q: string; a: string | null; error?: string; followUps: string[]; whatIf?: AskWhatIf; /** The demo's closest question to what you typed. */ asked?: string };

/**
 * Ask, from anywhere: a floating button on every screen (when smart help is on) that opens a chat about
 * your own money, with questions that fit the screen you're on. Other cards can ask here too: dispatch
 * "runway:ask" with the question. Answers come from your numbers; nothing changes unless you change it.
 */
export function AskFab({ demo = false, builtinOnly = false }: { demo?: boolean; builtinOnly?: boolean }) {
  const smart = useSmart();
  const on = demo || smart;
  const path = usePathname();
  const screen = screenFor(path);
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState("");
  const [busy, start] = useTransition();
  const end = useRef<HTMLDivElement>(null);
  // Out of the way while you scroll down (so it never sits on a number you're reading); back when you scroll up or stop.
  const [tucked, setTucked] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      const y = window.scrollY;
      if (Math.abs(y - last) > 6) setTucked(y > last && y > 80);
      last = y;
      clearTimeout(timer);
      timer = setTimeout(() => setTucked(false), 900);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { window.removeEventListener("scroll", onScroll); clearTimeout(timer); };
  }, []);

  const ask = (question: string) => {
    const text = question.trim();
    if (text.length < 3) return;
    setOpen(true);
    setQ("");
    const prior = turns.at(-1);
    // The demo answers its own questions: a typed one goes to the closest of them, and says which.
    const mapped = demo ? closestBuiltin(text) : text;
    if (!mapped) {
      setTurns((t) => [...t, { q: text, a: null, followUps: [], error: "The demo can answer questions like the ones below. In your own account you can ask anything." }]);
      return;
    }
    setTurns((t) => [...t, { q: text, a: null, followUps: [], asked: mapped.trim().toLowerCase().replace(/[?.!\s]+$/, "") !== text.trim().toLowerCase().replace(/[?.!\s]+$/, "") ? mapped : undefined }]);
    start(async () => {
      const r = await (demo ? askDemo : askMoney)(mapped, { screen: screen.name, before: prior?.a ? { q: prior.q, a: prior.a } : undefined });
      setTurns((t) => t.map((x, i) => (i === t.length - 1 ? (r.ok ? { ...x, a: r.data.answer, followUps: r.data.followUps, whatIf: r.data.whatIf } : { ...x, error: r.message }) : x)));
    });
  };
  const askRef = useRef(ask);
  askRef.current = ask;

  useEffect(() => {
    const onAsk = (e: Event) => {
      const text = (e as CustomEvent<string>).detail;
      if (typeof text === "string") askRef.current(text);
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("runway:ask", onAsk);
    window.addEventListener("runway:ask-open", onOpen);
    return () => { window.removeEventListener("runway:ask", onAsk); window.removeEventListener("runway:ask-open", onOpen); };
  }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: "end", behavior: "smooth" }); }, [turns]);

  if (!on) return null;
  const last = turns.at(-1);
  // The demo answers only its starter questions (it's public), so it offers the ones not asked yet;
  // without smart help, only the ones the app answers from its own numbers.
  const chips = demo ? (builtinOnly ? builtinChips(path) : screen.chips).filter((c) => !turns.some((t) => t.q === c)) : last?.followUps.length ? last.followUps : turns.length ? [] : screen.chips;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`fixed right-3 z-40 hidden h-11 w-11 items-center justify-center gap-1.5 rounded-full bg-brand text-sm sm:right-4 sm:h-auto sm:w-auto sm:px-4 sm:py-2.5 font-semibold text-[var(--color-brand-ink)] shadow-[0_10px_30px_-10px_rgba(0,0,0,0.55)] transition hover:brightness-110 active:scale-95 ${tucked ? "pointer-events-none translate-y-4 opacity-0" : ""} bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] lg:bottom-6 lg:right-auto lg:left-[max(1.5rem,calc((100vw-80rem)/2+1.5rem))]`}
        aria-label={`Ask about your money (${screen.name})`}
      >
        <Sparkles size={18} aria-hidden /><span className="hidden sm:inline">Ask</span>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Ask about your money" subtitle={`From ${screen.name}. Answers come from your own numbers.`} iconNode={<Sparkles size={18} className="text-brand" aria-hidden />}>
        <div className="space-y-3" aria-live="polite">
          {turns.length === 0 && <p className="text-sm text-muted">{demo ? "Try one of these about the demo's money." : "Ask anything, or start with one of these."}</p>}
          {turns.map((t, i) => (
            <div key={i} className="space-y-2">
              <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-brand px-3 py-2 text-sm text-[var(--color-brand-ink)]">{t.q}</p>
              {t.asked && <p className="text-[12px] text-faint">Answering: {t.asked}</p>}
              {t.a && <p className="w-fit max-w-[92%] whitespace-pre-line rounded-2xl rounded-bl-md bg-surface-2 px-3 py-2 text-sm leading-relaxed text-ink">{t.a}</p>}
              {t.whatIf && <AskWhatIfChart w={t.whatIf} />}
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
          <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={300} placeholder={demo ? "Ask about the demo's money" : "Ask anything about your money"} aria-label="Your question" className="input flex-1 rounded-full" />
          <button type="submit" disabled={busy || q.trim().length < 3} className="btn btn-primary grid h-10 w-10 place-items-center rounded-full p-0" aria-label="Ask">
            <ArrowUp size={18} aria-hidden />
          </button>
        </form>
        {demo && <p className="mt-2 text-[12px] text-faint">The demo answers from its own numbers. In your own account you can ask anything.</p>}
        <p className="mt-2 text-[12px] text-faint">Just answers and ideas. Nothing in your budget changes unless you change it.</p>
      </Modal>
    </>
  );
}

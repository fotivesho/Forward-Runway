"use client";

import { useContext, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileUp } from "lucide-react";
import { importStatement } from "@/app/app/actions";
import { DemoCtx } from "./form";
import { Info } from "./info";

/**
 * Import a statement file into this account: pick the CSV your bank or card exports, and it's in.
 * Nothing to fill in; overlapping files skip what's already here.
 */
export function ImportStatement({ accountId, accountName, card }: { accountId: string; accountName: string; card: boolean }) {
  const demo = useContext(DemoCtx);
  const router = useRouter();
  const file = useRef<HTMLInputElement>(null);
  const [pending, start] = useTransition();
  const [note, setNote] = useState<{ ok: boolean; message: string } | null>(null);

  const pick = (f: File | undefined) => {
    if (!f) return;
    if (demo) return setNote({ ok: false, message: "Demo: importing is off. In your own account, the file's transactions land here." });
    start(async () => {
      setNote(null);
      const text = await f.text();
      const r = await importStatement(accountId, text);
      setNote(r);
      if (r.ok) router.refresh();
      if (file.current) file.current.value = "";
    });
  };

  return (
    <div className="rounded-2xl bg-surface-2/60 p-3.5">
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="flex items-center text-[15px] font-semibold text-ink">
            Import a statement
            <Info label="Import a statement">
              {card
                ? "Download your recent activity as a CSV file: on americanexpress.com, Statements & Activity → Download → CSV; for Apple Card, Wallet → Apple Card → Card Balance → a statement → Export Transactions."
                : "Download your recent activity as a CSV file from your bank's website (usually under Activity or Statements → Download)."}{" "}
              Pick it here and its transactions are added to {accountName}. Import as often as you like: anything already here is skipped, and your category choices apply.
            </Info>
          </span>
          <span className="block text-[13px] text-faint">CSV from your {card ? "card" : "bank"} · Amex, Apple Card and most banks</span>
        </span>
        <button
          type="button"
          disabled={pending}
          onClick={() => file.current?.click()}
          className="press flex shrink-0 items-center gap-1.5 rounded-full bg-brand/15 px-4 py-2 text-sm font-semibold text-brand disabled:opacity-60"
        >
          <FileUp size={15} aria-hidden /> {pending ? "Reading…" : "Choose file"}
        </button>
        <input ref={file} type="file" accept=".csv,text/csv" className="hidden" aria-label={`Statement file for ${accountName}`} onChange={(e) => pick(e.target.files?.[0])} />
      </div>
      {note && <p className={`mt-2 text-[13px] ${note.ok ? "text-brand" : "text-warn"}`} aria-live="polite">{note.message}</p>}
    </div>
  );
}

"use client";

import { useContext, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileUp } from "lucide-react";
import { importStatement } from "@/app/app/actions";
import { readStatementFile } from "@/app/app/ai-actions";
import Link from "next/link";
import { DemoCtx } from "./form";
import { Info } from "./info";

/**
 * Import a statement file into this account: pick the CSV your bank or card exports, and it's in.
 * Nothing to fill in; overlapping files skip what's already here.
 */
/** A file as base64 (PDFs as they are; photos shrunk so they send fast and still read clearly). */
async function toBase64(f: File): Promise<{ mediaType: string; base64: string }> {
  if (f.type.startsWith("image/")) {
    const bitmap = await createImageBitmap(f);
    const scale = Math.min(1, 2_000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL("image/jpeg", 0.85);
    return { mediaType: "image/jpeg", base64: url.slice(url.indexOf(",") + 1) };
  }
  const bytes = new Uint8Array(await f.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { mediaType: "application/pdf", base64: btoa(bin) };
}

export function ImportStatement({ accountId, accountName, card, smart = false }: { accountId: string; accountName: string; card: boolean; /** Smart help is on: PDFs and photos work too. */ smart?: boolean }) {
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
      const csv = /\.csv$/i.test(f.name) || f.type === "text/csv";
      if (!csv && !smart) {
        setNote({ ok: false, message: "That's not a CSV. Turn on smart help in Settings to read PDF or photo statements." });
        if (file.current) file.current.value = "";
        return;
      }
      if (!csv && f.size > 4_500_000) {
        setNote({ ok: false, message: "That file is over 4 MB. Try just the activity pages." });
        if (file.current) file.current.value = "";
        return;
      }
      const r = csv ? await importStatement(accountId, await f.text()) : await readStatementFile(accountId, await toBase64(f));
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
              {smart ? "No CSV? A PDF statement or a clear photo works too: smart help reads the lines and nothing else. " : ""}Pick it here and its transactions are added to {accountName}. Import as often as you like: anything already here is skipped, and your category choices apply.
            </Info>
          </span>
          <span className="block text-[13px] text-faint">{smart ? `CSV, PDF or a photo of your ${card ? "card" : "bank"} statement` : `CSV from your ${card ? "card" : "bank"} · Amex, Apple Card and most banks`}</span>
        </span>
        <button
          type="button"
          disabled={pending}
          onClick={() => file.current?.click()}
          className="press flex shrink-0 items-center gap-1.5 rounded-full bg-brand/15 px-4 py-2 text-sm font-semibold text-brand disabled:opacity-60"
        >
          <FileUp size={15} aria-hidden /> {pending ? (smart ? "Reading… (up to a minute)" : "Reading…") : "Choose file"}
        </button>
        <input ref={file} type="file" accept={smart ? ".csv,text/csv,.pdf,application/pdf,image/jpeg,image/png,image/webp" : ".csv,text/csv"} className="hidden" aria-label={`Statement file for ${accountName}`} onChange={(e) => pick(e.target.files?.[0])} />
      </div>
      {note && (
        <p className={`mt-2 text-[13px] ${note.ok ? "text-brand" : "text-warn"}`} aria-live="polite">
          {note.message}
          {note.ok && " "}
          {note.ok && <Link href="/app/spend#found" className="font-semibold underline underline-offset-2">See what repeats</Link>}
        </p>
      )}
    </div>
  );
}

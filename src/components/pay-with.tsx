"use client";

import { Dropdown } from "./dropdown";

import { useContext, useState, useTransition } from "react";
import { saveEverydayPay } from "@/app/app/actions";
import { DemoCtx } from "./form";

/** "Everyday purchases go on": Auto (from your history), Debit, or a card. */
export function PayWith({ value, cards, auto }: { value: string; cards: Array<{ id: string; name: string }>; auto: string }) {
  const demo = useContext(DemoCtx);
  const [v, setV] = useState(value);
  const [busy, start] = useTransition();
  const opts = [{ id: "auto", name: `Auto · ${auto}` }, { id: "debit", name: "Debit (cash leaves the same day)" }, ...cards.map((c) => ({ id: c.id, name: `${c.name} (paid with the statement)` }))];
  return (
    <div className="block">
      <Dropdown
        label="Everyday purchases go on"
        value={v}
        disabled={busy}
        onChange={(n) => { setV(n); if (!demo) start(async () => { await saveEverydayPay(n); }); }}
        options={opts.map((o) => ({ value: o.id, label: o.name, icon: o.id === "auto" ? "spend" : o.id === "debit" ? "bank" : "card" }))}
        buttonClassName="input flex w-full items-center justify-between gap-2 text-left"
      />
      {demo && <span className="mt-1 block text-xs text-faint">Demo: not saved.</span>}
    </div>
  );
}

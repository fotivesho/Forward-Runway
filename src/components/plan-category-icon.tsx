"use client";

import { useContext, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { EventView } from "@/lib/view/dashboard";
import { planCategory } from "@/lib/view/estimate";
import { setPlanCategory } from "@/app/app/actions";
import { Glyph } from "@/components/icon";
import { CategoryMenu } from "./category-menu";
import { DemoCtx } from "./form";
import { Modal } from "./modal";

/**
 * A plan's icon is its category: tap it to choose one (everyday, a bill, savings or debt). The choice
 * is remembered for plans with a similar title, and Budget counts the plan in that category.
 */
export function PlanCategoryIcon({ view, large = false, className = "" }: { view: EventView; large?: boolean; className?: string }) {
  const demo = useContext(DemoCtx);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const current = planCategory(view);
  const [shown, setShown] = useState<string | null>(current);
  useEffect(() => setShown(current), [current]);
  const [, start] = useTransition();
  const pick = (c: string) => {
    setOpen(false);
    setShown(c);
    if (demo) return;
    start(async () => {
      const r = await setPlanCategory(view.event.id, c);
      if (r.ok) router.refresh();
      else setShown(planCategory(view));
    });
  };
  return (
    <>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); setOpen(true); }}
        aria-label={`Category: ${shown ?? "none"}. Tap to change`}
        className={`relative shrink-0 rounded-2xl transition active:scale-90 ${className}`}
      >
        <Glyph name={shown ?? "plan"} size={large ? "lg" : "md"} />
        {!shown && <span aria-hidden className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-info text-[10px] font-bold text-surface">?</span>}
      </button>
      {open && (
        <Modal open onClose={() => setOpen(false)} icon={shown ?? "plan"} title={view.event.title} subtitle="What's this plan for? Bills and savings count there in Budget.">
          <CategoryMenu hidePill open onOpenChange={() => {}} value={shown} direction="out" onPick={pick} />
          {demo && <p className="mt-3 text-center text-[11px] text-faint">Demo: changes show here but aren&apos;t saved.</p>}
        </Modal>
      )}
    </>
  );
}


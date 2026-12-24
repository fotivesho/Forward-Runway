import { PlanTabs } from "@/components/plan-tabs";
import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { WhatIf } from "@/components/what-if";
import { getAppSession } from "@/lib/data/session";

export const metadata: Metadata = { title: "What if" };

export default async function WhatIfPage() {
  const { snapshot, today, nowIso } = await getAppSession();
  return (
    <>
      <PageHeader title="Plan" subtitle="Thinking of buying something? Try it here first. You'll see if it fits, the best day to buy, and whether debit or credit works better." />
      <PlanTabs />
      <WhatIf snapshot={snapshot} today={today} nowIso={nowIso} />
    </>
  );
}

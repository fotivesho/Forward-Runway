import type { Metadata } from "next";
import { SpendView } from "@/components/views/spend";
import { getAppSession } from "@/lib/data/session";

export const metadata: Metadata = { title: "Autopilot" };
export const dynamic = "force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<{ part?: string; sort?: string; q?: string }> }) {
  const { part, sort, q } = await searchParams;
  return <SpendView {...await getAppSession()} section="bills" part={part} sort={sort} q={q} />;
}

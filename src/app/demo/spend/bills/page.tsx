import type { Metadata } from "next";
import { SpendView } from "@/components/views/spend";
import { getDemoSession } from "@/lib/data/demo-session";

export const metadata: Metadata = { title: "Bills" };
export default async function Page({ searchParams }: { searchParams: Promise<{ part?: string; sort?: string; q?: string }> }) {
  const { part, sort, q } = await searchParams;
  return <SpendView {...(await getDemoSession())} section="bills" part={part} sort={sort} q={q} />;
}

import type { Metadata } from "next";
import { SpendView } from "@/components/views/spend";
import { getDemoSession } from "@/lib/data/demo-session";

export const metadata: Metadata = { title: "Money" };
export default async function Page({ searchParams }: { searchParams: Promise<{ month?: string; part?: string }> }) {
  const { month, part } = await searchParams;
  return <SpendView {...getDemoSession()} month={month} part={part} />;
}

import type { Metadata } from "next";
import { SpendView } from "@/components/views/spend";
import { getDemoSession } from "@/lib/data/demo-session";

export const metadata: Metadata = { title: "Where your pay goes" };
export default async function Page({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { month } = await searchParams;
  return <SpendView {...(await getDemoSession())} section="flow" month={month} />;
}

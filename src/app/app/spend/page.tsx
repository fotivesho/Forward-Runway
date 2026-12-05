import type { Metadata } from "next";
import { SpendView } from "@/components/views/spend";
import { getAppSession } from "@/lib/data/session";

export const metadata: Metadata = { title: "Money" };

export default async function Page({ searchParams }: { searchParams: Promise<{ month?: string; part?: string; cat?: string }> }) {
  const { month, part, cat } = await searchParams;
  return <SpendView {...await getAppSession()} month={month} part={part} cat={cat} />;
}

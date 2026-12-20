import type { Metadata } from "next";
import { SpendView } from "@/components/views/spend";
import { getDemoSession } from "@/lib/data/demo-session";

export const metadata: Metadata = { title: "Transactions" };
export default async function Page() {
  return <SpendView {...(await getDemoSession())} section="transactions" />;
}

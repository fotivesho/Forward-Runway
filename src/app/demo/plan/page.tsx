import type { Metadata } from "next";
import { ForecastView } from "@/components/forecast-view";
import { getDemoSession } from "@/lib/data/demo-session";

export const metadata: Metadata = { title: "Plan" };
export default async function Page() {
  const s = await getDemoSession();
  return <><ForecastView snapshot={s.snapshot} today={s.today} /></>;
}

import type { Metadata } from "next";
import { CalendarView } from "@/components/views/calendar";
import { getDemoSession } from "@/lib/data/demo-session";

export const metadata: Metadata = { title: "Plan · Month" };
export default async function Page() {
  return <><CalendarView {...(await getDemoSession())} /></>;
}

import { Dashboard } from "@/components/dashboard";
import { getDemoSession } from "@/lib/data/demo-session";

export default async function DemoToday() {
  const s = await getDemoSession();
  return (
    <>
      <h1 className="mx-auto mb-4 w-full max-w-2xl xl:max-w-6xl font-display text-3xl leading-tight text-display">Today</h1>
      <Dashboard snapshot={s.snapshot} today={s.today} nowIso={s.nowIso} demo />
    </>
  );
}

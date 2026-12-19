import Link from "next/link";

export const metadata = { title: "Back to Runway Tomorrow" };

/** Where a bank that signs in on its own site sends you. On an iPhone with the app, the app opens instead. */
export default function PlaidReturn() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="font-display text-3xl text-ink">You&apos;re signed in to your bank</h1>
      <p className="text-[15px] text-muted">Go back to the Runway Tomorrow app to finish connecting.</p>
      <Link href="/app/accounts" className="press rounded-full bg-brand px-5 py-2.5 text-[15px] font-semibold text-brand-ink">Open Accounts</Link>
    </main>
  );
}

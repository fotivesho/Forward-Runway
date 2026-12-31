import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/logo";
import { VerifyForm } from "@/components/two-step";

export const metadata: Metadata = { title: "Enter your code" };

export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const sp = await searchParams;
  const next = sp.next && sp.next.startsWith("/app") && !sp.next.startsWith("//") ? sp.next : "/app";
  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-4 py-10">
      <Link href="/" className="mb-6 flex items-center">
        <Logo />
      </Link>
      <VerifyForm next={next} />
    </main>
  );
}

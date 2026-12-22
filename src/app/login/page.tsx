import type { Metadata } from "next";
import Link from "next/link";
import { LoginForm } from "./login-form";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { Logo } from "@/components/logo";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ mode?: string; next?: string; error?: string; setup?: string }> }) {
  const sp = await searchParams;
  const next = sp.next && sp.next.startsWith("/app") ? sp.next : "/app";
  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-4 py-10">
      <Link href="/" className="mb-6 flex items-center">
        <Logo tagline />
      </Link>
      {!isSupabaseConfigured() ? (
        <div role="alert" className="card p-6 text-center">
          <h1 className="font-display text-[28px] leading-tight text-display">Sign-in is resting for a moment</h1>
          <p className="mt-2 text-[15px] text-muted">
            We can&apos;t open accounts right now. Your data is safe. Please try again soon, or look around the demo in the meantime.
          </p>
          <Link href="/demo" className="btn btn-primary mt-5 inline-flex min-h-11 px-6">Try the demo</Link>
        </div>
      ) : (
        <LoginForm initialMode={sp.mode === "signup" ? "signup" : sp.mode === "reset" ? "reset" : "signin"} next={next} callbackError={sp.error ?? null} />
      )}
    </main>
  );
}

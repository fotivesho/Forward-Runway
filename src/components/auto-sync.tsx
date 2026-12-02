"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { syncOnOpen } from "@/app/app/actions";

/** Opening the app (or coming back to it) picks up new bank activity, at most every 10 minutes. */
export function AutoSync() {
  const router = useRouter();
  useEffect(() => {
    const run = () => {
      try {
        const last = Number(sessionStorage.getItem("fr-sync-at") ?? 0);
        if (Date.now() - last < 10 * 60_000) return;
        sessionStorage.setItem("fr-sync-at", String(Date.now()));
      } catch {}
      void syncOnOpen().then((r) => r.added > 0 && router.refresh());
    };
    run();
    const onShow = () => document.visibilityState === "visible" && run();
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [router]);
  return null;
}

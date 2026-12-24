"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

const KEY = "fr-demo-nudge-dismissed";

/** After someone has explored the demo for a bit, offer the next step. Dismissible; remembered per browser. */
export function DemoNudge() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    try {
      if (sessionStorage.getItem(KEY)) return;
    } catch {
      /* storage blocked: still fine to show */
    }
    let scrolled = false;
    const onScroll = () => {
      if (window.scrollY > 900) scrolled = true;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    const timer = window.setInterval(() => {
      if (scrolled) {
        setShow(true);
        window.clearInterval(timer);
      }
    }, 1500);
    const fallback = window.setTimeout(() => setShow(true), 45_000);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.clearInterval(timer);
      window.clearTimeout(fallback);
    };
  }, []);
  // It never sits on top of what you're reading: gone after 8 seconds, once a visit, and hidden while a sheet is open.
  useEffect(() => {
    if (!show) return;
    // Once per visit: the demo bar at the top already offers the same step.
    try { sessionStorage.setItem(KEY, "1"); } catch { /* ignore */ }
    const t = window.setTimeout(() => setShow(false), 8_000);
    return () => window.clearTimeout(t);
  }, [show]);
  const [sheet, setSheet] = useState(false);
  useEffect(() => {
    const look = () => setSheet(!!document.querySelector("dialog[open]"));
    const mo = new MutationObserver(look);
    mo.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"], childList: true });
    return () => mo.disconnect();
  }, []);
  if (!show || sheet) return null;
  const dismiss = () => {
    setShow(false);
    try {
      sessionStorage.setItem(KEY, "1");
    } catch {
      /* ignore */
    }
  };
  return (
    <aside
      aria-label="Create your own runway"
      className="fade-up fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+9rem)] z-50 mx-auto flex max-w-xl items-center gap-3 rounded-2xl border border-white/10 bg-[#0f1210] p-3 pl-4 text-[#ffffff] shadow-2xl lg:bottom-6"
    >
      <p className="min-w-0 flex-1 text-sm">
        <strong className="block">Imagine this with your numbers.</strong>
        <span className="text-[#b3b8b4]">About five minutes to set up. Connect your bank or type it in.</span>
      </p>
      <Link href="/login?mode=signup" className="btn btn-sm shrink-0 bg-[#63dc8e] text-[#0f1210] hover:bg-white">Create yours</Link>
      <button type="button" onClick={dismiss} className="btn btn-sm btn-ghost shrink-0 text-[#b3b8b4]" aria-label="Dismiss">✕</button>
    </aside>
  );
}

"use client";

import { useEffect, useState } from "react";

const KEY = "fr-slide-back";

/**
 * A screen that slides in like a phone app: from the right when you go into something, from the
 * left when you come back. "back" marks the next screen as a return (set it on a back link).
 */
export function Slide({ from, children }: { from: "right" | "auto"; children: React.ReactNode }) {
  const [cls, setCls] = useState(from === "right" ? "slide-from-right" : "");
  useEffect(() => {
    if (from !== "auto") return;
    try {
      if (sessionStorage.getItem(KEY)) {
        sessionStorage.removeItem(KEY);
        setCls("slide-from-left");
      }
    } catch {}
  }, [from]);
  return <div className={cls}>{children}</div>;
}

/** Call on a back link: the screen it opens slides in from the left. */
export function markBack() {
  try {
    sessionStorage.setItem(KEY, "1");
  } catch {}
}

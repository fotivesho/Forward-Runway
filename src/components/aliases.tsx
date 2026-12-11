"use client";

import { createContext, useContext, useMemo } from "react";
import type { MerchantAliases } from "@/lib/view/series";

/** Merchant names smart help (or you) said are the same company, for every history and repeating check on the page. */
const AliasCtx = createContext<Record<string, string>>({});

export function AliasProvider({ aliases, children }: { aliases: Record<string, string>; children: React.ReactNode }) {
  return <AliasCtx.Provider value={aliases}>{children}</AliasCtx.Provider>;
}

export function useAliases(): MerchantAliases {
  const raw = useContext(AliasCtx);
  return useMemo(() => new Map(Object.entries(raw)), [raw]);
}

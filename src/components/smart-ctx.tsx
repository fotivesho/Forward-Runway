"use client";

import { createContext, useContext } from "react";

/** Smart help: on for this person (and set up on the server). Off in the demo. */
const SmartCtx = createContext(false);
export const SmartProvider = ({ on, children }: { on: boolean; children: React.ReactNode }) => <SmartCtx.Provider value={on}>{children}</SmartCtx.Provider>;
export const useSmart = () => useContext(SmartCtx);

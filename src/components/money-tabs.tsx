"use client";

import { ViewTabs } from "./view-tabs";

/** Money's sub-tabs: Budget · Activity · Insights (bills live in Budget), under the page title. */
export function MoneyTabs(_: { base?: "/app" | "/demo" } = {}) {
  return <ViewTabs label="Money" items={[{ href: "/spend", label: "Budget" }, { href: "/spend/transactions", label: "Activity" }, { href: "/spend/trends", label: "Insights" }, { href: "/spend/bills", label: "Repeating" }]} root="/spend" />;
}

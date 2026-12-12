"use client";

import { ViewTabs } from "./view-tabs";

/** Money's sub-tabs: Budget · Autopilot · Activity · Insights, under the page title. */
export function MoneyTabs(_: { base?: "/app" | "/demo" } = {}) {
  return <ViewTabs label="Money" items={[{ href: "/spend", label: "Budget" }, { href: "/spend/bills", label: "Autopilot" }, { href: "/spend/transactions", label: "Activity" }, { href: "/spend/trends", label: "Insights" }]} root="/spend" />;
}

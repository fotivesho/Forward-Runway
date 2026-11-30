"use client";

import { ViewTabs } from "./view-tabs";

/** Money's sub-tabs: Insights · Budget · Activity (bills live in Budget), under the page title. */
export function MoneyTabs(_: { base?: "/app" | "/demo" } = {}) {
  return <ViewTabs label="Money" items={[{ href: "/spend/trends", label: "Insights" }, { href: "/spend", label: "Budget" }, { href: "/spend/transactions", label: "Activity" }]} root="/spend" />;
}

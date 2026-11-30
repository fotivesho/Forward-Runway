"use client";

import { ViewTabs } from "./view-tabs";

export const PLAN_SECTIONS = [
  { href: "/plan", label: "Days" },
  { href: "/plan/month", label: "Calendar" },
  { href: "/plan/what-if", label: "What if" },
];

/** Plan's three views, under the page title (pinned under the title bar on phones as you scroll). */
export function PlanTabs(_: { base?: "/app" | "/demo" } = {}) {
  return <ViewTabs label="Plan" items={PLAN_SECTIONS} root="/plan" />;
}

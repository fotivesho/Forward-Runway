# Roadmap: launch, App Store, pricing

Last updated: Nov 30, 2026. The single place for "where are we and what's next".

## Where things stand

**Built and live (web, runwaytomorrow.com):** Today (daily limit, streak, Noticed, Coming up),
Money (Budget with months to step through, Activity, Insights), Plan (Days, Calendar, What if), Accounts (cards' bills, goals),
Plaid bank sync, calendar sync, notes, own estimates, weekday views. Checks: unit tests,
`npm run test:features` (feature contract), `npm run test:e2e` (smoke).

**Gaps before other people use it:**
1. **New-user path.** Walk it as a brand-new user (one bank, no history): empty states, half-filled
   insights, first day's limit. Biggest gap for launch.
2. **Notifications** need the Vercel keys (VAPID, CRON_SECRET).
3. **Plaid webhook** so new transactions show up within minutes (plus a free sync when the app opens).
   No extra Plaid cost; "Transactions Refresh" (on-demand) is a paid add-on, skip it.
4. **Real testers:** 5–10 friends.

## Next steps, in order

0. Design pass (in progress): five rules (one hero per screen; colour only for meaning; one row shape; a few words per row; one number style). Done: Budget and its four tap-in screens, Activity, Insights, Plan, Accounts. Motion, Today and the pop-up and forms sweep done.
1. ~~Plaid webhook + sync on open.~~ Done.
2. ~~New-user walkthrough and fixes.~~ First pass done (empty account and 10-day bank history). Budget: suggest a savings amount from actual spending (not built yet).
3. Wednesday setup on the MacBook (below).
4. Speed pass (some screens recompute the whole forecast on every load).
5. iOS wrapper (Capacitor) → TestFlight with friends.
6. Polish from their feedback (motion, haptics, accessibility: contrast, VoiceOver, large text).
7. App Review → launch.

## Wednesday on the MacBook (about an hour)

- [ ] Generate the notification keys, add VAPID keys + CRON_SECRET in Vercel, redeploy.
      (Never paste them into a chat.)
- [ ] Plaid dashboard: turn off Remember Me (the text-code step). The webhook needs nothing from you.
- [ ] Install Xcode (large download, start early).
- [ ] Start Apple Developer enrollment ($99/yr). Enrolling as a company (LLC) looks more trustworthy
      for a finance app; check Apple's current guidelines for finance apps before enrolling.

## Path to the App Store

| Step | What | Who |
|---|---|---|
| 1 | Apple Developer account | You |
| 2 | Wrap the web app as an iOS app (Capacitor), reusing the current code; native rewrite later only if needed | Claude, with Xcode on your Mac |
| 3 | Native extras: swipe welcome (`docs/APP-STORE.md`), real push, Face ID lock, widgets later | Claude |
| 4 | Plaid production access (review of app, privacy policy, security answers; drafts in `docs/`) | You submit, Claude preps |
| 5 | Listing: screenshots, description, privacy label, support URL | Together |
| 6 | TestFlight beta → App Review | You |

## Pricing: free + one paid plan

What costs money each month: **bank connections** (Plaid, per connected bank) and **AI** (per use).
Calendar, forecast and limits cost almost nothing. So free covers what's cheap; Plus covers what costs.

| | **Free** | **Plus** |
|---|---|---|
| Daily limit, Today, streaks | ✓ | ✓ |
| Calendar sync, plans priced | ✓ | ✓ |
| What if | ✓ | ✓ |
| Accounts | Typed in | **Bank sync** (Plaid), ~3–5 banks |
| Insights | The top one | All, plus Your week and history |
| Budget | This month | Plus history and trends |
| Notifications | Morning limit | Morning, evening, Sunday recap |
| AI (when it ships) | — | Included, fair-use cap |

- **Price:** competitors (Monarch, Copilot, YNAB) charge roughly $95–110/yr (verify current prices).
  Aim a bit under: about **$6–8/month or $50–70/year**, and push annual.
- **Floor:** check the real Plaid cost per connected bank in the dashboard; a typical user connects 2–3.
- **Apple's cut:** 15% (Small Business Program) or 30%. Build it into the price.
- **Trial:** 14 days of Plus with a bank connected.
- **Beta users:** keep the promise ("free in beta, basics stay free"); founding-member pricing
  (e.g. 50% off for life) for everyone who joins in beta.
- **AI:** included in Plus, not a separate add-on. One price is simpler and AI improves the core.
  If heavy use gets costly, add a **Pro / Couples** tier later (unlimited AI, more banks, shared plans).
- **Subscriptions in the app:** Apple in-app purchase; RevenueCat makes it much easier (restore
  purchases, trials, web and app in one place).

### Pricing by phase

| Phase | Product | Pricing |
|---|---|---|
| Now → TestFlight | Webhook, new-user walkthrough, speed pass, iOS wrapper | All free; track Plaid cost per user |
| Private beta | Feedback polish, swipe welcome, Face ID | Free; announce founding pricing |
| Public launch | Paywall, in-app subscriptions, restore purchases | Free + Plus, 14-day trial, founding discount |
| +3–6 months | AI layer (needs detection, insights, "ask your money") | Included in Plus with a cap |
| Later | Shared plans, widgets, community | Pro / Couples tier if usage justifies |

## Pinned for later

- AI layer (replaces the needs-detection stopgap; see `isNeedTxn`).
- Fonts: Inter for body text, Georgia for titles and hero numbers.
- Community and shared plans.
- CSV import.
- Keep Plaid's own category labels (needs a Supabase migration; skipped for now, AI covers it later).

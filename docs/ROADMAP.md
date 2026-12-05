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

## Pricing: one plan, first month free

Decided Dec 2026: no free tier and no "Plus". Everyone gets the whole app, smart help included.
The first month is free; after that you pay if it helped, and if it didn't, it isn't for you.
Simpler to explain, nobody judges the app by a cut-down version, and every user covers their own
bank (Plaid) and AI costs.

- **Price:** competitors (Monarch, Copilot, YNAB) charge roughly $95–110/yr (verify current prices).
  Aim a bit under: about **$7.99/month or $59.99/year**, and push annual.
- **Trial:** 1 month free, everything on. Apple's free trial (an "introductory offer" on the
  subscription) starts at sign-up and renews into paid unless cancelled. Remind people 3 days before
  it ends, with what the app did for them that month, so nobody is surprised by a charge.
- **Smart help in the trial:** ask once during setup ("Turn on smart help?"), since it sends numbers
  to Anthropic. Never on silently.
- **After the trial, if they don't pay:** their data stays. The app shows one calm "Keep going" screen;
  export and delete always work. Never hold data hostage.
- **Website demo:** stays free and open, so people can try before signing up.
- **Beta users:** the landing page promises "free while it's in beta… the basics stay free". Keep
  that promise: everyone who joins in beta keeps the app free (or a founding price for life) and
  hears about the change well ahead. Change that FAQ line when the paywall ships, not before.
- **Floor:** check the real Plaid cost per connected bank in the dashboard; a typical user connects 2–3.
  AI stays capped per person per month (database-enforced).
- **Apple's cut:** 15% (Small Business Program) or 30%. Build it into the price.
- **Subscriptions:** Apple in-app purchase on iPhone (Apple requires it); RevenueCat handles trials,
  restore purchases, and web and app subscriptions in one place.

### Pricing by phase

| Phase | Product | Pricing |
|---|---|---|
| Now → TestFlight | Native iOS app, smart help, webhook, new-user walkthrough | All free; track Plaid and AI cost per user |
| Private beta | Feedback polish, swipe welcome, Face ID | Free; announce the price and the beta-user deal |
| Public launch | Paywall, in-app subscription, restore purchases, trial reminder | One plan, 1 month free |
| Later | Shared plans, widgets, community | Couples option only if people ask for it |

## Pinned for later

- AI layer (replaces the needs-detection stopgap; see `isNeedTxn`).
- Fonts: Inter for body text, Georgia for titles and hero numbers.
- Community and shared plans.
- CSV import.
- Keep Plaid's own category labels (needs a Supabase migration; skipped for now, AI covers it later).

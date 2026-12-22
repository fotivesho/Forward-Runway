# Roadmap: launch, App Store, pricing

Last updated: Nov 30, 2026. The single place for "where are we and what's next".

## Where things stand

Last updated: Dec 19, 2026.

**Built and live:** the website (runwaytomorrow.com) and a native iPhone app (SwiftUI, same math as the
website, checked by shared test fixtures, synced through your account). Today (daily number, game plan, streak),
Money (Budget, Autopilot, Activity, Insights), Plan, Accounts, real bank sync (Plaid production), smart help.

## Launch plan, in order

1. **Connect a bank inside the app** — built; banks that sign in on their own site need the Apple Developer
   account (see `docs/PLAID.md`, "Connecting from the iPhone app").
2. **First-time setup in the app:** three swipe screens (`docs/APP-STORE.md`), sign up, connect a bank, first number.
3. **Face ID lock** (optional, on by default after setup asks).
4. **Notifications in the app:** morning number, evening check-in, Sunday recap.
5. **TestFlight** with 5–10 friends; fix what they hit.
6. **Subscriptions:** one plan, first month free (pricing below), Apple in-app purchase, restore, trial reminder.
7. **App Store listing:** screenshots, description, privacy label, support page → App Review.
8. **Marketing campaign:** landing page story, launch posts, early-user deal.

Needs you: the Apple Developer account ($99/yr) before steps 1 (big banks), 4, 5, 6 and 7.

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
- **Pin to Today** (asked Dec 22, 2026): let people pin the cards they like (cash flow first) to the Today screen,
  on the website and the app. Remind the owner when the launch steps are done.

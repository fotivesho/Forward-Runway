# The App Store app (later)

The native app is its own thing, not a wrapper around the website's landing page.

## Welcome: swipe screens, not the web landing page

- **Web (runwaytomorrow.com):** the long scrolling landing page stays as it is.
- **App Store app:** a short swipe-through welcome, three screens, then one setup choice.
  The mockup is in [`mockups/app-store-welcome.png`](mockups/app-store-welcome.png)
  (source: [`mockups/app-store-welcome.html`](mockups/app-store-welcome.html)).

  1. **Know what you can spend today.** One number every morning (Today's limit card).
  2. **Your plans, already counted.** A few days ahead with plans and bills.
  3. **It notices before it costs you.** One insight card ("Shopping keeps creeping up +114%").
  4. **Set up: one choice.** Connect your bank (Plaid, read-only) or type it in. "We never move money."

  Skip on every screen; dots show progress; Next / Get started at the bottom.

The same mockup also sketches empty states (Plan with no plans, Money with no history),
a friendly bank error with Retry, and freshness ("Updated 2 min ago") on Today.

## Also for the app

- Swipe gestures (swipe a sheet down to close is already on the web).
- Home-screen widgets: today's limit, the next bill.
- Notifications: morning limit, evening check-in, Sunday recap (web push works today once the Vercel keys are set).

## Out of date in the mockup

The mockup predates a few changes. Use the current app when building it:

- Plan's views are **Days · Calendar · What if** (the mockup says Month).
- Money's views are **Insights · Budget · Activity** (bills live in Budget).

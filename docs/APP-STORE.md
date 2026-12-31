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

## Listing (draft, ready to paste into App Store Connect)

Seller: Runway Tomorrow LLC. Check every claim against the app before submitting.

**Name (30 max):** Runway Tomorrow
**Subtitle (30 max):** Know what you can spend today

**Promotional text (170 max):**
One number each morning: what you can spend today and still be fine until payday. Plans and bills already counted, before they happen.

**Description:**

Runway Tomorrow answers one question every day: how much can I spend today and still be OK until payday?

KNOW TODAY'S NUMBER
Your balance, the bills still to come, your savings and your plans, turned into one amount you can spend today. It updates as you spend.

SEE THE ROAD AHEAD
Your balance day by day until payday and beyond. See your lowest point before you get there, not after.

"CAN I AFFORD IT?"
Type an amount and get a plain answer: it fits, it fits with a change, or not yet, plus what would change.

PLANS, ALREADY COUNTED
Add a dinner, a trip or a wedding gift ahead of time. It comes out of your numbers now, so payday has no surprises.

A BUDGET THAT FOLLOWS YOU
Everyday categories set from what you usually spend. Fixed costs and savings are taken out first, so what's left is really yours.

IT NOTICES
Spending that creeps up, a bill that went up, a charge that repeats: in a sentence, with the dollar amount.

YOUR MONEY STAYS YOURS
Connect your bank read-only, or type it in yourself. We never move money. Savings you protect are never suggested for spending.

**Keywords (100 max, comma separated, no spaces):**
budget,cash flow,spending,payday,bills,forecast,money,afford,paycheck,savings,planner,tracker

**Category:** Finance (secondary: Productivity)
**Age rating:** 4+ (no objectionable content). Answer "No" to gambling and unrestricted web access.
**Price:** Free with a subscription (set up in the paywall step).

**URLs:** Marketing https://runwaytomorrow.com · Privacy https://runwaytomorrow.com/privacy · Support: a support email or page on runwaytomorrow.com (needs one before submitting).

**App Privacy (nutrition label), check against what the app really sends:**
- Financial info (balances, transactions): collected, linked to you, used for app functionality. Not used for tracking.
- Contact info (email, for sign-in): collected, linked to you, app functionality.
- No third-party advertising, no tracking across apps.

**Screenshots (6.9" iPhone, 1320 × 2868), in this order:**
1. Today: the spend-today number. Caption "Know what you can spend today".
2. Plan: balance until payday with the lowest point. "See your lowest day before it comes".
3. Can I afford it? with a "Fits." answer. "Ask before you buy".
4. Plans on the calendar. "Plans, already counted".
5. Budget. "A budget from how you really spend".
6. Insights noticed card. "It notices so you don't have to".
Use the sample household (fictional data) for every screenshot.

**Review notes for Apple:** The app opens with fictional sample data so the reviewer can use every screen without a bank. Bank connection uses Plaid in read-only mode. Give a demo sign-in if a screen needs an account.

## App Privacy labels (App Store Connect → App Privacy)

Answer these to match `ios/RunwayTomorrow/Resources/PrivacyInfo.xcprivacy` and the privacy policy. Check them against the app before submitting.

**Privacy Policy URL:** https://runwaytomorrow.com/privacy

**"Do you or your third-party partners collect data from this app?"** Yes.

For every type below: **Linked to the user: Yes. Used for tracking: No. Purpose: App Functionality only.**

| Section | Type to tick | What it is in the app |
|---|---|---|
| Contact Info | Email Address | Your sign-in email |
| Identifiers | User ID | Your account id |
| Financial Info | Other Financial Info | Balances, transactions, bills, budgets (entered, or from a connected bank) |
| User Content | Other User Content | Plans you add, calendar event titles, questions you type into Ask |

**Do not tick:** Location, Contacts, Health, Browsing History, Search History, Sensitive Info, Diagnostics, Usage Data, Purchases, Payment Info or Credit Info. The app has no ads and no analytics.

**Tracking:** No. Nothing is shared with data brokers or used for advertising.

Revisit this list when any of these change: analytics or crash reporting is added (Diagnostics / Usage Data), subscriptions are added (Purchases), or the app starts reading photos or the phone's own calendar.

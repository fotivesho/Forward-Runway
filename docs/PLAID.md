# Bank connections (Plaid)

Bank connections are **off** until the server has its keys. With no keys set, nothing about banks
appears anywhere on the site.

## What it does

- **Connect:** "Connect your bank" on the Accounts page opens Plaid Link. You sign in to your bank
  in Plaid's window; the login never reaches this app.
- **Imports:** checking, savings, credit card and loan accounts (investment accounts are skipped);
  balances; card statement balance, due date, minimum and APR (Plaid Liabilities, when the bank
  offers it); up to 180 days of transactions, kept current by `/transactions/sync`.
- **Sync now** refreshes a connection. **Sign in again** appears when the bank asks for it (Link
  update mode). **Disconnect** removes the connection at Plaid and deletes the token; the accounts
  and history stay, as manual accounts.
- **Delete my data / delete my account** disconnect every bank at Plaid first.

## How the numbers stay honest

- The bank's balance is the fact. Every synced transaction is marked as already in that balance
  (`cleared`), so the forecast never subtracts it again. Cash accounts use the *available* balance
  (after pending), cards and loans what's owed.
- Card purchases count as spending once, when you buy. The card payment from checking and the
  matching "payment received" on the card are categorized **Card payment**; moves between your own
  accounts are **Transfer**. Neither is ever counted as spending or in cash flow.
- For a bank-connected account, past bills come from the bank's transactions, not from the
  repeating schedule, so a paid bill isn't counted twice in reports. Future bills still come from
  the schedule.

## Security

- `app.bank_connections` holds only what you may see (bank name, status, last sync). Row-level
  security: own rows only; you can read and delete, not create or edit.
- `app.bank_secrets` holds the access token and sync cursor. No grants to `anon` or
  `authenticated` at all: only the server's service role can read it. The token is also encrypted
  with AES-256-GCM using `PLAID_TOKEN_KEY`, so a database copy alone doesn't expose a usable token.
- Tests: `npm run test:db` (row-level security, including bank tables) and `npm run test:bank`
  (connect, re-sync, disconnect against real migrations through PostgREST and the fake bank).

## Setup

1. **Plaid dashboard:** enable **Transactions** (required) and **Liabilities** (for card statements).
   For production, add `https://runwaytomorrow.com` as an allowed redirect URI if you use OAuth banks,
   and set `PLAID_REDIRECT_URI` to it.
2. **Database:** apply `supabase/migrations/20261127000000_bank_connections.sql` in the Supabase SQL
   editor (or `supabase db push`).
3. **Vercel → Settings → Environment Variables** (server-only, never `NEXT_PUBLIC_`):

   | Name | Value |
   |---|---|
   | `PLAID_ENV` | `sandbox` first, `production` when approved |
   | `PLAID_CLIENT_ID` | from Plaid → Team Settings → Keys |
   | `PLAID_SECRET` | the secret for that environment |
   | `PLAID_TOKEN_KEY` | any random password of 20+ characters, e.g. from a password manager (keep it; changing it means reconnecting banks) |
   | `SUPABASE_SERVICE_ROLE_KEY` | already set (used for account deletion) |

4. Redeploy. The **Bank connections** card appears on Accounts.

### Banks that sign in on their own site (OAuth: Chase, Bank of America, Wells Fargo, Capital One…)

In production these banks send you to their website and back. To allow that:

1. Plaid → Developers → API → **Allowed redirect URIs**: add `https://runwaytomorrow.com/app/accounts`.
2. Vercel: add `PLAID_REDIRECT_URI` = `https://runwaytomorrow.com/app/accounts` (Production), then redeploy.

When the bank sends you back, the Accounts page reopens Plaid's window and finishes the connection.

### New transactions within minutes (webhook)

Plaid sends a notice when a bank has new activity. The app checks Plaid's signature, flags that
bank, and syncs it the next time you open the app (and on open anyway if it's been 4+ hours).
Nothing to paste: new connections get the address automatically, and older ones are switched over
the next time the app opens. Optional: Plaid → Developers → Webhooks shows the deliveries.
The address is `https://runwaytomorrow.com/api/plaid/webhook` (set `PLAID_WEBHOOK_URL` in Vercel only if
the site moves to another address).

### Connecting from the iPhone app

The app's **Connect a bank** (Accounts) asks the website for Plaid's token (`/api/mobile/bank`), opens
Plaid's own screens, and the website saves the connection; the phone never sees bank keys.

Banks that sign in on their own site (Chase, Bank of America, TD…) must hand you back to the app through a
universal link. That needs the paid Apple Developer account, then:

1. Vercel: `APPLE_APP_ID` = `YOURTEAMID.com.runwaytomorrow.app` (the team id is on developer.apple.com → Membership;
   it isn't secret) and `PLAID_IOS_REDIRECT_URI` = `https://runwaytomorrow.com/plaid`. Redeploy.
2. Plaid → Developers → API → Allowed redirect URIs: add `https://runwaytomorrow.com/plaid`.
3. The app gets the Associated Domains capability `applinks:runwaytomorrow.com` (Claude adds it to `ios/project.yml`
   once the team is set; a free personal team can't sign it).

Until then, banks that sign in inside Plaid's window work in the app; the others connect on the website.

### Moving from Sandbox to your real bank

1. On Accounts, use **Remove bank and its accounts** on the test bank so its fake accounts leave your forecast.
2. In Vercel, set `PLAID_ENV` = `production` and `PLAID_SECRET` = the **Production** secret (same client id), then redeploy.
3. Connect your real bank. If you'd added the same account by hand earlier, archive the manual one.

## Local development

`PLAID_ENV=mock` uses a built-in fake bank (made-up data, no Plaid account needed). It's refused on
Vercel production even if set by mistake.

## Not built yet

- Webhooks (`SYNC_UPDATES_AVAILABLE`) for instant updates; today it syncs on connect and on "Sync now".
- A daily background sync (Vercel Cron).
- Matching a connected account to one you'd added by hand (archive the manual one for now).
- Suggesting repeating bills and paydays from bank history.

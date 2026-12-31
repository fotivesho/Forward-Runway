# Plaid production access: answers to paste

Draft answers for the Plaid dashboard's production request and security questionnaire. Plaid changes
its forms, so match each answer to the question actually asked, and change anything that isn't true
for you on the day you submit. An answer that overstates what you do is worse than an honest "not yet".

Items marked **YOU** need your input.

## Company

| Question | Answer |
|---|---|
| Legal name | Runway Tomorrow LLC |
| State | New Jersey |
| Website | https://runwaytomorrow.com |
| Product name | Runway Tomorrow |
| Contact email | hello@runwaytomorrow.com |
| Privacy policy | https://runwaytomorrow.com/privacy |
| Terms | https://runwaytomorrow.com/terms |
| Address, EIN, phone | **YOU** |
| Expected users at launch | **YOU** (a small number is fine; say so) |

## What the app does (use-case description)

> Runway Tomorrow is a personal cash-flow planner for consumers in the United States. It shows how much
> a person can spend today and still cover their bills, card payments, savings and plans until their
> next paycheck, and forecasts their balance day by day. Users can enter their accounts by hand or
> connect a bank through Plaid Link. Connected data is read-only: the app shows balances, transactions
> and card statement details and uses them in the forecast. It never moves money, makes payments or
> gives credit decisions. Data is used only to provide the service to that user; it is not sold, shared
> for advertising, or used to build profiles for third parties.

## Products and data

| Question | Answer |
|---|---|
| Products requested | Transactions (required). Liabilities (optional, used for credit card statement balance, minimum payment and due date). |
| Countries | United States |
| Transaction history requested | 24 months, so spending patterns and repeating bills can be recognised |
| Do you move money or initiate payments? | No |
| Do you make lending or credit decisions? | No |
| Do you share Plaid data with third parties? | Only with the service providers that run the app (Supabase for the database, Vercel for hosting). If a user turns on the optional smart help, a summary of categories, amounts, dates and merchant names is sent to Anthropic to write an answer; no bank credentials, access tokens or account numbers are sent. Nothing is sold. |
| Platforms | Web (runwaytomorrow.com) and iOS |
| OAuth redirect URI | The value of `PLAID_REDIRECT_URI` in Vercel (**YOU**: copy it into the dashboard's allowed redirect URIs) |

## Security questionnaire

| Question | Answer |
|---|---|
| Do you have a written information security policy? | Yes. See `docs/SECURITY-POLICY.md`; export it as a PDF to upload. |
| Who is responsible for security? | The owner of Runway Tomorrow LLC (**YOU**: your name and title) |
| How is consumer data protected in transit? | TLS (HTTPS) on every connection; HSTS enabled. |
| How is it protected at rest? | The database and its backups are encrypted by the hosting provider (Supabase, on AWS). Plaid access tokens are additionally encrypted by the application with AES-256-GCM, using a key held only in the server's environment. |
| Where are Plaid access tokens stored? | In a separate database table that signed-in users cannot read at all; only the server can. They are never sent to the browser or the iPhone app, and never logged. |
| How is access to production controlled? | Row-level security on every financial table (a user can read and change only their own rows). Administrative access to Supabase, Vercel, GitHub and Plaid is limited to the owner. |
| Is multi-factor authentication required on those admin accounts? | **YOU**: answer Yes only once 2FA is on for Vercel, Supabase, GitHub, Plaid and your domain and email accounts. Vercel was showing "Enable 2FA" on Dec 30, 2026. |
| Do end users have MFA? | Yes. A user must turn on two-step sign-in (a 6-digit code from an authenticator app) before they can connect a bank, and it is then asked for at every sign-in, on the website and in the iPhone app. The iPhone app can also be locked with Face ID or the device passcode. Bank authentication, including the bank's own MFA, happens inside Plaid Link. |
| Do you run vulnerability scans or penetration tests? | Automated checks run before each deploy (type checks, unit tests, row-level security tests). Dependencies are reviewed for known vulnerabilities. No independent penetration test yet. |
| Do you have an incident response plan? | Yes, section 7 of the security policy: contain and rotate keys, assess, notify affected users and Plaid, fix and record. |
| Can users delete their data? | Yes, at any time, from Settings on the website and in the iPhone app. Deleting data or the account also removes every connection at Plaid. Disconnecting a bank deletes its access token immediately. |
| Data retention | Kept while the account exists; removed from the live database on deletion. Provider backups and logs expire on their normal schedule. |
| Do you have employees or contractors with access to consumer data? | **YOU** (if it is only you, say "The owner only") |
| Privacy law compliance | A public privacy policy describes what is collected, how it is used and the user's choices. **YOU**: have counsel confirm which laws apply (including whether GLBA privacy-notice rules do). |

## Before you submit

1. Turn on two-factor authentication on Vercel, Supabase, GitHub, Plaid, and your domain and email accounts.
2. Confirm hello@runwaytomorrow.com receives mail.
3. Fill in every **YOU** above.
4. Read `docs/SECURITY-POLICY.md` once more and remove anything that isn't true today.
5. After approval: follow "Moving from Sandbox to your real bank" in `docs/PLAID.md`.

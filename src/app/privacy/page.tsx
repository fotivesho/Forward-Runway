import Link from "next/link";
import type { Metadata } from "next";
import { APP_NAME, SUPPORT_EMAIL } from "@/lib/brand";

export const metadata: Metadata = { title: "Privacy Policy" };

const EFFECTIVE = "December 29, 2026";
const OPERATOR = "Runway Tomorrow LLC";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-6">
      <h2 className="text-base font-semibold text-ink">{title}</h2>
      <div className="mt-2 space-y-2 text-muted">{children}</div>
    </section>
  );
}

export default function Privacy() {
  return (
    <main id="main" className="mx-auto max-w-2xl px-4 py-10 text-sm leading-relaxed">
      <Link href="/" className="text-brand underline">← {APP_NAME}</Link>
      <h1 className="font-display mt-4 text-4xl leading-tight text-display">Privacy Policy</h1>
      <p className="mt-1 text-xs text-faint">Effective {EFFECTIVE}</p>
      <p className="mt-4 text-muted">
        {APP_NAME} is run by {OPERATOR} (“we”). This policy covers the website at runwaytomorrow.com and the {APP_NAME} iPhone app. The short
        version: your money data is used to run the app for you and for nothing else. No ads, and it is never sold.
      </p>

      <Section title="1. What we collect">
        <ul className="list-disc space-y-2 pl-5">
          <li><strong className="text-ink">Your account:</strong> your email address and sign-in details.</li>
          <li><strong className="text-ink">What you enter:</strong> accounts, balances, bills, income, budgets, plans, categories and settings.</li>
          <li>
            <strong className="text-ink">Bank data, only if you connect a bank:</strong> balances, card statement details and transactions, read-only,
            through Plaid. You sign in to your bank in Plaid&apos;s window, so your bank username and password never reach us. The app can&apos;t move money.
          </li>
          <li>
            <strong className="text-ink">Calendars, only if you connect one:</strong> event titles, dates and places, used to spot plans that cost money.
            Calendar addresses are secret links: they&apos;re read only by the server to sync, never shown back in full, and never included in exports.
          </li>
          <li><strong className="text-ink">Notifications, only if you turn them on:</strong> the address your device gives us so a notification can reach it.</li>
          <li><strong className="text-ink">Basic technical records:</strong> the ordinary logs a hosting service keeps (such as the time of a request and its IP address), used to keep the service running and secure.</li>
        </ul>
        <p>We don&apos;t collect your location, contacts or photos. A photo is only read if you choose one for smart help (see below).</p>
      </Section>

      <Section title="2. How we use it">
        <p>
          To show your accounts, forecast your balances, work out what&apos;s left to spend, check whether plans fit, and send the notifications you asked for.
          We don&apos;t use it for advertising, we don&apos;t build profiles to sell, and we don&apos;t sell or rent it to anyone.
        </p>
      </Section>

      <Section title="3. Who else handles it">
        <p>We share data only with the companies needed to run the service, and only for that purpose:</p>
        <ul className="list-disc space-y-2 pl-5">
          <li><strong className="text-ink">Supabase</strong> stores the database and handles sign-in.</li>
          <li><strong className="text-ink">Vercel</strong> hosts the website and its server.</li>
          <li>
            <strong className="text-ink">Plaid</strong>, only if you connect a bank. Plaid&apos;s own privacy policy is at{" "}
            <a className="text-brand underline" href="https://plaid.com/legal/#end-user-privacy-policy" target="_blank" rel="noopener noreferrer">plaid.com/legal</a>.
          </li>
          <li>
            <strong className="text-ink">Anthropic</strong>, only if you turn on smart help. Smart help is off until you turn it on in Settings. When you use it,
            a summary of the numbers it needs (categories, amounts, dates, merchant and account names, plan titles, or a photo you choose) is sent to
            Anthropic, the company that makes Claude, to write the answer. No bank logins or account numbers. Under Anthropic&apos;s commercial terms it
            isn&apos;t used to train their models. Your forecast and limits never depend on it, and you can turn it off at any time.
          </li>
          <li><strong className="text-ink">Apple and your browser&apos;s notification service</strong> deliver notifications, if you turn them on.</li>
        </ul>
        <p>We may also disclose information if the law requires it, or to protect the service and the people using it.</p>
      </Section>

      <Section title="4. How we protect it">
        <ul className="list-disc space-y-2 pl-5">
          <li>Data is encrypted in transit. Every row in the database belongs to your account, and the database itself refuses to show or change it for anyone else.</li>
          <li>The key that reads a connected bank is encrypted and kept in a part of the database only the server can read.</li>
          <li>Financial pages are never stored by the app&apos;s offline support or by shared caches.</li>
          <li>In the iPhone app you can lock the app with Face ID. Face ID is handled by your iPhone; we never receive your face or fingerprint data.</li>
          <li>“Hide amounts” masks numbers on screen for when someone&apos;s looking over your shoulder.</li>
        </ul>
        <p>No system is perfectly secure. If we learn of a breach that affects your data, we&apos;ll tell you.</p>
      </Section>

      <Section title="5. Your choices">
        <ul className="list-disc space-y-2 pl-5">
          <li><strong className="text-ink">Export:</strong> download everything as a file from Settings → Privacy.</li>
          <li><strong className="text-ink">Disconnect:</strong> remove a bank from the Accounts page, which also removes the connection at Plaid.</li>
          <li><strong className="text-ink">Wipe or delete:</strong> wipe all your data, or delete your account, from Settings on the website or in the iPhone app. Deleting your account removes your data and your login, and disconnects any banks at Plaid.</li>
          <li><strong className="text-ink">Smart help and notifications:</strong> turn either off at any time in Settings.</li>
        </ul>
        {SUPPORT_EMAIL && <p>If you can&apos;t sign in, email <a className="text-brand underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> from your account&apos;s address and we&apos;ll delete it for you.</p>}
      </Section>

      <Section title="6. How long we keep it">
        <p>
          For as long as you have an account. When you wipe your data or delete your account, it&apos;s removed from the live database straight away;
          copies in routine backups and hosting logs expire on their normal schedule.
        </p>
      </Section>

      <Section title="7. Children">
        <p>{APP_NAME} is for adults. It isn&apos;t meant for anyone under 18, and we don&apos;t knowingly collect their information.</p>
      </Section>

      <Section title="8. The demo">
        <p>The public demo uses only made-up data generated in code. Nothing you tap there is saved.</p>
      </Section>

      <Section title="9. Changes">
        <p>If we change this policy in a way that matters, we&apos;ll tell you in the app or by email before it takes effect, and update the date above.</p>
      </Section>

      <Section title="10. Contact">
        <p>
          {OPERATOR}.{" "}
          {SUPPORT_EMAIL ? <>Questions about privacy or your data: <a className="text-brand underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</> : <>Questions about privacy or your data: reply to any email you&apos;ve received from {APP_NAME}.</>}
        </p>
      </Section>

      <p className="mt-6 text-muted">
        See also the <Link className="text-brand underline" href="/terms">Terms of Service</Link>.
      </p>
    </main>
  );
}

# SaveFirst

> A privacy-conscious, savings-first personal budget tracker that calculates your daily safe-to-spend, protects your savings target on payday, and keeps goals and investments apart from everyday money.

[![CI](https://github.com/ParthRana1023/Budget-Tracker/actions/workflows/ci.yml/badge.svg)](https://github.com/ParthRana1023/Budget-Tracker/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

SaveFirst gives you a **Safe to spend** amount for your current pay cycle and a daily allowance until payday. It works from the income you’ve recorded and money carried into the cycle, then accounts for savings, bills, carried-over card debt, trip commitments and logged spending.

The landing page and the wide-screen signup and sign-in pages show the same Safe to spend card as the Dashboard, using a fictional pay cycle. The example shows the daily allowance, weekly spending comparison and cycle breakdown.

---

## Features

### Budgeting

- **Save first**: on payday your savings (a % of salary or a fixed amount) and bills are set aside before anything else.
- **Safe to spend** gives you a daily allowance for the rest of your pay cycle. It shows how much credit card debt carried over and breaks out total debt separately from bills. The weekly bars compare each day with your usual spending for that day. **Log again** prefills the original payee, note, amount and category.
- **Pay cycles**: any payday (1st–28th or month end). Salary, payday and savings changes apply this cycle or next, with history and a 15-minute undo.
- **Income**: counted once it reaches your bank. Income arriving up to 5 days early can count toward the next cycle.
- **Cycle review**: near payday, place the leftover in the next cycle, savings or goals. A payday job applies it.
- **Money Split** lets you divide money equally, enter custom amounts or use a ratio. Expense category splits use the same controls.
- **What if**: try a raise, saving more, a category cut, a big purchase or extra loan payments, and see safe to spend, goal dates, the debt-free date and net worth in 12 months move before applying anything.

### Money

- **Account balance**: worked out from your entries, to the paisa. Enter the amount your bank shows and use **Fix old entries** to correct a difference.
- **Cash in hand** (optional): track withdrawals, cash income and spending separately from the bank balance. In **Count my cash**, correct old entries, log a new cash expense for a shortfall or record extra cash as income. You can date a missing entry in the current or previous pay cycle. Deleting the resulting Ledger entry reverses its effect on cash.
- **Credit cards** track statement and due dates and the unpaid balance. Card purchases count against safe to spend when logged, and paying the bill reduces bank balance and card debt. Unpaid card debt still outstanding at payday carries into the next cycle. Push reminders can arrive three days before and on the due date, with an optional extra monthly reminder while the statement is unpaid.
- **Payment methods**: tag how you paid, with defaults per bill, a Ledger filter and a Reports breakdown.
- **Multiple currencies**: 30 base currencies (ECB rates). Entries keep the rate from the day the cycle started; a new base starts next cycle.
- **Investments**: FDs, RDs, PPF, SIPs, stocks and 12 more types, kept apart from safe to spend. Interest and maturity reminders, value charts with projections, and close with a gain or loss.
- **Goals**: sub-goals, optional end dates, money from savings, and spending a reached goal without touching safe to spend.
- **Debts**: loans with their EMI, interest and payoff date. Log EMIs by hand or through the loan's bill (never twice), add prepayments, and save a payoff plan (avalanche or snowball) with an extra amount a month.
- **Net worth**: bank, cash, investments and money owed to you, less card dues, loans and what you owe. Why it changed, a 12-month chart, and months you fill in by hand.

### Sharing

- **Trips**: plan ahead, pay from a goal or a limit, and compare trips. Trip spending always counts in cycle totals. Turn on **Include trips** in Reports to include it in everyday averages, categories and limits too.
- **Shared expenses**: choose **I paid** or **Someone else paid** for an everyday or trip expense. Split equally, enter custom amounts, or use a ratio. Only your share counts toward spending.
- **Reimbursements**: record money paid or received. Each payment appears separately in Ledger, with a breakdown when it covers multiple shares. The original expense keeps its repayment summary.
- **People**: one balance per person across trips, splits and shared bills. Settle up, merge names and keep notes.
- **Recurring splits**: share a monthly bill. Others' shares land on People, and late ones get reminders.

### Tracking and insights

- **Ledger tools** include search, bulk editing and deletion with Undo, and same-day reordering. In **Log expense**, split one transaction across two to five categories using **Equally**, **Custom amounts** or **By ratio**.
- **Bank message drafts** turn incoming and outgoing bank SMS alerts into items to review on the Dashboard. The parser handles formats such as HSBC’s Paid and HDFC’s Sent and skips unsupported alerts and duplicates. Payee is filled when available and Note starts blank. For a credit, choose **Record income** or **Link reimbursement**.
- **Until payday**: see what you might have left after upcoming bills. After three finished cycles with enough spending history, the chart shows a likely range based on your own history.
- **Reports** keeps Overview, Spending habits, Categories and Plan ahead below the navbar as you scroll, along with Include trips and the range selector. Compare the current cycle with **1M**, **3M**, **6M**, **12M** or **All time**. Longer fixed ranges appear when every month in the range has entries. The selected history drives comparisons where they’re available.
- **Month over month** stacks Savings, Invested, Bills and Spent on a shared scale with an income reference line. Orange marks the unpaid card portion of Spent. The Debt row shows total outstanding debt at the period cutoff, including balances carried forward. Savings includes the amount set aside under your plan for a funded cycle and any leftover money you send to savings at rollover. Money transferred into investments is shown under Invested.
- **Spending habits** includes spending pace, a calendar that fills each tile in proportion to the highest-spend day shown, a weekday breakdown with its own color scale, and top payee comparisons. Charts replay when Include trips changes.
- **Plan ahead** shows planned bills and debt separately. It and cycle review use completed cycles with regular entries to suggest limits, adjust for cycle length and separate one-off purchases from regular spending. Apply a suggestion for the next pay cycle only or change the regular limit.
- **Forecasts**: Until Payday and Reports use recorded spending and show when history is too sparse for an estimate. Goal completion dates need a repeat saving pattern. Trip forecasts separate booked costs from daily spending, and investment projections follow the entered terms and payout dates.
- **Dashboard insights**: turn a detected monthly payment into a recurring bill, or use a seasonal spending heads-up to start a savings goal.
- **No-spend streaks**, **category alerts** when a category runs above your usual, and **recaps** for each cycle and year, shareable as an image with amounts hidden by default.
- **Nudges** (push): spending ahead of pace, a bill that went up, loan milestones, monthly net worth and a possible shortfall before payday. You can also opt in to monthly payment detection alerts.

### App

- **One app shell**: Dashboard, Reports, Trips, Investments, Debts and People switch in place, with Back and Forward working.
- **Phone-first PWA** opens from your Home Screen with a lightweight branded launch page, followed by the Dashboard. The app caches the launch and offline pages and public assets. Budget entries require a connection.
- **Motion**: pages, figures and charts animate in. Reduce motion keeps fades only.
- **Preferences**: Indian, international or European number formats, week start, and dark, light or system theme with a smooth fade between them. **Settings › Colors & palettes** has presets and account-synced light and dark overrides for chart colors, categories, payment methods and credit cards. Category tiles use their assigned color when selected, and selected payment methods get a subtle tint in the expense form.
- **Accessibility**: reduce motion, larger text, higher contrast, underlined links and a stronger focus ring.
- **Emails**: welcome, new sign-in, sign-in paused and policy updates. Reminders, weekly summary and recaps are optional, with one-click unsubscribe.
- **Site and support**: About, FAQ, Help, What's new, Contact and the policy pages. Feedback gets a reference number.
- **Maintenance mode**: `MAINTENANCE=1` serves a 503 page for every page and API.

### Security and privacy

- **Sign-in**: password, email code or link, and optional Google, through rate-limited server routes.
- **Lockout**: 5 wrong tries in 15 minutes pause tries; 10 in a day pause password sign-in for 24 hours and email an unlock link. Email codes and Google still work, and the answer is the same whether or not the account exists.
- **Sessions**: new sign-in emails, sign-in history without raw IPs, and signing out single devices or all others.
- **Hardened app**: row level security on every table, links between rows kept within one account, and headers that block framing and type sniffing.
- **Your data**: JSON account export, CSV spreadsheet export and import, and deletion of active account data. Privacy requests go through Contact. Adults can opt in to measurement on selected public pages while signed out.

---

## Tech Stack

| Layer               | Technologies                                                                                                                                                            |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Frontend**        | [Next.js](https://nextjs.org/) 16 (App Router), [React](https://react.dev/) 19, [Tailwind CSS](https://tailwindcss.com/) 4, [Motion](https://motion.dev/), Lucide Icons |
| **Backend & DB**    | [Supabase](https://supabase.com/) (PostgreSQL 15+), Row-Level Security (RLS), PL/pgSQL stored procedures                                                                |
| **Auth & Security** | Supabase Auth via `@supabase/ssr` (PKCE, cookie sessions)                                                                                                               |
| **Background Jobs** | Supabase Edge Functions (Deno), `pg_cron`, `pg_net`, Resend API, Web Push (VAPID)                                                                                       |
| **Exchange Rates**  | [Frankfurter](https://frankfurter.dev/) (ECB reference rates), cached in Postgres                                                                                       |
| **Hosting**         | Vercel                                                                                                                                                                  |
| **Tooling & Tests** | pnpm workspaces, TypeScript, Playwright (E2E), Node.js native test runner, Prettier                                                                                     |

---

## Architecture

```text
                    ┌──────────────────────────────────────────────┐
                    │               Client (Next.js)               │
                    │  App Router · SSR Pages · Client Components  │
                    └───────────────┬──────────────┬───────────────┘
                                    │              │
                   Direct Supabase  │              │ Internal API Routes
                   Client with RLS  │              │ (/api/auth, /api/rates, …)
                                    ▼              ▼
                    ┌──────────────────────────────────────────────┐
                    │               Supabase Backend               │
                    │  Auth · Postgres DB (RLS) · Storage (Avatars)│
                    └──────────────────────┬───────────────────────┘
                                           │
                                           │ Scheduled Cron
                                           ▼
                    ┌──────────────────────────────────────────────┐
                    │  Supabase Edge Functions · Resend · Web Push │
                    │   Hourly notification job (quiet hours aware)│
                    │   Hourly payday job (cycle rollover)         │
                    └──────────────────────────────────────────────┘
```

All financial figures are stored as `bigint` **minor units** of your base currency (paise for INR, cents for USD, whole yen for JPY), so there are no floating-point errors. A foreign amount is converted once, when saved, and totals add the stored base amounts, so rounding never drifts. Display formatting (e.g. lakh separator or thousand separator) is a presentation-layer preference only.

---

## Getting Started

### Prerequisites

- **Node.js**: v22+
- **pnpm**: 12.30.1, the version used by CI
- **Docker**: For running Supabase locally. The workspace install includes the Supabase CLI.

### Installation

1. Clone the repository:

   ```bash
   git clone https://github.com/ParthRana1023/Budget-Tracker.git
   cd Budget-Tracker
   ```

2. Install dependencies from the root `pnpm-lock.yaml`:

   ```bash
   pnpm install --frozen-lockfile
   ```

3. Start local Supabase. `client/.env.development` already points the dev server at it:

   ```bash
   pnpm exec supabase start --workdir server
   ```

4. Optional: to use a hosted Supabase project instead, or to add secrets, create `client/.env.local`
   from the template. It overrides the committed defaults and is never committed:

   ```bash
   cp client/.env.example client/.env.local
   ```

5. Start the app (`http://localhost:3000`):

   ```bash
   pnpm --filter budget-tracker-client run dev
   ```

### Set up bank messages on iPhone

1. In **Settings → Notifications → Bank messages**, turn on **Turn bank texts into drafts** and keep that screen open for the Shortcut URL and one-time token display.
2. Open the **iPhone Shortcut setup guide** from Settings or **Help → Bank messages** (`/help/bank-messages`). Choose your bank and check the suggested outgoing and incoming phrases against the alerts you receive. **Other bank or format** shows a prompt preview and enables copying once you enter a keyword or phrase from your own SMS.
3. With Apple Intelligence on iOS 27, copy the prompt into the Shortcuts editor. Replace the token placeholder in the generated action after creation. For manual setup, the guide walks through a **Message Contains** automation per phrase with the same request settings.
4. Use **Review** in the Dashboard’s Bank messages notice. An SMS only changes the budget when you save the reviewed entry. A linked reimbursement reduces the outstanding shared-expense balance without counting as income.

---

## Environment Variables

Each folder has a committed template (`.env.example`) and committed, secret-free defaults for
local development (`.env.development`) and production builds (`.env.production`). Your own values
and every secret go in the uncommitted files shown below, or in the host's environment settings,
which override everything.

| Folder                                       | Your values (not committed)      | Production                                          |
| -------------------------------------------- | -------------------------------- | --------------------------------------------------- |
| `client/` (Next.js)                          | `client/.env.local`              | Vercel › Project › Settings › Environment Variables |
| `server/supabase/functions/` (notifications) | `server/supabase/functions/.env` | `pnpm exec supabase secrets set --env-file …`       |

No env file is needed at the repo root.

### Client (`client/.env.example`)

| Variable                               | Required    | Description                                                                                 |
| -------------------------------------- | ----------- | ------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`             | Yes         | Supabase project URL                                                                        |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Yes         | Supabase anonymous / public API key                                                         |
| `SUPABASE_SECRET_KEY`                  | Server-only | Supabase secret key: sign-in history and lockout, Contact and feedback, exchange-rate cache |
| `RESEND_API_KEY` / `EMAIL_FROM`        | Server-only | Same as the job's; for the welcome, new sign-in and sign-in paused emails                   |
| `EMAIL_TOKEN_SECRET`                   | Server-only | Same as the job's; checks the email settings and unsubscribe links                          |
| `APP_URL`                              | Optional    | The app's address for links in emails and link previews (default: the request's address)    |
| `MAINTENANCE`                          | Optional    | Set to `1` (then redeploy) to serve the maintenance page with a 503 for every page and API  |
| `NEXT_PUBLIC_GOOGLE_AUTH`              | Optional    | Set to `1` to enable Google OAuth sign-in and account linking                               |
| `NEXT_PUBLIC_EMAIL_NOTIFICATIONS`      | Optional    | Set to `1` to display email notification controls in Settings                               |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY`         | Optional    | Public VAPID key for Web Push. Empty hides push in Settings                                 |
| `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT`  | Server-only | Same key pair's private half and `mailto:` contact; used by Send a test                     |

### Notification job (`server/supabase/functions/.env.example`)

| Variable                                 | Description                                                                                                     |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `RESEND_API_KEY`                         | Resend API key                                                                                                  |
| `EMAIL_FROM`                             | Sender address on a domain verified in Resend                                                                   |
| `EMAIL_TOKEN_SECRET`                     | Signs the email settings links; same value as the client's. Required for email                                  |
| `CRON_SECRET`                            | Shared secret; must match the one in the cron SQL                                                               |
| `APP_URL`                                | The web app's address, used for links in the emails                                                             |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Web Push key pair (`pnpm --filter budget-tracker-client exec web-push generate-vapid-keys`). Empty = email only |
| `VAPID_SUBJECT`                          | Contact for push services, as a `mailto:` link                                                                  |

---

## Database & Setup

The database schema, RLS policies, views, triggers, and RPC functions are managed in `server/supabase/`.

### Quick Setup (One Script)

To initialize or completely reset your database schema:

1. Open your Supabase Project SQL Editor.
2. Run the script located at [server/supabase/savefirst_full_setup.sql](server/supabase/savefirst_full_setup.sql).
3. The script is idempotent and transactional: it cleanly drops existing application tables and builds the complete schema from scratch. **It deletes all data.**

To update a project that already has data, run only the migrations it doesn't have yet, in order, from [server/supabase/migrations](server/supabase/migrations/).

### Forecasting rollout

1. Apply any pending migrations through [`20270109000000_cycle_limit_base_switch.sql`](server/supabase/migrations/20270109000000_cycle_limit_base_switch.sql). The forecast migrations add saved dismissals and one-cycle limits, include them in data export, and convert one-cycle limits when the base currency changes.
2. Deploy the `send-notifications` Edge Function and the client after the migrations. The notification job reads the new tables, and the client handles the forecast notification links and actions.
3. On an existing installed app, activate the new service worker when prompted. Check that Ledger stays visible and notification actions open the matching insight. If the rollout needs to be reversed, redeploy the last working client and function while retaining the additive schema and saved forecast data.

### Shared expense rollout

1. Apply pending migrations through [`20270110000000_expense_payers.sql`](server/supabase/migrations/20270110000000_expense_payers.sql) before deploying the updated client. It adds split details for expenses someone else paid and groups the Ledger allocations for each reimbursement.
2. Deploy the updated client and `send-notifications` Edge Function. Check that an expense someone else paid counts only your share, and that paying it back shows a separate Ledger entry without counting the spending twice.

### Bank message credits, card reminders and Home Screen launch

1. Apply pending migrations through [`20270115000000_card_monthly_reminder.sql`](server/supabase/migrations/20270115000000_card_monthly_reminder.sql). The [credit confirmation migration](server/supabase/migrations/20270114000000_confirm_bank_credits.sql) saves an income or linked repayment with its draft status in one transaction and retains the key needed to reject duplicate credits.
2. Deploy the client and the `send-notifications` Edge Function after the database update. The job reads the extra reminder day per card. Days beyond the end of a month use that month’s last day, and an extra reminder that overlaps the existing schedule sends once.
3. Open the installed app from the Home Screen and check the branded launch page, Dashboard handoff and offline fallback. On an iPhone, an existing Home Screen installation may need to be re-added to pick up the new manifest start URL.

### Cash reconciliation, debt carryover and color palettes

1. For an existing database, apply pending migrations through [`20270120000000_color_palette.sql`](server/supabase/migrations/20270120000000_color_palette.sql). This includes the split trigger fix, the cash balance fixes and support for recording cash differences on earlier dates.
2. Deploy the client, `cycle-rollover` and `send-notifications` from the same revision so the dashboard, payday job and alerts use the updated debt and forecast calculations.

### India privacy rollout

1. Apply the [`privacy baseline migration`](server/supabase/migrations/20270121000000_privacy_baseline.sql) to a local or staging database first. Back up the database and confirm retention and legal holds before applying it to a live database. It makes the avatar bucket private, backfills owner-scoped photo paths, and clears legacy raw bank-message text. Coordinate the migration and client release so old clients can reload before uploading a new photo or issuing a token. Keep the avatar bucket private on rollback.
2. Configure Supabase Auth’s Before User Created hook as `pg-functions://postgres/public/require_adult_signup` before opening signup. New adults declare they are 18 or older and accept the terms before using email or Google signup. Exercise all login methods locally, including passwordless login for existing users.
3. Verify that previous public avatar URLs stop serving images, including cached copies. Invalidate cached public responses with the storage provider where needed. Test that signed-in users see their own photos and cannot read another account’s files. Deploy the updated client and `send-notifications` from the same revision to keep the privacy notice and email in sync.
4. Review retention obligations and legal holds before installing the optional [bank draft cleanup schedule](server/supabase/cron/privacy-retention.sql). The schedule purges untouched drafts older than 30 days. Logged transactions and their duplicate detection keys remain in Ledger.
5. Complete the operator contact, vendor inventory, rights request procedures, incident-response setup and readiness checks before publication or enrolment changes. Keep operational details in the operator’s private runbook.

### Family rollout

Apply the Family migrations to a local or staging database before rolling out the app. [`20270122000000_family_and_supervision.sql`](server/supabase/migrations/20270122000000_family_and_supervision.sql) sets up membership, supervision and allowances. [`20270128000000_family_completion.sql`](server/supabase/migrations/20270128000000_family_completion.sql) adds the invitation preview and keeps the current allowance’s paid status independent of the report month. Recipients sign in with their confirmed invited email to review the family name before responding. The organizer can copy the invitation link if sending email is unavailable. Joining a family shares membership details and preserves the privacy of each adult’s ledger.

To exercise the supervised-account flow, set the server-only variable `SAVEFIRST_TEST_SUPERVISION=1` with a loopback Supabase URL and its local secret key. Use synthetic accounts and read Supabase’s local invite emails in Mailpit. Restart the local stack after changing the invite template or redirect allow-list. The test switch is ignored for remote Supabase URLs. Keep production teen enrollment closed until a guardian verifier, its evidence-retention policy, and enrollment recovery have been reviewed and tested.

Apply [`20270129000000_family_invitation_notices.sql`](server/supabase/migrations/20270129000000_family_invitation_notices.sql) before using the shared invitation form. Adults see a pending invitation notice in SaveFirst under their confirmed email and receive an email when delivery is configured. Test teens receive a Supabase invite email. Accepting either invitation from its notice opens Family.

The simulated workflow supports up to two consenting guardians. They see category totals and allowance history. Recording a payment posts teen income and a matching expense in the paying guardian’s INR ledger. Teens review optional bank drafts privately after guardian approval. Operational tests and the retention schedule remain local or staging work until approved for deployment.

### Google signup

Apply [`20270126000000_google_signup.sql`](server/supabase/migrations/20270126000000_google_signup.sql) after the Family migration. With the Supabase Google provider enabled, set `NEXT_PUBLIC_GOOGLE_AUTH=1` and configure the server-only `GOOGLE_SIGNUP_CLIENT_ID` and `GOOGLE_SIGNUP_CLIENT_SECRET` for the same Google OAuth web client used by Supabase. Add `https://your-app.example/auth/google-signup` to that client's authorized redirect URIs. For local testing, also add `http://localhost:3000/auth/google-signup` if that is your local app origin. Keep the existing Supabase OAuth redirect URI for Google sign-in and linking. `APP_URL`, when set, must match the public app origin exactly.

### Vercel BotID

Basic BotID checks are enabled on Vercel production builds via `NEXT_PUBLIC_VERCEL_ENV`. Keep Vercel’s automatic system environment variables enabled. Verify email signup, Google signup initiation, password and email-code sign-in, and feedback from a real browser after deployment. Local and preview builds skip the checks. Google redirects, bank SMS shortcuts, and direct Supabase endpoints have their own safeguards. BotID does not require a database migration.

### Setup Checklist

| What                                       | Where                               | Why                                                                                                                                                                                                           |
| ------------------------------------------ | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Vercel project**                         | Vercel › Settings › Build           | Framework Preset `Next.js`, Root Directory `client`, Output Directory empty. One project serves the app and its API routes.                                                                                   |
| **Run `savefirst_full_setup.sql`**         | Supabase SQL editor                 | Creates full schema, tables, views, RLS policies, and RPC functions.                                                                                                                                          |
| **`NEXT_PUBLIC_SUPABASE_URL`**             | Vercel / Client env                 | Connects application to the Supabase backend.                                                                                                                                                                 |
| **`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`** | Vercel / Client env                 | Public client access token.                                                                                                                                                                                   |
| **`SUPABASE_SECRET_KEY`**                  | Vercel (Server-only env)            | Records sign-in history, runs the sign-in lockout, saves Contact and feedback messages, and caches exchange rates. Without it, feedback is unavailable and rates are fetched on every request.                |
| **VAPID keys (optional)**                  | Vercel + Edge Function secrets      | `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` in Vercel; `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` as function secrets.                                                 |
| **Raise sign-in rate limits**              | Supabase › Auth › Rate Limits       | Password and code sign-ins go through the app's server, so every user shares its IP's limit.                                                                                                                  |
| **`NEXT_PUBLIC_GOOGLE_AUTH=1`**            | Vercel / Client env                 | Enables Google Sign-In and identity linking UI.                                                                                                                                                               |
| **Redirect URLs**                          | Supabase › Auth › URL Configuration | Add `<APP_URL>/**` and `http://localhost:3000/**`. The wildcard is needed because the callback carries `?next=`.                                                                                              |
| **Deploy `send-notifications`**            | Supabase Edge Functions             | Deploy the hourly email and push job with `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_TOKEN_SECRET`, `CRON_SECRET`, `APP_URL` (and the VAPID keys for push).                                                       |
| **Schedule Notifications Cron**            | Supabase SQL editor                 | Run [server/supabase/cron/send-notifications.sql](server/supabase/cron/send-notifications.sql) with your project URL and keys.                                                                                |
| **Deploy `cycle-rollover`**                | Supabase Edge Functions             | `pnpm exec supabase functions deploy --workdir server` deploys both jobs; `config.toml` turns off the JWT check for them (each checks `CRON_SECRET` itself).                                                  |
| **Schedule Payday Cron**                   | Supabase SQL editor                 | Run [server/supabase/cron/cycle-rollover.sql](server/supabase/cron/cycle-rollover.sql) after the notifications cron (it reuses that secret).                                                                  |
| **`NEXT_PUBLIC_EMAIL_NOTIFICATIONS=1`**    | Vercel / Client env                 | Reveals email notification toggles in Settings once the worker is active.                                                                                                                                     |
| **Email from the app**                     | Vercel (Server-only env)            | `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_TOKEN_SECRET` (the same value as the job's) and `APP_URL`, for the welcome, new sign-in, sign-in paused and email settings pages.                                      |
| **Resend domain**                          | Resend › Domains                    | Verify the sender's domain (SPF and DKIM records) so emails aren't marked as spam.                                                                                                                            |
| **Auth email templates**                   | Supabase › Auth › Email Templates   | Paste `server/supabase/templates/confirmation.html`, `magic_link.html` and `recovery.html` with the subjects in `config.toml`. Rebuild them with `pnpm --filter budget-tracker-client run build:auth-emails`. |
| **OTP expiry 1 hour**                      | Supabase › Auth › Providers › Email | Email OTP expiry `3600`, matching the emails' "works for 1 hour".                                                                                                                                             |

---

## Testing

```bash
# Unit tests across all timezones (UTC, Asia/Kolkata, America/Los_Angeles, Pacific/Auckland).
# Covers client/src and the notification and payday jobs' logic in server/supabase/functions.
pnpm --filter budget-tracker-client run test:unit

# Check code formatting with Prettier
pnpm run format:check

# Run TypeScript type check
pnpm --filter budget-tracker-client run lint

# Database tests (pgTAP, needs the local Supabase)
pnpm run test:db

# End-to-end tests (Playwright). They refuse to run against a hosted Supabase:
# point NEXT_PUBLIC_SUPABASE_URL / _PUBLISHABLE_KEY / SUPABASE_SECRET_KEY at the local
# stack's API_URL / PUBLISHABLE_KEY / SECRET_KEY (`pnpm exec supabase status --workdir server -o env`).
# Test accounts are created through its admin API, so the secret key is required.
pnpm --filter budget-tracker-client run test:e2e
```

---

## Project Structure

```text
Budget-Tracker/
├── client/                     # Next.js frontend application
│   ├── public/                 # Static assets, PWA manifest, service worker
│   ├── src/
│   │   ├── app/                # App Router (pages, error boundaries, API routes)
│   │   │   ├── (auth)/         # Login, signup, password reset routes
│   │   │   ├── (site)/         # About, FAQ, Help, What's new, Contact, legal pages, Email settings
│   │   │   ├── api/            # Server endpoints (/api/auth, /api/account, /api/rates, /api/push, /api/log, /api/health, /api/ingest/sms, /api/feedback, /api/email)
│   │   │   ├── auth/           # OAuth and token exchange callbacks, sign-out, unlock (POST)
│   │   │   ├── dashboard/      # Safe to spend, tile groups, Until Payday, Ledger, Budgets
│   │   │   ├── debts/          # Debts page (loans, Log EMI, payoff planner)
│   │   │   ├── investments/    # Investments page
│   │   │   ├── net-worth/      # Net worth page (change, split, 12-month chart, fill a month)
│   │   │   ├── onboarding/     # 6-step interactive setup flow
│   │   │   ├── people/         # People page (balances, settle up, recurring splits)
│   │   │   ├── recap/          # Recaps list and each cycle or year's story
│   │   │   ├── reports/        # Reports (same app shell as the Dashboard)
│   │   │   ├── settings/       # Settings and Account management views
│   │   │   └── trips/          # Trips page
│   │   ├── components/         # React UI components & dialog popups
│   │   ├── lib/                # Pure business logic (cycle, periods, money, trips, people, investments, debts, net worth, what if, reports, log)
│   │   └── utils/              # Supabase clients (client, server, middleware, admin) and email sending
│   ├── assets/og/              # TTF copies of the app's fonts for link-preview images
│   ├── scripts/                # Unit test runner, shared-code sync, auth email template builder
│   └── tests/                  # Playwright E2E test suites
├── server/                     # Database and background jobs (no Node server; the API lives in client/)
│   └── supabase/
│       ├── cron/               # pg_cron schedules for the notification and payday jobs
│       ├── functions/          # Deno Edge Functions (send-notifications, cycle-rollover, with their unit tests; _shared/budget mirrors client/src/lib maths)
│       ├── migrations/         # Versioned SQL migration files
│       ├── templates/          # Supabase auth email templates (built from client/src/lib/emails.mjs)
│       ├── tests/database/     # pgTAP database tests
│       └── savefirst_full_setup.sql # Consolidated idempotent database setup
├── plans/                      # Architecture plans and implementation specs
├── package.json                # Root scripts and development tools
├── pnpm-lock.yaml              # Locked dependencies for the workspace and CI
└── pnpm-workspace.yaml         # pnpm workspace members
```

---

## Security & License

- **Security**: Please review our [Security Policy](SECURITY.md) for vulnerability reporting guidelines.
- **License**: This project is licensed under the [MIT License](LICENSE).

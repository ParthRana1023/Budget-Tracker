# SaveFirst

> A privacy-conscious, savings-first personal budget tracker that calculates your daily safe-to-spend, protects your savings target on payday, and keeps goals and investments apart from everyday money.

[![CI](https://github.com/ParthRana1023/Budget-Tracker/actions/workflows/ci.yml/badge.svg)](https://github.com/ParthRana1023/Budget-Tracker/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

SaveFirst flips traditional budgeting on its head. Instead of tracking expenses backward at the end of the month, SaveFirst sets aside your savings target and fixed commitments the moment your salary lands, providing a real-time **Safe to Spend** per day for the rest of your cycle.

---

## Features

- **Save-First Allocation**: Sets aside your savings first on payday, as a percentage of salary or a fixed amount, before budgeting flexible spending.
- **Dynamic Safe to Spend**: Real-time daily spending allowance calculated across your actual pay cycle with instant visual feedback. Under it, **This week vs your usual week** compares each day's flexible spending (your share only) with that weekday's average over the last 8 weeks; hover, tap or use the arrow keys to see a day's usual, its spend, the difference and its top expenses. **Log again** chips offer your most repeated recent expenses, pre-filled in Log expense with one tap.
- **One App Shell**: Dashboard, Reports, Trips, Investments and People are five pills in the header (a sliding highlight marks the active one) and switch in place without a reload, with Back, Forward and refresh restoring the view. Reports has its own address, `/reports`. On phones, Trips, Investments and People sit under More.
- **Motion**: Pages rise in on first visit and more softly after; Settings, Account and the sign-in pages slide forward and back. Large figures count up and charts draw in the first time you see them, line charts left to right up to today and then the projection. Dialogs, menus and new rows animate in and out, a reached goal or a settle-up bursts confetti, and logging an expense bounces the Safe to spend figure. Reduce motion keeps only fades.
- **Dashboard**: Tiles in three titled groups: Money you have (account balance, cash in hand), Money elsewhere (investments, people) and Coming up (card bills, the current trip). The People tile shows who owes what and the oldest late shared bill; the Investments tile asks for an update when fund and stock values are over a month old; the card list opens over the tile without moving the page.
- **Pay Cycle Intelligence**:
  - Flexible paydays (1st–28th, or 31st for the last day of the month).
  - Effective-dated plan changes: schedule salary, payday, or savings (% or amount) adjustments for _This cycle_ or _Next cycle_.
  - Full audit history of plan changes with instant 15-minute undo capability.
- **Income**: Salary or other income, counted once it reaches your bank. Bonuses are other income; what's left at payday is split by your leftover rule.
- **Account Balance**: Your balance worked out from what you've logged (net since you started logging, or from an optional starting balance), shown to the paisa. Check it against your bank, and fix old entries to close a gap, with one Undo.
- **Cash in Hand**: Optional. Withdrawals move money from the bank to cash, cash spending and cash income come out of and go into it, and Count my cash fixes a short count. Cash stays off the bank balance, with a reminder when it runs low.
- **Investments**: FDs, RDs, PPF, SIPs, stocks and 12 more types, kept apart from safe to spend. Expected interest for fixed-rate types, reminders when interest is due or an investment matures, interest split across savings, goals and spending, closing with a gain or loss, and delete. A value or growth chart over the last year or all time, with a projection one or five years ahead (fixed-rate investments grow at their rate; funds and stocks stay at the value you last entered), a split by type that filters the list, interest by month and a maturities timeline. Update what a fund or stock is worth any time. Only savings that aren't in goals can be invested.
- **Early Income Handling**: Income arriving 1–5 days before payday can optionally count toward the next cycle without skewing current safe-to-spend.
- **Multiple Currencies**:
  - Pick a base currency from 30 (the ones the ECB publishes rates for). Before your first entry it changes at once; after that a new base starts with your next cycle (Keep cancels it), so a cycle never mixes two.
  - At the switch, salary, the save-first amount, balances, investments and money already saved are converted once; bills, limits and goals set in the old base keep their amount and follow each cycle's rate. Older cycles in Reports and goal totals are shown in today's base at the current cycle's rate.
  - Log expenses, bills, category limits and goal targets in any of them. Each keeps what you typed and the rate on the day your cycle started.
  - Bills, limits and goal targets re-price at each new cycle's rate; logged entries keep theirs.
  - If the rates service is down, the last cached rate is used and you can type your own.
- **Payment Methods**: Tag expenses with how they were paid (card, UPI, cash and more), with defaults per recurring bill, a Ledger filter and a Reports breakdown.
- **Credit Cards**: Several cards, each with its statement and due day. The Dashboard shows what you owe on each and when it's due, with reminders before the due date. Card spend counts toward safe to spend when you spend it, so paying the bill never counts twice.
- **Cycle Review & Rollover**: Near payday, review the cycle and choose how its leftover is placed: carried into the next cycle, saved, or moved to goals, always the whole amount. A payday job applies your choice, along with any new category limits.
- **Money Split**: One control to place an amount across savings, this cycle's safe to spend and goals, by amount, percentage or ratio. Used for the cycle-end leftover, investment interest and closing, and what's left after a trip.
- **Trips**: Plan trips ahead; each one goes active on its start day, and open trips can't overlap. Pay for a trip from a goal (drawn as you spend) or with a limit from safe to spend, set aside up front in the cycle it starts. Bookings made before the trip can join it. An expense can be split with friends, or paid by someone else (only your share counts either way). Reimbursements are recorded both ways: one amount can cover several people, and what you owe a friend can be netted against what they owe you. Each trip has an analysis (spending over time, per day, by category, booked ahead) and All trips compares them. End trip places the leftover with Money Split and keeps Past trips; an upcoming trip can be cancelled, with Undo. Trip spending stays out of everyday averages, categories and forecasts in Reports unless you switch Include trips on.
- **Money Others Owe You**: Mark part of an everyday expense as owed by others, split equally, by amount or by ratio. Only your share counts toward safe to spend and category limits; the bank (or cash) drops by the whole amount and each repayment raises it back. The Ledger lists who still owes you under each expense, with Record and Undo, and Record reimbursement spreads one payment across everyone who owes you. When someone pays more than they owe, the extra covers others who owe you (amounts you can change), becomes money you owe them back (with a Pay back button), or is yours to keep. Paying someone more than you owe works the same way: they owe you the extra back. Deleting an expense an extra was recorded from asks what the extra becomes.
- **People**: One balance per person across trips, everyday splits and shared bills, worked out from your entries. Settle up against the items you pick (UPI, cash or other), with Undo. Add people, merge two names for the same person (with Undo) or keep them apart, and keep notes. You're the fixed You row in every split and trip, so your own names (me, you, myself, your profile's name) are refused wherever you add a name and never show on People.
- **Recurring Splits**: Split a monthly bill with others, whether you pay it or someone else does. Each time it's recorded their share is added on People, and only your share counts against safe to spend. Change the split from a month, pause a month or end it. A share still unpaid 7 days after it's added shows as late, with a reminder then and once a month until it's paid.
- **Goals**: Sub-goals (folded until you open them), goals with or without an end date, finished goals behind a toggle, and Undo for splitting or deleting a goal. Add money from this cycle's savings or savings you already have, and spend a reached goal's money without touching safe to spend.
- **Ledger Tools**: Search, select several entries to change their category or payment method or delete them (with one Undo), split one expense across up to 5 categories, and reorder entries within a day by drag or arrow keys.
- **Phone-first & Installable**: Bottom navigation, bottom-sheet popups and phone pages under 720px. Installs as a PWA with offline handling (no amounts shown while offline) and an update prompt, plus optional Web Push bill reminders, late shared-bill reminders, category alerts, recaps and a weekly summary with what's safe to spend.
- **Bank Message Drafts**: An iOS Shortcut forwards bank texts (debits, card spends, UPI) to the app with a token you make in Settings › Notifications › Bank messages. Each text becomes a draft, never an entry: the Dashboard shows a notice, and the review sheet lets you pick a category, then Log, Dismiss or mark it Already logged (with Undo). Duplicates are dropped, and card texts match your cards by their last 4 digits. The token is shown once and can be replaced or turned off at any time.
- **No-spend Streaks**: Days with no flexible spending (bills don't break a streak). Safe to spend shows your current streak and your best this cycle, and the Reports calendar marks each no-spend day.
- **Category Alerts**: A push when a flexible category is running a set percentage above your usual (the average of the last 3 cycles by the same day) and at least a set amount over, once per category per cycle.
- **Recaps**: A short story for each pay cycle and each year at `/recap`: what you saved and spent, against the period before, your best week, the biggest category change, no-spend days, your biggest day, top payee, closest goal and trips. The cycle and year still running show "so far". A push and an email tell you when a new one lands (the Recaps switch turns both off). Share this recap makes a Story or Square image to post anywhere: amounts stay hidden unless you turn them on, and the image never links to your account.
- **Spending Habits & Analytics**:
  - Month-over-month comparisons, savings rate tracking, and spending pace curves.
  - Interactive calendar heatmaps and weekday spending distributions.
  - Top payees breakdown and next-cycle predictive budget recommendations.
- **Account & Security**:
  - Password and magic link authentication with rate-limited server endpoints.
  - Sign-in lockout: 5 wrong passwords or codes in 15 minutes pause tries for that email; 10 in a day pause sign-in for 24 hours and email a one-hour unlock link that also sets a new password. Wrong current passwords in Settings › Password count the same way, and setting a new password any way lifts a pause.
  - A new sign-in alert by email when an account is used from a browser it hasn't signed in from before.
  - Optional Google OAuth identity linking/unlinking.
  - Active device session management (sign out individual devices or all other sessions).
  - Geographic sign-in history (passwords, codes and emailed sign-in links) without storing raw IP addresses.
- **Data Ownership**:
  - Full account export in structured JSON format (`savefirst-my-data.json`).
  - Two-way CSV export and import with preview, deduplication, and row-level validation. Each exported entry carries the currency it was recorded in.
  - Complete permanent account deletion with automated avatar storage cleanup. An optional reason is kept on its own, with no user id or email, and a goodbye page confirms it.
- **Custom Preferences**:
  - Number formatting: Indian (`1,00,000`), International (`100,000`), and European (`100.000`). Amounts show in whole units (the account balance and bank check show decimals); exports and exchange rates keep the exact figure.
  - Weekday start preference (Monday or Sunday).
  - Dark, light, and system theme support.
  - Accessibility: reduce motion (fades only; or follow the device), larger text, higher contrast, underlined links and a stronger focus ring.
- **Emails**: A welcome email after onboarding, new sign-in alerts, sign-in paused, and one email when the Privacy policy changes. Bill reminders, the weekly summary and recaps are optional. Each optional email has an unsubscribe link (one-click in mail apps) and a link to Email settings, which change these three without signing in. Every email uses one light design, and subjects never show amounts. The sign-in, confirm and reset emails use the same design (Supabase templates).
- **Site & Support**: About, FAQ, a searchable Help page, a dated What's new, Contact, and the Privacy, Terms, Cookies and Security pages, with a shared header, side navigation and footer. Contact and the in-app Send feedback sheet save messages with a reference number (rate-limited). Each page has its own link-preview image. Sign-up records which policy version was accepted; when the policy changes, the Dashboard shows the update once, then What's new.
- **Maintenance Mode**: `MAINTENANCE=1` serves a maintenance page (503) for every page and API, and the page retries when the connection comes back.
- **Cookies & Privacy**: A first-visit banner and Settings › Cookies & privacy. Essential storage is always on; preferences, the offline copy and analytics (Vercel Analytics, off by default) are your choice per device. `/cookies` lists every key the app stores.

---

## Tech Stack

| Layer               | Technologies                                                                                                                                                            |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Frontend**        | [Next.js](https://nextjs.org/) 16 (App Router), [React](https://react.dev/) 19, [Tailwind CSS](https://tailwindcss.com/) 4, [Motion](https://motion.dev/), Lucide Icons |
| **Backend & DB**    | [Supabase](https://supabase.com/) (PostgreSQL 15+), Row-Level Security (RLS), PL/pgSQL stored procedures                                                                |
| **Auth & Security** | Supabase Auth via `@supabase/ssr` (PKCE, cookie sessions)                                                                                                               |
| **Background Jobs** | Supabase Edge Functions (Deno), `pg_cron`, `pg_net`, Resend API, Web Push (VAPID)                                                                                       |
| **Exchange Rates**  | [Frankfurter](https://frankfurter.dev/) (ECB reference rates), cached in Postgres                                                                                       |
| **Hosting**         | Vercel, with Vercel Analytics and Speed Insights (only after the user allows analytics)                                                                                 |
| **Tooling & Tests** | TypeScript, Playwright (E2E), Node.js native test runner, Prettier                                                                                                      |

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
- **npm**: v10+
- **Supabase CLI**: For local database development

### Installation

1. Clone the repository:

   ```bash
   git clone https://github.com/ParthRana1023/Budget-Tracker.git
   cd Budget-Tracker
   ```

2. Install dependencies for all workspaces:

   ```bash
   npm install
   ```

3. Start a local Supabase (needs Docker). `client/.env.development` already points `npm run dev` at it:

   ```bash
   npx supabase start --workdir server
   ```

4. Optional: to use a hosted Supabase project instead, or to add secrets, create `client/.env.local`
   from the template. It overrides the committed defaults and is never committed:

   ```bash
   cp client/.env.example client/.env.local
   ```

5. Start the app (`http://localhost:3000`):

   ```bash
   npm --workspace=client run dev
   ```

---

## Environment Variables

Each folder has a committed template (`.env.example`) and committed, secret-free defaults for
local development (`.env.development`) and production builds (`.env.production`). Your own values
and every secret go in the uncommitted files shown below, or in the host's environment settings,
which override everything.

| Folder                                       | Your values (not committed)      | Production                                          |
| -------------------------------------------- | -------------------------------- | --------------------------------------------------- |
| `client/` (Next.js)                          | `client/.env.local`              | Vercel › Project › Settings › Environment Variables |
| `server/supabase/functions/` (notifications) | `server/supabase/functions/.env` | `npx supabase secrets set --env-file …`             |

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

| Variable                                 | Description                                                                    |
| ---------------------------------------- | ------------------------------------------------------------------------------ |
| `RESEND_API_KEY`                         | Resend API key                                                                 |
| `EMAIL_FROM`                             | Sender address on a domain verified in Resend                                  |
| `EMAIL_TOKEN_SECRET`                     | Signs the email settings links; same value as the client's. Required for email |
| `CRON_SECRET`                            | Shared secret; must match the one in the cron SQL                              |
| `APP_URL`                                | The web app's address, used for links in the emails                            |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Web Push key pair (`npx web-push generate-vapid-keys`). Empty = email only     |
| `VAPID_SUBJECT`                          | Contact for push services, as a `mailto:` link                                 |

---

## Database & Setup

The database schema, RLS policies, views, triggers, and RPC functions are managed in `server/supabase/`.

### Quick Setup (One Script)

To initialize or completely reset your database schema:

1. Open your Supabase Project SQL Editor.
2. Run the script located at [server/supabase/savefirst_full_setup.sql](server/supabase/savefirst_full_setup.sql).
3. The script is idempotent and transactional: it cleanly drops existing application tables and builds the complete schema from scratch. **It deletes all data.**

To update a project that already has data, run only the migrations it doesn't have yet, in order, from [server/supabase/migrations](server/supabase/migrations/) (each file is re-runnable).

### Setup Checklist

| What                                       | Where                               | Why                                                                                                                                                                                            |
| ------------------------------------------ | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Vercel project**                         | Vercel › Settings › Build           | Framework Preset `Next.js`, Root Directory `client`, Output Directory empty. One project serves the app and its API routes.                                                                    |
| **Run `savefirst_full_setup.sql`**         | Supabase SQL editor                 | Creates full schema, tables, views, RLS policies, and RPC functions.                                                                                                                           |
| **`NEXT_PUBLIC_SUPABASE_URL`**             | Vercel / Client env                 | Connects application to the Supabase backend.                                                                                                                                                  |
| **`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`** | Vercel / Client env                 | Public client access token.                                                                                                                                                                    |
| **`SUPABASE_SECRET_KEY`**                  | Vercel (Server-only env)            | Records sign-in history, runs the sign-in lockout, saves Contact and feedback messages, and caches exchange rates. Without it, feedback is unavailable and rates are fetched on every request. |
| **VAPID keys (optional)**                  | Vercel + Edge Function secrets      | `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` in Vercel; `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` as function secrets.                                  |
| **Raise sign-in rate limits**              | Supabase › Auth › Rate Limits       | Password and code sign-ins go through the app's server, so every user shares its IP's limit.                                                                                                   |
| **`NEXT_PUBLIC_GOOGLE_AUTH=1`**            | Vercel / Client env                 | Enables Google Sign-In and identity linking UI.                                                                                                                                                |
| **Redirect URLs**                          | Supabase › Auth › URL Configuration | Add `<APP_URL>/**` and `http://localhost:3000/**`. The wildcard is needed because the callback carries `?next=`.                                                                               |
| **Deploy `send-notifications`**            | Supabase Edge Functions             | Deploy the hourly email and push job with `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_TOKEN_SECRET`, `CRON_SECRET`, `APP_URL` (and the VAPID keys for push).                                        |
| **Schedule Notifications Cron**            | Supabase SQL editor                 | Run [server/supabase/cron/send-notifications.sql](server/supabase/cron/send-notifications.sql) with your project URL and keys.                                                                 |
| **Deploy `cycle-rollover`**                | Supabase Edge Functions             | `npx supabase functions deploy --workdir server` deploys both jobs; `config.toml` turns off the JWT check for them (each checks `CRON_SECRET` itself).                                         |
| **Schedule Payday Cron**                   | Supabase SQL editor                 | Run [server/supabase/cron/cycle-rollover.sql](server/supabase/cron/cycle-rollover.sql) after the notifications cron (it reuses that secret).                                                   |
| **`NEXT_PUBLIC_EMAIL_NOTIFICATIONS=1`**    | Vercel / Client env                 | Reveals email notification toggles in Settings once the worker is active.                                                                                                                      |
| **Email from the app**                     | Vercel (Server-only env)            | `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_TOKEN_SECRET` (the same value as the job's) and `APP_URL`, for the welcome, new sign-in, sign-in paused and email settings pages.                       |
| **Resend domain**                          | Resend › Domains                    | Verify the sender's domain (SPF and DKIM records) so emails aren't marked as spam.                                                                                                             |
| **Auth email templates**                   | Supabase › Auth › Email Templates   | Paste `server/supabase/templates/confirmation.html`, `magic_link.html` and `recovery.html` with the subjects in `config.toml`. Rebuild them with `npm run build:auth-emails -w client`.        |
| **OTP expiry 1 hour**                      | Supabase › Auth › Providers › Email | Email OTP expiry `3600`, matching the emails' "works for 1 hour".                                                                                                                              |

---

## Testing

```bash
# Unit tests across all timezones (UTC, Asia/Kolkata, America/Los_Angeles, Pacific/Auckland).
# Covers client/src and the notification and payday jobs' logic in server/supabase/functions.
npm run test:unit

# Check code formatting with Prettier
npm run format:check

# Run TypeScript type check
npm --workspace=client run lint

# Database tests (pgTAP, needs the local Supabase)
npm run test:db

# End-to-end tests (Playwright). They refuse to run against a hosted Supabase:
# point NEXT_PUBLIC_SUPABASE_URL / _PUBLISHABLE_KEY / SUPABASE_SECRET_KEY at the local
# stack's API_URL / PUBLISHABLE_KEY / SECRET_KEY (`npx supabase status --workdir server -o env`).
# Test accounts are created through its admin API, so the secret key is required.
npm run test:e2e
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
│   │   │   ├── auth/           # OAuth and token exchange callbacks
│   │   │   ├── dashboard/      # Safe to spend, tile groups, Until Payday, Ledger, Budgets
│   │   │   ├── investments/    # Investments page
│   │   │   ├── onboarding/     # 6-step interactive setup flow
│   │   │   ├── people/         # People page (balances, settle up, recurring splits)
│   │   │   ├── recap/          # Recaps list and each cycle or year's story
│   │   │   ├── reports/        # Reports (same app shell as the Dashboard)
│   │   │   ├── settings/       # Settings and Account management views
│   │   │   └── trips/          # Trips page
│   │   ├── components/         # React UI components & dialog popups
│   │   ├── lib/                # Pure business logic (cycle, periods, money, trips, people, investments, reports, log)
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
└── package.json                # Root workspace configuration
```

---

## Security & License

- **Security**: Please review our [Security Policy](SECURITY.md) for vulnerability reporting guidelines.
- **License**: This project is licensed under the [MIT License](LICENSE).

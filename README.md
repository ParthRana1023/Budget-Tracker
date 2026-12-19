# SaveFirst

> A privacy-conscious, savings-first personal budget tracker that calculates your daily safe-to-spend, protects your savings target on payday, and keeps goals and investments apart from everyday money.

[![CI](https://github.com/ParthRana1023/Budget-Tracker/actions/workflows/ci.yml/badge.svg)](https://github.com/ParthRana1023/Budget-Tracker/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

SaveFirst flips traditional budgeting on its head. Instead of tracking expenses backward at the end of the month, SaveFirst sets aside your savings target and fixed commitments the moment your salary lands, providing a real-time **Safe to Spend** per day for the rest of your cycle.

---

## Features

### Budgeting

- **Save first**: on payday your savings (a % of salary or a fixed amount) and bills are set aside before anything else.
- **Safe to spend**: a live daily allowance for the rest of your pay cycle, with this week compared to your usual week and **Log again** chips for frequent expenses.
- **Pay cycles**: any payday (1st–28th or month end). Salary, payday and savings changes apply this cycle or next, with history and a 15-minute undo.
- **Income**: counted once it reaches your bank. Income arriving up to 5 days early can count toward the next cycle.
- **Cycle review**: near payday, place the leftover in the next cycle, savings or goals. A payday job applies it.
- **Money Split**: one control to split an amount across savings, safe to spend and goals, by amount, % or ratio.
- **What if**: try a raise, saving more, a category cut, a big purchase or extra loan payments, and see safe to spend, goal dates, the debt-free date and net worth in 12 months move before applying anything.

### Money

- **Account balance**: worked out from your entries, to the paisa. Check it against your bank and fix old entries in one go.
- **Cash in hand** (optional): withdrawals, cash spending and a quick recount, kept off the bank balance.
- **Credit cards**: statement and due days, what you owe and reminders. Card spend counts when you spend, never twice.
- **Payment methods**: tag how you paid, with defaults per bill, a Ledger filter and a Reports breakdown.
- **Multiple currencies**: 30 base currencies (ECB rates). Entries keep the rate from the day the cycle started; a new base starts next cycle.
- **Investments**: FDs, RDs, PPF, SIPs, stocks and 12 more types, kept apart from safe to spend. Interest and maturity reminders, value charts with projections, and close with a gain or loss.
- **Goals**: sub-goals, optional end dates, money from savings, and spending a reached goal without touching safe to spend.
- **Debts**: loans with their EMI, interest and payoff date. Log EMIs by hand or through the loan's bill (never twice), add prepayments, and save a payoff plan (avalanche or snowball) with an extra amount a month.
- **Net worth**: bank, cash, investments and money owed to you, less card dues, loans and what you owe. Why it changed, a 12-month chart, and months you fill in by hand.

### Sharing

- **Trips**: plan ahead, pay from a goal or a limit, and compare trips. Trip spending stays out of everyday reports unless you include it.
- **Shared expenses**: choose **I paid** or **Someone else paid** for an everyday or trip expense. Split equally, enter custom amounts, or use a ratio. Only your share counts toward spending.
- **Reimbursements**: record money paid or received. Each payment appears separately in Ledger, with a breakdown when it covers multiple shares. The original expense keeps its repayment summary.
- **People**: one balance per person across trips, splits and shared bills. Settle up, merge names and keep notes.
- **Recurring splits**: share a monthly bill. Others' shares land on People, and late ones get reminders.

### Tracking and insights

- **Ledger tools**: search, bulk edit or delete with one Undo, split an expense across up to 5 categories, and reorder a day's entries.
- **Bank message drafts**: an iOS Shortcut sends bank texts in as drafts (never entries) to review and log. Duplicates are dropped.
- **Until payday**: see what you might have left after upcoming bills. After three finished cycles with enough spending history, the chart shows a likely range based on your own history.
- **Reports**: month-over-month comparisons, savings rate, spending pace, a calendar heatmap and top payees. Plan ahead ranks limit suggestions from up to ten finished cycles. Apply a suggestion for the next pay cycle only or change the regular limit.
- **Dashboard insights**: turn a detected monthly payment into a recurring bill, or use a seasonal spending heads-up to start a savings goal.
- **No-spend streaks**, **category alerts** when a category runs above your usual, and **recaps** for each cycle and year, shareable as an image with amounts hidden by default.
- **Nudges** (push): spending ahead of pace, a bill that went up, loan milestones, monthly net worth and a possible shortfall before payday. You can also opt in to monthly payment detection alerts.

### App

- **One app shell**: Dashboard, Reports, Trips, Investments, Debts and People switch in place, with Back and Forward working.
- **Phone-first PWA**: bottom navigation and sheets, installable, offline-safe (no amounts while offline), with optional push reminders.
- **Motion**: pages, figures and charts animate in. Reduce motion keeps fades only.
- **Preferences**: Indian, international or European number formats, week start, and dark, light or system theme with a smooth fade between them.
- **Accessibility**: reduce motion, larger text, higher contrast, underlined links and a stronger focus ring.
- **Emails**: welcome, new sign-in, sign-in paused and policy updates. Reminders, weekly summary and recaps are optional, with one-click unsubscribe.
- **Site and support**: About, FAQ, Help, What's new, Contact and the policy pages. Feedback gets a reference number.
- **Maintenance mode**: `MAINTENANCE=1` serves a 503 page for every page and API.

### Security and privacy

- **Sign-in**: password, email code or link, and optional Google, through rate-limited server routes.
- **Lockout**: 5 wrong tries in 15 minutes pause tries; 10 in a day pause password sign-in for 24 hours and email an unlock link. Email codes and Google still work, and the answer is the same whether or not the account exists.
- **Sessions**: new sign-in emails, sign-in history without raw IPs, and signing out single devices or all others.
- **Hardened app**: row level security on every table, links between rows kept within one account, and headers that block framing and type sniffing.
- **Your data**: JSON export, CSV export and import, and permanent deletion. Cookie choices per device; analytics off by default.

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
3. On an existing installed app, activate the new service worker when prompted. Check that Ledger stays visible, the app opens with one loading screen, and notification actions open the matching insight. If the rollout needs to be reversed, redeploy the last working client and function while retaining the additive schema and saved forecast data.

### Shared expense rollout

1. Apply pending migrations through [`20270110000000_expense_payers.sql`](server/supabase/migrations/20270110000000_expense_payers.sql) before deploying the updated client. It adds split details for expenses someone else paid and groups the Ledger allocations for each reimbursement.
2. Deploy the updated client and `send-notifications` Edge Function. Check that an expense someone else paid counts only your share, and that paying it back shows a separate Ledger entry without counting the spending twice.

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

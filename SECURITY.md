# Security Policy

## Supported Versions

Security fixes go into the latest version on the `master` branch. Older versions are not patched.

## Reporting a Vulnerability

We take the security of personal financial data seriously. If you discover a vulnerability or security flaw, please report it responsibly so we can address it before disclosure.

### How to Report

1. **Private advisory**:
   - Open a [private security advisory](https://github.com/ParthRana1023/Budget-Tracker/security/advisories/new) on GitHub. Please don't open a public issue.
   - Please include:
     - Description of the vulnerability.
     - Steps to reproduce or a proof of concept.
     - Potential impact (e.g., unauthorized data access, privilege escalation).

2. **Response Timeline**:
   - **Initial acknowledgement**: Within 48 hours.
   - **Status update or triage assessment**: Within 5 business days.
   - **Resolution and disclosure timeline**: Coordinated with the reporter after a patch is deployed.

### Safe Harbor

Security research conducted in accordance with this policy is considered authorized. Please refrain from:

- Accessing or modifying personal data belonging to other accounts.
- Executing denial of service attacks.
- Degrading production services or user experience.

## Bank Message Tokens

Bank message drafts (Settings › Notifications › Bank messages) use a separate token, so the iOS Shortcut never holds your password or session:

- The token is `sf_` plus 64 hex characters from two random UUIDs (244 random bits). Settings shows it once, and the server stores only its SHA-256 hash. Add it to the Shortcut after using the optional iOS 27 prompt, which contains a placeholder.
- The token allows `POST /api/ingest/sms` to add drafts. Confirming a credit as income or as repayment of a shared expense requires a signed-in session. Credit confirmation records the entry and marks its draft logged in the same transaction.
- Requests are rate-limited, and each account takes at most 200 drafts a day. The server processes the incoming text and stores the parsed fields and deduplication key.
- A new draft can send a generic push to a registered device. Reviewing the amount and payee requires opening the signed-in app.
- Finished drafts are removed during a later ingest once they are older than 30 days. Logged credits retain a deduplication key on the transaction after the draft is removed.
- Making a new token revokes the old one at once, and turning the feature off deletes it. If a token leaks, make a new one.

## Sign-in Protection

- Password and email-code sign-ins go through the app's server. Before Supabase checks a password, 5 wrong tries in 15 minutes for one email (or 20 from one address) pause further tries.
- 10 wrong tries in 24 hours at one email pause password sign-in for 24 hours. An existing account's owner gets a one-hour unlock link, which also asks for a new password. Only a hash of the link's token is stored, and a link works once.
- A pause stops passwords only. An email code or link, Google, or a reset link still signs the owner in, so guessing can't lock them out.
- A paused and a throttled email get the same answer (`429 too_many_attempts`), whether or not the account exists.
- The unlock email links to a page whose Unlock button posts the token. Opening the link changes nothing, so email scanners can't spend it.
- Changing the password in Settings › Password checks the current one through the same limits, so it can't be used to guess a password.
- Setting a new password (the unlock link, Forgot password or Settings › Password) lifts a pause and clears the failed tries.
- Failed tries are kept as a hash of the email and a salted hash of the IP address, never the address itself.
- A successful sign-in from a browser the account hasn't used in the last 90 days sends a "New sign-in" email.

## Web App and Database

- Every page is sent with `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `nosniff`, a `strict-origin-when-cross-origin` referrer policy and a Permissions-Policy that turns off camera, microphone, location and payment. The CSP doesn't restrict scripts yet; that needs per-request nonces.
- Every table has row level security tied to `auth.uid()`, including `debts`, `debt_payments` and `net_worth_months`. Links between rows (an entry's category, card, trip, goal, investment or loan, and a loan payment's loan and entry) include `user_id`, so a row can only point at the same account's rows.
- `forecast_dismissals` and `category_cycle_limits` have owner-only row level policies. A one-cycle limit references its category and owner together, and deleting that category deletes its overrides. Both sets of rows are included in the account's JSON export.
- Shared expense details and reimbursement group IDs are stored on the account’s transaction rows. They follow the same owner-only access rules and are included in the transaction records in the account’s JSON export.
- A push subscription moves to another account only when the request carries the same keys, which only the browser that made it holds.
- The notification delivery queue is writable by the service role. A signed-in client can request only predefined session notices for its own account. Push deliveries target devices registered to the same account.
- `/api/log` takes browser error reports without signing in. It keeps a short event name and allow-listed, scrubbed fields only.
- The service worker caches the public Home Screen launch and offline pages alongside static assets. Dashboard and API responses stay outside that cache.

## Email Settings Links

- Optional emails (bill reminders, weekly summary, recaps) carry a link to change them without signing in. Its token is the account id plus an HMAC-SHA256 signature made with `EMAIL_TOKEN_SECRET`.
- The link can only turn those three emails on or off. It can't read or change anything else, and account and security emails can't be turned off.
- Links don't expire. Changing `EMAIL_TOKEN_SECRET` (in Vercel and the notification job together) makes every earlier link stop working.

## What Else Is Stored

- Feedback and Contact messages keep a salted hash of the sender's IP address, only for the hourly limit.
- An account deletion reason is stored on its own, with no user id or email.

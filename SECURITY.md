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

- The token is `sf_` plus 64 hex characters from two random UUIDs (244 random bits). It is shown once; only its SHA-256 hash is stored, and no part of it is kept in the browser.
- It can do one thing: add drafts to your account through `POST /api/ingest/sms`. It can't read your data, and a draft reaches your ledger only when you log it.
- Requests are rate-limited, and each account takes at most 200 drafts a day. Each draft keeps at most 500 characters of the text.
- Making a new token revokes the old one at once, and turning the feature off deletes it. If a token leaks, make a new one.

## Sign-in Protection

- Password and email-code sign-ins go through the app's server. Before Supabase checks a password, 5 wrong tries in 15 minutes for one email (or 20 from one address) pause further tries.
- 10 wrong tries in 24 hours on an existing account pause its sign-in for 24 hours and email the owner a one-hour unlock link, which also asks for a new password. Only a hash of the link's token is stored, and a link works once.
- Changing the password in Settings › Password checks the current one through the same limits, so it can't be used to guess a password.
- Setting a new password (the unlock link, Forgot password or Settings › Password) lifts a pause and clears the failed tries.
- Failed tries are kept as a hash of the email and a salted hash of the IP address, never the address itself.
- A successful sign-in from a browser the account hasn't used in the last 90 days sends a "New sign-in" email.

## Email Settings Links

- Optional emails (bill reminders, weekly summary, recaps) carry a link to change them without signing in. Its token is the account id plus an HMAC-SHA256 signature made with `EMAIL_TOKEN_SECRET`.
- The link can only turn those three emails on or off. It can't read or change anything else, and account and security emails can't be turned off.
- Links don't expire. Changing `EMAIL_TOKEN_SECRET` (in Vercel and the notification job together) makes every earlier link stop working.

## What Else Is Stored

- Feedback and Contact messages keep a salted hash of the sender's IP address, only for the hourly limit.
- An account deletion reason is stored on its own, with no user id or email.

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

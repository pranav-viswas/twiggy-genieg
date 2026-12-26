# Twiggy Genie — Personal Accounts & Authentication

## User account flow

Twiggy Genie supports separate personal accounts for web users. The evaluation-token endpoint remains a separate interface for competition test harnesses.

| Action | Method & endpoint | Authentication |
|---|---|---|
| Register | `POST /api/auth/register` | Public; rate-limited |
| Sign in | `POST /api/auth/login` | Public; rate-limited |
| Current account | `GET /api/auth/me` | Bearer token |
| Sign out this session | `POST /api/auth/logout` | Bearer token |
| Evaluation user | `POST /api/eval/token` | Public; evaluator compatibility |

Registration accepts name, email, password, delivery address, diet, allergens, city and optional default budget. Emails are trimmed and normalized to lowercase. Passwords must be 12–128 characters.

## Password and session security

- Passwords are stored as Node.js scrypt hashes using per-password random salts. Plaintext passwords are never stored or logged.
- Raw Bearer tokens are returned once and stored only as SHA-256 hashes in the AuthToken table.
- Each sign-in creates a distinct session token. Logging out revokes only the current token.
- API authorization derives the user ID from the verified Bearer token. Client-supplied userId values are not trusted.
- Profile, cart, order confirmations and orders remain scoped to the authenticated user.
- The web client stores the current session in tab-scoped sessionStorage. Server-side expiry and revocation remain authoritative.
- Default session lifetime is EVAL_TOKEN_TTL_HOURS (24 hours by default).
- Registration and login are limited to eight attempts per IP address per minute per API process.

## Verification

The disposable-PostgreSQL integration suite checks registration, duplicate-email rejection, password login, incorrect-password rejection, distinct user IDs and carts, logout revocation, and continued validity of a second user's session. The browser smoke test covers signup, logout, and returning-user login.

## Deliberate limitations

This iteration does not implement email verification, password-reset delivery, social login, multi-factor authentication, device/session management UI, password changes, or account deletion. Before a public production release, add verified-email and recovery flows, distributed rate limiting for multi-instance deployments, and a dedicated account-security review.
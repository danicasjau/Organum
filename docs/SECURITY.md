# ORGANUM Security Architecture (CR03 Phase 7A)

## Password Storage & Policy
- **Hashing:** Argon2id (`argon2-cffi`, type `ID`) with per-hash cryptographic salt. Unknown-username logins run a constant-time dummy Argon2id verification to mitigate user enumeration timing leaks.
- **Policy:** Minimum 10 characters (max 256), cannot match the username (case-insensitive), and checked against a bundled common-password blocklist.
- **Accounts are global** (`data/app.db`), see [V04.md](V04.md). A fresh installation creates no account and no project. `POST /api/v1/auth/setup` creates the first administrator with the password the operator types (Argon2id), signs them in, and is refused (`409`) as soon as any account exists. No password, default or demo, exists in the code, launchers, tests or docs.
- **Projects need a signed-in administrator, from the very first one:** creating or opening a project folder and browsing server folders answer `403 setup_required` before the first account exists and `401` without an administrator session afterwards. `/auth/bootstrap` only says whether setup is needed; it never lists project names or paths.
- **Non-Loopback Startup Guard:** If `ORGANUM_BIND_HOST` is non-loopback (`0.0.0.0`, LAN IP, etc.) while any active account in any known project still has `has_initial_password=true`, the server refuses to start.

## Sessions, CSRF & Origin Validation
- **Opaque Server-Side Sessions:** `account_sessions` table in `data/app.db` stores only the SHA-256 hash (`token_hash`) of an opaque 256-bit `secrets.token_urlsafe(32)` token.
- **Cookies:** `organum_session` (`HttpOnly`, `SameSite=Strict`, valid for every project the account can open) and `organum_csrf` (`SameSite=Strict`).
- **Timeouts & Rotation:** 8-hour idle timeout (`last_seen_at`), 7-day absolute lifetime (`expires_at`). Session tokens rotate on login and on password change; logout and password reset/change revoke affected sessions immediately.
- **CSRF & Origin:** Every mutating HTTP request (`POST`, `PUT`, `PATCH`, `DELETE`) validates the `Origin` header (when present) against allowed origins / loopback rules AND requires `X-CSRF-Token` matching both the `organum_csrf` cookie and the server session's `csrf_token` via `hmac.compare_digest`.

## Brute-Force Protection & Localhost Launch Restrictions
- **Lockout:** 5 consecutive failed logins within 15 minutes trigger a 15-minute lockout keyed by `(username, client_ip)`, plus a 25-attempt lockout per username across all addresses. The sign-in page says whether the username or the password is wrong, and how many attempts are left (a usability choice: it lets someone test whether a username exists, slowed down by the lockout; see SECURITY_REPORT.md).
- **Local Launch & Reveal:** `/launch`, `/reveal`, and `/fs/browse` remain strictly disabled on non-loopback bindings and rejected on non-loopback client IPs or cross-origin requests.

## Append-Only Audit Log
`audit_log` records logins, login failures, logouts, password changes/resets, user/role/capacity/company changes, project lifecycle/status changes, task assignments, client share changes, rule CRUD/apply operations, and every Admin Database Viewer / SQL Console inspection.

## Raw Read-Only Database Viewer & Optional SQL Console (Phase 7E)
- **Strict Admin Isolation:** All `/admin/db/*` endpoints require `admin` role and `admin.db` permission (`403` for Producer and all other roles).
- **Read-Only Connection & Engine Guard:** Opens `<project>/00_Pipeline/project.db` with SQLite `mode=ro` URI, `PRAGMA query_only = ON`, and an active `conn.set_authorizer(...)` allowing only `SQLITE_SELECT`, `SQLITE_READ`, `SQLITE_FUNCTION`, and `SQLITE_RECURSIVE` while denying all writes, DDL, `PRAGMA`, `ATTACH`, and transactions.
- **Authorizer-Level Redaction:** Sensitive columns (`users.password_hash`, `sessions.token_hash`, `sessions.csrf_token`, and any column named like a password, token, secret or API key) return `SQLITE_IGNORE` inside the authorizer (preventing alias or `WHERE` exfiltration) and serialize as `[REDACTED]` in both the Table Browser and SQL Console.
- **SQL Console Safety Caps:** Disabled by default (`project_meta.admin_sql_console_enabled = false`); single `SELECT`/`WITH` statements only, 5-second progress-handler timeout, and 1,000-row cap.

## HTTP Hardening
- Every API response carries `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: same-origin` and `Cross-Origin-Opener-Policy: same-origin`; shared files add a sandboxing `Content-Security-Policy`.
- Cookies get `Secure` when `ORGANUM_ENVIRONMENT=production` (use it behind HTTPS).
- Timeline XML (FCP XML) is parsed with `defusedxml` (no entity expansion or external entities).

The review of this version, with every finding and its fix, is in [../SECURITY_REPORT.md](../SECURITY_REPORT.md).

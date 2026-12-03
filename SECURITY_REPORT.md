# ORGANUM — security review report

Scope: the whole repository (backend, frontend, launchers, Docker files, tests, documentation).
Method: manual review of authentication, first-run setup, authorization, file and path handling,
SQL, XML, HTTP headers and configuration, plus these scanners:

| Tool | Result after the fixes |
|---|---|
| `pip-audit` (Python dependencies) | No known vulnerabilities |
| `npm audit` (all frontend dependencies) | 0 vulnerabilities (1 critical in a dev dependency fixed) |
| `bandit -r app scripts` | 0 high. 3 medium, all reviewed false positives (below). 20 low, reviewed |
| Secret search (`git grep` for passwords, keys, tokens) | No password left in code, launchers, tests or docs |

Severity: **Critical** = takeover without credentials; **High** = known credentials or bypass;
**Medium** = data exposure or weakened control; **Low** = hardening.

## Findings and fixes

### 1. Critical — anyone could set up the first project and browse the server's folders

**Leak.** After the first administrator was created and before the first project existed,
`POST /api/v1/projects`, `POST /api/v1/projects/open` and `GET /api/v1/fs/browse` needed no sign-in.
Anyone who reached the server in that window could create or open a project in any folder of the
server and list its folders. The project was then attached to the administrator.

**Fix.** `/auth/setup` now signs the new administrator in. All three endpoints go through one check
(`_require_admin` in `app/api/v1/app_routes.py`): `403 setup_required` before an account exists, then
`401` without an administrator session, from the very first project on. The login page no longer has
an anonymous "create project" form; after setup the administrator lands on Projects and uses
**New project**. Covered by `test_first_run_admin_sets_own_password_before_any_project` and
`test_cr04_bootstrap.py`.

### 2. High — hard-coded administrator password in the Windows launcher

**Leak.** `launch.bat` set `ORGANUM_INITIAL_ADMIN_PASSWORD=adminadmin`. At every start,
`sync_initial_admin_password` applied that value to the `admin` account while it still had its
initial password.

**Fix.** The launcher sets no password. The setting `initial_admin_password`, the function
`sync_initial_admin_password`, and the settings `default_user_username` / `default_user_display_name`
were removed. The only way to create the first administrator is the setup dialog, with a password
the user types.

### 3. High — demo project with one shared, published password

**Leak.** On first run `launch.bat` (and `make seed`) generated a demo project with eight accounts,
including administrator `qa_admin`, all with `DemoPass123!`. The password was printed in the README
and on the website.

**Fix.** Demo creation was removed from the application, the launchers and the Makefile
(`make_demo_data.py`, `make_demo_tasks.py`, `make_demo_costs.py`, `make_placeholder_economics.py`).
A fresh install starts empty; a new project is empty apart from the starting departments of
`backend/app/data/project_defaults.json` (or of Settings). The data the end-to-end tests need now
lives in `backend/tests/fixtures/` and is only built inside the isolated test folder (item 6).

### 4. High — password-less administrator sign-in

**Leak.** `launchadmin.bat` with `backend/scripts/dev_admin_app.py` opened the browser signed in as
`admin` without a password (a per-launch token, loopback only). It also forced
`must_change_password` off in memory. It was a deliberate bypass of authentication.

**Fix.** Both files were deleted. No route signs anyone in without a password.

### 5. Medium — project names and server paths visible before sign-in

**Leak.** While no project folder was valid, `GET /api/v1/auth/bootstrap` listed every known
project's name and full server path (`stale_projects`) to anyone.

**Fix.** The endpoint returns only `bootstrap_allowed` and `setup_required`. Moved projects are
shown to the signed-in administrator in Projects (`exists_on_disk: false`) and located from there.

### 6. Medium — passwords written in tests and scripts; tests ran on real data

**Leak.** Fixed passwords in the backend tests (`TestAdminPass123!`, `Str0ngPass!2026`, …), in
every Playwright spec (`DemoPass123!`, `FreshPass1234!`), and as the default of
`frontend/scripts/docs-captures.mjs` (`DOCS_PASSWORD ?? 'DemoPass123!'`). The Playwright run used
the real `data/` folder and could change real projects.

**Fix.**
- Backend tests: `strong_password()` in `tests/conftest.py` makes a random password per run.
- Playwright: the configs make one random password per run (`ORGANUM_E2E_PASSWORD` if set) and
  point the servers at their own folders (`frontend/.e2e-root`, `frontend/.e2e-bootstrap-root`).
  The fixture builder writes the credentials to one generated JSON file,
  `frontend/.e2e-root/data/e2e-credentials.json` (git-ignored, owner-only permissions where the OS supports it).
  Specs read `PASSWORD` from `e2e/credentials.ts`.
- The fixture builder refuses to run unless its database and project folder are inside
  `.e2e-root`, so it can never reset passwords in a real `data/app.db`.
- `docs-captures.mjs` signs in with `DOCS_USER`/`DOCS_PASSWORD` or that JSON file, and has no
  fallback password.

### 7. Medium — default secret and unused JWT dependency

**Leak.** `Settings.jwt_secret` defaulted to `organum-dev-secret-change-in-production`. Nothing used
it, nor the `pyjwt` package; both invited a forgeable token scheme to be wired up later.

**Fix.** `jwt_secret`, `jwt_algorithm` and the `pyjwt` dependency were removed. Sessions stay opaque
random tokens stored as SHA-256 hashes.

### 8. Medium — Docker configuration

**Leak.** `docker-compose.yml` set `POSTGRES_PASSWORD: organum_dev_password` and published Postgres
on every interface. The API container ran as root and, listening on `0.0.0.0`, still believed it was
on loopback, so the network start-up check never ran.

**Fix.** Compose requires `POSTGRES_PASSWORD` from the environment and binds Postgres to
`127.0.0.1`. The API image runs as an unprivileged `organum` user with `ORGANUM_BIND_HOST=0.0.0.0`.

### 9. Medium — SQL console could read secret columns under other names

**Leak.** The read-only SQL console blanked only three exact columns (`users.password_hash`,
`sessions.token_hash`, `sessions.csrf_token`). Any other column holding a password, token or
secret was returned in clear.

**Fix.** The SQLite authorizer returns `SQLITE_IGNORE` for every column whose name looks like a
password, token hash, CSRF token, secret or API key, whatever alias or expression the query uses.

### 10. Medium — any launch-permitted user could change which programs the server runs

**Leak.** `PUT /api/v1/launchers` accepted anyone with the `scenefile.launch` scope (artists
included). Launchers are shared by everyone and name the executable the server computer starts.
Likewise any signed-in user, clients included, could write any shared preference
(`PUT /api/v1/ui-prefs/{key}`).

**Fix.** Launchers and shared preferences can only be changed by Admin and Executive Producer.
Others may only write their own review marks (`reviews.seen.<project>.<own id>`). Settings >
Applications and Detection are shown to administrators only.

### 11. Low — XML parsed with the standard library

**Leak.** Timeline XML was parsed with `xml.etree.ElementTree` (bandit B314): entity-expansion
attacks via a crafted project file.

**Fix.** Parsed with `defusedxml.ElementTree`.

### 12. Low — no default security headers

**Fix.** Every API response now carries `X-Content-Type-Options: nosniff`,
`X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: same-origin` and
`Cross-Origin-Opener-Policy: same-origin` (shared files keep their stricter sandbox CSP).

### 13. Low — vulnerable development dependency

**Leak.** `cross-spawn` 7.0.6 (through ESLint): command injection on Windows (GHSA-ghv9-86vm-4v8m).

**Fix.** `npm audit fix` moved it to 7.1.2; the lockfile changed only for that package.

### 14. Low — generated files and captures in git

**Leak.** Root `test-results/` (including a page snapshot of a failed run), `docs/screenshots/`
(11 MB written by the tests), `frontend/tsconfig.tsbuildinfo` and two images in
`frontend/Claude outputs/` were tracked. `.gitignore` ignored `data/` everywhere, which would also
have hidden `backend/app/data/project_defaults.json`.

**Fix.** These files are no longer tracked (local copies kept where useful) and are ignored;
`.gitignore` now ignores only the root `/data/` and the test folders.

## Reviewed, no change needed

| Item | Why it is safe |
|---|---|
| bandit B608 ×3, `app/services/db_viewer.py` | Table names are checked against `sqlite_master`, identifiers are quoted, values are bound parameters; the connection is read-only with an authorizer |
| bandit B603/B607, `launch.py`, `launcher_service.py`, `report_export.py` | `subprocess` with an argument list and `shell=False`; launching and revealing only on loopback |
| bandit B105, `identity_service.UNUSABLE_PASSWORD` | A marker that can never match an Argon2 hash, not a password |
| bandit B101 (asserts) | Internal invariants after a successful database write, not access checks |
| Password storage | Argon2id with a random salt per hash; unknown users get a dummy verification (same timing) |
| Sessions and CSRF | Opaque 256-bit tokens, stored hashed; `HttpOnly`, `SameSite=Strict`; double-submit CSRF and Origin check on every write |
| Uploads and paths | Upload names are reduced to a bare file name; scene-file paths must stay inside their root |

## Open points (your decision)

1. **The sign-in page says which field is wrong** (unknown user / wrong password, attempts left).
   This was asked for earlier; it lets someone test whether a username exists, slowed down by the
   lockout. Making both answers the same closes it, at the cost of that guidance.
2. **No HTTPS in network mode.** `launchnetwork.bat` serves over plain HTTP and uses the Vite
   development server. For anything beyond a trusted LAN, use a reverse proxy with HTTPS and
   `ORGANUM_ENVIRONMENT=production` (adds `Secure` to the cookies).
3. **Sign-in lockout counters are kept in memory** and reset when the server restarts.
4. **Git history still contains the old demo/test passwords** (`DemoPass123!`, `adminadmin`). They no
   longer work on a fresh install. Change them anywhere they were used. Rewriting history is
   possible but changes every commit hash.

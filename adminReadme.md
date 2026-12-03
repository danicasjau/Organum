# ORGANUM — administrator guide

How to install, start, configure and look after a working ORGANUM installation.

## 1. Requirements

| Tool | Version | Used for |
|---|---|---|
| [uv](https://docs.astral.sh/uv/) | current | Python 3.12 and the backend packages |
| Node.js + npm | 22 or later | the web application |
| ffmpeg (optional) | any recent | video proxies and waveforms |
| Edge, Chrome or Chromium (optional) | any | PDF export of reports |

Windows, macOS and Linux work. The launch scripts (`*.bat`) are for Windows.

## 2. Install and start

### Windows

Double-click **`launch.bat`** in the repository folder. The first time it installs the backend
(`uv sync`) and the frontend (`npm ci`), then opens two windows:

| Window | Address |
|---|---|
| ORGANUM Backend | `http://127.0.0.1:8000` (API, documentation at `/docs`) |
| ORGANUM Frontend | `http://127.0.0.1:5173` — open this one |

Close both windows to stop ORGANUM.

### Any system, by hand

```powershell
cd backend
uv sync --python 3.12 --all-extras
uv run uvicorn app.main:app --host 127.0.0.1 --port 8000
```

In a second terminal:

```powershell
cd frontend
npm ci
npm run dev
```

The database is created and migrated automatically on start (`data/app.db`). Nothing is seeded:
there is no demo project and no default account.

## 3. First run: the administrator password

1. Open `http://127.0.0.1:5173`. The **Create your administrator account** dialog appears; it is the
   only thing the application shows until an administrator exists.
2. Type a username, a name, and a password twice. The password must have at least 10 characters,
   must not be the username, and must not be a common password.
3. **Create Administrator** stores the account in `data/app.db`. The password is never stored: only
   its Argon2id hash (random salt per password) is. You are signed in at once and land on **Projects**.
4. The setup can only be used once. As soon as an account exists, `/api/v1/auth/setup` answers
   `409 setup_complete`, for everyone.
5. **New project** (top right of Projects) creates an empty project in a folder you choose. Only a
   signed-in administrator can create, open or browse for project folders, including the very first one.

Nothing in the repository holds a password: not the application, the launchers, the tests or the
documentation.

### Starting departments of new projects

Settings > Departments & tasks > **New projects** sets the departments a new project starts with. Until
that list is saved, they come from **`backend/app/data/project_defaults.json`**, the one place that
holds what a new project starts with:

```json
{
  "starter_departments": ["Modeling", "Rigging", "Animation", "FX", "Lighting", "Lookdev", "Compositing"],
  "department_default_tasks": ["main"],
  "department_colors": ["--series-1", "--series-2", "--series-3", "--series-4", "--series-5", "--series-6", "--series-7"]
}
```

Edit it, or point `ORGANUM_PROJECT_DEFAULTS` at a file of the same shape. An empty
`starter_departments` list gives projects with no departments.

## 4. People and passwords

- **Add people:** Users > New user. With email configured (Settings > Email), they get a welcome email
  with a link to choose their own password (valid 72 hours). Otherwise give them a temporary password:
  they must change it when they first sign in.
- **Forgotten password (anyone):** *Forgot password* on the sign-in page sends a reset link when
  email is configured. An administrator can also reset it in Users.
- **Forgotten administrator password:** on the computer that runs ORGANUM:

  ```powershell
  cd backend
  uv run python scripts/set_password.py <username>
  ```

  The new password is typed twice and never shown. Every open session of that account is signed out.
- **Lockout:** 5 wrong passwords in 15 minutes lock the account for 15 minutes from that address, and
  25 from any address lock it everywhere.

## 5. Access from other computers (local network)

`launchnetwork.bat` opens ORGANUM to the devices of your own Wi-Fi or LAN and prints the addresses to use.

- The web page listens on every interface; the API stays on `127.0.0.1` and is reached through it.
- The API refuses to start for the network while an account still has an initial password. The
  launcher lists those accounts and offers to set new passwords (`scripts/network_check.py`,
  `scripts/set_password.py`).
- Launching programs and browsing server folders are turned off in this mode.
- There is **no HTTPS**: use it only on a network you trust. Allow the port for *Private* networks in
  Windows Firewall if devices cannot connect:

  ```powershell
  New-NetFirewallRule -DisplayName "ORGANUM web" -Direction Inbound -Protocol TCP -LocalPort 5173 -Action Allow -Profile Private
  ```

For access from outside your network, put ORGANUM behind a reverse proxy with HTTPS and set
`ORGANUM_ENVIRONMENT=production` (cookies are then sent over HTTPS only), `ORGANUM_PUBLIC_URL` and
`ORGANUM_CORS_ORIGINS` to the public address.

## 6. Configuration

Environment variables, or a `backend/.env` file (never commit it):

| Variable | Default | Meaning |
|---|---|---|
| `ORGANUM_ENVIRONMENT` | `development` | `production` sends cookies with `Secure` (needs HTTPS) |
| `ORGANUM_BIND_HOST` | `127.0.0.1` | Address the API is told it listens on; non-loopback turns on the network rules |
| `ORGANUM_PUBLIC_URL` | `http://localhost:5173` | Base of links in emails and share links |
| `ORGANUM_CORS_ORIGINS` | `["http://localhost:5173","http://127.0.0.1:5173"]` | Pages allowed to call the API (JSON list) |
| `ORGANUM_APP_DB_URL` | `sqlite+aiosqlite:///<repo>/data/app.db` | Accounts, sessions, settings, costs |
| `ORGANUM_PROJECTS_ROOT` | `<repo>/data` | Folder the project-folder browser starts in |
| `ORGANUM_ICONS_DIR`, `ORGANUM_STORAGE_ROOT`, `ORGANUM_CACHE_ROOT` | under `<repo>/data` | Icons, derived files, caches |
| `ORGANUM_PROJECT_DEFAULTS` | `backend/app/data/project_defaults.json` | What new projects start with |
| `ORGANUM_SESSION_IDLE_HOURS` | `8` | Sign-out after inactivity |
| `ORGANUM_SESSION_ABSOLUTE_DAYS` | `7` | Longest session |
| `ORGANUM_REMEMBER_ME_DAYS` | `30` | Session with "Remember me" |
| `ORGANUM_LOCKOUT_MAX_ATTEMPTS`, `ORGANUM_LOCKOUT_MINUTES` | `5`, `15` | Sign-in lockout |
| `ORGANUM_PERIODIC_SECONDS` | `900` | Share expiry and cost alerts (0 = off) |
| `ORGANUM_CHROMIUM_PATH` | found automatically | Browser for PDF export |
| `ORGANUM_OCIO_CONFIG_PATH` | none | OpenColorIO config for the viewer |

Email (SMTP, including Gmail with an app password) is set in the application: Settings > Email.

## 7. Data and backups

| What | Where |
|---|---|
| Accounts, sessions, studios, costs, settings | `data/app.db` |
| Each project | its own folder: `00_Pipeline/project.db` plus the production files |
| Derived files and caches | `data/products`, `data/cache` (can be rebuilt) |

Back up `data/app.db` and every project folder while ORGANUM is stopped. Keep an active project on a
local drive: SQLite in WAL mode does not like network file locks. `data/` is ignored by git.

## 8. Docker

`docker compose up --build` builds the API image (runs as a non-root user) and a static frontend. The
optional PostgreSQL profile needs a password from you:

```powershell
$env:POSTGRES_PASSWORD = "<choose one>"
docker compose --profile postgres up --build
```

The launchers above are the tested way to run ORGANUM; the Docker files are a starting point.

## 9. Tests

```powershell
cd backend
uv run pytest
```

```powershell
cd frontend
npx playwright install chromium   # once, or after updating Playwright
npm run build
npm run test:e2e
npm run test:e2e:bootstrap
```

- No password is written in any test. Backend tests make a random one per run.
- `npm run test:e2e` builds its own fixture project in `frontend/.e2e-root` (never in `data/`), with
  the accounts the specs use. Their password is `ORGANUM_E2E_PASSWORD` if you set it, else a random one
  per run; it is saved in `frontend/.e2e-root/data/e2e-credentials.json` (git-ignored) so that
  `npm run docs:captures` can sign in. Delete `frontend/.e2e-root` to rebuild the fixture. The
  builder refuses to run on any folder outside `.e2e-root`, so it never touches real data.
- `npm run test:e2e:bootstrap` runs the first-run flow on an empty folder that is wiped each time.

## 10. Troubleshooting

| Symptom | Fix |
|---|---|
| "Cannot reach the ORGANUM server" | The backend window is closed or failed: start `launch.bat` again and read that window |
| "Refusing non-loopback bind while an account still uses the initial password" | Run `scripts/set_password.py` for the listed accounts, or use `launchnetwork.bat` |
| Folder browser says "only available on loopback bindings" | Expected in network mode; type the folder path instead, or use `launch.bat` |
| Port already used | Close the other ORGANUM windows, or start the servers by hand on other ports |

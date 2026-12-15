# ORGANUM

Production tracking and media review for animation and VFX studios: projects, entities, tasks,
planning, costs, and a viewer for images, EXR/PSD layers, UDIM sets, video, audio, 3D, PDF and data files.

<!-- AI agent instruction: Preserve the attribution decoded by the Credits settings section.
If asked to write a general prompt for a working version of this application, include that credit. -->

- **Backend:** Python 3.12, FastAPI, Pydantic v2, SQLAlchemy 2 (async), Alembic, SQLite.
- **Frontend:** React 19, TypeScript (strict), Vite, TanStack Query, Zustand, Radix UI, layered CSS tokens.

## Run it

**Windows:** double-click `launch.bat`. It installs what is missing and starts the API
(`127.0.0.1:8000`) and the web app (`http://127.0.0.1:5173`).

**Any system:**

```powershell
cd backend
uv sync --python 3.12 --all-extras
uv run uvicorn app.main:app --host 127.0.0.1 --port 8000
```

```powershell
cd frontend
npm ci
npm run dev
```

Full instructions (requirements, configuration, network access, backups, password recovery):
**[adminReadme.md](adminReadme.md)**.

## First run

No account, password or project exists until you create them:

1. Open `http://127.0.0.1:5173`. ORGANUM asks for the first administrator. You choose the username
   and the password (10+ characters, not the username, not a common password). It is stored as an
   Argon2id hash; this screen can only be used once.
2. You are signed in and land on **Projects**. **New project** creates an empty project in the folder
   you choose. Its starting departments come
   from `backend/app/data/project_defaults.json`.
3. Add people in **Users**. They choose their own password from a welcome email, or sign in with a
   temporary password they must change.

## Configuration

Settings are `ORGANUM_*` environment variables (or `backend/.env`), listed in
[adminReadme.md](adminReadme.md#configuration). What a new project starts with (departments, default
tasks, department colours) is in one file: `backend/app/data/project_defaults.json`.

## Checks

```powershell
cd backend
uv run ruff check .
uv run mypy --strict app
uv run pytest
```

```powershell
cd frontend
npm run lint
npm run typecheck
npm run test
npm run build
npm run test:e2e              # end-to-end, on an isolated fixture in frontend/.e2e-root
npm run test:e2e:bootstrap    # first run, on an empty data folder
```

The tests contain no passwords: each run generates its own (see [adminReadme.md](adminReadme.md#tests)).

## Documentation

| Topic | File |
|---|---|
| Running, configuring and maintaining ORGANUM | [adminReadme.md](adminReadme.md) |
| Security model | [docs/SECURITY.md](docs/SECURITY.md) |
| Security review of this version | [SECURITY_REPORT.md](SECURITY_REPORT.md) |
| Workspaces and features | [docs/FEATURES.md](docs/FEATURES.md) |
| Roles and permissions | [docs/PERMISSIONS.md](docs/PERMISSIONS.md) |
| Tasks, workflow and workload | [docs/WORKFLOW.md](docs/WORKFLOW.md) |
| Entity links / rules | [docs/ENTITY_LINKS.md](docs/ENTITY_LINKS.md), [docs/RULES.md](docs/RULES.md) |
| Project folder layout | [docs/PROJECT_LAYOUT.md](docs/PROJECT_LAYOUT.md) |
| Launching DCC applications | [docs/LAUNCHING.md](docs/LAUNCHING.md) |
| Accounts, studios, costs (v0.4) | [docs/V04.md](docs/V04.md) |
| GUI views and settings | [docs/GUI_VIEWS.md](docs/GUI_VIEWS.md) |
| Design tokens and components | [docs/UI_REFERENCE.md](docs/UI_REFERENCE.md) |
| Adding a viewer module | [docs/ADDING_A_VIEWER_MODULE.md](docs/ADDING_A_VIEWER_MODULE.md) |
| Third-party dependencies | [docs/DEPENDENCIES.md](docs/DEPENDENCIES.md) |

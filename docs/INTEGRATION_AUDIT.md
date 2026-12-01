# Integration audit (v04 spec)

Audited at `6cd219c`. Stack: FastAPI + SQLAlchemy 2 async + Alembic, one SQLite `project.db` per
project plus a shared `data/app.db`; React 19 + Vite + React Query + Zustand, own widget library.
Legend: **done** (reuse) / **partial** (extend) / **missing** (build).

| § | Item | State | What exists | What is needed |
|---|---|---|---|---|
| 1 | Users | partial | `users` per `project.db`; role, company, avatar, hours | One global account; `power`, home studio |
| 1 | Studios | partial | `companies` per project (departments, logo, members) | Global `studios`; project shares |
| 1 | Projects | partial | `known_projects` (uuid, name, path), `project_meta.status` | Description, color, cover, paths, studios |
| 1 | Members / grants | missing | Role scopes and task capacities | `project_members`, `permission_grants`, resolver |
| 1 | Roles | partial | 8 roles, editable per-project matrix | Executive Producer, Writer, power |
| 1 | Audit | partial | `audit_log` per project | Global audit for cross-project actions |
| 1 | Migrations | partial | Alembic for `project.db`; `app.db` uses `create_all` | Alembic for `app.db` |
| 2 | Password, cookie, CSRF, lockout | done | argon2id, httpOnly session, double-submit CSRF, min 10 chars | Same rules on the global account |
| 2 | Login | partial | Must choose a project; session bound to it | Username + password only |
| 2 | Default password | **violates spec** | `magicadmin**` hard-coded in settings and migration 0003 | Environment variable only |
| 2 | Reset by email | missing | Reset by admin exists | SMTP + one-time token |
| 2 | Users panel | partial | `UsersPage` list and editor | Power, studio, projects, overrides, power rules |
| 3.1 | `/projects` | missing | Settings has a project list | Grid, cover, filters, last project |
| 3.1 | Visibility | **leak** | `GET /projects` returns every project (with its path) to most roles | Membership filter |
| 3.2 | Topbar | partial | `AppShell`, `panels.ts` registry | Active project, dropdown, new tabs, bell |
| 3.3 | Aggregate modes | missing | Everything is one project | Root folders, cross-project tasks |
| 3.4 | Folder/entity permissions | missing | Folders are plain disk folders | Visibility, color, image, grants, cost-sensitive |
| 3.5 | Project Settings | partial | Settings rail, `DepartmentsSettings` | Scope switch, sections per project |
| 4 | Cost Control | missing | `DataGrid`, `xlsx_export` reusable | All |
| 5 | Super Admin | missing | `Charts` reusable | All |
| 6 | PDF viewer | partial | pdf.js, text layer, search | Highlight, draw, notes, threads, export |
| 6 | Sheet viewer | partial | CSV in `DataGrid` | XLSX, cell colors and comments |
| 7 | Share | missing | `task_shares` / `version_shares` (client companies) only | All |
| 8 | Notifications | missing | Client-side unread review dot | All |

## Decisions

1. **Global identity lives in `app.db`.** Each `project.db` keeps its `users` row as a local
   projection, because tasks, comments and time logs have foreign keys to it. Password, session,
   power, studio and memberships are global. Nothing existing is rewritten.
2. **Merging per-project accounts.** The same username in several projects becomes one account. The
   password of the most recent sign-in wins. Each project where it was found becomes a membership.
   Opening a project folder later never overwrites an existing account and never raises its role.
3. **Hidden entities are filtered in the ORM session**, not per endpoint: every request-bound session
   carries the caller's hidden set and drops those rows (entity, task, file, comment, annotation).
   Direct URLs return 404. System work (reconcile, migrations) runs unfiltered.
4. **`External` and `Client` roles are kept**, because existing data refers to them.
5. **Studio = Company.** Per-project `companies` (vendors, client companies, groups) stay. Home studio
   and production company use `studios`. Matching internal companies are imported by name.
6. **PDF output** uses headless Chromium/Edge through its command line, so no system library is
   needed on Windows. Without a browser, PDF export returns a clear 503; CSV and XLSX still work.

# Build ORGANUM: complete specification prompt

> Send everything below this line as the prompt. It describes every function of ORGANUM as it exists
> today, so that the application can be rebuilt from it. Where it says "must", the behaviour is
> required; names of routes, fields, statuses and keys are the real ones and should be kept.

---

You are building **ORGANUM**, a self-hosted production tracking and media review application for
animation and VFX studios. It covers projects, entities (assets, shots), departments and tasks with a
review workflow, scheduling (Gantt, workload, milestones, schedule versions), a custom-column grid
(Confo), project cost control, external review links, notifications, and a professional media viewer
(images with layers/AOVs, UDIM textures, video, audio, 3D, PDF, spreadsheets, timelines) with
annotations. Build it in phases, keep every test green, and do not stub features: each one below must
work end to end.

## 1. Technology and quality rules

**Backend:** Python 3.12, FastAPI, Pydantic v2, SQLAlchemy 2 (async), Alembic, SQLite (aiosqlite) in
WAL mode; PostgreSQL (asyncpg) must also run the app-level migrations. `uv` for packages. Argon2id
(`argon2-cffi`), `watchfiles`, `sse-starlette`, `python-multipart`, `pyyaml`, `pillow`, `numpy`,
`defusedxml`, `tzdata`, `XlsxWriter`.
Format libraries: `openexr`, `openimageio`, `tifffile` + `imagecodecs`, `psd-tools`, `av` (PyAV),
`soundfile`, `trimesh`, `pygltflib`, `usd-core`, `opentimelineio`, `pypdf`, optional `opencolorio`.
Only permissive licences (reject GPL packages such as `mutagen`).

**Frontend:** React 19, TypeScript strict, Vite, React Router 7, TanStack Query 5, TanStack Table,
TanStack Virtual, Zustand, Radix UI (dialog, dropdown, context menu, popover, tooltip),
`react-resizable-panels`, `three`, `pdfjs-dist`, Inter and JetBrains Mono fonts. API types are
generated from the backend OpenAPI schema (`openapi-typescript`).

**Checks that must pass:** `ruff`, `mypy --strict app`, `pytest` (backend); ESLint, Stylelint,
`tsc --noEmit`, Vitest, Playwright (frontend).

**CSS rules (enforced by lint):** every colour, spacing, radius, font, z-index and size comes from
CSS variables in one `tokens.css` (inside `@layer` blocks); no raw colours, no raw px above 1px, no
inline JSX `style={}`, no Tailwind or CSS-in-JS, no blur, `transition: none` (no animations), z-index
only from tokens (`--z-base` 0, `--z-local-1..5`, `--z-dock` 50, `--z-dialog` 100, `--z-popover` 200,
`--z-menu` 300, `--z-tooltip` 400, `--z-toast` 500). All floating UI is portaled to `<body>`.
Accessibility: full keyboard use, visible focus rings, ARIA roles and labels on every control; state
is never shown by colour alone (status glyphs `○▷▶↺◆◈★✓❚❚`, priority `▲` and `■ STOP`). A script
checks WCAG AA contrast for every theme.

**Visual style:** a dense, matte, "2002 workstation" control-panel look: bevelled controls, compact
density (control height 20px, 24px comfortable), panel title bars 18px, topbar 30px, status bar 20px.
60-30-10 colour system (panel/window surfaces, recessed fields, one accent). `--highlight` is a yellow
selection/linked colour used only on borders with a shape or text cue.

## 2. Storage model

Two kinds of database:

1. **Application DB** `data/app.db` (path from `ORGANUM_APP_DB_URL`, folder created on start):
   accounts, sessions, studios, project directory, memberships and grants, costs, share links,
   notifications, settings, launchers, UI preferences, audit of global actions.
2. **One project DB per project** inside the project folder, so a project can be moved or archived as
   one folder:

```
<project_path>/
  00_Pipeline/
    project.db        # SQLite WAL
    project.json      # { "uuid", "name", "schema_version" }
    cache/            # content-addressed derived artifacts
    trash/            # soft-deleted entities, tasks, versions, scene files
    logs/
  01_Production/
    <folder>/...      # plain grouping folders, any depth
      <entity>/       # contains .entity.json { uuid, schema_version }
        <department>/
          <task>/
            products/
              v0001/  # immutable published files
              v0002/
              master.json   # { "version": "v0002" } mirror of the DB master star
            scenefiles/     # free-form artist workspace, never registered in the DB
```

Invariants: entities never nest; folder names are sanitized (no `/ \`, control chars, trailing dots
or spaces, Windows reserved names; spaces become `_`; collisions checked case-insensitively); every
delete is a soft delete into `00_Pipeline/trash/`; warn that `project.db` must not live on a network
share. Both databases are migrated automatically on start (separate Alembic trees; every migration has
a tested downgrade).

### Application DB tables
`known_projects(uuid, name, path, last_opened)`, `launchers(extension, label, executable_path,
args_template, is_default)`, `ui_prefs(key, value_json)`, `user_project_index`, `app_settings(key,
value)`, `default_list_items(kind, name, sort_order)`, `role_capabilities(role, capability, allowed)`,
`studios(name, color, logo_file)`, `accounts(username, password_hash, display_name, email, role, power,
studio_id, active, must_change_password, has_initial_password, cost_read_only, last_login,
last_project_uuid, reset_token_hash, reset_expires_at)`, `account_sessions(account_id, token_hash,
csrf_token, project_uuid, ip, user_agent, remember, created_at, last_seen_at, expires_at, revoked_at)`,
`project_info(project_uuid, description, color, cover_file, status, folder_paths, appearance,
adopted)`, `project_studios(project_uuid, studio_id, share_pct)`, `project_members(project_uuid,
account_id, role_override, extra_permissions)`, `permission_grants(project_uuid, subject_type
[user|role], subject_id, resource_type [folder|entity|cost_company|cost_tab|...], resource_id, effect
[allow|deny], level, author_power)`, `app_audit(ts, account_id, project_uuid, action, resource_type,
resource_id, diff)`, cost tables (§11), share tables (§12), `notifications`, `notification_prefs`,
`watchers` (§13), `cost_tags`, `alert_states`.

### Project DB tables
`project_meta(uuid, name, schema_version, status [active|on_hold|completed|archived], hours_per_day
(default 8), working_days, task_code_pattern, require_version_to_submit,
enforce_dependencies_in_gantt, admin_sql_console_enabled (default false), link_dependency_depth (1|2),
styled_exports)`; `roles(name, label, rank, is_system)`, `role_permissions(role_id, permission_key,
scope)`, `capacity_permissions(assignment_role, permission_key)`; `users` (the project-side mirror of
each member: username, full_name, email, role_id, company_id, avatar_file, daily_capacity_hours,
timezone, is_active, ...), `sessions`, `audit_log(at, user_id, action, target_type, target_id, ip,
detail_json)`; `companies(name, short_code, kind [internal|external|client|group], color, notes,
logo_file)`, `company_departments`, `company_members`, `company_comments(author, body, created_at)`;
`departments(name, folder_name, short_code, color, sort_order, is_active)`,
`department_default_tasks(name, folder_name, sort_order, needs_lead_review, needs_sup_review,
needs_client_review, default_priority, default_bid_hours, default_complexity)`, `user_departments`;
`entities(name, folder_name, rel_path, entity_type, description, thumbnail_file_id, thumbnail_source
[auto|manual|none], is_missing, archived_at, visibility, cost_sensitive)`, `folder_settings(rel_path,
display_name, color, image_file, visibility)`, `entity_departments`, `entity_data(key, value_type
[str|int|float|bool|json], value_text)`, `tags`, `entity_tags`, `entity_links(source_entity_id,
target_entity_id, link_type, note, is_active)`; `tasks(task_code, name, folder_name, description,
entity_id, department_id, status, status_before_hold, priority, needs_lead_review, needs_sup_review,
needs_client_review, complexity_rating, ideal_start_date, ideal_finish_date, actual_start_date,
actual_finish_date, bid_hours, logged_hours, retake_count, latest_version_id, approved_version_id,
updated_at, ...)`, `task_assignments(task_id, user_id, assignment_role [artist|lead|supervisor], source
[manual|rule], rule_id)`, `task_dependencies(task_id, upstream_task_id, threshold
[APP|PUBLISHED|ANY_STATUS], from_entity_link)`, `task_links`, `task_tags`, `task_events(at, user_id,
acted_as, source [user|rule|system|schedule], field, old_value, new_value)` (append-only),
`task_comments(author, parent_id, kind [note|review|media], visibility [internal|client], body,
version_id, file_id, annotation_id, frame, review_decision)`, `task_reviews(round_no, version_id, stage
[lead|sup|client], decision [pending|approved|retake], reviewer_id, acted_as, on_behalf_of)`,
`time_logs(user_id, work_date, hours, note)`, `task_shares(task_id, company_id)`,
`version_shares(version_id, company_id)`, `saved_views(user_id, view_kind, name, config_json)`;
`products(task_id, name, master_version_id)`, `product_versions(version_number, label, rel_path,
comment, source_json, created_by)`, `files(product_version_id, relative_path, filename, size, sha256,
mtime, detected_format, media_kind, colorspace_override, probe_json, is_sequence, sequence_pattern,
sequence_kind [none|frames|udim], sequence_kind_user_override, frame_start, frame_end, frame_count,
is_missing)`, `artifacts(file_id, kind, handler_id, handler_version, params_hash, cache_key,
storage_key, mime_type, size, status)`, `jobs(file_id, kind, status, progress, message, result_json,
error)`, `annotations(file_id, kind, coord_space, frame_in, frame_out, time_base, note_text,
vector_json, plane_json, camera_json, author_id, visibility, deleted_at)`,
`annotation_revisions(revision_no, action, snapshot_json)`, `doc_notes(file_id, parent_id, author_id,
kind [highlight|draw|note|cell|reply], page, data, color, text, resolved, visibility
[private|project])`; `dependency_templates`, `rules`, `confo_columns`, `confo_values`,
`confo_value_items`, `user_work_hours(weekday, start_min, end_min)`, `user_work_exceptions(day,
start_min, end_min, note)`, `activation_periods(exactly one of department_id/company_id/user_id,
start_date, end_date, note)` (check constraint), `milestones`, `schedule_drafts`,
`schedule_draft_changes`, `schedule_versions`.

Disk/DB reconciliation (on project open and on demand, `POST /projects/{P}/reconcile`): match entities
by `.entity.json` uuid, detect moved or renamed folders, mark missing entities `is_missing=true`
(never delete rows silently), register externally added `vNNNN/` folders and their files.

## 3. Security, accounts and sessions

- **First run:** nothing is seeded: no account, no password, no demo project. `GET /auth/bootstrap`
  returns only `{bootstrap_allowed, setup_required}` (never project names or paths). While no account
  exists the web app shows only a **Create your administrator account** dialog (username, name,
  password twice). `POST /auth/setup` creates the first Admin, signs them in, and answers `409
  setup_complete` forever after. They land on Projects.
- **Password policy:** 10–256 characters, not equal to the username (case-insensitive), not in a
  bundled common-password list. Argon2id with per-hash salt; unknown usernames run a dummy verify for
  equal timing.
- **Sessions:** opaque `secrets.token_urlsafe(32)` tokens; only the SHA-256 is stored. Cookie
  `organum_session` (HttpOnly, SameSite=Strict, valid for every project the account can open) and
  `organum_csrf`. 8 h idle timeout, 7 days absolute, 30 days with "Remember me" (all configurable).
  Rotate on login and password change; logout and reset revoke sessions.
- **CSRF:** every POST/PUT/PATCH/DELETE checks `Origin` (when present) and requires `X-CSRF-Token`
  equal to the cookie and to the session's token (`hmac.compare_digest`).
- **Lockout:** 5 failures in 15 minutes lock (username, IP) for 15 minutes; 25 failures lock the
  username everywhere. The login page says whether the user or the password is wrong and how many
  attempts remain.
- **Password flows:** forced change on first sign-in with a temporary password (the change dialog asks
  Current, New, Confirm; no other request is made by the app until it is done); forgot password and
  welcome emails with a reset link valid 72 hours (when SMTP is configured); admin reset; CLI
  `scripts/set_password.py <username>` (typed twice, never shown, signs out every session).
- **Projects need an administrator:** create project, open existing folder and browse server folders
  answer `403 setup_required` before the first account and `401` without an admin session.
- **Network mode:** if the bind host is not loopback and any active account still has an initial
  password, the server refuses to start. Launching programs, revealing files and browsing server
  folders work only on loopback binds from loopback clients.
- **Headers on every response:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`,
  `Referrer-Policy: same-origin`, `Cross-Origin-Opener-Policy: same-origin`; served shared files add a
  sandboxing CSP. `Secure` cookies when `ORGANUM_ENVIRONMENT=production`.
- XML is parsed with `defusedxml`. Upload names are reduced to bare file names; every path must stay
  inside its root (400 otherwise). Subprocesses use argument lists, never a shell.
- **Audit:** append-only, for logins and failures, password events, user/role/capacity/company
  changes, project status, assignments, client shares, rules, confo edits (before/after), schedule
  saves, database viewer use and SQL queries.
- Long-lived streams (SSE file watch, job events) must release their database sessions before
  streaming, and the dev proxy must close upstream streams when the browser disconnects.

## 4. Roles, power, permissions and visibility

**Global roles with power** (`ROLE_POWER`): admin 100, executive_producer 95, producer 80,
director 75, supervisor 60, lead 50, writer 40, artist 40, external 20, client 10. Admin and Executive
Producer are "super": they bypass every check, except that the database console, the role lock, SMTP
and the capability matrix stay Admin-only. Nobody edits an account with equal or higher power; nobody
grants a role or power above their own.

**Capabilities** (global, per role, editable by supers in Settings > Role limits): `view, comment,
edit, project.settings, project.cover, user.manage, folder.permissions, cost.view, cost.edit,
share.create, schedule.drag`. Defaults: supers all; producer all except `project.settings`; director,
supervisor, lead: view/comment/edit/share.create + schedule.drag; writer, artist: view/comment/edit/
share.create; external, client: view/comment. Capabilities cap the level a grant can give (view <
comment < edit < admin).

**Project permission keys** with scopes `all | company | mine | shared | none`:
`task.view, task.create, task.delete, task.edit_fields, task.edit_schedule, task.assign,
task.dependencies, task.comment, task.log_time, task.status.start, task.status.submit,
task.status.hold, task.status.force, task.status.reopen, task.approve.lead, task.approve.sup,
task.approve.client, task.share_client, media.view, product.view, product.publish, scenefile.launch,
entity.manage, entity.create, entity.modify, entity.link, user.view, user.manage, role.manage,
rules.manage, views.gantt, views.kanban, views.workload, views.graph, views.calendar, admin.db,
project.status, confo.edit, schedule.version, milestone.edit`.

Seeded role matrix (editable in Settings > Roles, admin locked to all):
- admin: everything `all`. executive_producer and producer: everything except `role.manage` and
  `admin.db`.
- director: view, comment, media, product, user.view, views.*, and **all three approval stages**;
  nothing else unless they hold a capacity on a task.
- supervisor: task.view, task.comment, media, product, user.view, scenefile.launch, views.*,
  schedule.version, entity.create/modify.
- lead: task.view and task.comment `mine`; media, product, user.view, scenefile.launch,
  views.kanban, views.workload `all`; entity.create/modify.
- writer: as artist. artist: task.view/comment `mine`; media, product, scenefile.launch `all`.
- external: task.view, task.comment, media, product at `company` scope.
- client (must belong to an `external` or `client` company): task.view, task.comment, media, product,
  task.approve.client at `shared` scope only.
- views.calendar `all` for director, supervisor, lead, artist, external. New keys added later are
  seeded into existing projects without touching edited scopes.

**Capacity permissions** (granted on tasks where the user is assigned with that capacity):
artist: start, submit, log_time, publish, launch. lead: edit_fields, start, submit, log_time,
approve.lead, publish. supervisor: edit_fields, edit_schedule, assign, dependencies, hold, reopen,
force, approve.sup, log_time.

**Resolution** `can(user, perm, task)`: archived project refuses writes for non-admins → admin
always → role scope against the task (`all`; `company` = task in the user's company departments;
`mine` = assigned; `shared` = shared with the client's company) → capacity grant. Every allow is
recorded as `acted_as` (`role:<name>`, `capacity:<role>`, `on_behalf`, `system`, `rule:<name>`).

**Minimum levels** (per project, Settings > Minimum levels): `entity.create`, `entity.modify` and
`task.modify` (task create/delete/edit fields/schedule/assign/dependencies) also need account power ≥
a floor (default Lead = 50). Members can get an explicit allow/deny per gate. Dragging dates needs
power ≥ `power.drag_dates` (default 50).

**Folder and entity visibility** (pure resolver, fully unit tested): order is explicit deny > explicit
allow > project role override > role default; grants never exceed the capability cap; a
**restricted** folder or entity needs an allow at or below itself (allowing a parent does not open a
restricted child); two allows on the same node: the one set by the more powerful author wins. Hidden
items disappear from every path: lists, search, tasks, files, direct URLs. A project or item the
caller cannot open answers **404**, the same as one that does not exist.

**Client isolation:** clients get dedicated allowlist schemas for tasks, entity trees, products and
the review queue; unshared items are 404; they never see `internal` comments or annotations, and
artists, leads, supervisors and externals never see `client` ones (admin, producer, director see
both; holders of `task.share_client` may post client comments).

## 5. Application shell and navigation

**Login page** (`/login`): username, password, Remember me, Forgot password; shows "server
unreachable + Retry" when the API is down.

**Main panel** (after sign-in), orange in dark themes and blue in light, so it never looks like a
project:
- `/projects` (everyone): every project the account can open, as a poster grid (2:3 covers, or
  initials on the project colour) or a list. Filter menu "Projects to show": all active, my projects,
  starred, archived, hidden; search; hover shows description, studios, your role and state. Each
  project's three-dot menu: Star, Hide/Show, Cover image (or drop an image on the card), Archive and
  Project settings (admins). Stars, hidden projects and layout are per account in the browser.
  **New project** (admins/EP): name, folder (server folder browser), description, colour; departments
  come from Settings > New projects or `backend/app/data/project_defaults.json`
  (`starter_departments`, `department_default_tasks`, `department_colors`; overridable path via
  `ORGANUM_PROJECT_DEFAULTS`). Open existing folder, locate a moved project (`exists_on_disk:false`),
  forget a project (`DELETE /projects/{P}`, keeps the folder).
- A **Tasks** menu: "Tasks of all active projects" opens the task views across projects (a Project
  column appears; Entities shows one folder per project).
- `/studios` and `/costs` (Admin, EP only): studios management and executive cost (§11).

**Project view topbar:** ORGANUM wordmark and project name (click → main panel; project switcher);
links **ENTITIES**, **TASKS**, **COST** (with `cost.view`), **REVIEW LINKS** (with `share.create`),
**SETTINGS**; theme toggle (sun/moon swaps to the paired theme); notifications bell with unread count;
user menu: My user (`/me`), Documentation (`/docs`), GUI settings, Sign out. Old addresses redirect:
`/users` → `/settings?section=accounts`, `/admin` → `section=roles`, `/project-settings` →
`section=general`, `/super-cost` → `/costs`.

**Themes** (Settings > GUI, per browser): Dark, White, Ultra dark (black, flat, soft corners),
G dark and G white (modern, rounded). Independent controls: component style (bevel, flat, soft,
outline), corners (square, soft, round), spacing (compact/comfortable), text size 85–150%, projects
layout (grid/list), Restore defaults. Implemented as attributes on `<html>` (`data-theme` always
`dark|light`, `data-skin`, `data-controls`, `data-corners`, `data-density`) that only swap tokens.
Language preference per account.

**Documentation** (`/docs`): searchable in-app chapters (every word must match), filtered by what the
reader may open (clients never see internal chapters), with screenshots and keyboard tables.

## 6. Entities workspace (`/entities`)

A resizable three-column browser plus a right inspector dock (Ctrl+E enlarges the browser):

1. **Entities column:** virtualized cards (72px, 56px thumbnail auto or manual, type badge, tag chips,
   link count). Breadcrumb path (Backspace goes up), double-click a folder to enter. Search by
   name/tag/type, filters by type, department, tag; sort. **New entity** (beside the search; also
   right-click): name, type chosen from the project's entity types; the type's department preset is
   added and can be edited before creating. New folder. Right-click: Rename, Show Entity… (dialog with
   description and a typed key/value data table; rows deleted by right-click), Add department,
   Promote folder to entity, Folder settings (name, image, access, colour that paints the folder
   background), Reveal in file manager, Delete (to trash). Drag an entity onto a folder or onto the
   breadcrumb to move it (folder and files move after confirmation). Ctrl/Shift+click multi-select →
   "Link selected to…" / "Link from…".
2. **Departments & tasks column:** the entity's departments and their tasks; "+" adds a department
   (from the project list, or a quick field that creates one; "New department" opens Settings).
   Right-click: New task, Manage default tasks, Remove department, Delete task. Creating a department
   on an entity creates its default tasks.
3. **Products & scene files:** one product per task. Top: **MASTER** pinned first (auto-starred on
   the first publish `v0001`, `master.json` mirrored atomically), then `vNNNN` versions with comment,
   author, date. Right-click: Set as MASTER, Set as entity thumbnail, Treat sequence as UDIM/frames,
   Submit for review, Share for review, Download, Reveal, Delete to trash. Publishing (drop OS files,
   or publish selected scene files) copies files immutably into the next version under a per-product
   lock. Bottom: **Scene files explorer** for `<task>/scenefiles/`: live updates over SSE
   (`watchfiles`), grid/list, Back/Forward/Up, Ctrl/Shift/marquee select, F2 rename, Del to trash,
   drag-and-drop moves and uploads, new folder, flat original extension badges (overridable icons in
   `data/icons/<ext>.png|svg`). Double-click media opens it in the viewer; double-click a DCC file
   launches it through the local backend (browsers block `file://`).

**Inspector dock:** Entity tab (thumbnail auto/manual/reset, tags, departments, data table, links:
direct **Uses** / **Used in** with type and link-type badges, indirect links up to depth 3 "via …",
"+ Uses…" / "+ Used in…" pickers, **Suggest deps…** preview → apply); Structure & Info (metadata,
SHA-256, searchable); Annotations list; and the shared **Task** panel when a task is chosen.

**Entity links:** directed acyclic graph `source → target` ("source is used in target"); unique per
(source, target, link_type); self-links 400; any cycle 409 (BFS); archived entities keep their links.
**Dependency templates** (`upstream department/task → downstream department/task, threshold, enabled`)
suggest task dependencies across linked entities up to `link_dependency_depth`; the preview marks
`already_exists` and `would_cycle`; apply inserts them in one transaction (`from_entity_link=true`),
re-evaluates WTG and audits. Tasks can be filtered with `include_linked_entities=true`.

## 7. Tasks and workflow

**Statuses:** `WTG` waiting on dependencies, `RDY` ready, `IP` in progress, `RTK` retake, `P_LEAD`,
`P_SUP`, `P_CLIENT` pending review, `APP` approved, `HLD` on hold (remembers `status_before_hold`).
- WTG → RDY automatically when every blocking upstream meets its threshold (`APP`, `PUBLISHED`,
  `ANY_STATUS`), or by `task.status.force`. An upstream regressing does not demote downstream tasks;
  they get `blocked_upstream=true`.
- RDY/RTK → IP (`task.status.start`, sets actual start).
- Submit IP/RTK → first enabled stage of `needs_lead_review → needs_sup_review → needs_client_review →
  APP` (`task.status.submit`). If `require_version_to_submit`, a published version is required.
  Entering P_CLIENT shares the version with every company in `task_shares`.
- Approve with the stage permission; the director may approve all three stages; producer/admin
  approving P_CLIENT act `on_behalf` of the client (logged). Reaching APP sets
  `approved_version_id`, actual finish, and re-evaluates downstream WTG.
- Retake (P_* → RTK) and Reopen (APP → RTK) need a comment, increment `retake_count`, clear actual
  finish, add a `TaskReview(decision=retake)`.
- Hold/Resume (`task.status.hold`). Every change writes `task_events`.
- Priorities `normal | high | stopper`; complexity rating; `bid_hours` stored in hours, `bid_days =
  round(bid_hours / hours_per_day, 2)`; time logs recompute `logged_hours` atomically.
- Rollup for a department cell: any RTK → RTK; else any P_* → that P_*; else all APP → APP; else all
  non-APP are HLD → HLD; else the lowest of WTG < RDY < IP.
- Comments with visibility (§4), replies, `@username` mentions, media comments linked to a version,
  file, annotation and frame. Task codes follow `task_code_pattern`.

**Tasks page (`/tasks`)**: a view switcher (only the views the person may use) and a shared filter bar
(department, person, status, dates, search; saved views per user). All views share a resizable
**Task panel** on the right: status (with the allowed transitions), priority radios, complexity,
people per capacity, ideal and actual dates, bid hours, description, review flags, dependencies In and
Out (each with its own add), tags, comments thread (with "Share with client"), events, time logs,
activation-period warnings banner. Edits are kept until **Save**.

- **Grid:** virtualized table, column chooser, resize, multi-sort, inline permission-checked edits,
  CSV export; clients see reduced columns.
- **Matrix** (not for clients): rows grouped by folder path or entity type, a column per department
  with the rollup status, expandable into task sub-columns; TSV copy/paste with dry-run preview, atomic
  commit and Ctrl+Z undo; "Include linked".
- **Gantt** (`views.gantt`): custom SVG timeline, virtualized; groupings Entity path, Department, User,
  Company, Status, Priority, None; zoom Day/Week/Month (a "Gantt zoom" group with zoom in/out);
  non-working day shading; planned vs actual bars; orthogonal dependency arrows (violations red);
  drag to move, drag ends to resize; dropping on a User/Company group reassigns after confirmation;
  **Push dependents** cascades (downstream tasks keep their length in working days and land on working
  days; impossible moves are refused with a message: before an upstream, a task you can't edit, a
  loop); `enforce_dependencies_in_gantt`; selection = solid yellow border, linked bars and arrows
  dashed yellow, Esc or empty click clears; undo/redo. **All Gantt edits go to the personal draft**
  (§8). Milestones drawn as yellow rhombuses with a vertical guide (deliver = larger, filled;
  milestone = outlined; done = dotted; "!" marks late tasks); create with "+ Milestone" or
  double-click the timeline, edit by double-click or context menu, drag to move.
- **Workload** (`views.workload`): per-artist daily or weekly heatmap of `planned hours / capacity`
  (5 heat steps + numeric %); date range, department, company filters; group by department or
  company; click a cell for the contributing tasks; collapsible "Unscheduled tasks". Only `artist`
  assignments count. Past days use logged hours; from today to the ideal finish, the remaining
  `max(0, bid − logged)` is spread evenly over the person's working days and over the assigned artists.
  Capacity per day: exception, else weekday hours, else 0 outside activation periods; bookings on
  a zero-capacity day show as over capacity.
- **Kanban** (`views.kanban`): 9 columns WTG..HLD, optional department or person swimlanes, drag to
  transition (asks for a comment or version when needed).
- **Review Queue:** tasks waiting for the caller's decision, oldest first (or newest, or by
  department), left colour warns after 1 and 3 days; thumbnail/View opens the version in the viewer;
  Approve, Request changes (comment required), Hold — only the allowed buttons appear; right-click
  hides a task from the queue.
- **Confo** (§9, not for clients).
- Task creation dialog ("Add required task" in empty states): entity, department, name, priority,
  assignee and capacity, dates, bid.

**My user (`/me`):** three resizable columns (widths persisted; stack on narrow screens): Profile
(name, email, timezone, photo, password, language, working-hours summary + **Edit my hours**,
preferences), **My Tasks** (filter `All | I DO | I LEAD | I SUPERVISE`; Start, Log hours, Submit for
review, Approve, Retake, Open in viewer, Open task folder), Task detail / review queue.

## 8. Scheduling: people time, periods, drafts, versions, milestones

- **Working hours:** per user, per weekday, several intervals (minutes), an IANA timezone, and
  exceptions (day off or special hours). Without custom hours a user follows the project calendar
  (working days, 09:00 start, `hours_per_day`). `PUT /users/{id}/work-hours` validates HH:MM, start <
  end, no overlap (errors shown inline, Save disabled), timezone; saving recomputes
  `daily_capacity_hours` as the average over working days. The editor shows one card per day (wide
  enough for a whole interval row), "Add <day> interval", remove buttons, "+ Add exception",
  "Reset to project default", and "Nh / week". People edit their own on /me; others need `user.manage`.
- **Activation periods:** for a department, company or user; no periods = always active; CRUD needs
  `user.manage` or `task.edit_schedule`; `GET /schedule/warnings` lists tasks whose dates fall outside
  the periods of an assignee, the department or the assignee's studio (warnings only).
- **Draft:** one private server-side draft per user, surviving reloads. Changes: task dates,
  assignments, milestone and activation-period create/update/delete. Changes to the same item merge; a
  create then delete cancels out; each keeps the live values from when it was first touched. Draft
  bar "DRAFT: N changes": review and revert each, discard all, **save as version** with a required
  comment, showing differences and conflicts first (409 with the fields unless "overwrite"). Draft
  bars show a dashed border and ✎.
- **Schedule versions:** saving applies everything in one transaction (task events source `schedule`)
  and stores an immutable snapshot `S0001…` (dates, assignments, milestones, periods) with author,
  date, comment and diff summary; an empty draft creates a baseline. Versions panel: current marker
  (newest identical to live), star one baseline, compare any two of version/`live`/`draft`, **jump**
  (turns the differences into a new draft; nothing live changes). Scoped users only see and save their
  tasks. Clients: 403.
- **Milestones:** name, date, kind `deliver | milestone`, optional single target (department, user,
  entity, task, company), note, status, `client_visible`; `late_task_ids` = target tasks finishing
  after the date. Clients see shared milestones only, without task ids.
- **Calendar data and exports:** `GET /calendar` returns the scoped data in one round trip (needs
  `views.calendar`, not for clients); `POST /exports/xlsx` renders exactly the rows the browser shows
  as a styled workbook (XlsxWriter, streaming).

## 9. Confo grid

A spreadsheet of entities × user-defined typed columns. Column types: text, integer, decimal (accepts
`3,5`), yes/no (yes/no/sí/x/1/0), single select, multi select (`a, b` or `a; b`), date (`YYYY-MM-DD` or
`DD/MM/YYYY`), URL, user (username, full name or id), colour (`#rgb`/`#rrggbb`), entity reference (path,
unique name or id). Validation: required, min/max, pattern, max length; default value shown and
exported. Values stored typed (one column per storage kind, multi-select items in their own table; no
JSON blobs).

Editing: typed in-cell editors, Excel-style paste (block, or one value into every selected cell),
Delete clears, undo/redo (each step goes to the server, so it is permission-checked and audited as
`confo.cells.update` with before/after). Every batch is all-or-nothing; rejected cells get a dashed
outline, "!" and a tooltip. Columns: create, edit, rename key and label, reorder by drag, soft delete,
restore within 30 days, then automatic purge or "Delete forever"; a type cannot change while values
exist; `edit_roles` per column. Grid: group by path, type or none (collapsible), sort, per-column
filters, search, range selection, TSV copy, hide/unhide rows and columns, freeze 0–3 columns, resize,
saved views (kind `confo`), last layout remembered.

CSV export of the filtered view (visible columns, UTF-8 BOM, cells starting with `= + - @` escaped).
CSV import (comma/semicolon/tab, ≤10 MB, ≤20,000 rows): rows matched by id/uuid, then path, then
name (overridable); header mapping suggested and editable (can create typed columns); preview shows
matched / unmatched / ambiguous / duplicate / to-create rows and cell errors with a downloadable
report; commit is all-or-nothing; empty cells leave values unchanged; "Create entities for unmatched
rows" needs `entity.manage` and is rolled back if the value write fails.

Permissions: view needs a task scope other than none/shared (clients 403; scoped users see only
entities with a task they can see); edit needs `confo.edit` and the column's roles; managing columns
needs `confo.edit=all`.

## 10. Rules engine

Declarative, never executes code. Triggers `entity_created`, `task_created`, `link_created`, `manual`.
Rules run in `(sort_order, created_at, id)` order; later rules override earlier rule-sourced changes;
manual assignments and user-edited fields are protected unless `override_manual`. Conditions are an
AND/OR tree up to depth 2 on `entity.name`, `entity.type`, `entity.tags`, `entity.path`,
`entity.uses.name`, `entity.used_in.name`, `entity.uses.type`, `department`, `task.name`, `task.code`
with operators `= != contains starts_with in matches > >= < <=`. Natural comparison splits
`(prefix, integer suffix)` and only compares equal prefixes (`sh041 > sh040`, `sh1000 > sh040`).
Regex: ≤256 chars, rejects nested catastrophic quantifiers, 50 ms timeout. No conditions = always.
Actions (optionally narrowed to a department and task name): `assign` (capacity, user,
override_manual), `set_priority`, `set_bid_hours`, `set_review_flags`, `set_ideal_dates`
(start offset, duration, base date), `add_tag`, `add_dependency` (scope same/uses/used_in, upstream
department/task, threshold; cycle-checked). **Preview matches** and **Apply to existing tasks** share
one planner, so the preview ("Preview Matches (N tasks, M changes)") equals what is applied and marks
`skipped_manual`. Rule changes are logged with `acted_as = rule:<name>`. Editor UI: add/delete
conditions, subgroups and actions, reorder by drag or keyboard, inline validation.

## 11. Cost control

Money is **integer cents** everywhere so every view and export adds up exactly. One **cost scope** per
(project, studio) with a total budget and a master version.
- **Access:** Admin/EP everything; Producers: projects they belong to, only their home studio, unless a
  `cost_company` grant opens another; a `cost_tab` deny hides one tab; `cost_read_only` accounts.
- **Financing sources:** name, origin (public/private), expected and granted amounts, notes, incentive
  (base, %, claimed), bindings, and **dates** each with **requirements** (kind, target department or
  entity, required status, optional `depends_on`). A requirement is met when every task of the target
  has the required status or APP (no tasks = not met). Date alert: **red** when near (14 days) or past
  and unmet; **yellow** when waiting on another unmet requirement; red wins; no alert far away.
  Periodic job raises `cost_alert` notifications.
- **Spending items:** types `one_time`, `limited` (total spread over the period), `periodical`
  (monthly amount × months); start/end, paid flag, description, tags, optional task link,
  **eventualities** (dated deltas with reason) and attachments. A limited cost splits evenly by
  calendar month with odd cents first. `POST /cost/preview` shows "New total" while editing.
- **Cashflow:** month by month with cumulative totals, no gaps; a month Gantt where you drag a
  limited cost (total stays), resize a periodical one (monthly stays), move a one-time cost (only
  moves). Dates save only if the row did not change meanwhile (409 otherwise, via `rev`).
- **Import:** CSV, XLSX or PDF tables → parse → column mapping → preview with errors and duplicates →
  commit.
- **Saves:** versions to compare (diff), restore, set as master.
- **Exports** per tab: CSV, Excel, PDF and a full PDF (rendered with headless Edge/Chrome/Chromium),
  totals identical to the screen.
- **Project cost page** (`/cost`) tabs: Graphs, Budget & Financing, Spending, Cashflow, Saves, plus
  Totals for supers when several studios share the project. Excel paste into the grid.
- **Executive cost** (`/costs`, supers): all projects and companies together: by project, company,
  share of production, financing plan, sources and costs; selectable charts readable with arrow keys;
  export.
- **Studios** (`/studios`, supers): name, colour, logo, import; per project **shares** (percentage of
  each studio).

## 12. Review links (sharing with guests)

`/share` (needs `share.create`): create a link with chosen versions/files (ordered, titled, with a
comment and related items), optional password, expiry, allow comments, allow download; invite by
email; extend; revoke; read guest comments. A link shows at most what its creator can see at the
moment it is opened and stops 7 days after creation regardless of the stored date. Guest page
`/review/:token`: enter name/email (and password) → a guest session for that link only (no app
session) → watch media in a reduced viewer and comment at a time (video) or page (PDF). Guest
comments appear on the file for the team; notifications `guest_comment` and `share_expiry` (warning
before expiry). Separately, tasks and versions can be shared with client companies
(`task_shares`, `version_shares`) from the task panel ("Share with client").

## 13. Notifications

Types: `comment, status, dates, assignment, mention, guest_comment, share_expiry, cost_alert`. Created
after the commit, filtered with the same rules as the API, and checked again when the inbox is read.
Per-account preferences per type and per project; watch/unwatch any entity or task. When someone
changes task dates, a dialog asks whom to notify. Inbox (`/notifications` and the bell): open the
item, mark one or all read, unread count. Email via SMTP (Settings > Email, Gmail app passwords work;
"send test"), with mail rules for which events send email.

## 14. Media viewer (`/viewer` and inside Entities)

Layout: two-row **viewer topbar** (row A: input colour space, display, channel, zoom, pixel grid,
background, clipping, false colour, bypass, 3D controls, full screen, share; controls that do not fit
go under "»"; row B: Ev, G, Sat, Hue sliders with number fields and individual resets, pen colour
swatch; "More viewer controls" when narrow), a vertical **tool strip** in grouped wells (Navigate,
Select, Draw, Style, History, View, Scope, 3D), the canvas, a status bar, a bottom **LayerStrip**, and
an annotations/inspector panel on the right.

**Shared WebGL2 colour pipeline** for images, video frames and frozen 3D captures (float32/float16 or
8-bit textures): decode → input transform (detected or overridden per file: Linear sRGB, sRGB,
Rec.709, ACEScg, ACES2065-1, Display P3, Raw) → exposure `rgb *= gain * 2^stops` → saturation
(Rec.709 luma) → hue rotation around the grey axis → gamma → display transform (sRGB, Rec.709,
Rec.2020, Display P3, Linear, Raw, or a baked OCIO 3D LUT from `GET /colorspaces/lut?src&dst&size`
9/17/33, cached) → channel isolation (RGB, R, G, B, A, Y) → clipping/false colour (<0, >1) → bypass
(`S`). Zoom fit to 6400%, nearest filtering above 200%, pixel grid ≥800%, per-pixel values ≥2400%,
pixel inspector (source floats and display 8-bit/hex), Alt+drag region statistics, live RGB/luma
histogram in Structure & Info.

**Formats (backend handlers produce probes, proxies, float buffers and artifacts; results cached by
content hash; long work runs as jobs with SSE progress and cancel):**
- Images: PNG, JPG, WEBP, GIF/WebP animated (frame stepping), TIFF (pages), EXR (multipart AOVs via
  float buffers), HDR/PIC, DPX, TGA, tiled/mipmapped TX/TEX (tile pyramid
  `/artifacts/{id}/tiles/{level}/{tile}`, clean notice for unreadable variants), PSD/PSB (layer tree,
  groups with eye toggles and breadcrumbs).
- **LayerStrip:** EXR AOVs, PSD layers, TIFF pages and UDIM tiles as 128×128 sprite atlases
  (`layer_thumbs`, `udim_tiles`; float data auto-normalized 2nd–98th percentile); `[` / `]` step;
  S/M/L thumbs; collapsible and resizable.
- **UDIM:** detection of `name.1001.ext`, `_1001`, `-1001`, `<UDIM>` and Mari `u1_v1` (`tile = 1001 +
  (u−1) + 10(v−1)`); scoring vs frame sequences (+10 Mari, +3 texture path keyword incl. user
  keywords from Settings > Detection, +3 map-name keyword, +2 sparse set, +1 uniform size, −4 long run
  above 1010, −3 shot/render context; ≥0 → UDIM; numbers outside 1001–1999 force frames); badge
  "UDIM (auto)/Frames (auto)" with one-click override stored per file and never overwritten. UV mosaic:
  each tile one 1×1 UV cell, streamed independently, Ctrl+click tile subsets, status bar
  `UDIM <tile> UV(u,v) (px) src[...] #hex`, annotations in `coord_space="uv"`.
- **Image sequences** (`name.####.ext`) and **video** (MP4, MOV, MKV, AVI via all-intra proxies,
  frames from `/files/{id}/sequence/{frame}`): timebar with adaptive ticks and annotation markers,
  synchronized audio waveform strip, transport (Space, J/K/L, ←/→ with Shift ×10, Home/End, I/O),
  current frame field.
- **Audio** (WAV, AIFF, MP3, AAC, M4A, FLAC): dual-channel peaks, FFT spectrogram toggle, L/R meters,
  sample rate and channels, range annotations.
- **Timelines** (EDL, FCP XML via OpenTimelineIO): tracks and clips.
- **3D** (glTF/GLB, OBJ/MTL, USD/USDA/USDC/USDZ converted to GLB): Three.js, 1.2× bbox framing,
  infinite decade-subdivided ground grid, shading Shaded/Flat/Wire/Shd+Wire/Normals/Depth/Unlit,
  Persp/Ortho, background Default/Black/White/Gray/Gradient, front/right/top views, Alt+left orbit,
  Alt+middle pan, `F` frame selection, `A` frame all, glTF animation playback, material textures
  inspectable in 2D, `Tab` freeze to 2D and back, a world-space **annotation plane** (default at the
  bbox midpoint, editable distance, new annotation on camera change, Jump camera), or draw on surfaces.
- **PDF** (pypdf + pdf.js): page strip at the bottom (`Page n`, current page marked, Next page),
  text selection, multi-page search ("N page matches"), highlight, draw and notes (doc notes with
  replies, resolve, private/project visibility), export the annotated PDF
  (`/files/{id}/annotated.pdf`).
- **Spreadsheets** (XLSX, CSV): sheet tabs, virtualized grid with multi-sort, filters, range stats,
  inline edit, TSV copy; notes attached to a picked cell; annotated XLSX export. JSON and YAML as a
  collapsible tree with raw toggle.
- SHA-256 and metadata in Structure & Info; Download; per-file colour-space override (`PATCH
  /files/{id}`).

**Annotations:** tools Pan (V), Rectangle (R), Ellipse (O), Free draw (B), Closed shape (P), Eraser (E),
Laser (L; fades in ~1.5 s, never saved); right-click the canvas for pen opacity, size and colour;
undo/redo per stroke (Ctrl+Z/Ctrl+Y); clear; show/hide (H); frame scope (current, range with in/out
fields). Annotations are vector JSON with author, visibility (internal/client) and frame range, with
revisions and soft delete. The annotations panel ("Annotations N") lists drawings and messages of the
file; choosing one jumps to its frame/page; right-click: Jump to Annotation, Delete Annotation; Enter
sends a message; export JSON; **Post to task** (media comment with thumbnail and frame deep link).
Keyboard help on `?`.

## 15. Launching programs

Settings > Applications maps extensions (`.hip .ma .mb .blend .nk .psd .spp` …) to executables with an
argument template `{file}`; **Autodetect** scans standard install paths and PATH and proposes entries
without saving. `POST /projects/{P}/launch` and `/reveal` run only on loopback, only for files inside
the project root, with `Popen(argv, shell=False)`. Only Admin/EP may change launchers and shared UI
preferences; others may only write their own review marks.

## 16. Settings (`/settings?section=…`)

Eight panels whose sections are tabs; sections about a project show a project selector (choosing one
makes it active). Each section is shown only to who may use it, and the API checks again. Clients see
only GUI.

| Panel | Sections (who) |
|---|---|
| Users & permissions | Users (`user.view`): list + editor with account, role, power, studio, password reset, welcome email, departments, company and linked companies, working hours, activation periods, projects; New user (username, display name, email, temporary password, projects). Members & permissions (`user.manage`): members × permissions matrix with allow/deny. Roles (`role.manage`): permissions matrix with search, group, "only differences from default" (`*`), Clear filters; capacities matrix. Role limits (supers): capabilities per role. Minimum levels (`role.manage`). Team time (`user.view`): project working time and weekly load per person |
| Companies & studios | Companies (`user.view`): master list grouped Studios/External/Clients/Groups, side panel with name, code, kind, colour, logo, departments, members, periods, dated comments. Studios (supers). Shares of the project (supers) |
| Departments & tasks | Departments: search, inline add (Enter), rename, short code, colour, drag order, archive/restore, Periods…, people and companies, department × company matrix. Entity types (types + department presets). Default tasks (per department, reorderable, review flags, priority, bid, complexity). Dependencies (templates). New projects (supers): default departments |
| General | General (supers): title, description, colour, cover, status. Production (`role.manage`): hours per day, working days, task code pattern, require version to submit, enforce dependencies, link depth, styled exports. Paths (supers): project folder paths. Rules (`rules.manage`) |
| Audit & database | Audit of the project (`role.manage`), Audit of everything (supers), Database (Admin with `admin.db`): read-only table browser with redaction, optional SQL console |
| GUI | Appearance (everyone) |
| All projects | Project list and lifecycle |
| Programs & system (supers) | Applications, Detection (UDIM keywords), Calendars & Gantts, Email (SMTP, test, mail rules) |

**Database viewer:** opens `project.db` with `mode=ro`, `PRAGMA query_only=ON` and an SQLite
authorizer allowing only SELECT/READ/FUNCTION/RECURSIVE; every column whose name looks like a password,
token hash, CSRF token, secret or API key returns `SQLITE_IGNORE` and shows `[REDACTED]`, whatever
alias is used. SQL console disabled by default (checkbox "Enable read-only admin SQL console"), single
SELECT/WITH, 5 s timeout, 1,000 rows, every query audited.

## 17. API surface

All routes under `/api/v1` (plus `/healthz`, `/readyz`). `{P}` = project uuid. Errors are JSON
`{code, message}`. Implement at least:

- **Auth:** `GET /auth/bootstrap`, `POST /auth/setup`, `POST /auth/login`, `GET /auth/me`,
  `PUT /auth/active-project`, `POST /auth/logout`, `POST /auth/change-password`,
  `POST /auth/forgot-password`, `POST /auth/reset-password`.
- **App:** `GET|POST /projects`, `POST /projects/open`, `DELETE /projects/{P}`, `GET /fs/browse`,
  `GET|PUT /launchers`, `POST /launchers/autodetect`, `GET /ui-prefs`, `PUT /ui-prefs/{key}`,
  `GET /icons`, `GET /icons/{ext}`, `GET /colorspaces`, `GET /colorspaces/lut`,
  `GET /jobs/{id}/events` (SSE), `POST /jobs/{id}/cancel`.
- **Directory** (`/directory`): projects list/get/patch, cover upload/get/delete, project studios,
  members (put/delete), studios CRUD + logo + import, accounts CRUD + welcome + reset password,
  folders and folder access, folder image, entity access, global settings, SMTP + test, mail rules,
  my language, capabilities, default departments, audit.
- **Cost** (`/cost`): scopes, tags, targets, financing, budget, sources CRUD, move source date, items
  CRUD, preview, paid, move, attachments, import parse/preview/commit, cashflow, versions + diff +
  master + restore, `export/{tab}.{fmt}`, `super/overview`, `super/export.{fmt}`.
- **Share:** `/share/links` CRUD-ish (create, invite, revoke, extend, comments),
  `/share/files/{P}/{file}/guest-comments`; guest `/guest/{token}`, `/enter`,
  `/items/{item}/{what}`, `/items/{item}/comments`.
- **Notifications:** list, unread-count, read, prefs, watch get/put.
- **Per project** (`/projects/{P}/…`): users (+ departments, avatar, reset password, work-hours,
  linked companies), companies (+ logo, departments, comments, members), roles (+ permissions),
  capacities, project settings, admin audit, task assignments, task shares, version shares,
  admin db tables/browse/query, departments (+ reorder, default tasks CRUD and reorder), reconcile,
  entities (CRUD, tags, data, thumbnail, departments), folders (+ promote), entity-departments
  (+ tasks), tasks (list, create, get, patch, delete, bulk, graph, transition, dependencies, links,
  tags, comments, events, time logs), workload, review-queue, my/tasks, saved-views, entity links
  (+ bulk, graph), suggest/apply dependencies, dependency-templates, rules (+ reorder, preview,
  apply), confo (grid, cells, columns CRUD/order/restore/purge/trash, import preview/commit),
  activation-periods, schedule warnings, milestones, schedule draft (+ changes, preview, save),
  schedule versions (+ star, jump, compare), calendar, exports settings and xlsx, task product,
  publish and publish upload, product master, delete version, download version and task, scene files
  (list, thumbnail, content, inspect, mkdir, upload, rename, move, delete, watch SSE), launch,
  reveal, files (inspect, patch, content, thumbnail, sequence frame, UDIM tile content, notes CRUD,
  annotated.pdf, sheets, annotated.xlsx, artifacts by kind), artifacts (content, atlas, tiles),
  annotations (CRUD, export), options (entity types/presets, minimum levels).

## 18. Configuration and operations

Environment (`ORGANUM_*` or `backend/.env`): `ENVIRONMENT` (production → Secure cookies),
`BIND_HOST` (default 127.0.0.1; non-loopback enables network rules), `PUBLIC_URL` (links in emails and
shares), `CORS_ORIGINS`, `APP_DB_URL`, `PROJECTS_ROOT`, `ICONS_DIR`, `STORAGE_ROOT`, `CACHE_ROOT`,
`PROJECT_DEFAULTS`, `SESSION_IDLE_HOURS` 8, `SESSION_ABSOLUTE_DAYS` 7, `REMEMBER_ME_DAYS` 30,
`LOCKOUT_MAX_ATTEMPTS` 5, `LOCKOUT_MINUTES` 15, `PERIODIC_SECONDS` 900 (share expiry and cost alerts;
0 = off), `CHROMIUM_PATH`, `OCIO_CONFIG_PATH`.

Launchers: `launch.bat` installs (`uv sync`, `npm ci`) and starts the API on 127.0.0.1:8000 and the web
app on 5173 (Vite proxies `/api` and `/healthz`); `launchnetwork.bat` serves the web app on the LAN,
keeps the API on loopback, checks initial passwords and offers to set new ones. Docker: non-root API
image, static frontend, optional PostgreSQL profile that requires `POSTGRES_PASSWORD` from the
environment and binds to 127.0.0.1. An admin guide documents install, first run, people and passwords,
network access, configuration, backups (stop the server; back up `data/app.db` and every project
folder), Docker, tests and troubleshooting.

## 19. Tests

- No password is ever written in code, tests, scripts or docs. Backend tests generate a random strong
  password per run; Playwright configs generate one per run (or read `ORGANUM_E2E_PASSWORD`) and
  write it to a git-ignored credentials file.
- Backend: unit tests for the resolver, cost math, availability, schedule overlay/diff/merge/conflicts,
  rules planner, UDIM scoring, workflow; API tests for every permission boundary and client/external
  leakage probes; migration up/down tests (PostgreSQL through testcontainers, skipped without Docker).
- Frontend: Vitest for models (cost, schedule, work hours, filters, layout) and components (DataGrid,
  LayerStrip).
- Playwright: an isolated fixture builder creates a test project and accounts in a dedicated folder
  and refuses to run anywhere else; specs cover every workspace above per role; a separate bootstrap
  suite runs the first-run flow on an empty folder that is wiped every time.

## 20. Delivery order

1. Foundation: storage, migrations, project create/open, reconcile, design tokens and component
   library, shell and themes.
2. Accounts, sessions, setup, roles, permissions, visibility resolver, settings framework, audit.
3. Entities, departments, tasks, products, publishing, scene files, launching.
4. Viewer: 2D pipeline and annotations, then layers/UDIM, 3D, time-based media, documents and data.
5. Workflow, comments, review queue, task views (grid, matrix, kanban), /me.
6. Scheduling: Gantt, workload, working hours, periods, drafts, versions, milestones, exports.
7. Entity links, dependency templates, rules, Confo.
8. Cost control, review links, notifications and email.
9. Documentation panel, admin guide, security review, full test suites.

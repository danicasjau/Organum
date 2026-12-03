# ORGANUM: integration prompt for the coding agent

## 0. Ground rules (read first)

ORGANUM is an already working web app (routes such as /entities, /tasks, /users, a React task grid, Settings with a left rail, topbar). **Modify the current repository; do not rewrite it.**

1. Before coding, inspect the repo: stack, router, auth (if any), DB/storage, the task grid component, the Settings GUI, the topbar, and the entity viewer. Write a short `docs/INTEGRATION_AUDIT.md` listing what already exists for each numbered section below (done / partial / missing) and only build the missing parts. Reuse existing components (grid, settings layout, form controls, theme) instead of creating new ones.
2. Follow the existing stack, code style and visual language (dark DCC look, paper-like controls, small radii). If a backend is absent, add one in the stack the repo already points to; otherwise keep the current one.
3. Work in the order of the sections. After each section: migrations, seed data, tests for permission logic, and a manual test checklist in `docs/`.
4. Every permission check is enforced **in the backend**. Hiding things in the GUI is never enough. Every list/query endpoint filters by the caller's permissions.
5. Terminology (fixed): **Studio = Company** (one concept; the UI label is "Studio", the Cost Control label is "Production company" and maps to a Studio). **Project** belongs to one or more Studios (production companies). Users belong to exactly one home Studio and may be granted projects outside it explicitly.

---

## 1. Data model

New or extended tables (adapt names to the repo's conventions):

- `studios(id, name, color, logo, created_at)`
- `projects(id, title, description, color, cover_image, status[active|archived], folder_paths JSON, created_at)`; `project_studios(project_id, studio_id, share_pct)`
- `users(id, username UNIQUE, password_hash, display_name, email, role, power INT, studio_id, active, must_change_password, last_login)`
- `project_members(project_id, user_id, role_override NULL, extra_permissions JSON)`
- `permission_grants(id, subject_type[user|role], subject_id, resource_type[project|entity|folder|cost_company|cost_tab], resource_id, effect[allow|deny], level[view|comment|edit|admin])`
- `project_departments`, `project_roles` (per-project lists, defaults copied from global Settings)
- `audit_log(id, user_id, action, resource_type, resource_id, diff JSON, ts)`
- Entities and folders get `visibility` (`inherit|restricted`), `type`, and folder fields `color`, `image`.
- Cost, share and notification tables are described in their sections.

### Roles and power
Roles: `Producer, Director, Executive Producer, Admin, Artist, Writer (display "Guionista"), Lead, Supervisor`.
- **Role** = default capability set (editable matrix in Settings, Admin only).
- **Power** = integer 0-100, used for (a) tie-breaking when two rules conflict, (b) the right to drag dates in calendars and Gantts (threshold configurable), (c) who can edit whom in the user panel (a user can never edit someone with equal or higher power, nor grant a role above their own).
- **Project/folder/entity grants** can *grant or hide* inside a project. They never exceed the role's capability cap, except for Admin / Executive Producer, who bypass all checks and see all studios and data.
- Resolution order: explicit `deny` > explicit `allow` > project membership role override > role default. Cache nothing in the client that is not re-validated server-side.

---

## 2. Authentication and user administration

- Login page (username + password), session or JWT in an httpOnly secure cookie, CSRF protection, logout, "remember me" optional.
- Passwords hashed with argon2id (or bcrypt cost >= 12). Rate limit and temporary lockout on repeated failures. `must_change_password` on first login and after admin reset. Password policy (min length 10). Password reset by admin (temporary password), and by email link if SMTP is configured.
- Seed one Admin on first run from environment variables; never ship a default password.
- **Users panel** (extend /users): list with photo, username, role, power, studio, assigned projects, active tasks count, assigned companies. Admin and Executive Producer see all users and studios; others see only users of their projects. Detail drawer on the right: edit role, power, studio, projects, per-project role override, per-project permissions, active/disabled, reset password. All changes written to `audit_log`.
- A user's "tasks" and "companies" fields are derived (read-only) from assignments, not typed.

---

## 3. Projects window, active project, Project Settings

### 3.1 `/projects` (first screen after login)
- Grid of project cards: cover image, title, color band, studios, status, my role. Filter chips: **All active / My projects / Archived**.
- Visibility: normal users see only projects they are members of; Admin and Executive Producer see all.
- Cover image: drag & drop upload (Producer, Executive Producer, Admin of that project). If none, auto-generate a cover from the project color + initials (no AI generation). Crop to a fixed ratio on upload.
- Click a card -> sets the active project and goes to /entities. Remember the last active project per user.

### 3.2 Topbar
- Next to the ORGANUM logo/title: the **active project name** (colored dot + title). Next to the user menu: a **project dropdown** with search, "My projects", "All active projects" mode, and "Back to /projects".
- Mode semantic: *Single project* (default) filters everything by the active project. *All my projects* / *All active projects* (the latter only for Admin and Executive Producer) aggregates.
- Topbar items, in order: Entities, Tasks, Users, **Project Settings** (Admin/Executive Producer only), **Cost Control** (see 4 for visibility), Share, Settings, Notifications bell, user menu.

### 3.3 Entities and Tasks under the project mode
- /entities root: one main folder per project (the project color/image shown), and inside each the `01_Production` tree. In single-project mode, jump directly into that project's `01_Production`.
- /tasks: grid of tasks with a **Project** column/label (colored chip). Filter by project in aggregate modes.

### 3.4 Folder and entity permissions (inside `01_Production`)
- Folder settings dialog: name, color, cover image (upload), visibility (inherit / restricted), and a per-user and per-role list with `view / comment / edit / hidden`.
- Entities have a `type` (existing types plus **Document**: PDFs such as financing/ICEC dossiers, production scripts). Documents can be marked `cost_sensitive`, which requires Cost Control access to view.
- Hidden items must be absent from lists, search, notifications and share links of unauthorized users.

### 3.5 Project Settings (Admin and Executive Producer)
Reuse the Settings layout: left rail with the list of projects (click to switch), and sections per project:
General (title, description, color, cover image, status), Studios (assign production companies and % share), Departments, Roles, Paths (folder paths), Members and permissions (matrix reusing the users panel components), Appearance. Global Settings and Project Settings share one component with a scope switch (Global / Project X). Changes are audited.

---

## 4. Cost Control

### 4.0 Access
- Tab "Cost Control" in the topbar. Executive Producer and Admin: all projects and companies. Producer: only projects/companies where they are members. Other roles: no tab, and the API returns 403. Optional per-user read-only flag.
- Top controls: company selector (multi, default = production companies of the active project) and project selector.
- Four sub-tabs: **Budget & Financing, Spending, Cashflow, Saves**. Data model per `(project, company)` scope.
- Every sub-tab has export: **CSV, Excel (.xlsx), PDF**. Excel/CSV/PDF are generated on the backend. Also one "Download full PDF" button that renders all tabs with the website's look (server-side HTML template rendered to PDF with headless Chromium or WeasyPrint, whichever the repo can run).

### 4.1 Tab 1: Budget & Financing plan
- Header: total budget as a plain editable number.
- List of money sources with an "Add source" button. Columns: name, origin (public/private), expected, granted, difference, next important date, alert icon (red = requirement needed; yellow = blocked by another requirement), file button (jumps to the bound entity in /entities).
- Clicking a row opens the edit drawer: name, expected, granted, origin, important dates (each date can have requirements), notes, bindings (entity / task / department / user), delete (with confirm).
- **Requirement** = link to a department or product (entity) + required status (default `Approved`, or any chosen status). The date is "satisfied" only when all requirements reach their status; if the date is near/past and unsatisfied, the alert is red; if a requirement depends on another unmet requirement, yellow.
- Fiscal incentives: per source set `public/private`, and an incentive % defined per Producer/company; show incentive base, amount, claimed and **% left to claim**.
- Footer: grand total expected and real (granted), % public vs private, % incentives left to claim.
- **Financing Gantt**: a timeline under the list showing each source's important dates and requirement windows (bars from start to deadline), color by origin, red/yellow markers for alerts. This is the "financing plan Gantt" and it is read-write only for date edits that follow the permission rules.

### 4.2 Tab 2: Spending
- Grid using the **same React grid component as Tasks**: sortable, filterable, column selection, copy/paste like a spreadsheet, CSV/Excel-like behavior.
- Columns: paid (checkbox), name, start date, tags, amount (plus type, end date, monthly cost, projected, new total as optional columns).
- Filters: date/period and tags (dropdown with search box and checkboxes, multi-select). Toggle "Scope: this company / all my companies".
- Cost drawer (new or existing): type = **one-time** (one date), **limited time** (start-end period and a total amount), **periodical** (start, end, cost per month; total = monthly x months, auto-calculated). All types: tags, description, attachments (pdf/png). **Eventualities** list: add or deduct an amount, with reason and attachments.
- Totals: *projected total* (base + eventualities) and *new total* shown beside it whenever numbers change in the unsaved draft.
- Tags: typeahead dropdown plus free-text creation. Defaults: initial investment, one-time pays, rent, bills, salaries, preproduction phase, production phase, postproduction phase, marketing. New tags are persisted to the shared tag list.
- Import: CSV, Excel and PDF tables. Flow: upload -> parse -> **column mapping preview** (mapping dropdowns, row-level errors, duplicates) -> confirm. PDF import uses table extraction and always goes through the preview. Export in the same three formats, all tables included.

### 4.3 Tab 3: Cashflow per month
- Calendar/Gantt by month. Periodical and limited-time costs are bars that can be dragged and resized; one-time costs are markers that can only be moved. Real-time recalculation: resizing a limited-time cost redistributes its fixed total evenly over the new period; resizing a periodical cost keeps cost/month and recomputes the total.
- Also shows the important dates from 4.1 as markers (not resizable).
- Tag filter (same component as tab 2).
- Last two rows: "Spent in the period" and "Cumulative from start". Export CSV/Excel/PDF.
- Date-dragging requires the power threshold from section 1.

### 4.4 Tab 4: Saves
- "Save as draft" snapshots the whole cost state (sources, costs, eventualities, tags used) as a version: `current` (working state), `draft/new`, `old`. Versions are immutable once saved.
- On save, show a **diff**: added/removed/changed items and fields, totals before/after. Show **conflicts**: a cost or important date outside the date range of its linked task/requirement, requirements that can no longer be met, and overlapping edits by two users.
- Any version can be set as **master** (one master per project+company scope, only Producer of the scope / Executive Producer / Admin). Changing master is audited. Restoring an old version creates a new draft.

---

## 5. Super Admin Cost Control (Admin and Executive Producer only)

- Separate top-level tab. No company/project filter by default; optional filters are allowed but off.
- Shows all projects, studios and users' cost data: per project and per production company totals, expected vs granted, spent, remaining, incentives, plus **share of production by production company** (%, chart). Includes full spreadsheets for every project (read-only grid with all tabs' data) and exports (CSV/Excel/PDF).
- Includes the financing Gantt across all projects.

---

## 6. Entity viewer: PDF annotation and Excel/CSV viewer

- PDF viewer (pdf.js or the library already used): text selection, **highlight in colors**, free-hand drawing, text notes and threaded comments anchored to page and position. Annotations stored server-side per user/version (JSON overlay), with author, timestamp, color, resolved flag, and visibility (private / shared with project).
- "Download edited PDF": backend produces a PDF with annotations embedded (standard PDF annotations, or flattened if the user chooses).
- Excel/CSV viewer: read-only grid with cell selection, cell highlights (colors) and cell comments stored the same way, exportable.
- Permissions: view / comment / edit as per entity permission; hidden entities never expose annotations.

---

## 7. Share, playlists and guest review links

- New route **/share** (topbar next to Settings) and a "Share" button on every entity header (opens the same dialog prefilled with that entity).
- A **Share link** = playlist (1..n entities of any type: images, video, PDF, scripts, scenefile previews) + options: title, per-item comments, **allow comments on/off**, password (required for guests), expiry date (max 7 days from creation, enforced server-side), allow download on/off (default off), "copy link" before sending.
- Player view for guests: item list, viewer by type, timeline comments for video, comment panel. Items can be **linked to each other** (related items) and shown in a side list.
- Guest entry: link + password, then name and email (so comments are attributed). Guests have review privileges only (view + comment), never access to anything else in the app. Links are unguessable (>= 128 bit token), hashed password, brute-force rate limiting, and revoked automatically at expiry. Creator can revoke or extend (never beyond 7 days from creation).
- **Email** (the only email feature besides password reset): invitation email to guests and expiry warning (e.g. 24h before) to the creator and invited guests. Needs SMTP settings in global Settings with a "send test email" button; if SMTP is missing, show a clear warning and let the creator copy the link manually.
- A guest comment creates an in-app notification to the entity/task assignees (see 8) and shows in the item's comment thread with a "Guest" badge.
- Audit: created, opened, commented, revoked, expired.

---

## 8. Notifications (in-app)

- Bell icon in the topbar with unread count, and a full /notifications page (filter by project, type, read/unread; mark all read).
- Events: comment on an entity/task, task status change, task date change, task assignment change, mention, guest comment, share link expiry, cost alerts (requirement due, red/yellow state change).
- Every task and entity has a "Notify" toggle and a participants list. When dates or assignees of a task change, the editor sees a confirm choice: **notify involved users / notify involved + connected (dependent) tasks' users / don't notify**.
- Notification settings page (per user): per event type on/off, per project mute, digest later (not now). Email/Slack/mobile are out of scope; build the dispatcher with a channel interface so they can be added later.
- Respect permissions: never notify about, or reveal the title of, an item the recipient cannot see.

---

## 9. Acceptance checklist

- A normal user only ever sees their own projects, in lists, dropdowns, search, notifications and API responses.
- Admin/Executive Producer see everything, including the Super Admin Cost Control.
- Producer sees Cost Control only for their projects/companies.
- Folder/entity hide rules hold via direct URL and via API.
- Cost totals match between grid, cashflow, exports and PDF.
- Share links stop working at expiry or revocation and cannot exceed 7 days.
- Migrations are reversible, seed data included, tests for the permission resolver, cost math (one-time / limited / periodical / eventualities) and link expiry pass.
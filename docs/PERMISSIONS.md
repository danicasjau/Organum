# ORGANUM Permissions & Two-Layer Authorization (CR03 Phase 7A)

## Roles & Scopes
Roles are data stored in `roles` and `role_permissions` inside `project.db` and editable in `/admin` (except `admin` which is locked to `all`).

Seeded system roles:
1. `admin` (`Administrator`): all permissions at `all` scope.
2. `producer` (`Production`): all permissions except `role.manage` and `admin.db` (cannot create/modify `admin` users or reset `admin` passwords).
3. `director` (`Director`): `task.view`, `task.comment`, `media.view`, `product.view`, `user.view`, `views.*` at `all` scope, plus **all three approval stages** (`task.approve.lead`, `task.approve.sup`, `task.approve.client` at `all` scope). Read-only on fields, schedules, assignments, time logs, and publishes unless assigned a capacity on a specific task.
4. `supervisor` (`Supervisor`): `task.view`, `task.comment`, `media.view`, `product.view`, `user.view`, `scenefile.launch`, `views.*` at `all`.
5. `lead` (`Lead`): `task.view`/`task.comment` `mine`; `media.view`/`product.view`/`user.view`/`scenefile.launch`/`views.kanban`/`views.workload` `all`.
6. `artist` (`Artist`): `task.view`/`task.comment` `mine`; `media.view`/`product.view`/`scenefile.launch` `all`.
7. `external` (`External`): `task.view`/`task.comment`/`media.view`/`product.view` at `studio` scope (same studio); no `scenefile.launch`.
8. `client` (`Client`): must belong to a studio of kind `client` or `external`. Receives `task.view`, `task.comment`, `media.view`, `product.view`, `task.approve.client` at `shared` scope only. Uses separate allowlist serializers (`ClientEntityTreeOut`, `ClientProductOut`) and receives `404` on unshared versions/files.

## Two-Layer Resolution (`can(db, auth, perm, task)`)
For a given user, permission key, and task:
1. **Archived Lock:** If `project_meta.status == 'archived'`, all writes are refused for non-admins.
2. **Admin Override:** `admin` is always allowed `(True, "role:admin")`.
3. **Role Grant:** Checks `role_permissions` scope (`all`, `studio`, `mine`, `shared`, `none`) against the task (`role:<name>`).
4. **Capacity Grant:** Checks the user's `task_assignments` (`supervisor`, `lead`, `artist`) against `capacity_permissions` (`capacity:<role>`).

## Client Comment & Annotation Visibility Rule (Confirmed)
- Annotations/comments with `visibility='client'` are visible **only** to `client` (shared studio), `producer` (`Production`), `director` (`Direction`), and `admin`.
- **Artists (as well as leads, supervisors, and externals) cannot see `visibility='client'` items.**
- Clients can only create `visibility='client'` items and cannot see `visibility='internal'` items.

## Admin Console Access Scope (Phase 7E)
- Users with `role.manage` (`admin`) access Roles & Permissions, Project Settings, Audit Log, Users/Departments links, Default Tasks, Dependency Templates, Rules, and Database (`admin.db`, strictly `admin`-only).
- Users with `rules.manage` (`producer`) may open `/admin` to manage project Rules, Default Tasks, and Dependency Templates without access to Role Permissions Matrix, Project Lifecycle/Security settings, Audit Log, or Raw Database Viewer.

## Two layers: roles, then the person
There are no numeric levels. What a person may do is decided in two layers:
1. **Role.** Each role has a permission matrix per project (`role_permissions`) and global
   capabilities (`role_capabilities`: view, edit, user.manage, cost.view, schedule.drag...).
   Built-in roles cannot be deleted. Admins create, rename and delete their own roles
   (`/api/v1/directory/roles`, app.db `custom_roles`); a custom role starts with no permission
   in every project and is filled in the project's Role permissions matrix.
2. **Person.** In each project a person can have, per permission or capability, **Default** (follow
   the role), **Allow** or **Deny** (`ProjectMember.extra_permissions`). An override always beats
   the role, and binds Admins too: an Admin can change their own permissions.

Who may edit whom: Admins edit anyone, themselves included. Everyone else needs `user.manage`, never
edits an Admin or an Executive Producer, and never their own account. Only an Admin gives the Admin
or Executive Producer role.

**Last Admin.** While only one active Admin exists, nobody (that Admin included) can change their
role, deactivate or delete them, or deny them `user.manage` or `role.manage`. Built-in roles cannot
be deleted and the Admin role's matrix is locked to `all`, so no role edit can leave the app
without an Admin.

Project membership, folder/entity visibility and Cost Control access are described in
[V04.md](V04.md).

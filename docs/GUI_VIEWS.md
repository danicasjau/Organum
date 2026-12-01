# Main panel, project view and executive view

| View | Address | Who |
|---|---|---|
| Main panel: Projects | `/projects` | everyone |
| Main panel: Studios | `/studios` | Admin, Executive Producer |
| Main panel: Cost | `/costs` | Admin, Executive Producer |
| Project view | `/entities`, `/tasks`, `/settings`, `/me` | members of the project |

- Pressing the project name in the topbar goes back to the main panel. Pressing the user opens `/me`,
  which also has Sign out.
- The main panel is orange in dark and blue in light. The project view uses the other colour, so the
  two never look alike.
- Project covers are movie posters (2:3). Covers uploaded before keep their file and are cropped on screen.

## Settings

One panel with People, Projects, General and, below a project selector, everything about the selected
project (including Cost and Review links). Selecting a project there makes it the active one. The list
of sections and who sees each one is in `features/settings/settingsSections.ts`; the API checks every
action again. Old addresses (`/users`, `/admin`, `/project-settings`, `/cost`, `/super-cost`, `/share`)
redirect.

## Documents

PDF and spreadsheet notes are listed in the annotations panel, next to the viewer, and are no longer
copied into the task thread (people are still notified). Pages are at the bottom. The pencil of the
tool strip draws on a PDF. Messages typed in the panel are anchored to the open page or the picked cell.

## Placeholder costs

`uv run python scripts/make_demo_costs.py` adds studios, money sources and costs to the project named
"ORGANUM Demo" only, marked "Placeholder demo data". It refuses if that project has costs of its own.
`--remove` deletes the placeholder costs and sources (the two studios stay).

# Main panel, project view and executive view

| View | Address | Who |
|---|---|---|
| Main panel: Projects | `/projects` | everyone |
| Main panel: Studios | `/studios` | Admin, Executive Producer |
| Main panel: Cost | `/costs` | Admin, Executive Producer |
| Project view | `/entities`, `/tasks`, `/settings`, `/me` | members of the project |

- Pressing the project name in the topbar goes back to the main panel. Pressing the user opens a menu:
  My user (`/me`), Documentation (`/docs`), GUI settings and Sign out.
- Projects have a star and a three-dot menu. Stars, hidden projects and the grid or list layout are kept
  in the browser, per account. Archiving and creating projects are for Admin and Executive Producer.
- The main panel is orange in dark and blue in light. The project view uses the other colour, so the
  two never look alike.
- Project covers are movie posters (2:3). Covers uploaded before keep their file and are cropped on screen.

## Settings

Nine panels; the sections of each one are tabs. Sections about a project show a project selector, and
selecting a project there makes it the active one. The list of panels and sections, and who sees each one, is in `features/settings/settingsSections.ts`; the API checks every
action again. Old addresses (`/users`, `/admin`, `/project-settings`, `/cost`, `/super-cost`, `/share`)
redirect.

## GUI

Settings > GUI sets theme, component style, corners, spacing and text size (`app/guiPrefs.ts`). They are
attributes on `<html>` (`data-theme`, `data-skin`, `data-controls`, `data-corners`, `data-density`) that
only swap tokens (end of `tokens.css`). `data-theme` is always `dark` or `light`, so code that asks for it
does not depend on the skin. `npm run check:contrast` checks every theme.

## Documentation panel

Text in `features/docs/docsContent.ts`, captures in `features/docs/captures`. To take the captures again
from a server with demo data only: `DOCS_URL=http://127.0.0.1:5173 npm run docs:captures [name...]`.

## Documents

PDF and spreadsheet notes are listed in the annotations panel, next to the viewer, and are no longer
copied into the task thread (people are still notified). Pages are at the bottom. The pencil of the
tool strip draws on a PDF. Messages typed in the panel are anchored to the open page or the picked cell.

## Placeholder costs

`uv run python scripts/make_demo_costs.py` adds studios, money sources and costs to the project named
"ORGANUM Demo" only, marked "Placeholder demo data". It refuses if that project has costs of its own.
`--remove` deletes the placeholder costs and sources (the two studios stay).

For any project, `uv run python scripts/make_placeholder_economics.py` (in `backend`) fills every
active project, or the ones named with `--project`, with money sources, justification dates, costs, a
change on one cost and a saved version, marked "Placeholder economics". Amounts differ per project but
repeat on every run; `--budget` sets the total, `--dry-run` only reports. Projects with costs of their
own are skipped. `--remove` deletes the rows, sets the budgets back to zero and removes the placeholder
studios it added.

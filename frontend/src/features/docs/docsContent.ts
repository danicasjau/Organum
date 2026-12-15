export interface DocChapter {
  id: string;
  group: string;
  title: string;
  intro: string;
  /** File name in ./captures, without extension. */
  capture?: string;
  /** 'super' or a capability. Chapters about pages the person cannot open are left out. */
  need?: string;
  /** Not part of what a client can use. */
  internal?: boolean;
  sections: { title: string; points: string[] }[];
  keys?: [string, string][];
}

export interface DocViewer {
  isSuper: boolean;
  isClient: boolean;
  capabilities: ReadonlyArray<string>;
}

export const CHAPTERS: ReadonlyArray<DocChapter> = [
  {
    id: 'projects',
    group: 'Start',
    title: 'Projects window',
    intro: 'The first window after signing in: every project you can open.',
    capture: 'projects',
    sections: [
      {
        title: 'Find a project',
        points: [
          'Filter by all active, my projects, starred, archived or hidden, or type in the search field.',
          'Switch between Grid (posters) and List. The choice is remembered, and is also in Settings > GUI.',
          'In the grid, point at a project to read its description, studios, your role and its state.',
        ],
      },
      {
        title: 'The three dots of a project',
        points: [
          'Star: keeps the project first and in the Starred list.',
          'Hide: takes it out of your lists. It stays under Hidden, where you can show it again.',
          'Stars and hidden projects are yours only, and are kept in this browser.',
          'Cover image: uploads a poster. You can also drop an image on the project.',
          'Archive (administrators): the project becomes read-only. Nothing is deleted, and it can be restored.',
          'Project settings (administrators): opens the settings of that project.',
        ],
      },
      {
        title: 'Create a project',
        points: [
          'Administrators have the New project button: give it a name and choose its folder.',
          'It starts with the default departments; add or remove departments inside the project.',
        ],
      },
      {
        title: 'Several projects at once',
        points: ['Tasks of all my projects opens the tasks of every project together.'],
      },
    ],
  },
  {
    id: 'topbar',
    group: 'Start',
    title: 'Topbar and user menu',
    intro: 'The topbar of a project shows where you are and takes you to the other parts.',
    capture: 'user-menu',
    sections: [
      {
        title: 'From left to right',
        points: [
          'The ORGANUM symbol and the project name: pressing the name goes back to the projects window.',
          'Entities, Tasks and Settings are the parts of the project.',
          'The sun or moon changes between the dark and the white version of your theme.',
          'The bell opens the notifications and shows how many are unread.',
        ],
      },
      {
        title: 'Press your name',
        points: [
          'My user: profile, tasks and reviews.',
          'Documentation: these pages.',
          'GUI settings: theme, component style, corners and text size.',
          'Sign out.',
        ],
      },
    ],
  },
  {
    id: 'me',
    group: 'Start',
    title: 'My user',
    intro: 'Your profile, the tasks assigned to you and the work waiting for your review.',
    capture: 'me',
    sections: [
      {
        title: 'What you can do',
        points: [
          'Change your name, email, timezone, photo and password.',
          'Set your working hours and days off. The daily capacity is calculated from them.',
          'See your tasks by capacity: the ones you do, lead or supervise.',
          'Start a task, log hours, submit it for review or open it in the viewer.',
          'Drag the lines between the columns to resize them.',
        ],
      },
    ],
  },
  {
    id: 'notifications',
    group: 'Start',
    title: 'Notifications',
    intro: 'What happened in your projects that concerns you.',
    capture: 'notifications',
    sections: [
      {
        title: 'What you can do',
        points: [
          'Open the item a notification is about, and mark one or all of them as read.',
          'Choose which types of notification and which projects notify you.',
        ],
      },
    ],
  },
  {
    id: 'entities',
    group: 'Production',
    title: 'Entities',
    intro:
      'Assets, shots and folders of the project, with their tasks, published versions and files.',
    capture: 'entities',
    sections: [
      {
        title: 'Folders and entities',
        points: [
          'Double-click a folder to open it; the path above the list goes back.',
          'New entity (beside the search) creates one in the folder you are in. Right-click creates entities and folders too.',
          'In New entity, pick the type from the list: its department preset is added, and departments can be added, removed or cleared.',
          'Drag an entity onto a folder, or onto the path above the list, to move it. After you confirm, its folder and all its files move.',
          'Creating and changing entities follows the role (Lead and above by default); a person can be allowed or denied it in Members & permissions.',
          'Folder settings (right-click) changes the name, image, access and colour. The colour paints the background of the folder.',
          'Search by text, and filter by type, department or tag.',
          'Ctrl or Shift + click selects several entities, to link them together.',
        ],
      },
      {
        title: 'Departments, tasks and versions',
        points: [
          'Choose an entity to see its departments and tasks, then a task to see its versions and files. The task opens in the right panel, in place of the annotations; choosing a file shows the annotations again.',
          'Add Department offers New department (opens Settings) and a quick field to create one and add it at once.',
          'Right-click a version or file of a task and choose Submit for review.',
          'Publish files or the work scene as a new version, and star the master version.',
          'Share a version as a playlist for review, if your role allows it.',
          'Scene files open in their program. Programs are set in Settings > Programs & system.',
        ],
      },
      {
        title: 'Links',
        points: [
          'Links tell which entities use others, for example an asset used in a shot.',
          'With dependency templates, the links can suggest the dependencies between tasks.',
        ],
      },
    ],
  },
  {
    id: 'viewer',
    group: 'Production',
    title: 'Viewer',
    intro:
      'Images, sequences, UDIM textures, 3D, video, audio, timelines, documents and spreadsheets.',
    capture: 'viewer',
    sections: [
      {
        title: 'Formats',
        points: [
          'Images: PNG, JPG, WEBP, GIF, TIFF, EXR, HDR, DPX, TGA, TX, PSD and PSB, with layers and AOVs.',
          '3D: USD, GLTF, GLB and OBJ. Video: MP4, MOV, MKV and AVI. Audio: WAV, AIFF, MP3, AAC, M4A and FLAC.',
          'Others: PDF, XLSX, CSV, JSON, YAML, and EDL or XML timelines.',
        ],
      },
      {
        title: 'Viewer topbar',
        points: [
          'First: colour space, display and channel. Then zoom, pixel grid and background. Then clipping, false colour and bypass. Last, the 3D controls.',
          'Ev, G, Sat and Hue are the exposure, gamma, saturation and hue. Each has its own reset.',
          'The colour square is the colour of the pen.',
          'In a narrow viewer, the controls that do not fit are under the » button.',
        ],
      },
      {
        title: 'Tool strip',
        points: [
          'Pan and zoom; rectangle and ellipse; free draw, closed shape, eraser and laser pointer.',
          'Right-click the canvas to set the opacity, size and colour of the pen. A click on the canvas closes it.',
          'Undo, redo, clear, show or hide annotations, and the frames an annotation belongs to.',
          'In 3D, draw on the surface or on a plane, or freeze the view to paint in 2D.',
        ],
      },
      {
        title: 'Annotations panel',
        points: [
          'Every drawing and message of the file is listed on the right. Choose one to go to its frame or page.',
          'Press Enter to send a message.',
        ],
      },
    ],
    keys: [
      ['F', 'Fit the image, or frame the 3D scene'],
      ['A', 'Frame all the geometry in 3D'],
      ['Tab', 'Freeze or unfreeze the 3D view'],
      ['1 / 3 / 7', '100% in 2D; front, right or top view in 3D'],
      ['R G B A Y', 'Show one channel'],
      ['S', 'Bypass the colour adjustments'],
      ['V R O B P E L', 'Pan, rectangle, ellipse, free, closed, eraser, laser'],
      ['H', 'Show or hide annotations'],
      ['Right click', 'Opacity, size and colour of the pen'],
      ['Alt + left / middle button', 'Orbit or pan in 3D'],
      ['Alt + drag', 'Statistics of an area in 2D'],
      ['Ctrl+Z / Ctrl+Y', 'Undo or redo a stroke'],
      ['[ / ]', 'Previous or next layer, AOV or UDIM tile'],
      ['Space J K L', 'Play or pause, backwards, pause, forward'],
      ['Left / Right / I / O', 'Step a frame (Shift: 10), set in and out'],
      ['Ctrl+E', 'Enlarge the entities browser'],
      ['?', 'List of shortcuts'],
    ],
  },
  {
    id: 'documents',
    group: 'Production',
    title: 'Documents and spreadsheets',
    intro: 'PDF and spreadsheet notes are listed in the annotations panel, next to the document.',
    capture: 'document',
    sections: [
      {
        title: 'What you can do',
        points: [
          'The pages are at the bottom. Choose a note to go to its page.',
          'The pencil of the tool strip draws on a PDF.',
          'In a spreadsheet, pick a cell first: the message is attached to it.',
          'Full screen and share are at the right of the viewer topbar.',
        ],
      },
    ],
  },
  {
    id: 'tasks',
    group: 'Production',
    title: 'Tasks: grid',
    intro: 'All the tasks you can see, as a table.',
    capture: 'tasks-grid',
    sections: [
      {
        title: 'What you can do',
        points: [
          'Filter by department, person, status and dates, and save the filters as a view.',
          'Choose, resize and sort the columns, edit in the cells and export to CSV.',
          'Click a status badge (RDY, IP, APP…) to change the status there; you only see the moves your permissions allow. This works in every view that shows the badge.',
          'Choose a task to open its panel on the right: status, priority, people, dates, bid hours, description, reviews needed and dependencies (In and Out, each with its own add button). Changes are kept until you press Save.',
        ],
      },
      {
        title: 'Status of a task',
        points: [
          'WTG waiting, RDY ready, IP in progress, RTK changes requested, HLD on hold, APP approved.',
          'P_LEAD, P_SUP and P_CLIENT: waiting for the review of the lead, the supervisor or the client.',
          'A task becomes ready by itself when everything it depends on is done.',
        ],
      },
    ],
  },
  {
    id: 'matrix',
    group: 'Production',
    title: 'Tasks: matrix',
    intro: 'Entities by department, with the state of each crossing.',
    capture: 'tasks-matrix',
    internal: true,
    sections: [
      {
        title: 'What you can do',
        points: [
          'Group by folder or by type, and expand a department to see its tasks.',
          'Copy and paste cells with a preview before applying, and undo with Ctrl+Z.',
        ],
      },
    ],
  },
  {
    id: 'gantt',
    group: 'Production',
    title: 'Tasks: Gantt',
    intro: 'The schedule. Every change is a private draft until you save it as a version.',
    capture: 'tasks-gantt',
    internal: true,
    sections: [
      {
        title: 'What you can do',
        points: [
          'Drag a bar to move it, or its ends to change the duration. Push dependents also moves what follows.',
          'Group by path, department, person, studio, status or priority; zoom by day, week or month.',
          'Add milestones and delivery dates. Late tasks are marked on them.',
          'The draft bar lists the changes: undo any of them, discard all, or save them with a comment.',
          'Versions: compare them, star a baseline, or go back to one as a new draft.',
        ],
      },
    ],
  },
  {
    id: 'workload',
    group: 'Production',
    title: 'Tasks: workload',
    intro: 'Hours planned for each person against the capacity of each day.',
    capture: 'tasks-workload',
    internal: true,
    sections: [
      {
        title: 'What you can do',
        points: [
          'View by day or week, group by department or studio, and filter the dates.',
          'Choose a cell to see the tasks behind it.',
          'Tasks without dates or person are listed as unscheduled.',
        ],
      },
    ],
  },
  {
    id: 'kanban',
    group: 'Production',
    title: 'Tasks: Kanban',
    intro: 'One column for each status.',
    capture: 'tasks-kanban',
    internal: true,
    sections: [
      {
        title: 'What you can do',
        points: [
          'Drag a card to change its status, forwards or back. If a comment or a version is needed, it is asked for, and a new version can be saved from the same dialog.',
          'Moving a task back warns you first when tasks that depend on it would be left with an unmet dependency.',
          'Right-click a card and choose Save a version… to save a new version from files.',
          'Split the board by department or by person.',
        ],
      },
    ],
  },
  {
    id: 'review',
    group: 'Production',
    title: 'Review queue',
    intro: 'The tasks waiting for your decision.',
    capture: 'review-queue',
    sections: [
      {
        title: 'What you can do',
        points: [
          'Press the image or View to open the version in the viewer.',
          'Approve, Request changes or Hold. Each task shows only the decisions you can take.',
          'Requesting changes needs a comment.',
          'Order by oldest, newest or department. The colour on the left warns about tasks waiting for more than one or three days.',
          'Right-click a task to hide it from the queue.',
        ],
      },
    ],
  },
  {
    id: 'confo',
    group: 'Production',
    title: 'Confo',
    intro: 'A table of the entities with your own typed columns.',
    capture: 'tasks-confo',
    internal: true,
    sections: [
      {
        title: 'What you can do',
        points: [
          'Create columns of text, number, yes/no, list, date, link, person, colour or entity.',
          'Paste blocks of cells, undo and redo, group, filter and save views.',
          'Import and export CSV, with a preview of what will change.',
        ],
      },
    ],
  },
  {
    id: 'cost',
    group: 'Money and clients',
    title: 'Cost of a project',
    intro:
      'Two tabs for the selected project: Financing (the money coming in) and Budget (the costs).',
    capture: 'cost',
    need: 'cost.view',
    internal: true,
    sections: [
      {
        title: 'Financing',
        points: [
          'Public and private sources, expected and granted amounts, and dates with their requirements, on a calendar or a Gantt.',
          'Spending graphs: what each month has budgeted and what was paid, also added up over time.',
          'Optional: "Add expected spending…" sets what you expect to spend each month; it shows as a dashed line.',
        ],
      },
      {
        title: 'Budget',
        points: [
          'One-time, limited and periodical costs, with attachments, changes and the entities each cost pays for.',
          'Table or Calendar: on the calendar, drag a cost to move it or change its months.',
          '"Versions…" saves the costs as a version to compare, restore or set as master.',
        ],
      },
      {
        title: 'From an entity',
        points: [
          'When you create or edit an entity, "Bind to a cost" picks an existing cost or creates a new one for it.',
          "Price is optional: it changes the cost's amount (or its monthly cost). Remove unbinds a cost from the entity.",
        ],
      },
    ],
  },
  {
    id: 'executive',
    group: 'Money and clients',
    title: 'Executive cost',
    intro: 'The money of all the projects and studios together.',
    capture: 'executive-cost',
    need: 'super',
    internal: true,
    sections: [
      {
        title: 'What you can do',
        points: [
          'Compare by project, studio, share of production, financing plan, sources and costs.',
          'Choose a graph and use the arrow keys to read its values.',
        ],
      },
    ],
  },
  {
    id: 'share',
    group: 'Money and clients',
    title: 'Review links',
    intro: 'Links that let people outside the project watch and comment on versions.',
    capture: 'share',
    need: 'share.create',
    sections: [
      {
        title: 'What you can do',
        points: [
          'Create a link with the versions you choose, with password and expiry date.',
          'Invite by email, extend or revoke the link, and read the comments of the guests.',
          'Items and comments: choose an item on the left to see its preview on the right, with its comments. Choose a comment to see its drawing, time or page, and import it into the task comments.',
        ],
      },
    ],
  },
  {
    id: 'settings-users',
    group: 'Settings',
    title: 'Users & permissions',
    intro: 'People, what they can do, their roles and their time, in one panel.',
    capture: 'settings-users',
    need: 'user.manage',
    internal: true,
    sections: [
      {
        title: 'Users',
        points: [
          'Choose a person: account, permissions in the selected project, departments and studio, time and capacity, activation periods and projects are together on the right.',
          'New user creates an account with a temporary password.',
          'Permissions have two layers: the role, then the person. For each permission a person is Default (follow the role), Allow or Deny; Allow and Deny always win.',
          'Only an Admin edits Admins, Executive Producers and their own account. The last Admin can never lose the Admin role, be deactivated or be denied user.manage or role.manage.',
        ],
      },
      {
        title: 'The other tabs',
        points: [
          'Members & permissions: everyone in the selected project, their role here and the most used overrides.',
          'Role permissions: what each role and capacity can do in this project. Roles (Admin): create, rename and delete roles and set what each may do with projects.',
          'Team time: working time of the project and the load of each person in the week.',
        ],
      },
    ],
  },
  {
    id: 'settings-studios',
    group: 'Settings',
    title: 'Studios',
    intro: 'Studios are global and are linked to projects; a studio can work on several projects.',
    capture: 'settings-studios',
    need: 'user.manage',
    internal: true,
    sections: [
      {
        title: 'What you can do',
        points: [
          'Studios in this project: link an existing studio or unlink it; set its departments, members, activation periods and dated comments here.',
          'All studios: create studios and set their name, kind, colour and logo (administrators). This is the only place where studios are created.',
          'Shares of the project: percentage of each studio (administrators).',
        ],
      },
    ],
  },
  {
    id: 'settings-departments',
    group: 'Settings',
    title: 'Departments & tasks',
    intro: 'Departments with their default tasks, people and studios in one view.',
    capture: 'settings-departments',
    need: 'user.manage',
    internal: true,
    sections: [
      {
        title: 'What you can do',
        points: [
          'Rename, recolour, reorder by dragging, archive and restore departments.',
          'Choose one to edit its default tasks, and see its people, studios and activation periods.',
          'Matrix: departments by studio. Choose a cell to link or unlink them.',
          'Default tasks and dependencies are the other tabs.',
        ],
      },
    ],
  },
  {
    id: 'settings-project',
    group: 'Settings',
    title: 'Project settings',
    intro: 'Title, state, production options, paths and automatic rules of the selected project.',
    capture: 'settings-general',
    need: 'super',
    internal: true,
    sections: [
      {
        title: 'What you can do',
        points: [
          'The selector at the top right changes the project these settings belong to.',
          'General, Production, Paths and Rules are the tabs of the panel.',
          'Audit & database lists what was changed and by whom.',
          'Programs & system has the programs for each file type, detection and email.',
        ],
      },
    ],
  },
  {
    id: 'settings-gui',
    group: 'Settings',
    title: 'GUI settings',
    intro: 'How the application looks in this browser.',
    capture: 'settings-gui',
    sections: [
      {
        title: 'What you can do',
        points: [
          'Themes: Dark, White, Ultra dark, G dark and G white.',
          'Components: bevel, flat, soft or outline. Corners: square, soft or round. By default, each theme uses its own.',
          'Text size from 85% to 150%, compact or comfortable spacing, and grid or list for the projects window.',
          'Restore defaults goes back to the start.',
        ],
      },
    ],
  },
  {
    id: 'theme-ultra',
    group: 'Settings',
    title: 'Theme: Ultra dark',
    intro: 'Black and flat, with soft corners.',
    capture: 'theme-ultra',
    sections: [],
  },
  {
    id: 'theme-g',
    group: 'Settings',
    title: 'Theme: G',
    intro: 'Modern and rounded, in dark and white.',
    capture: 'theme-g',
    sections: [],
  },
];

export function chaptersFor(all: ReadonlyArray<DocChapter>, v: DocViewer): DocChapter[] {
  return all.filter((c) => {
    if (v.isClient && c.internal) return false;
    if (!c.need || v.isSuper) return true;
    return c.need !== 'super' && v.capabilities.includes(c.need);
  });
}

/** Chapters that contain every word of the search. */
export function searchChapters(all: ReadonlyArray<DocChapter>, query: string): DocChapter[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return all.filter((c) => {
    const text = [
      c.title,
      c.intro,
      ...c.sections.flatMap((s) => [s.title, ...s.points]),
      ...(c.keys ?? []).flat(),
    ]
      .join(' ')
      .toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

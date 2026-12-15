import { apiFetch, type AuthMeOut } from './client';

/** Endpoints added by the v04 integration (accounts, projects, costs, share, notifications). */

/** Kind of studio: our own team, a vendor, a client, or a group of people. */
export type StudioKind = 'internal' | 'external' | 'client' | 'group';
export const STUDIO_KINDS: ReadonlyArray<{ value: StudioKind; label: string }> = [
  { value: 'internal', label: 'Internal' },
  { value: 'external', label: 'External' },
  { value: 'client', label: 'Client' },
  { value: 'group', label: 'Group' },
];
/** A studio (global). Created only in the Studios menu; projects link to it. */
export interface StudioOut {
  id: string;
  name: string;
  kind: StudioKind;
  color: string;
  has_logo: boolean;
  logo_version: string | null;
}
export interface ProjectStudio {
  studio_id: string;
  name: string;
  color: string;
  share_pct: number;
}
export interface ProjectCard {
  uuid: string;
  title: string;
  description: string;
  color: string;
  has_cover: boolean;
  cover_version: string | null;
  status: 'active' | 'archived';
  folder_paths: Record<string, string>;
  appearance: Record<string, unknown>;
  studios: ProjectStudio[];
  my_role: string;
  is_member: boolean;
  capabilities: string[];
  path: string | null;
}
export interface AccountRow {
  id: string;
  username: string;
  display_name: string;
  email: string | null;
  role: string;
  studio_id: string | null;
  studio_name: string | null;
  active: boolean;
  cost_read_only: boolean;
  must_change_password: boolean;
  last_login: string | null;
  projects: {
    project_uuid: string;
    title: string;
    role_override: string | null;
    extra_permissions: Record<string, MemberRule>;
  }[];
  active_tasks: number;
  studios: string[];
  avatar_url: string | null;
  can_edit: boolean;
}
/** Per-person override in a project; it always beats the role. Absent = follow the role. */
export type MemberRule = 'deny' | 'allow';
/** A role a person can hold: built-in, or created by an Admin. */
export interface RoleRow {
  name: string;
  label: string;
  system: boolean;
}
export interface EntityOptions {
  types: string[];
  /** Department ids each entity type starts with. */
  presets: Record<string, string[]>;
}

export interface MemberRow {
  account_id: string;
  username: string;
  display_name: string;
  role: string;
  active: boolean;
  role_override: string | null;
  extra_permissions: Record<string, MemberRule>;
}
export type AccessLevel = 'view' | 'comment' | 'edit' | 'hidden';
export interface AccessRule {
  subject_type: 'user' | 'role';
  subject_id: string;
  level: AccessLevel;
}
export interface FolderRow {
  rel_path: string;
  display_name: string;
  color: string;
  image: string | null;
  visibility: 'inherit' | 'restricted';
}
export interface GlobalSettings {
  smtp_configured: boolean;
  smtp?: {
    host?: string;
    port?: number;
    username?: string;
    sender?: string;
    security?: 'starttls' | 'ssl' | 'none';
    has_password: boolean;
  };
  mail?: MailRules;
}
/** Which emails are sent automatically (Admin, Settings > Email). */
export interface MailRules {
  welcome: boolean;
  welcome_subject: string;
  welcome_message: string;
  notifications: boolean;
  types: string[];
  footer: string;
}
export type Language = 'en' | 'es' | 'ca' | 'fr' | 'de';
export interface CapabilityMatrix {
  capabilities: string[];
  roles: Record<string, string[]>;
  defaults: Record<string, string[]>;
}
export interface AuditRow {
  id: string;
  ts: string;
  account_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string;
  diff: Record<string, unknown>;
}

// ---- costs
export interface CostScope {
  project_uuid: string;
  project_title: string;
  project_color: string;
  studio_id: string;
  studio_name: string;
  can_write: boolean;
  can_drag: boolean;
  denied_tabs: string[];
}
export interface CostRequirement {
  id?: string;
  kind: 'task' | 'department' | 'entity';
  target_id: string;
  target_name?: string;
  status: string;
  depends_on: string | null;
  met?: boolean;
  state?: CostState;
}
/** Colour of a date: done (green), pending (red), blocked (orange), none (grey). */
export type CostState = 'done' | 'pending' | 'blocked' | 'none';
export interface CostDate {
  id?: string;
  label: string;
  start: string | null;
  date: string;
  alert?: 'red' | 'yellow' | null;
  satisfied?: boolean;
  state?: CostState;
  requirements: CostRequirement[];
}
export interface CostBinding {
  kind: 'entity' | 'task' | 'department' | 'user';
  id: string;
}
export interface CostSource {
  id: string;
  rev: number;
  name: string;
  origin: 'public' | 'private';
  expected: number;
  granted: number;
  difference: number;
  notes: string;
  incentive_base: number;
  incentive_pct: number;
  incentive_claimed: number;
  incentive_amount: number;
  pct_incentive_left: number;
  bindings: CostBinding[];
  dates: CostDate[];
  next_date: string | null;
  alert: 'red' | 'yellow' | null;
}
export interface Financing {
  project_uuid: string;
  studio_id: string;
  total_budget: number;
  /** Per month: every cost, the paid ones, and what the team expected (null: none given). */
  spending: { months: string[]; budgeted: number[]; spent: number[]; projected: (number | null)[] };
  /** Expected spending per month ("YYYY-MM"), as entered. */
  projection: Record<string, number>;
  sources: CostSource[];
  totals: Record<string, number>;
}
export interface EntityCosts {
  studio_id: string;
  studio_name: string;
  can_write: boolean;
  items: CostItem[];
}
export interface Attachment {
  id: string;
  name: string;
  mime: string;
  size: number;
}
export interface Eventuality {
  id?: string;
  delta: number;
  date: string | null;
  reason: string;
  attachments?: Attachment[];
}
export type CostType = 'one_time' | 'limited' | 'periodical';
export interface CostItemIn {
  rev?: number;
  name: string;
  type: CostType;
  start: string;
  end: string | null;
  amount: number;
  monthly: number;
  paid: boolean;
  description: string;
  tags: string[];
  task_id: string | null;
  /** Entities this cost pays for. */
  entities: string[];
  eventualities: Eventuality[];
}
export interface CostItem extends CostItemIn {
  id: string;
  rev: number;
  base: number;
  projected: number;
  attachments: Attachment[];
  months: Record<string, number>;
  project_uuid: string;
  studio_id: string;
}
export interface Cashflow {
  items: CostItem[];
  months: string[];
  spent: number[];
  cumulative: number[];
  dates: { source: string; label: string; date: string; alert: 'red' | 'yellow' | null }[];
}
export interface CostDiff {
  changes: {
    kind: string;
    id: string;
    name: string;
    action: 'added' | 'removed' | 'changed';
    fields?: Record<string, [unknown, unknown]>;
  }[];
  before: Record<string, number>;
  after: Record<string, number>;
}
export interface CostVersions {
  current: Record<string, number>;
  diff: CostDiff;
  conflicts: { kind: string; id: string; name: string; message: string }[];
  versions: {
    id: string;
    number: number;
    label: string;
    state: 'draft' | 'old';
    is_master: boolean;
    created_at: string;
    created_by: string | null;
    totals: Record<string, number>;
  }[];
}
export interface ImportParsed {
  headers: string[];
  rows: string[][];
  mapping: Record<string, number>;
  fields: string[];
}
export interface ImportReportRow {
  row: number;
  errors: string[];
  duplicate: boolean;
  item: CostItemIn | null;
}
export interface CostTargets {
  departments: { id: string; name: string }[];
  entities: { id: string; name: string }[];
  tasks: {
    id: string;
    name: string;
    status?: string;
    start?: string | null;
    finish?: string | null;
  }[];
  users: { id: string; name: string }[];
}
export interface SuperGroup {
  id: string;
  name: string;
  budget: number;
  expected: number;
  granted: number;
  spent: number;
  projected: number;
  remaining: number;
  incentive_amount: number;
  incentive_claimed: number;
}
export interface SuperScope extends Omit<SuperGroup, 'id' | 'name'> {
  project_uuid: string;
  project_title: string;
  studio_id: string;
  studio_name: string;
  studio_color: string;
  share_pct: number;
  pct_incentive_left: number;
  financing: Financing;
  items: CostItem[];
}
export interface SuperOverview {
  scopes: SuperScope[];
  projects: SuperGroup[];
  studios: SuperGroup[];
}

// ---- share and notifications
export interface ShareItem {
  id: string;
  title: string;
  filename: string;
  kind: 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'preview';
  comment: string;
  related: string[];
  /** Internal only (never sent to guests). */
  file_id?: string;
  task_id?: string;
  fps?: number;
}
/** A stroke drawn on a review item: the viewer's 2D annotation format, in media pixels. */
export interface ReviewStroke {
  id: string;
  tool: 'free' | 'closed' | 'rect' | 'ellipse';
  color: string;
  size: number;
  unit: 'image';
  points: Array<[number, number]>;
}
export interface ShareComment {
  id: string;
  item_id: string;
  author: string;
  guest: boolean;
  body: string;
  time_sec: number | null;
  page: number | null;
  drawing: ReviewStroke[];
  /** Copied into the task's comments already. */
  imported: boolean;
  created_at: string;
}
export interface ShareLink {
  id: string;
  project_uuid: string;
  project_title: string;
  title: string;
  created_by: string;
  created_at: string;
  expires_at: string;
  max_expires_at: string;
  revoked: boolean;
  live: boolean;
  allow_comments: boolean;
  allow_download: boolean;
  invited: string[];
  items: ShareItem[];
  url: string;
  emails_sent?: boolean;
}
export interface GuestView {
  title: string;
  expires_at: string;
  allow_comments: boolean;
  allow_download: boolean;
  me: string;
  items: ShareItem[];
  comments: ShareComment[];
}
export interface NotificationRow {
  id: string;
  type: string;
  project_uuid: string;
  title: string;
  body: string;
  link: string;
  task_id: string | null;
  entity_id: string | null;
  actor: string;
  created_at: string;
  read: boolean;
}
export interface WatchState {
  enabled: boolean;
  participants: { id: string; name: string }[];
}
export interface DocNote {
  id: string;
  parent_id: string | null;
  kind: 'highlight' | 'draw' | 'note' | 'cell' | 'reply';
  page: number;
  data: {
    rects?: { x: number; y: number; w: number; h: number }[];
    strokes?: [number, number][][];
    x?: number;
    y?: number;
    quote?: string;
    row?: number;
    col?: number;
  };
  color: string;
  text: string;
  resolved: boolean;
  visibility: 'private' | 'project';
  author: string;
  mine: boolean;
  created_at: string;
}
export interface SheetData {
  name: string;
  rows: string[][];
  truncated: boolean;
}

const send = <T>(method: string, path: string, body?: unknown, headers?: HeadersInit) =>
  apiFetch<T>(path, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    ...(headers ? { headers } : {}),
  });
const form = <T>(path: string, file: File) => {
  const fd = new FormData();
  fd.append('file', file);
  return apiFetch<T>(path, { method: 'POST', body: fd });
};
const q = encodeURIComponent;
const D = '/api/v1/directory';
const cost = (p: string, s: string) => `/api/v1/cost/${q(p)}/${q(s)}`;
const files = (p: string, f: string) => `/api/v1/projects/${q(p)}/files/${q(f)}`;

export const v04 = {
  login: (username: string, password: string, remember: boolean) =>
    send<AuthMeOut>('POST', '/api/v1/auth/login', { username, password, remember }),
  logout: () => send<void>('POST', '/api/v1/auth/logout'),
  changePassword: (current_password: string, new_password: string) =>
    send<AuthMeOut>('POST', '/api/v1/auth/change-password', { current_password, new_password }),
  forgotPassword: (username: string) =>
    send<void>('POST', '/api/v1/auth/forgot-password', { username }),
  resetPassword: (token: string, new_password: string) =>
    send<void>('POST', '/api/v1/auth/reset-password', { token, new_password }),
  setActiveProject: (project_uuid: string) =>
    send<AuthMeOut>('PUT', '/api/v1/auth/active-project', { project_uuid }),

  projects: () => apiFetch<ProjectCard[]>(`${D}/projects`),
  patchProject: (p: string, body: Partial<ProjectCard>) =>
    send<ProjectCard>('PATCH', `${D}/projects/${q(p)}`, body),
  coverUrl: (c: ProjectCard) =>
    c.has_cover ? `${D}/projects/${q(c.uuid)}/cover?v=${q(c.cover_version ?? '')}` : null,
  uploadCover: (p: string, file: File) => form<void>(`${D}/projects/${q(p)}/cover`, file),
  removeCover: (p: string) => send<void>('DELETE', `${D}/projects/${q(p)}/cover`),
  putProjectStudios: (p: string, rows: { studio_id: string; share_pct: number }[]) =>
    send<ProjectStudio[]>('PUT', `${D}/projects/${q(p)}/studios`, rows),
  entityOptions: (p: string) =>
    apiFetch<EntityOptions>(`/api/v1/projects/${q(p)}/options/entities`),
  putEntityOptions: (p: string, body: EntityOptions) =>
    send<EntityOptions>('PUT', `/api/v1/projects/${q(p)}/options/entities`, body),
  members: (p: string) => apiFetch<MemberRow[]>(`${D}/projects/${q(p)}/members`),
  putMember: (
    p: string,
    a: string,
    body: { role_override: string | null; extra_permissions: Record<string, MemberRule> },
  ) => send<void>('PUT', `${D}/projects/${q(p)}/members/${q(a)}`, body),
  removeMember: (p: string, a: string) =>
    send<void>('DELETE', `${D}/projects/${q(p)}/members/${q(a)}`),
  studios: () => apiFetch<StudioOut[]>(`${D}/studios`),
  createStudio: (name: string, kind: StudioKind, color: string) =>
    send<StudioOut>('POST', `${D}/studios`, { name, kind, color }),
  patchStudio: (id: string, name: string, kind: StudioKind, color: string) =>
    send<StudioOut>('PATCH', `${D}/studios/${q(id)}`, { name, kind, color }),
  uploadStudioLogo: (id: string, file: File) => form<void>(`${D}/studios/${q(id)}/logo`, file),
  studioLogoUrl: (s: StudioOut) =>
    s.has_logo ? `${D}/studios/${q(s.id)}/logo?v=${q(s.logo_version ?? '')}` : null,
  deleteStudio: (id: string) => send<void>('DELETE', `${D}/studios/${q(id)}`),
  accounts: () => apiFetch<AccountRow[]>(`${D}/accounts`),
  createAccount: (body: Record<string, unknown>) => send<AccountRow>('POST', `${D}/accounts`, body),
  patchAccount: (id: string, body: Record<string, unknown>) =>
    send<AccountRow>('PATCH', `${D}/accounts/${q(id)}`, body),
  deleteAccount: (id: string) => send<void>('DELETE', `${D}/accounts/${q(id)}`),
  sendWelcome: (id: string) => send<void>('POST', `${D}/accounts/${q(id)}/welcome`),
  resetAccount: (id: string) =>
    send<{ temporary_password: string }>('POST', `${D}/accounts/${q(id)}/reset-password`, {}),
  folders: (p: string) => apiFetch<FolderRow[]>(`${D}/projects/${q(p)}/folders`),
  folderAccess: (p: string, rel: string) =>
    apiFetch<AccessRule[]>(`${D}/projects/${q(p)}/folder-access?rel_path=${q(rel)}`),
  putFolder: (p: string, body: Record<string, unknown>) =>
    send<void>('PUT', `${D}/projects/${q(p)}/folders`, body),
  uploadFolderImage: (p: string, rel: string, file: File) =>
    form<void>(`${D}/projects/${q(p)}/folder-image?rel_path=${q(rel)}`, file),
  folderImageUrl: (p: string, f: FolderRow) =>
    f.image ? `${D}/projects/${q(p)}/folder-image?rel_path=${q(f.rel_path)}&v=${q(f.image)}` : null,
  entityAccess: (p: string, id: string) =>
    apiFetch<{
      visibility: 'inherit' | 'restricted';
      cost_sensitive: boolean;
      rules: AccessRule[];
    }>(`${D}/projects/${q(p)}/entity-access/${q(id)}`),
  putEntityAccess: (p: string, id: string, body: Record<string, unknown>) =>
    send<void>('PUT', `${D}/projects/${q(p)}/entity-access/${q(id)}`, body),
  settings: () => apiFetch<GlobalSettings>(`${D}/settings`),
  roles: () => apiFetch<RoleRow[]>(`${D}/roles`),
  createRole: (label: string) => send<RoleRow[]>('POST', `${D}/roles`, { label }),
  renameRole: (name: string, label: string) =>
    send<RoleRow[]>('PATCH', `${D}/roles/${q(name)}`, { label }),
  deleteRole: (name: string) => send<RoleRow[]>('DELETE', `${D}/roles/${q(name)}`),
  putSmtp: (body: Record<string, unknown>) =>
    send<GlobalSettings>('PUT', `${D}/settings/smtp`, body),
  testSmtp: (to: string, kind: 'test' | 'welcome' = 'test') =>
    send<void>('POST', `${D}/settings/smtp/test`, { to, kind }),
  putMailRules: (body: MailRules) => send<GlobalSettings>('PUT', `${D}/settings/mail`, body),
  language: () => apiFetch<{ language: Language | null }>(`${D}/me/language`),
  putLanguage: (language: Language) =>
    send<{ language: Language }>('PUT', `${D}/me/language`, { language }),
  capabilities: () => apiFetch<CapabilityMatrix>(`${D}/capabilities`),
  putCapability: (role: string, capability: string, allowed: boolean) =>
    send<CapabilityMatrix>('PUT', `${D}/capabilities`, { role, capability, allowed }),
  audit: (p?: string) => apiFetch<AuditRow[]>(`${D}/audit${p ? `?project_uuid=${q(p)}` : ''}`),

  costScopes: () => apiFetch<CostScope[]>('/api/v1/cost/scopes'),
  costTags: () => apiFetch<string[]>('/api/v1/cost/tags'),
  costTargets: (p: string, s: string) => apiFetch<CostTargets>(`${cost(p, s)}/targets`),
  financing: (p: string, s: string) => apiFetch<Financing>(`${cost(p, s)}/financing`),
  putBudget: (p: string, s: string, total_budget: number) =>
    send<void>('PUT', `${cost(p, s)}/budget`, { total_budget }),
  putProjection: (p: string, s: string, months: Record<string, number>) =>
    send<void>('PUT', `${cost(p, s)}/projection`, { months }),
  entityCosts: (p: string, entity: string) =>
    apiFetch<EntityCosts[]>(`/api/v1/cost/entity/${q(p)}/${q(entity)}/costs`),
  bindEntity: (
    p: string,
    s: string,
    item: string,
    body: { entity_id: string; rev?: number; price?: number | null },
  ) => send<CostItem>('POST', `${cost(p, s)}/items/${q(item)}/entities`, body),
  unbindEntity: (p: string, s: string, item: string, entity: string) =>
    send<void>('DELETE', `${cost(p, s)}/items/${q(item)}/entities/${q(entity)}`),
  saveSource: (p: string, s: string, id: string | null, body: Record<string, unknown>) =>
    send<unknown>(id ? 'PUT' : 'POST', `${cost(p, s)}/sources${id ? `/${q(id)}` : ''}`, body),
  deleteSource: (p: string, s: string, id: string) =>
    send<void>('DELETE', `${cost(p, s)}/sources/${q(id)}`),
  moveDate: (
    p: string,
    s: string,
    source: string,
    date: string,
    body: { rev: number; start: string; end: string | null },
  ) => send<void>('PATCH', `${cost(p, s)}/sources/${q(source)}/dates/${q(date)}`, body),
  costItems: (p: string, s: string, all: boolean) =>
    apiFetch<CostItem[]>(`${cost(p, s)}/items${all ? '?all_studios=true' : ''}`),
  saveItem: (p: string, s: string, id: string | null, body: CostItemIn) =>
    send<CostItem>(id ? 'PUT' : 'POST', `${cost(p, s)}/items${id ? `/${q(id)}` : ''}`, body),
  previewItem: (body: CostItemIn) =>
    send<{ base: number; projected: number }>('POST', '/api/v1/cost/preview', body),
  setPaid: (p: string, s: string, id: string, rev: number, paid: boolean) =>
    send<CostItem>('PATCH', `${cost(p, s)}/items/${q(id)}/paid`, { rev, paid }),
  moveItem: (
    p: string,
    s: string,
    id: string,
    body: { rev: number; start: string; end: string | null },
  ) => send<CostItem>('PATCH', `${cost(p, s)}/items/${q(id)}/move`, body),
  deleteItem: (p: string, s: string, id: string) =>
    send<void>('DELETE', `${cost(p, s)}/items/${q(id)}`),
  addAttachment: (p: string, s: string, id: string, file: File, eventuality?: string) =>
    form<{ id: string }>(
      `${cost(p, s)}/items/${q(id)}/attachments${eventuality ? `?eventuality_id=${q(eventuality)}` : ''}`,
      file,
    ),
  attachmentUrl: (p: string, s: string, id: string) => `${cost(p, s)}/attachments/${q(id)}`,
  deleteAttachment: (p: string, s: string, id: string) =>
    send<void>('DELETE', `${cost(p, s)}/attachments/${q(id)}`),
  importParse: (p: string, s: string, file: File) =>
    form<ImportParsed>(`${cost(p, s)}/import/parse`, file),
  importPreview: (p: string, s: string, body: unknown) =>
    send<{ rows: ImportReportRow[] }>('POST', `${cost(p, s)}/import/preview`, body),
  importCommit: (p: string, s: string, body: unknown) =>
    send<{ created: number }>('POST', `${cost(p, s)}/import/commit`, body),
  cashflow: (p: string, s: string, tags: string[]) =>
    apiFetch<Cashflow>(
      `${cost(p, s)}/cashflow${tags.length ? `?${tags.map((t) => `tag=${q(t)}`).join('&')}` : ''}`,
    ),
  versions: (p: string, s: string) => apiFetch<CostVersions>(`${cost(p, s)}/versions`),
  saveVersion: (p: string, s: string, label: string) =>
    send<{ number: number }>('POST', `${cost(p, s)}/versions`, { label }),
  versionDiff: (p: string, s: string, v: string) =>
    apiFetch<CostDiff>(`${cost(p, s)}/versions/${q(v)}/diff`),
  setMaster: (p: string, s: string, v: string) =>
    send<void>('POST', `${cost(p, s)}/versions/${q(v)}/master`),
  restoreVersion: (p: string, s: string, v: string) =>
    send<{ number: number }>('POST', `${cost(p, s)}/versions/${q(v)}/restore`),
  costExportUrl: (p: string, s: string, tab: string, fmt: string) =>
    `${cost(p, s)}/export/${tab}.${fmt}`,
  superOverview: (query: string) => apiFetch<SuperOverview>(`/api/v1/cost/super/overview${query}`),
  superExportUrl: (fmt: string, query: string) => `/api/v1/cost/super/export.${fmt}${query}`,

  shareLinks: () => apiFetch<ShareLink[]>('/api/v1/share/links'),
  createShare: (body: Record<string, unknown>) =>
    send<ShareLink>('POST', '/api/v1/share/links', body),
  revokeShare: (id: string) => send<void>('POST', `/api/v1/share/links/${q(id)}/revoke`),
  extendShare: (id: string, expires_at: string) =>
    send<ShareLink>('POST', `/api/v1/share/links/${q(id)}/extend`, { expires_at }),
  inviteShare: (id: string, emails: string[]) =>
    send<{ emails_sent: boolean }>('POST', `/api/v1/share/links/${q(id)}/invite`, { emails }),
  shareComments: (id: string) => apiFetch<ShareComment[]>(`/api/v1/share/links/${q(id)}/comments`),
  fileGuestComments: (p: string, f: string) =>
    apiFetch<ShareComment[]>(`/api/v1/share/files/${q(p)}/${q(f)}/guest-comments`),
  guestEnter: (t: string, body: { password: string; name: string; email: string }) =>
    send<void>('POST', `/api/v1/guest/${q(t)}/enter`, body),
  guestView: (t: string) => apiFetch<GuestView>(`/api/v1/guest/${q(t)}`),
  guestMedia: (t: string, item: string, what: 'view' | 'thumbnail' | 'download') =>
    `/api/v1/guest/${q(t)}/items/${q(item)}/${what}`,
  guestComment: (
    t: string,
    item: string,
    body: {
      body: string;
      time_sec: number | null;
      page: number | null;
      drawing?: ReviewStroke[] | null;
    },
  ) => send<ShareComment>('POST', `/api/v1/guest/${q(t)}/items/${q(item)}/comments`, body),
  markShareCommentImported: (commentId: string) =>
    send<ShareComment>('POST', `/api/v1/share/comments/${q(commentId)}/imported`),

  notifications: (query: string) => apiFetch<NotificationRow[]>(`/api/v1/notifications${query}`),
  unreadCount: () => apiFetch<{ count: number }>('/api/v1/notifications/unread-count'),
  markRead: (ids: string[], all = false) =>
    send<void>('POST', '/api/v1/notifications/read', { ids, all }),
  notifyPrefs: () =>
    apiFetch<{
      types: Record<string, boolean>;
      projects: { uuid: string; title: string; enabled: boolean }[];
    }>('/api/v1/notifications/prefs'),
  putNotifyPref: (key: string, enabled: boolean) =>
    send<unknown>('PUT', '/api/v1/notifications/prefs', { key, enabled }),
  watch: (p: string, id: string) =>
    apiFetch<WatchState>(`/api/v1/notifications/watch/${q(p)}/${q(id)}`),
  putWatch: (p: string, id: string, enabled: boolean) =>
    send<WatchState>('PUT', `/api/v1/notifications/watch/${q(p)}/${q(id)}`, { enabled }),

  notes: (p: string, f: string) => apiFetch<DocNote[]>(`${files(p, f)}/notes`),
  addNote: (p: string, f: string, body: Record<string, unknown>) =>
    send<DocNote>('POST', `${files(p, f)}/notes`, body),
  patchNote: (p: string, f: string, id: string, body: Record<string, unknown>) =>
    send<DocNote>('PATCH', `${files(p, f)}/notes/${q(id)}`, body),
  deleteNote: (p: string, f: string, id: string) =>
    send<void>('DELETE', `${files(p, f)}/notes/${q(id)}`),
  sheets: (p: string, f: string) => apiFetch<SheetData[]>(`${files(p, f)}/sheets`),
  annotatedPdfUrl: (p: string, f: string, flatten: boolean) =>
    `${files(p, f)}/annotated.pdf${flatten ? '?flatten=true' : ''}`,
  annotatedXlsxUrl: (p: string, f: string) => `${files(p, f)}/annotated.xlsx`,
};

/** Labels of the built-in roles; custom ones are learnt from `v04.roles()` (see useRoles). */
const ROLE_LABELS: Record<string, string> = {
  admin: 'Admin',
  executive_producer: 'Executive Producer',
  producer: 'Producer',
  director: 'Director',
  supervisor: 'Supervisor',
  lead: 'Lead',
  writer: 'Guionista',
  artist: 'Artist',
  external: 'External',
  client: 'Client',
};
const customLabels: Record<string, string> = {};
export const SUPER_ROLES: readonly string[] = ['admin', 'executive_producer'];
/** Remember the labels of every role (called by useRoles). */
export function learnRoles(rows: readonly RoleRow[]): void {
  for (const r of rows) if (!r.system) customLabels[r.name] = r.label;
}
export const roleLabel = (r: string) => ROLE_LABELS[r] ?? customLabels[r] ?? r;
/** Built-in roles, used until the full list has loaded. */
export const SYSTEM_ROLE_ROWS: readonly RoleRow[] = Object.entries(ROLE_LABELS).map(
  ([name, label]) => ({ name, label, system: true }),
);

const MONEY = new Intl.NumberFormat('en-GB', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
export const money = (n: number) => MONEY.format(n);
export const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Request failed');
/** CSS value of a stored colour: a design token name or a hex value. */
export const cssColor = (c: string) => (c.startsWith('--') ? `var(${c})` : c || 'transparent');

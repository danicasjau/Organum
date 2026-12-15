import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Banner, Button, Checkbox, Dialog, Select, Text, TextField } from '../../components/ui';
import {
  errorText,
  roleLabel,
  SUPER_ROLES,
  v04,
  type AccessLevel,
  type AccessRule,
} from '../../lib/api/v04';
import { useRoles } from '../users/useRoles';
import { ColorField } from './ColorField';
import './project.css';

export type AccessTarget =
  | { kind: 'folder'; relPath: string }
  | { kind: 'entity'; id: string; name: string; document: boolean };

const LEVELS: { value: AccessLevel; label: string }[] = [
  { value: 'view', label: 'View' },
  { value: 'comment', label: 'Comment' },
  { value: 'edit', label: 'Edit' },
  { value: 'hidden', label: 'Hidden' },
];

/** Folder settings, and permissions of one entity. The server enforces everything. */
export function AccessDialog({
  project,
  target,
  onClose,
}: {
  project: string;
  target: AccessTarget;
  onClose: () => void;
}) {
  const roles = useRoles();
  const queryClient = useQueryClient();
  const { data: members = [] } = useQuery({
    queryKey: ['members', project],
    queryFn: () => v04.members(project),
  });
  const file = useRef<HTMLInputElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState('');
  const [visibility, setVisibility] = useState<'inherit' | 'restricted'>('inherit');
  const [sensitive, setSensitive] = useState(false);
  const [rules, setRules] = useState<AccessRule[]>([]);
  const [error, setError] = useState<string | null>(null);
  const id = target.kind === 'folder' ? target.relPath : target.id;

  useEffect(() => {
    let stale = false;
    const load = async () => {
      if (target.kind === 'folder') {
        const [all, access] = await Promise.all([v04.folders(project), v04.folderAccess(project, id)]);
        if (stale) return;
        const f = all.find((x) => x.rel_path === id);
        setName(f?.display_name ?? '');
        setColor(f?.color ?? '');
        setVisibility(f?.visibility ?? 'inherit');
        setRules(access);
      } else {
        const a = await v04.entityAccess(project, id);
        if (stale) return;
        setVisibility(a.visibility);
        setSensitive(a.cost_sensitive);
        setRules(a.rules);
      }
      setLoaded(true);
    };
    load().catch((e: unknown) => !stale && setError(errorText(e)));
    return () => {
      stale = true;
    };
    // The dialog is mounted per target.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, id]);

  const run = async (job: () => Promise<unknown>, close: boolean) => {
    setError(null);
    try {
      await job();
      await queryClient.invalidateQueries();
      if (close) onClose();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const save = () =>
    target.kind === 'folder'
      ? v04.putFolder(project, { rel_path: id, display_name: name, color, visibility, rules })
      : v04.putEntityAccess(project, id, { visibility, cost_sensitive: sensitive, rules });
  const subject = (r: AccessRule) =>
    r.subject_type === 'role'
      ? roleLabel(r.subject_id)
      : (members.find((m) => m.account_id === r.subject_id)?.display_name ?? 'Former member');
  const has = (t: string, s: string) =>
    rules.some((r) => r.subject_type === t && r.subject_id === s);
  const addable = [
    ...roles
      .filter((r) => !SUPER_ROLES.includes(r.name) && !has('role', r.name))
      .map((r) => ({ value: `role:${r.name}`, label: r.label, group: 'Roles' })),
    ...members
      .filter((m) => !has('user', m.account_id))
      .map((m) => ({ value: `user:${m.account_id}`, label: m.display_name, group: 'People' })),
  ];
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={target.kind === 'folder' ? `Folder ${id}` : `Permissions of ${target.name}`}
      footer={
        <Button variant="primary" disabled={!loaded} onClick={() => void run(save, true)}>
          Save
        </Button>
      }
    >
      <div className="org-xpage">
        {error && <Banner severity="danger">{error}</Banner>}
        <div className="org-xform">
          {target.kind === 'folder' && (
            <>
              <Text>Name</Text>
              <TextField
                aria-label="Name"
                placeholder={id.split('/').pop()}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <Text>Color</Text>
              <ColorField value={color} onChange={setColor} />
              <Text>Image</Text>
              <span>
                <Button size="sm" onClick={() => file.current?.click()}>
                  Upload image…
                </Button>
                <input
                  ref={file}
                  className="org-xfile-input"
                  type="file"
                  accept="image/*"
                  tabIndex={-1}
                  aria-label="Folder image"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) void run(() => v04.uploadFolderImage(project, id, f), false);
                  }}
                />
              </span>
            </>
          )}
          <Text>Visibility</Text>
          <Select
            ariaLabel="Visibility"
            value={visibility}
            options={[
              { value: 'inherit', label: 'Inherit' },
              { value: 'restricted', label: 'Restricted: only the list below' },
            ]}
            onChange={(v) => setVisibility(v as typeof visibility)}
          />
        </div>
        {target.kind === 'entity' && target.document && (
          <Checkbox
            label="Cost-sensitive: needs Cost Control access"
            checked={sensitive}
            onChange={setSensitive}
          />
        )}
        {rules.map((r, i) => (
          <div key={`${r.subject_type}${r.subject_id}`} className="org-xpage__bar">
            <Text>{subject(r)}</Text>
            <Select
              ariaLabel={`Access of ${subject(r)}`}
              value={r.level}
              options={LEVELS}
              onChange={(v) =>
                setRules(rules.map((x, n) => (n === i ? { ...x, level: v as AccessLevel } : x)))
              }
            />
            <Button size="sm" onClick={() => setRules(rules.filter((_, n) => n !== i))}>
              Remove
            </Button>
          </div>
        ))}
        <Select
          ariaLabel="Add person or role"
          placeholder="Add person or role…"
          value=""
          options={addable}
          onChange={(v) => {
            const at = v.indexOf(':');
            setRules([
              ...rules,
              {
                subject_type: v.slice(0, at) as 'user' | 'role',
                subject_id: v.slice(at + 1),
                level: 'view',
              },
            ]);
          }}
        />
        <Text variant="muted">
          Hidden always wins. Nobody gets more than their role allows. Admin and Executive Producer
          see everything.
        </Text>
      </div>
    </Dialog>
  );
}

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  Banner,
  Button,
  Checkbox,
  Dialog,
  PasswordField,
  SearchField,
  Select,
  Text,
  TextField,
  useToast,
} from '../../components/ui';
import { apiClient, type EntityOut } from '../../lib/api/client';
import { errorText, v04, type ShareLink } from '../../lib/api/v04';
import { useProjectStore } from '../project/projectStore';
import '../project/project.css';

interface Choice {
  file_id: string;
  label: string;
  entityId: string;
}

/** Newest published files of each task; the server checks access to every one of them. */
export function shareChoices(entities: ReadonlyArray<EntityOut>): Choice[] {
  const out: Choice[] = [];
  for (const e of entities) {
    for (const d of e.departments ?? []) {
      for (const t of d.tasks ?? []) {
        const versions = t.product?.versions ?? [];
        const newest = [...versions].sort((a, b) => b.version_number - a.version_number)[0];
        for (const f of newest?.files ?? []) {
          out.push({
            file_id: f.id,
            entityId: e.id,
            label: `${e.name} / ${d.name} / ${newest?.label} / ${f.filename}`,
          });
        }
      }
    }
  }
  return out;
}

const DAYS = [1, 2, 3, 5, 7];

export function ShareDialog({
  entityId,
  product,
  onClose,
}: {
  entityId?: string;
  /** Files of one product version: they become the playlist. */
  product?: { title: string; files: ReadonlyArray<{ id: string; label: string }> };
  onClose: () => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const project = useProjectStore((s) => s.activeProjectUuid);
  const { data: tree } = useQuery({
    queryKey: ['entities', project],
    queryFn: () => apiClient.listEntities(project),
    enabled: Boolean(project),
  });
  const { data: settings } = useQuery({
    queryKey: ['global-settings'],
    queryFn: () => v04.settings(),
  });
  const newest = shareChoices(tree?.entities ?? []);
  // The version being shared may be older than the newest one.
  const choices = [
    ...(product?.files ?? [])
      .filter((f) => !newest.some((c) => c.file_id === f.id))
      .map((f) => ({ file_id: f.id, label: f.label, entityId: '' })),
    ...newest,
  ];
  const [title, setTitle] = useState(product?.title ?? '');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<{ file_id: string; comment: string; related: string[] }[]>(
    [],
  );
  const [touched, setTouched] = useState(false);
  const [password, setPassword] = useState('');
  const [days, setDays] = useState(7);
  const [comments, setComments] = useState(true);
  const [download, setDownload] = useState(false);
  const [emails, setEmails] = useState('');
  const [link, setLink] = useState<ShareLink | null>(null);
  const [error, setError] = useState<string | null>(null);

  const preset = product
    ? choices.filter((c) => product.files.some((f) => f.id === c.file_id))
    : choices.filter((c) => entityId !== undefined && c.entityId === entityId);
  const items = touched
    ? picked
    : preset.map((c) => ({ file_id: c.file_id, comment: '', related: [] as string[] }));
  const setItems = (next: typeof picked) => {
    setTouched(true);
    setPicked(next);
  };
  const text = query.trim().toLowerCase();
  const found = choices
    .filter((c) => !items.some((i) => i.file_id === c.file_id))
    .filter((c) => text && c.label.toLowerCase().includes(text))
    .slice(0, 30);
  const label = (id: string) => choices.find((c) => c.file_id === id)?.label ?? id;

  const create = async () => {
    setError(null);
    try {
      const made = await v04.createShare({
        project_uuid: project,
        title,
        password,
        expires_at: new Date(Date.now() + days * 86_400_000).toISOString(),
        allow_comments: comments,
        allow_download: download,
        invite: emails.split(/[,;\s]+/).filter(Boolean),
        items: items.map((i) => ({
          file_id: i.file_id,
          comment: i.comment,
          related: i.related
            .map((r) => items.findIndex((x) => x.file_id === r))
            .filter((n) => n >= 0),
        })),
      });
      setLink(made);
      await queryClient.invalidateQueries({ queryKey: ['share'] });
    } catch (e) {
      setError(errorText(e));
    }
  };
  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.push('success', 'Link copied');
    } catch {
      toast.push('warning', 'Copy the link by hand: the browser blocked the clipboard');
    }
  };
  return (
    <Dialog
      open
      wide
      onOpenChange={(o) => !o && onClose()}
      title="Share for review"
      footer={
        link ? (
          <Button onClick={onClose}>Close</Button>
        ) : (
          <Button
            variant="primary"
            disabled={!title.trim() || password.length < 6 || items.length === 0}
            onClick={() => void create()}
          >
            Create link
          </Button>
        )
      }
    >
      <div className="org-xpage">
        {error && <Banner severity="danger">{error}</Banner>}
        {link ? (
          <>
            <Text>Send the password separately from the link.</Text>
            <TextField readOnly aria-label="Link" value={link.url} />
            <Button variant="primary" onClick={() => void copy(link.url)}>
              Copy link
            </Button>
            {emails.trim() && !link.emails_sent && (
              <Banner severity="warning">
                No email was sent because SMTP is not configured. Copy the link and send it yourself.
              </Banner>
            )}
          </>
        ) : (
          <>
            {settings && !settings.smtp_configured && (
              <Banner severity="warning">
                Email is not configured: you will have to copy the link and send it yourself.
              </Banner>
            )}
            <div className="org-xform">
              <Text>Title</Text>
              <TextField
                aria-label="Title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <Text>Guest password</Text>
              <PasswordField
                aria-label="Guest password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <Text>Expires in</Text>
              <Select
                ariaLabel="Expires in"
                value={String(days)}
                options={DAYS.map((d) => ({
                  value: String(d),
                  label: d === 1 ? '1 day' : `${d} days`,
                }))}
                onChange={(v) => setDays(Number(v))}
              />
              <Text>Invite by email</Text>
              <TextField
                aria-label="Invite by email"
                placeholder="one@example.com, two@example.com"
                value={emails}
                onChange={(e) => setEmails(e.target.value)}
              />
            </div>
            <div className="org-xpage__bar">
              <Checkbox label="Allow comments" checked={comments} onChange={setComments} />
              <Checkbox label="Allow download" checked={download} onChange={setDownload} />
            </div>
            <Text variant="accent">Items</Text>
            <div className="org-xlist">
              {items.map((i, n) => {
                const set = (patch: Partial<(typeof items)[number]>) =>
                  setItems(items.map((x, k) => (k === n ? { ...x, ...patch } : x)));
                return (
                  <div key={i.file_id} className="org-xlist__row">
                    <Text>{label(i.file_id)}</Text>
                    <span className="org-xpage__grow" />
                    <TextField
                      aria-label={`Comment for ${label(i.file_id)}`}
                      placeholder="Comment"
                      value={i.comment}
                      onChange={(e) => set({ comment: e.target.value })}
                    />
                    {items.length > 1 && (
                      <Select
                        ariaLabel="Related item"
                        placeholder={
                          i.related.length ? `${i.related.length} related` : 'Link related item…'
                        }
                        value=""
                        options={items
                          .filter((x) => x.file_id !== i.file_id)
                          .map((x) => ({
                            value: x.file_id,
                            label: `${i.related.includes(x.file_id) ? '✓ ' : ''}${label(x.file_id)}`,
                          }))}
                        onChange={(r) =>
                          set({
                            related: i.related.includes(r)
                              ? i.related.filter((x) => x !== r)
                              : [...i.related, r],
                          })
                        }
                      />
                    )}
                    <Button
                      size="sm"
                      onClick={() => setItems(items.filter((_, k) => k !== n))}
                    >
                      Remove
                    </Button>
                  </div>
                );
              })}
            </div>
            <SearchField value={query} onChange={setQuery} placeholder="Find files to add" />
            <div className="org-xlist">
              {found.map((c) => (
                <button
                  key={c.file_id}
                  type="button"
                  className="org-xlist__row"
                  onClick={() =>
                    setItems([...items, { file_id: c.file_id, comment: '', related: [] }])
                  }
                >
                  + {c.label}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

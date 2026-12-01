import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { ThemeMode } from '../../app/App';
import { Badge, Banner, Button, ConfirmDialog, Text, useToast } from '../../components/ui';
import { errorText, v04, type ShareLink } from '../../lib/api/v04';
import { AuthenticatedShell } from '../auth/AuthenticatedShell';
import '../project/project.css';
import { ShareDialog } from './ShareDialog';

const when = (iso: string) => new Date(iso).toLocaleString();

function Comments({ link }: { link: ShareLink }) {
  const { data = [] } = useQuery({
    queryKey: ['share', 'comments', link.id],
    queryFn: () => v04.shareComments(link.id),
  });
  if (data.length === 0) return <Text variant="muted">No comments yet.</Text>;
  return (
    <>
      {data.map((c) => (
        <div key={c.id} className="org-xpage__bar">
          <strong>{c.author}</strong>
          {c.guest && <Badge tone="info">Guest</Badge>}
          <Text variant="muted">
            {link.items.find((i) => i.id === c.item_id)?.title}
            {c.time_sec !== null && ` · ${c.time_sec.toFixed(1)} s`}
            {c.page !== null && ` · page ${c.page}`}
          </Text>
          <Text>{c.body}</Text>
        </div>
      ))}
    </>
  );
}

export function SharePage({
  theme,
  onToggleTheme,
}: {
  theme: ThemeMode;
  onToggleTheme: () => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const { data = [], error } = useQuery({
    queryKey: ['share', 'links'],
    queryFn: () => v04.shareLinks(),
  });
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const run = async (job: () => Promise<unknown>, done?: string) => {
    try {
      await job();
      if (done) toast.push('success', done);
    } catch (e) {
      toast.push('danger', errorText(e));
    }
    await queryClient.invalidateQueries({ queryKey: ['share'] });
  };
  return (
    <AuthenticatedShell theme={theme} onToggleTheme={onToggleTheme} statusText="Share">
      <div className="org-xpage">
        <div className="org-xpage__bar">
          <Button variant="primary" onClick={() => setCreating(true)}>
            New review link
          </Button>
        </div>
        {error && <Banner severity="danger">{errorText(error)}</Banner>}
        {data.length === 0 && !error && <Text variant="muted">No review links yet.</Text>}
        <div className="org-xlist">
          {data.map((l) => (
            <div key={l.id} className="org-xlist__row">
              <strong>{l.title}</strong>
              <Badge tone={l.live ? 'success' : 'neutral'}>
                {l.revoked ? 'Revoked' : l.live ? 'Active' : 'Expired'}
              </Badge>
              <Text variant="muted">
                {l.project_title} · {l.items.length} items · by {l.created_by} · until{' '}
                {when(l.expires_at)}
              </Text>
              <span className="org-xpage__grow" />
              <Button size="sm" onClick={() => setOpen(open === l.id ? null : l.id)}>
                Comments
              </Button>
              {l.live && (
                <Button
                  size="sm"
                  onClick={() =>
                    void run(() => navigator.clipboard.writeText(l.url), 'Link copied')
                  }
                >
                  Copy link
                </Button>
              )}
              {!l.revoked && Date.parse(l.max_expires_at) > Math.max(Date.now(), Date.parse(l.expires_at)) && (
                <Button
                  size="sm"
                  title="A link lives at most 7 days from its creation"
                  onClick={() =>
                    void run(() => v04.extendShare(l.id, l.max_expires_at), 'Extended to the maximum')
                  }
                >
                  Extend
                </Button>
              )}
              {l.live && (
                <Button size="sm" variant="danger" onClick={() => setRevoking(l.id)}>
                  Revoke
                </Button>
              )}
              {open === l.id && (
                <div className="org-xpage">
                  <Comments link={l} />
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      {creating && <ShareDialog onClose={() => setCreating(false)} />}
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(o) => !o && setRevoking(null)}
        title="Revoke link"
        confirmLabel="Revoke"
        onConfirm={async () => {
          if (revoking) await run(() => v04.revokeShare(revoking));
        }}
      >
        Guests lose access immediately. This cannot be undone.
      </ConfirmDialog>
    </AuthenticatedShell>
  );
}

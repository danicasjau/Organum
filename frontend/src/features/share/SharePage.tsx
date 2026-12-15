import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Badge, Banner, Button, ConfirmDialog, Text, useToast } from '../../components/ui';
import { apiClient } from '../../lib/api/client';
import {
  errorText,
  v04,
  type ShareComment,
  type ShareItem,
  type ShareLink,
} from '../../lib/api/v04';
import { ReviewCommentCard, ReviewMedia } from './ReviewMedia';
import './review.css';
import '../project/project.css';
import { ShareDialog } from './ShareDialog';

const when = (iso: string) => new Date(iso).toLocaleString();

/** Copy a guest comment into its task's comments; its drawing becomes a linked annotation. */
async function importToTask(link: ShareLink, item: ShareItem, c: ShareComment): Promise<void> {
  if (!item.task_id || !item.file_id) throw new Error('This item is no longer in a task');
  const frame = c.time_sec !== null ? Math.round(c.time_sec * (item.fps ?? 24)) : null;
  const text = `${c.author}${c.guest ? ' (review link)' : ''}: ${c.body}`;
  let annotationId: string | null = null;
  if (c.drawing.length > 0 && item.kind !== 'pdf' && item.kind !== 'text' && item.kind !== 'audio') {
    const ann = await apiClient.createAnnotation(
      item.file_id,
      {
        kind: '2d',
        coord_space: 'image',
        frame_in: frame,
        frame_out: frame,
        note_text: text,
        vector_json: c.drawing as unknown as Array<Record<string, unknown>>,
      },
      link.project_uuid,
    );
    annotationId = ann.id;
  }
  await apiClient.createTaskComment(
    item.task_id,
    {
      body: c.page !== null ? `${text} (page ${c.page})` : text,
      kind: 'media',
      visibility: 'internal',
      file_id: item.file_id,
      annotation_id: annotationId,
      frame,
    },
    link.project_uuid,
  );
  await v04.markShareCommentImported(c.id);
}

/** The selected item, large, with the selected comment's drawing, video time or page. */
function ItemPreview({
  link,
  item,
  comment,
}: {
  link: ShareLink;
  item: ShareItem;
  comment: ShareComment | null;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [page, setPage] = useState(comment?.page ?? 1);
  useEffect(() => {
    if (comment?.page) setPage(comment.page);
    if (comment?.time_sec === null || comment?.time_sec === undefined) return;
    const at = comment.time_sec;
    const t = window.setTimeout(() => {
      if (!video.current) return;
      video.current.pause();
      video.current.currentTime = at;
    }, 0);
    return () => window.clearTimeout(t);
  }, [comment]);
  if (!item.file_id) return <Text variant="muted">This item is no longer available.</Text>;
  const onPage = !comment || comment.page === null || comment.page === page;
  return (
    <ReviewMedia
      kind={item.kind}
      url={apiClient.fileContentUrl(item.file_id, link.project_uuid)}
      previewUrl={apiClient.fileThumbnailUrl(item.file_id, link.project_uuid)}
      title={item.title}
      video={video}
      page={page}
      onPage={setPage}
      strokes={comment && onPage ? comment.drawing : []}
      pen={null}
    />
  );
}

/** Items of a link at left; the chosen one at right with its preview, comments and import. */
function LinkItems({ link }: { link: ShareLink }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const { data = [] } = useQuery({
    queryKey: ['share', 'comments', link.id],
    queryFn: () => v04.shareComments(link.id),
  });
  const [itemId, setItemId] = useState<string | null>(link.items[0]?.id ?? null);
  const [commentId, setCommentId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const doImport = async (item: ShareItem, c: ShareComment) => {
    setBusy(c.id);
    try {
      await importToTask(link, item, c);
      toast.push('success', 'Added to the task comments');
      await queryClient.invalidateQueries({ queryKey: ['share', 'comments', link.id] });
      await queryClient.invalidateQueries({ queryKey: ['task-comments', link.project_uuid] });
    } catch (e) {
      toast.push('danger', errorText(e));
    } finally {
      setBusy(null);
    }
  };
  if (link.items.length === 0) return <Text variant="muted">No items.</Text>;
  const item = link.items.find((i) => i.id === itemId) ?? link.items[0]!;
  const list = data.filter((c) => c.item_id === item.id);
  const comment = list.find((c) => c.id === commentId) ?? null;
  return (
    <div className="org-review-items" data-ui="review-link-items">
      <nav className="org-review-items__list" aria-label={`Items of ${link.title}`}>
        {link.items.map((i) => {
          const count = data.filter((c) => c.item_id === i.id).length;
          return (
            <button
              key={i.id}
              type="button"
              className="org-xlist__row"
              aria-pressed={i.id === item.id}
              data-selected={i.id === item.id ? 'true' : undefined}
              onClick={() => {
                setItemId(i.id);
                setCommentId(null);
              }}
            >
              {i.file_id && (
                <img
                  className="org-review-thumb"
                  src={apiClient.fileThumbnailUrl(i.file_id, link.project_uuid)}
                  alt=""
                  loading="lazy"
                />
              )}
              <span className="org-review-items__name">{i.title}</span>
              <Badge tone="neutral">
                {count} comment{count === 1 ? '' : 's'}
              </Badge>
            </button>
          );
        })}
      </nav>
      <section className="org-review-items__detail" aria-label={item.title}>
        <Text variant="accent">{item.title}</Text>
        <div className="org-review-items__media">
          <ItemPreview key={item.id} link={link} item={item} comment={comment} />
        </div>
        <div className="org-review-item__comments" aria-label={`Comments on ${item.title}`}>
          {list.length === 0 && <Text variant="muted">No comments yet.</Text>}
          {list.map((c) => (
            <ReviewCommentCard
              key={c.id}
              comment={c}
              selected={c.id === commentId}
              onShow={() => setCommentId(c.id === commentId ? null : c.id)}
              extra={
                c.imported ? (
                  <Badge tone="neutral">In task comments</Badge>
                ) : (
                  item.task_id && (
                    <Button
                      size="sm"
                      disabled={busy === c.id}
                      onClick={() => void doImport(item, c)}
                    >
                      Import to task comments
                    </Button>
                  )
                )
              }
            />
          ))}
        </div>
      </section>
    </div>
  );
}

/** Review links of every project the person can open (Settings > Review links). */
export function ShareContent() {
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
    <>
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
              <Button
                size="sm"
                aria-expanded={open === l.id}
                onClick={() => setOpen(open === l.id ? null : l.id)}
              >
                Items and comments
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
                  <LinkItems link={l} />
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
    </>
  );
}

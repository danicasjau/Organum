import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import {
  Badge,
  Banner,
  BrandWordmark,
  Button,
  Panel,
  PasswordField,
  Spinner,
  Stack,
  Text,
  TextArea,
  TextField,
  Topbar,
} from '../../components/ui';
import { ApiHttpError } from '../../lib/api/client';
import {
  errorText,
  v04,
  type GuestView,
  type ReviewStroke,
  type ShareComment,
} from '../../lib/api/v04';
import {
  canDrawOn,
  PenBar,
  REVIEW_PEN_COLORS,
  ReviewCommentCard,
  ReviewMedia,
} from './ReviewMedia';
import '../auth/AuthPages.css';
import '../project/project.css';
import './review.css';

function Entry({ token, onEnter }: { token: string; onEnter: () => void }) {
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await v04.guestEnter(token, { password, name, email });
      onEnter();
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <main className="org-login-main">
      <div className="org-login-card">
        <Panel title="Review">
          <form className="org-auth-form" onSubmit={(e) => void submit(e)}>
            <Stack gap="2">
              {error && <Banner severity="danger">{error}</Banner>}
              <label className="org-auth-field">
                <Text size="sm" variant="muted">
                  Password
                </Text>
                <PasswordField
                  required
                  value={password}
                  autoComplete="off"
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              <label className="org-auth-field">
                <Text size="sm" variant="muted">
                  Your name
                </Text>
                <TextField required value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label className="org-auth-field">
                <Text size="sm" variant="muted">
                  Your email
                </Text>
                <TextField
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <Text size="sm" variant="muted">
                Your name is shown next to your comments.
              </Text>
              <div className="org-auth-actions">
                <Button type="submit" variant="primary">
                  Open review
                </Button>
              </div>
            </Stack>
          </form>
        </Panel>
      </div>
    </main>
  );
}

/** Guest player. It only ever talks to /api/v1/guest/{token}. */
export function ReviewPage() {
  const { token = '' } = useParams();
  const [view, setView] = useState<GuestView | null>(null);
  const [state, setState] = useState<'loading' | 'entry' | 'open' | 'gone'>('loading');
  const [current, setCurrent] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [penColor, setPenColor] = useState<string>(REVIEW_PEN_COLORS[0]);
  const [strokes, setStrokes] = useState<ReviewStroke[]>([]);
  const video = useRef<HTMLVideoElement>(null);

  const load = useCallback(async () => {
    try {
      const v = await v04.guestView(token);
      setView(v);
      setCurrent((c) => c ?? v.items[0]?.id ?? null);
      setState('open');
    } catch (e) {
      setState(e instanceof ApiHttpError && e.status === 403 ? 'entry' : 'gone');
    }
  }, [token]);
  useEffect(() => void load(), [load]);

  const item = view?.items.find((i) => i.id === current);
  const related = view?.items.filter((i) => item?.related.includes(i.id)) ?? [];
  const commentsOf = (itemId: string) => view?.comments.filter((c) => c.item_id === itemId) ?? [];
  const comments = current ? commentsOf(current) : [];
  const shownComment = comments.find((c) => c.id === shown) ?? null;
  const openItem = (id: string) => {
    if (id !== current) {
      setCurrent(id);
      setPage(1);
      setShown(null);
      setStrokes([]);
      setDrawing(false);
    }
  };
  /** Show a comment: its drawing over the item, at its time or page. */
  const show = (c: ShareComment) => {
    openItem(c.item_id);
    setShown(c.id);
    setDrawing(false);
    if (c.page !== null) setPage(c.page);
    if (c.time_sec !== null) {
      const seek = () => {
        if (!video.current || c.time_sec === null) return;
        video.current.pause();
        video.current.currentTime = c.time_sec;
      };
      // The video element may only mount after switching item.
      window.setTimeout(seek, 0);
    }
  };
  const post = async () => {
    if (!item || !body.trim()) return;
    setError(null);
    try {
      await v04.guestComment(token, item.id, {
        body: body.trim(),
        time_sec: item.kind === 'video' ? (video.current?.currentTime ?? 0) : null,
        page: item.kind === 'pdf' ? page : null,
        drawing: strokes.length > 0 ? strokes : null,
      });
      setBody('');
      setStrokes([]);
      setDrawing(false);
      await load();
    } catch (e) {
      setError(errorText(e));
    }
  };
  // While drawing, only your new strokes are shown; otherwise the comment you picked.
  const visibleStrokes = drawing || strokes.length > 0 ? strokes : (shownComment?.drawing ?? []);
  return (
    <div className="org-login-shell" data-ui="review-page">
      <Topbar
        left={<BrandWordmark label="ORGANUM" />}
        right={view && <Text variant="muted">{view.me}</Text>}
      />
      {state === 'loading' && <Spinner label="Opening review" />}
      {state === 'gone' && (
        <main className="org-login-main">
          <Banner severity="warning">This link does not exist or is no longer active.</Banner>
        </main>
      )}
      {state === 'entry' && <Entry token={token} onEnter={() => void load()} />}
      {state === 'open' && view && (
        <div className="org-review-grid">
          <nav className="org-xlist org-review-items" aria-label="Items">
            {view.items.map((i) => {
              const open = i.id === current;
              const list = commentsOf(i.id);
              return (
                <div key={i.id}>
                  <button
                    type="button"
                    className="org-xlist__row"
                    data-selected={open ? 'true' : undefined}
                    aria-current={open ? 'true' : undefined}
                    aria-expanded={open}
                    onClick={() => openItem(i.id)}
                  >
                    <img
                      className="org-review-thumb"
                      src={v04.guestMedia(token, i.id, 'thumbnail')}
                      alt=""
                      loading="lazy"
                    />
                    {i.title}
                    {list.length > 0 && <Badge tone="neutral">{list.length}</Badge>}
                  </button>
                  {open && list.length > 0 && (
                    <div className="org-review-item__comments" aria-label={`Comments on ${i.title}`}>
                      {list.map((c) => (
                        <ReviewCommentCard
                          key={c.id}
                          comment={c}
                          selected={c.id === shown}
                          onShow={() => show(c)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            {view.items.length === 0 && <Text variant="muted">Nothing to review.</Text>}
          </nav>
          <main className="org-xpage">
            <h1 className="org-review-title">{view.title}</h1>
            {item && (
              <>
                {item.comment && <Text>{item.comment}</Text>}
                {view.allow_comments && canDrawOn(item.kind) && (
                  <PenBar
                    drawing={drawing}
                    onToggle={() => {
                      setDrawing((d) => !d);
                      setShown(null);
                      video.current?.pause();
                    }}
                    color={penColor}
                    onColor={setPenColor}
                    pending={strokes.length}
                    onClear={() => setStrokes([])}
                  />
                )}
                <ReviewMedia
                  key={item.id}
                  kind={item.kind}
                  url={v04.guestMedia(token, item.id, 'view')}
                  previewUrl={v04.guestMedia(token, item.id, 'thumbnail')}
                  title={item.title}
                  video={video}
                  page={page}
                  onPage={(n) => {
                    setPage(n);
                    setStrokes([]);
                  }}
                  strokes={visibleStrokes}
                  pen={drawing ? { color: penColor, size: 4 } : null}
                  onStroke={(st) => setStrokes((prev) => [...prev, st])}
                />
                {view.allow_download && (
                  <a className="org-btn" href={v04.guestMedia(token, item.id, 'download')} download>
                    Download {item.filename}
                  </a>
                )}
              </>
            )}
          </main>
          <aside className="org-xpage" aria-label="Comments">
            {related.length > 0 && (
              <>
                <Text variant="accent">Related</Text>
                {related.map((r) => (
                  <Button key={r.id} size="sm" onClick={() => openItem(r.id)}>
                    {r.title}
                  </Button>
                ))}
              </>
            )}
            <Text variant="accent">Comments</Text>
            {comments.map((c) => (
              <ReviewCommentCard
                key={c.id}
                comment={c}
                selected={c.id === shown}
                onShow={() => show(c)}
              />
            ))}
            {error && <Banner severity="danger">{error}</Banner>}
            {view.allow_comments && item ? (
              <>
                <TextArea
                  aria-label="New comment"
                  placeholder={
                    item.kind === 'video'
                      ? 'Comment at the current time (pause, draw, then write)'
                      : 'Write a comment'
                  }
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
                <Button variant="primary" disabled={!body.trim()} onClick={() => void post()}>
                  Send comment
                </Button>
              </>
            ) : (
              <Text variant="muted">Comments are off for this review.</Text>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}

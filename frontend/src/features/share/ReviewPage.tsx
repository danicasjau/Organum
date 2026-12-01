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
import { errorText, v04, type GuestView, type ShareItem } from '../../lib/api/v04';
import '../auth/AuthPages.css';
import '../project/project.css';
import './review.css';

function PdfPage({ url, onPage }: { url: string; onPage: (n: number) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [page, setPage] = useState(1);
  const [count, setCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    let cleanup: (() => void) | undefined;
    void (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          'pdfjs-dist/build/pdf.worker.min.mjs',
          import.meta.url,
        ).toString();
        const doc = await pdfjs.getDocument({ url, withCredentials: true }).promise;
        cleanup = () => void doc.destroy();
        if (stale) return cleanup();
        setCount(doc.numPages);
        const p = await doc.getPage(page);
        const viewport = p.getViewport({ scale: 1.4 });
        const el = canvas.current;
        const ctx = el?.getContext('2d');
        if (!el || !ctx || stale) return;
        el.width = viewport.width;
        el.height = viewport.height;
        await p.render({ canvasContext: ctx, canvas: el, viewport }).promise;
      } catch (e) {
        if (!stale) setError(errorText(e));
      }
    })();
    onPage(page);
    return () => {
      stale = true;
      cleanup?.();
    };
  }, [url, page, onPage]);
  if (error) return <Banner severity="danger">{error}</Banner>;
  return (
    <>
      <div className="org-xpage__bar">
        <Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
          Previous page
        </Button>
        <Text>
          {page} / {count || '…'}
        </Text>
        <Button size="sm" disabled={page >= count} onClick={() => setPage(page + 1)}>
          Next page
        </Button>
      </div>
      <canvas ref={canvas} className="org-review-media" />
    </>
  );
}

function TextItem({ url }: { url: string }) {
  const [text, setText] = useState('');
  useEffect(() => {
    let stale = false;
    fetch(url, { credentials: 'include' })
      .then((r) => (r.ok ? r.text() : 'This file cannot be shown.'))
      .then((t) => !stale && setText(t))
      .catch(() => !stale && setText('This file cannot be shown.'));
    return () => {
      stale = true;
    };
  }, [url]);
  return <pre className="org-review-text">{text}</pre>;
}

function Media({
  token,
  item,
  video,
  onPage,
}: {
  token: string;
  item: ShareItem;
  video: React.RefObject<HTMLVideoElement | null>;
  onPage: (n: number) => void;
}) {
  const url = v04.guestMedia(token, item.id, 'view');
  switch (item.kind) {
    case 'video':
      return <video ref={video} className="org-review-media" src={url} controls />;
    case 'audio':
      return <audio src={url} controls />;
    case 'pdf':
      return <PdfPage key={item.id} url={url} onPage={onPage} />;
    case 'text':
      return <TextItem url={url} />;
    default:
      return <img className="org-review-media" src={url} alt={item.title} />;
  }
}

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

const stamp = (s: number) =>
  `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

/** Guest player. It only ever talks to /api/v1/guest/{token}. */
export function ReviewPage() {
  const { token = '' } = useParams();
  const [view, setView] = useState<GuestView | null>(null);
  const [state, setState] = useState<'loading' | 'entry' | 'open' | 'gone'>('loading');
  const [current, setCurrent] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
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
  const comments = view?.comments.filter((c) => c.item_id === current) ?? [];
  const post = async () => {
    if (!item || !body.trim()) return;
    setError(null);
    try {
      await v04.guestComment(token, item.id, {
        body: body.trim(),
        time_sec: item.kind === 'video' ? (video.current?.currentTime ?? 0) : null,
        page: item.kind === 'pdf' ? page : null,
      });
      setBody('');
      await load();
    } catch (e) {
      setError(errorText(e));
    }
  };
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
          <nav className="org-xlist" aria-label="Items">
            {view.items.map((i) => (
              <button
                key={i.id}
                type="button"
                className="org-xlist__row"
                data-selected={i.id === current ? 'true' : undefined}
                aria-current={i.id === current ? 'true' : undefined}
                onClick={() => {
                  setCurrent(i.id);
                  setPage(1);
                }}
              >
                <img
                  className="org-review-thumb"
                  src={v04.guestMedia(token, i.id, 'thumbnail')}
                  alt=""
                  loading="lazy"
                />
                {i.title}
              </button>
            ))}
            {view.items.length === 0 && <Text variant="muted">Nothing to review.</Text>}
          </nav>
          <main className="org-xpage">
            <h1 className="org-review-title">{view.title}</h1>
            {item && (
              <>
                {item.comment && <Text>{item.comment}</Text>}
                <Media key={item.id} token={token} item={item} video={video} onPage={setPage} />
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
                  <Button key={r.id} size="sm" onClick={() => setCurrent(r.id)}>
                    {r.title}
                  </Button>
                ))}
              </>
            )}
            <Text variant="accent">Comments</Text>
            {comments.map((c) => (
              <div key={c.id} className="org-xbox">
                <div className="org-xpage__bar">
                  <strong>{c.author}</strong>
                  {c.guest && <Badge tone="info">Guest</Badge>}
                  {c.time_sec !== null && (
                    <Button
                      size="sm"
                      onClick={() => {
                        if (video.current && c.time_sec !== null) {
                          video.current.currentTime = c.time_sec;
                        }
                      }}
                    >
                      {stamp(c.time_sec)}
                    </Button>
                  )}
                  {c.page !== null && <Text variant="muted">page {c.page}</Text>}
                </div>
                <Text>{c.body}</Text>
              </div>
            ))}
            {error && <Banner severity="danger">{error}</Banner>}
            {view.allow_comments && item ? (
              <>
                <TextArea
                  aria-label="New comment"
                  placeholder={
                    item.kind === 'video' ? 'Comment at the current time' : 'Write a comment'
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

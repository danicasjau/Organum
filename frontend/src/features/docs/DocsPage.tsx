import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { ThemeMode } from '../../app/App';
import { Dialog, Kbd, SearchField, SideNav, Text } from '../../components/ui';
import { useAuthStore } from '../auth/authStore';
import { MainShell } from '../main/MainShell';
import '../project/project.css';
import { CHAPTERS, chaptersFor, searchChapters, type DocChapter } from './docsContent';
import './docs.css';

/** Captures of the end-to-end fixture project, made by `npm run docs:captures`. */
const CAPTURES = import.meta.glob<string>('./captures/*.jpg', {
  eager: true,
  query: '?url',
  import: 'default',
});

const captureUrl = (name: string) => CAPTURES[`./captures/${name}.jpg`];

function Capture({ name, alt, onZoom }: { name: string; alt: string; onZoom: () => void }) {
  const url = captureUrl(name);
  if (!url) return null;
  return (
    <button type="button" className="org-docs__capture" aria-label={`Enlarge: ${alt}`} onClick={onZoom}>
      <img src={url} alt={alt} loading="lazy" />
    </button>
  );
}

function Chapter({ chapter, onZoom }: { chapter: DocChapter; onZoom: (c: DocChapter) => void }) {
  return (
    <article className="org-docs__chapter" aria-label={chapter.title}>
      <h1>{chapter.title}</h1>
      <p className="org-docs__intro">{chapter.intro}</p>
      {chapter.capture && (
        <Capture name={chapter.capture} alt={chapter.title} onZoom={() => onZoom(chapter)} />
      )}
      {chapter.sections.map((s) => (
        <section key={s.title}>
          <h2>{s.title}</h2>
          <ul>
            {s.points.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </section>
      ))}
      {chapter.keys && (
        <section>
          <h2>Keyboard and mouse</h2>
          <dl className="org-docs__keys">
            {chapter.keys.map(([key, action]) => (
              <div key={key}>
                <dt>
                  <Kbd>{key}</Kbd>
                </dt>
                <dd>{action}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </article>
  );
}

/** Documentation of the whole application, with a capture of each part. */
export function DocsPage({
  theme,
  onToggleTheme,
}: {
  theme: ThemeMode;
  onToggleTheme: () => void;
}) {
  const [params, setParams] = useSearchParams();
  const auth = useAuthStore((s) => s.auth);
  const [query, setQuery] = useState('');
  const [zoom, setZoom] = useState<DocChapter | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const allowed = chaptersFor(CHAPTERS, {
    isSuper: auth?.is_super ?? false,
    isClient: auth?.user.role_name === 'client',
    capabilities: auth?.capabilities ?? [],
  });
  const found = searchChapters(allowed, query);
  const chapter = found.find((c) => c.id === params.get('chapter')) ?? found[0];
  useEffect(() => {
    body.current?.scrollTo({ top: 0 });
  }, [chapter?.id]);
  const groups = [...new Set(allowed.map((c) => c.group))];
  return (
    <MainShell theme={theme} onToggleTheme={onToggleTheme} statusText="Documentation">
      <div className="org-sidenav-shell">
        <div className="org-docs__nav">
          <div className="org-docs__search">
            <SearchField
              value={query}
              onChange={setQuery}
              placeholder="Search the documentation"
              ariaLabel="Search the documentation"
            />
          </div>
          <SideNav<string>
            ariaLabel="Documentation chapters"
            activeId={chapter?.id ?? ''}
            onSelect={(id) => setParams({ chapter: id }, { replace: true })}
            groups={groups.map((title) => ({
              title,
              items: found
                .filter((c) => c.group === title)
                .map((c) => ({ id: c.id, label: c.title })),
            }))}
          />
        </div>
        <div ref={body} className="org-docs__body org-selectable">
          {chapter ? (
            <Chapter chapter={chapter} onZoom={setZoom} />
          ) : (
            <Text variant="muted">Nothing found.</Text>
          )}
        </div>
      </div>
      <Dialog
        open={zoom !== null}
        onOpenChange={(o) => !o && setZoom(null)}
        title={zoom?.title ?? ''}
        wide
      >
        {zoom?.capture && (
          <img className="org-docs__zoom" src={captureUrl(zoom.capture)} alt={zoom.title} />
        )}
      </Dialog>
    </MainShell>
  );
}

import { useState } from 'react';
import { ArrowDownToLine, ChevronRight, History } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { useApiResource } from '../../lib/useApiResource';
import { uuid } from '../../lib/utils';
import { Sheet } from '../WorkspaceSheet';
import { bounds, fit, frameBox, label, type Board, type Page, type Snapshot } from './model';
import { canvasPatch } from './drawing';
import { download, exportArtwork } from './export';
import { Scene } from './Scene';

type Pages = Map<string, Page>;
type Change = { id: string; action: string; fields: string[] };
type Plan = Snapshot & { preview: string; changes: Change[] };
type Entry = {
  author: string | null;
  version: number;
  createdAt: string;
  count: number;
  agentId: string | null;
};
type List = { versions: Entry[]; nextBefore: number | null };
const short = (e: unknown) =>
  e instanceof ApiError && e.status < 500 ? e.message : 'Couldn’t connect. Try again.';

function Miniature({ space, board, pages }: { space: string; board: Board; pages: Pages }) {
  const box = bounds([...board.objects, ...board.frames.map(frameBox)]);
  return (
    <div aria-hidden className="canvas-preview">
      <Scene
        preview
        objects={board.objects}
        links={board.links}
        pages={pages}
        spaceId={space}
        view={fit(box, 400, 212, 16)}
      />
    </div>
  );
}

function HistoryList({ space, select }: { space: string; select: (version: number) => void }) {
  const [before, page] = useState(0);
  const entries = useApiResource<List>(
    '/spaces/' + space + '/canvas/history' + (before ? '?before=' + before : ''),
  );
  return (
    <section className="grid gap-2">
      <h3 className="font-semibold text-sm flex gap-2 items-center">
        <History size={16} />
        Version history
      </h3>
      {entries.loading && <span role="status">Opening history…</span>}
      {entries.error && (
        <button className="set-btn" onClick={entries.reload}>
          Retry history
        </button>
      )}
      {entries.data && !entries.data.versions.length && (
        <span className="text-set-dim text-sm">No saved versions</span>
      )}
      {entries.data?.versions.map((v) => (
        <button className="canvas-version" key={v.version} onClick={() => select(v.version)}>
          <span className="font-semibold">v{v.version}</span>
          <span className="min-w-0 truncate">
            {v.agentId ? 'Agent · ' : ''}
            {v.author || 'Former member'}
            <time className="block text-set-dim text-xs" dateTime={v.createdAt}>
              {new Date(v.createdAt).toLocaleString()}
            </time>
          </span>
          <ChevronRight size={16} />
        </button>
      ))}
      {entries.data?.nextBefore && (
        <button className="set-btn" onClick={() => page(entries.data!.nextBefore!)}>
          Older versions
        </button>
      )}
      {!!before && (
        <button className="set-btn" onClick={() => page(0)}>
          Latest versions
        </button>
      )}
    </section>
  );
}

export function CanvasFiles({
  space,
  pages,
  board,
  close,
  restore,
  author,
  dirty,
  initialVersion = 0,
}: {
  initialVersion?: number;
  space: string;
  board: Board;
  pages: Pages;
  close: () => void;
  restore: (board: Board) => void;
  author: boolean;
  dirty: boolean;
}) {
  const [version, select] = useState(initialVersion);
  const [busy, setBusy] = useState(false);
  const [error, report] = useState('');
  const past = useApiResource<Snapshot>(
    version ? '/spaces/' + space + '/canvas/history?version=' + version : null,
  );
  const source = past.data?.board ?? board;
  async function artwork(format: 'svg' | 'png') {
    setBusy(true);
    report('');
    try {
      await exportArtwork(source, pages, format);
    } catch (e) {
      report(e instanceof Error ? e.message : 'Could not export this artwork.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet title={version ? 'Canvas version ' + version : 'Canvas files'} close={close} busy={busy}>
      <div className="grid gap-5 text-sm">
        {version > 0 && (
          <button className="set-btn justify-self-start" disabled={busy} onClick={() => select(0)}>
            Back to history
          </button>
        )}
        {past.error ? (
          <button className="set-btn" onClick={past.reload}>
            Retry version
          </button>
        ) : past.loading ? (
          <span role="status">Opening version…</span>
        ) : (
          <>
            {!!version && (
              <>
                <Miniature space={space} pages={pages} board={source} />
                <p>
                  {source.objects.length} objects · {source.frames.length} frames · {source.links.length}{' '}
                  connectors
                </p>
                {author && (
                  <button className="set-btn-primary" disabled={busy} onClick={() => restore(source)}>
                    Use as unsaved draft
                  </button>
                )}
              </>
            )}
            <div className="grid gap-2">
              <h3 className="flex items-center gap-2 font-semibold">
                <ArrowDownToLine size={16} />
                Download {dirty && !version ? 'local draft' : 'canvas'}
              </h3>
              <div className="flex flex-wrap gap-2">
                <button
                  className="set-btn"
                  disabled={busy || !source.objects.length}
                  onClick={() => void artwork('svg')}
                >
                  SVG
                </button>
                <button
                  className="set-btn"
                  disabled={busy || !source.objects.length}
                  onClick={() => void artwork('png')}
                >
                  PNG
                </button>
                <button
                  className="set-btn"
                  disabled={busy}
                  onClick={() =>
                    download(
                      new Blob([JSON.stringify(source, null, 2)], { type: 'application/json' }),
                      'canvas.json',
                    )
                  }
                >
                  Editable JSON
                </button>
              </div>
              <p className="text-xs text-set-dim">
                Artwork includes placed objects and their images. JSON keeps links to workspace files.
              </p>
              {busy && <span role="status">Preparing artwork…</span>}
              {error && <p role="alert">{error}</p>}
            </div>
          </>
        )}
        {!version && <HistoryList space={space} select={select} />}
      </div>
    </Sheet>
  );
}

function describe(board: Board, id: string, pages: Pages) {
  const o = board.objects.find((o) => o.id === id);
  return o ? label(o, pages).slice(0, 80) : board.frames.find((f) => f.id === id)?.title || id.slice(0, 8);
}

export function Compare({
  space,
  pages,
  board,
  base,
  close,
  saved,
  replace,
}: {
  space: string;
  pages: Pages;
  board: Board;
  base: Snapshot;
  close: () => void;
  saved: (value: Snapshot) => void;
  replace: (board: Board) => void;
}) {
  const path = '/spaces/' + space + '/canvas';
  const [requestId] = useState(uuid);
  const [busy, wait] = useState(false);
  const [error, report] = useState('');
  const payload = { version: base.version, patch: canvasPatch(base.board, board) };
  const result = useApiResource<Plan>(path + '/preview', payload);
  const live = useApiResource<Snapshot>(result.error ? path : null);
  const plan = result.data;
  const conflict = result.error?.message.match(/Canvas conflict on ([0-9a-f-]{36}) \((\w+)\)/);
  const current = live.data?.board;
  const id = conflict?.[1];
  const field = conflict?.[2];
  const theirs = current && [...current.objects, ...current.frames].find((o) => o.id === id);
  const ours = [...board.objects, ...board.frames].find((o) => o.id === id);
  const canResolve = !!(
    theirs &&
    ours &&
    field &&
    (Object.hasOwn(theirs, field) || Object.hasOwn(ours, field))
  );
  function resolve() {
    if (!canResolve || !field || !theirs) return;
    const keep = <T extends { id: string }>(item: T) =>
      item.id === id ? { ...item, [field]: Reflect.get(theirs, field) } : item;
    replace({ ...board, objects: board.objects.map(keep), frames: board.frames.map(keep) });
  }
  async function apply() {
    if (!plan || busy) return;
    wait(true);
    report('');
    try {
      if (plan.changes.length)
        await api.post(path + '/apply', { ...payload, requestId, preview: plan.preview });
      saved(await api.get<Snapshot>(path));
    } catch (e) {
      report(short(e));
    } finally {
      wait(false);
    }
  }
  return (
    <Sheet title="Compare canvas changes" close={close} busy={busy}>
      <div className="grid gap-4 text-sm">
        {result.loading ? (
          <span role="status">Checking both versions…</span>
        ) : result.error ? (
          <div className="grid gap-3">
            <p role="alert">{conflict ? 'Both versions changed the same object.' : short(result.error)}</p>
            {current && (
              <>
                <h3>Saved version {live.data?.version}</h3>
                <Miniature board={current} pages={pages} space={space} />
                <h3>Your draft</h3>
                <Miniature board={board} pages={pages} space={space} />
                {canResolve && field && theirs && ours && (
                  <div className="grid gap-2">
                    <strong>
                      {describe(board, ours.id, pages)} · {field}
                    </strong>
                    <p>Saved · {JSON.stringify(Reflect.get(theirs, field))?.slice(0, 150) ?? 'Removed'}</p>
                    <p>Yours · {JSON.stringify(Reflect.get(ours, field))?.slice(0, 150) ?? 'Removed'}</p>
                    <button className="set-btn" onClick={resolve}>
                      Use saved {field} and compare again
                    </button>
                  </div>
                )}
              </>
            )}
            <button className="set-btn" onClick={close}>
              Keep editing my draft
            </button>
            <button className="set-btn-ghost" onClick={result.reload}>
              Check again
            </button>
          </div>
        ) : (
          plan && (
            <>
              <Miniature board={plan.board} pages={pages} space={space} />
              {!plan.changes.length ? (
                <p>The latest canvas already includes these changes.</p>
              ) : (
                <>
                  <p>Your changes on top of version {plan.version}</p>
                  <ul className="grid gap-1 max-h-40 overflow-y-auto">
                    {plan.changes.map((c, i) => (
                      <li key={i}>
                        <span className="capitalize">{c.action}</span> ·{' '}
                        {describe(c.action === 'removed' ? base.board : plan.board, c.id, pages)}
                        {c.action === 'edited' ? ' · ' + c.fields.join(', ') : ''}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {error && (
                <p role="alert">
                  {error}{' '}
                  <button className="underline" onClick={result.reload}>
                    Compare again
                  </button>
                </p>
              )}
              <button className="set-btn-primary" disabled={busy} onClick={apply}>
                {busy ? 'Checking…' : plan.changes.length ? 'Save merged canvas' : 'Open latest canvas'}
              </button>
            </>
          )
        )}
      </div>
    </Sheet>
  );
}

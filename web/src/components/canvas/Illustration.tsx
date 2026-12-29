import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../../lib/api';
import { uuid } from '../../lib/utils';
import { useApiResource } from '../../lib/useApiResource';
import { Sheet } from '../WorkspaceSheet';
import { renderArtwork } from './export';
import type { Frame, Graph, Snapshot } from './model';

type Image = { src: string; alt: string };
type Props = { space: string; insert: (value: Image) => void; close: () => void };
type Still = { file: File; url: string; requestId: string };

function Preview({
  space,
  snapshot,
  graph,
  frame,
  insert,
  close,
  busy,
  saving,
}: Props & {
  snapshot: Snapshot;
  graph: Graph;
  frame?: Frame;
  busy: boolean;
  saving: (busy: boolean) => void;
}) {
  const [still, show] = useState<Still>();
  const [description, describe] = useState('');
  const [attempt, retry] = useState(0);
  const [problem, report] = useState('');
  useEffect(() => {
    let dispose = false;
    let url = '';
    report('');
    const pages = new Map(graph.nodes.map((p) => [p.id, p]));
    renderArtwork(snapshot.board, pages, 'png', frame)
      .then((blob) => {
        if (dispose) return;
        url = URL.createObjectURL(blob);
        show({ url, file: new File([blob], 'drawing.png', { type: 'image/png' }), requestId: uuid() });
      })
      .catch((e) => {
        if (!dispose) report(e instanceof Error ? e.message : 'Couldn’t draw the preview.');
      });
    return () => {
      dispose = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [snapshot, graph, frame, attempt]);

  const alt = description
    .trim()
    .replace(/[\[\]\r\n]/g, ' ')
    .trim();
  async function save() {
    if (!still || !alt || busy) return;
    saving(true);
    report('');
    try {
      const path =
        '/spaces/' +
        space +
        '/canvas/artwork?version=' +
        snapshot.version +
        '&requestId=' +
        still.requestId +
        (frame ? '&frameId=' + frame.id : '');
      const { image } = await api.upload<{ image: { id: string } }>(path, [still.file]);
      insert({ src: '/api/files/' + image.id, alt });
      close();
    } catch (e) {
      report(
        e instanceof ApiError && e.status < 500
          ? e.message
          : 'Couldn’t confirm the upload. Try inserting it again.',
      );
    } finally {
      saving(false);
    }
  }
  return (
    <>
      {still ? (
        <figure className="space-y-2">
          <img
            alt={alt || 'Drawing preview'}
            className="w-full max-h-[33dvh] rounded-md border border-set-border object-contain"
            src={still.url}
          />
          <figcaption className="text-sm text-set-dim">
            Canvas v{snapshot.version} · This image stays in workspace files when the drawing changes.
          </figcaption>
        </figure>
      ) : (
        !problem && <p role="status">Preparing image…</p>
      )}
      {still && (
        <label>
          Image description
          <textarea
            rows={2}
            className="set-input"
            value={description}
            maxLength={900}
            disabled={busy}
            onChange={(event) => describe(event.target.value)}
          />
        </label>
      )}
      {problem && (
        <p role="alert" className="text-set-err">
          {problem}
          {!still && (
            <>
              {' '}
              <button className="underline min-h-11" type="button" onClick={() => retry((n) => n + 1)}>
                Retry
              </button>
            </>
          )}
        </p>
      )}
      {still && (
        <footer>
          <button className="set-btn" type="button" onClick={close} disabled={busy}>
            Cancel
          </button>
          <button className="set-btn-primary" type="button" onClick={save} disabled={busy || !alt}>
            {busy ? 'Inserting…' : 'Insert drawing'}
          </button>
        </footer>
      )}
    </>
  );
}

export default function Illustration(props: Props) {
  const { space, close } = props;
  const [busy, saving] = useState(false);
  const canvas = useApiResource<Snapshot>('/spaces/' + space + '/canvas');
  const graph = useApiResource<Graph>('/spaces/' + space + '/graph');
  const [selection, choose] = useState<string>();
  const board = canvas.data?.board;
  const frame = board?.frames.find((f) => f.id === (selection ?? board.frames[0]?.id));
  return (
    <Sheet title="Insert from Canvas" close={close} busy={busy}>
      <div className="set-sheet-form">
        {canvas.error || graph.error ? (
          <p role="alert">
            Couldn’t open this canvas.{' '}
            <button
              type="button"
              className="min-h-11 underline"
              onClick={() => {
                canvas.reload();
                graph.reload();
              }}
            >
              Retry
            </button>
          </p>
        ) : !canvas.data || !board || !graph.data ? (
          <p role="status">Loading canvas…</p>
        ) : !board.objects.length ? (
          <div className="grid gap-2">
            <p>Save a drawing in Canvas to use it here.</p>
            <Link
              className="set-btn justify-self-start"
              to={'/app/space/' + space + '/canvas'}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open Canvas in a new tab
            </Link>
            <button
              className="underline justify-self-start min-h-11"
              onClick={() => {
                canvas.reload();
                graph.reload();
              }}
              type="button"
            >
              Check for drawings
            </button>
          </div>
        ) : (
          <>
            {!!board.frames.length && (
              <label>
                View
                <select
                  className="set-input"
                  value={frame?.id ?? ''}
                  disabled={busy}
                  onChange={(e) => choose(e.target.value)}
                >
                  {board.frames.map((f, i) => (
                    <option value={f.id} key={f.id}>
                      {f.title || 'Frame ' + (i + 1)}
                    </option>
                  ))}
                  <option value="">Entire drawing</option>
                </select>
              </label>
            )}
            <Preview
              {...props}
              key={(frame?.id ?? 'all') + canvas.data.version}
              frame={frame}
              busy={busy}
              saving={saving}
              snapshot={canvas.data}
              graph={graph.data}
            />
          </>
        )}
      </div>
    </Sheet>
  );
}

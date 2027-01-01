import { useLayoutEffect, useRef, useState } from 'react';
import { LockKeyhole, Users } from 'lucide-react';
import { Sheet } from '../components/WorkspaceSheet';
import { toast } from '../components/Toast';
import { api, ApiError } from '../lib/api';
import { runOperation } from '../lib/operation';
import { isNoteId } from '../lib/recentWork';
import { uuid } from '../lib/utils';
import { useApp } from '../stores/app';
import { captureKey, captureTitle, restoreCapture, storeCapture, type Capture } from './capture';

async function deliver(space: string, { text, attempt }: Capture) {
  const { requestId, inbox, time } = attempt!;
  if (inbox === undefined) {
    const { note } = await api.post('/spaces/' + space + '/notes', {
      requestId,
      title: captureTitle(text),
      markdown: text,
    });
    if (!isNoteId(note?.id) || typeof note.baseId !== 'string' || !note.baseId.trim()) throw Error();
    return { noteId: note.id, baseId: note.baseId };
  }
  const markdown = '- ' + time + ' — ' + text.trim();
  if (inbox === null) {
    const { page } = await api.post('/pages', {
      spaceId: space,
      title: 'Inbox',
      markdown: '# Inbox\n\n' + markdown,
      requestId,
    });
    if (!page?.id) throw Error();
  } else {
    // Append under the page lock. A read followed by a full replacement
    // could drop a teammate’s entry or flatten a rich document.
    const result = await runOperation<{ pageId: string }>(space, 'append_to_page', {
      ref: inbox,
      markdown,
      requestId,
    });
    if (result.pageId !== inbox) throw Error();
  }
}

export default function QuickCapture({
  user,
  space,
  name,
  canShare,
  savedRequestId,
  onPrivateSave,
  close,
}: {
  user: string;
  space: string;
  name: string;
  canShare: boolean;
  savedRequestId?: string;
  onPrivateSave: (id: string, baseId: string, requestId: string) => boolean;
  close: () => void;
}) {
  const key = captureKey(user, space);
  // A confirmed save awaiting its first open is not a failed submission.
  const [restored] = useState(() => restoreCapture(key));
  const saved = savedRequestId && restored.attempt?.requestId === savedRequestId &&
    restored.attempt.inbox === undefined;
  const [draft, set] = useState<Capture>(() => saved ? { text: '' } : restored);
  const [shared, share] = useState(draft.attempt?.inbox !== undefined);
  const [local, keep] = useState(true);
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const [discarding, discard] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const pending = useRef(false);
  const same = () => input.current && user === useApp.getState().user?.id && space === useApp.getState().currentSpaceId;
  const locked = !!draft.attempt;
  useLayoutEffect(() => {
    if (!discarding) input.current?.focus();
  }, [discarding]);
  function record(value: Capture) {
    set(value);
    keep(storeCapture(key, value));
  }
  function leave() {
    if (!local && draft.text && !discarding) discard(true);
    else if (discarding) discard(false);
    else close();
  }
  async function save() {
    if (!same() || pending.current || !draft.text.trim() || (shared && !canShare)) return;
    const { pages, pagesReady, pageListError } = useApp.getState();
    if (shared && !locked && (!pagesReady || pageListError)) {
      void useApp.getState().refreshPages(space);
      fail('Couldn’t check the shared Inbox. Reconnect and retry.');
      return;
    }
    const attempt = draft.attempt ?? {
      requestId: uuid(),
      ...(shared && {
        inbox: pages.find((p) => p.title.toLowerCase() === 'inbox')?.id ?? null,
        time: new Date().toLocaleString(),
      }),
    };
    const sent = { text: draft.text, attempt };
    pending.current = true;
    wait(true);
    fail('');
    record(sent);
    try {
      const note = await deliver(space, sent);
      if (!same()) return;
      if (note) {
        if (!onPrivateSave(note.noteId, note.baseId, attempt.requestId)) storeCapture(key);
        window.dispatchEvent(new CustomEvent('set:private-notes-changed', { detail: note }));
      } else {
        storeCapture(key);
        void useApp.getState().refreshPages(space);
      }
      close();
      toast(note ? 'Saved to private notes' : 'Saved to the shared Inbox', 'ok');
    } catch (e) {
      if (!same()) return;
      if (e instanceof ApiError && e.status < 500 && !locked) {
        record({ text: sent.text });
        fail(e.status === 403 ? 'You no longer have permission to save here.' : e.message);
      } else fail('Save unconfirmed. Retry to check the same capture.');
    } finally {
      pending.current = false;
      wait(false);
    }
  }
  return (
    <Sheet title={discarding ? 'Discard this draft?' : 'Quick capture'} close={leave} busy={busy}>
      {discarding ? (
        <div className="set-sheet-form">
          <p>
            {locked
              ? 'This clears the local draft. A copy may already be saved in SET.'
              : 'This clears the text from this tab.'}
          </p>
          <footer>
            <button className="set-btn" onClick={() => discard(false)}>
              Keep writing
            </button>
            <button
              className="set-btn text-set-err"
              onClick={() => {
                storeCapture(key);
                close();
              }}
            >
              Discard draft
            </button>
          </footer>
        </div>
      ) : (
        <form
          className="set-sheet-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <textarea
            ref={input}
            aria-label="Capture text"
            readOnly={locked || busy}
            className="set-input min-h-28 leading-relaxed"
            maxLength={200000}
            rows={4}
            placeholder="Write a thought or paste a link"
            value={draft.text}
            onChange={(e) => {
              fail('');
              record({ text: e.target.value });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void save();
              }
              e.stopPropagation();
            }}
          />
          {saved && !draft.text && (
            <details className="text-sm">
              <summary>Last saved private capture</summary>
              <p className="max-h-32 overflow-auto whitespace-pre-wrap break-words">{restored.text}</p>
            </details>
          )}
          {shared && <p className="text-sm text-set-warn">Everyone in {name} can read the Inbox page.</p>}
          {!local && <p role="alert">This browser can’t keep a draft. Save before closing.</p>}
          {error ? (
            <p role="alert" className="text-sm text-set-err">
              {error}
            </p>
          ) : (
            locked && !busy && <p role="status">A copy may already be saved. Retry to check.</p>
          )}
          {draft.text && !busy && (
            <div className="flex items-center justify-between gap-2 text-sm text-set-dim">
              <span>{local && 'Draft in this tab'}</span>
              <button type="button" className="set-btn-ghost min-h-11" onClick={() => discard(true)}>
                Discard
              </button>
            </div>
          )}
          <footer>
            <div className="mr-auto flex items-center gap-1 text-sm">
              {shared ? <Users size={16} aria-hidden /> : <LockKeyhole size={16} aria-hidden />}
              {canShare ? (
                <select
                  className="bg-set-panel min-h-11 font-medium"
                  aria-label="Save to"
                  value={shared ? 'inbox' : 'private'}
                  disabled={busy || locked}
                  onChange={(e) => {
                    fail('');
                    share(e.target.value === 'inbox');
                  }}
                >
                  <option value="private">Private note</option>
                  <option value="inbox">Shared Inbox</option>
                </select>
              ) : shared ? (
                'Shared Inbox unavailable'
              ) : (
                'Private note'
              )}
            </div>
            <button
              className="set-btn-primary"
              disabled={!draft.text.trim() || busy || (shared && !canShare)}
              title="Ctrl or ⌘ + Enter"
              type="submit"
            >
              {busy ? 'Saving…' : locked ? 'Retry' : shared ? 'Add to Inbox' : 'Save note'}
            </button>
          </footer>
        </form>
      )}
    </Sheet>
  );
}

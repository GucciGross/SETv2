import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { Editor as TipTap } from '@tiptap/core';
import {
  ArrowLeft,
  ArrowUpRight,
  BookCopy,
  BookMarked,
  Bot,
  ChevronRight,
  CodeXml,
  FileText,
  FolderOpen,
  History as Clock,
  Link2,
  LockKeyhole,
  MoreHorizontal,
  Plus,
  Search,
  TextCursor,
  Trash2,
  Type,
} from 'lucide-react';
import { api } from '../lib/api';
import { useApp } from '../stores/app';
import { confirmDialog } from '../components/Confirm';
import Editor from '../components/Editor';
import { AgentAccess, ExportNotes, History, Organize, Sheet } from './Actions';
import { SourcePages, ShareExcerpt } from './ShareExcerpt';
import {
  indexNotes,
  missingNote,
  notePath,
  sourceLinks,
  type Access,
  type Entry,
  type Fields,
  type Note,
} from './model';
import { Follow, LinkPicker, sharedLabel, sharedTarget } from './Links';
import { useNoteSave } from './useNoteSave';

type Panel = 'options' | 'history' | 'organize' | 'access' | 'links' | 'pages' | 'follow' | 'excerpt';
interface Props {
  user: string;
  space: string;
  initial: Note;
  start?: Note;
  folder?: string;
  tag?: string;
  current?: Entry;
  notes: Entry[];
  access: Access;
  graph: ReturnType<typeof indexNotes>;
  complete: boolean;
  folders: string[];
  open: (id: string) => void;
  onSaved: (n: Note, leaving?: boolean) => void;
  onAccess: () => void;
  create: (template?: Note) => void;
  back: () => void;
  find: () => void;
}

const positions = new Map<string, { from: number; to: number; scroll: number }>();
function details(n: Note) {
  return [
    notePath(n),
    n.tags.map((t) => '#' + t).join(' '),
    n.template && 'Template',
    n.archived && 'In Trash',
    n.markdown,
  ]
    .filter(Boolean)
    .join('\n\n');
}

export default function Writer({
  user,
  space,
  initial,
  current,
  notes,
  graph,
  folders,
  start,
  folder,
  tag,
  access,
  complete,
  open,
  onSaved,
  onAccess,
  create,
  back,
  find,
}: Props) {
  const state = useNoteSave(initial, user, space, onSaved, access.write);
  const { note, busy, changed, change, submit, conflict, blocker } = state;
  const root = '/spaces/' + space + '/notes';
  const path = root + '/' + note.id;
  const key = user + space + note.id;
  const [panel, show] = useState<Panel>();
  const [toolbar, setToolbar] = useState(false);
  const [raw, setRaw] = useState(false);
  const [target, setTarget] = useState('');
  const follow = sharedTarget(target);
  const editor = useRef<TipTap | null>(null);
  const title = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const field = title.current;
    if (!field) return;
    const fit = () => {
      field.style.height = 'auto';
      field.style.height = field.scrollHeight + 'px';
    };
    fit();
    const observer = new ResizeObserver((entries) => {
      if (entries[0]?.contentRect.width !== width) {
        width = entries[0].contentRect.width;
        fit();
      }
    });
    let width = field.clientWidth;
    observer.observe(field);
    return () => observer.disconnect();
  }, [note.title, note.archived, access.write]);
  const body = useRef<HTMLTextAreaElement>(null);
  const writable = access.write && !note.archived;
  const navigate = useNavigate();
  const links = useMemo(
    () => notes.filter((n) => n.id !== note.id).map((n) => ({ title: notePath(n) })),
    [notes, note.id],
  );
  const backlinks = useMemo(() => graph.backlinks(note.id), [graph, note.id]);
  const pending = busy || changed;
  const close = () => show(undefined);
  const newer =
    !pending &&
    !!note.id &&
    (current
      ? current.baseId !== note.baseId && Date.parse(current.updatedAt) > Date.parse(note.updatedAt)
      : !note.archived && complete);
  const seeded = useRef(false);
  useEffect(() => {
    if (initial.id || seeded.current) return;
    seeded.current = true;
    title.current?.focus();
    if (start)
      change({
        title: start.id ? 'Copy of ' + start.title.slice(0, 170) : start.title,
        folder: start.folder,
        markdown: start.markdown,
        content: start.content,
        tags: start.tags,
      });
  }, []);
  const edit = (changes: Partial<Fields>) => {
    if (!note.id && !seeded.current) seeded.current = true;
    change({
      ...(!note.id && !changed && !note.folder && folder ? { folder } : {}),
      ...(!note.id && !changed && tag && !note.tags.length ? { tags: [tag] } : {}),
      ...changes,
    });
  };
  const canRefresh = useRef<string>();
  canRefresh.current = pending ? undefined : key + note.baseId;
  const [refreshFailed, setRefreshFailed] = useState(false);
  const loadLatest = async () => {
    setRefreshFailed(false);
    const result = await api.get<{ note: Note }>(path).catch(() => null);
    if (useApp.getState().user?.id !== user || canRefresh.current !== key + note.baseId) return;
    if (result) state.resolve(result.note, false);
    else setRefreshFailed(true);
  };
  const wiki = (name: string) => {
    if (sharedTarget(name)) {
      setTarget(name);
      show('follow');
      return;
    }
    const hits = graph.find(name, note.folder);
    if (hits.length === 1) open(hits[0].id);
    else {
      setTarget(name);
      show('links');
    }
  };
  const attach = async (file: File, kind: 'image' | 'attachment') =>
    (await api.upload<{ url: string }>(root + '/' + kind, [file])).url;
  const writeMarkdown = async () => {
    if (raw) {
      setRaw(false);
      return;
    }
    if (
      note.content &&
      !(await confirmDialog({
        title: 'Edit as Markdown?',
        body: 'Some formatting is only available in the rich editor. Changing the Markdown will replace it. The previous version stays in history.',
        confirmLabel: 'Edit Markdown',
      }))
    )
      return;
    setRaw(true);
  };
  const remove = async () => {
    close();
    if (
      await confirmDialog({
        title: 'Move this note to Trash?',
        body: 'Agent access ends now. Restoring the note keeps access off.',
        confirmLabel: 'Move to Trash',
        danger: true,
      })
    )
      change({ archived: true }, true);
  };
  const position = (instance: TipTap | null) => {
    const viewport = document.querySelector('[data-scroll-root]');
    if (instance && !initial.id && start && !start.id) instance.commands.focus('start');
    if (instance && note.id) {
      const pos = positions.get(key);
      if (pos && pos.to < instance.state.doc.content.size) {
        instance.commands.setTextSelection({ from: pos.from, to: pos.to });
        if (viewport) viewport.scrollTop = pos.scroll;
      }
    } else if (editor.current && note.id && !editor.current.isDestroyed) {
      const { from, to } = editor.current.state.selection;
      positions.set(key, { from, to, scroll: viewport?.scrollTop ?? 0 });
    }
    editor.current = instance;
  };
  const hits = target ? graph.find(target, note.folder) : [];
  const missing = !hits.length && writable && complete && missingNote(target, note.folder);
  const external = useMemo(
    () => (panel === 'links' && !target ? sourceLinks(note) : []),
    [panel, target, note],
  );
  const related = useMemo(() => graph.suggestions(note.id), [graph, note.id]);
  const refs = note.targets;
  const more = () => {
    setTarget('');
    show('links');
  };
  return (
    <article className="note-paper" onBlurCapture={state.flushEditor}>
      <div className="note-bar">
        <button className="set-btn-ghost" onClick={back} aria-label="Back to notes">
          <ArrowLeft size={17} />
          <span className="hidden sm:inline">Notes</span>
        </button>
        <button className="set-btn-ghost" onClick={find} aria-label="Find a note">
          <Search size={17} />
        </button>
        <span className="note-status" role="status">
          {state.error
            ? 'Unsent'
            : pending
              ? busy
                ? 'Saving…'
                : 'Editing'
              : note.archived
                ? 'In Trash'
                : !access.write
                  ? 'Read only'
                  : note.id
                    ? 'Saved'
                    : ''}
        </span>
        {writable && !raw && (
          <button
            className="set-btn-ghost"
            aria-label="Formatting"
            aria-pressed={toolbar}
            onClick={() => setToolbar(!toolbar)}
          >
            <Type size={18} />
          </button>
        )}
        {raw && (
          <button className="set-btn-ghost" aria-label="Rich editor" onClick={writeMarkdown}>
            <TextCursor size={18} />
          </button>
        )}
        {access.write && (
          <button className="set-btn-ghost" aria-label="New private note" onClick={() => create()}>
            <Plus size={18} />
          </button>
        )}
        <button className="set-btn-ghost" onClick={() => show('options')} aria-label="Note actions">
          <MoreHorizontal size={19} />
        </button>
      </div>
      {!!state.recovery.length &&
        !changed &&
        state.recovery.map((d) => (
          <div key={d.key} className="note-notice">
            <span>Unsent draft from {new Date(d.value.time).toLocaleString()}</span>
            <button onClick={() => state.recover(d, false)}>Recover draft</button>
            <button
              onClick={async () => {
                if (
                  await confirmDialog({
                    title: 'Delete this local draft?',
                    confirmLabel: 'Delete draft',
                    danger: true,
                  })
                )
                  state.recover(d, true);
              }}
            >
              Discard
            </button>
          </div>
        ))}
      {!state.local && changed && (
        <p role="alert">This browser can’t store your draft. Keep this tab open until it saves.</p>
      )}
      {newer && (
        <div className="note-notice" role="status">
          <span>
            {refreshFailed
              ? 'Couldn’t open the latest version. Check your connection and retry.'
              : current
                ? 'A newer version is available.'
                : 'This note left your active library.'}
          </span>
          <button onClick={loadLatest}>Open latest</button>
        </div>
      )}
      {state.error && (
        <div className="note-notice" role="alert">
          <span>{state.error}</span>
          {!conflict && (
            <button onClick={submit} disabled={busy}>
              Retry save
            </button>
          )}
        </div>
      )}
      {changed && !state.error && !busy && !navigator.onLine && (
        <p role="status">Offline · waiting to reconnect</p>
      )}
      {blocker.state === 'blocked' && state.error && (
        <div className="note-notice">
          <button onClick={() => blocker.reset()}>Keep editing</button>
          {state.local && <button onClick={() => blocker.proceed()}>Leave draft on this device</button>}
        </div>
      )}
      {conflict && (
        <section className="note-compare">
          <h2>Compare changes</h2>
          <div>
            <div>
              <h3>Saved version</h3>
              <pre>{details(conflict)}</pre>
            </div>
            <div>
              <h3>Your draft</h3>
              <pre>{details(note)}</pre>
            </div>
          </div>
          <footer>
            <button
              className="set-btn"
              onClick={async () => {
                if (
                  await confirmDialog({
                    title: 'Discard your draft?',
                    confirmLabel: 'Use saved version',
                    danger: true,
                  })
                )
                  state.resolve(conflict, false);
              }}
            >
              Use saved version
            </button>
            {!conflict.archived && (
              <button className="set-btn-primary" onClick={() => state.resolve(conflict, true)}>
                Apply my edits to latest
              </button>
            )}
          </footer>
        </section>
      )}
      {note.archived && access.write && (
        <div className="note-notice">
          <button disabled={busy} onClick={() => change({ archived: false }, true)}>
            Restore note
          </button>
        </div>
      )}
      {note.template && writable && (
        <div className="note-notice">
          Template
          <button onClick={() => create(note)}>
            <BookCopy size={15} /> New note from template
          </button>
        </div>
      )}
      <div className="note-where">
        <button type="button" onClick={() => note.id && show('access')} disabled={!note.id}>
          {current?.delegated ? <Bot size={15} /> : <LockKeyhole size={14} />}
          {current?.delegated ? 'Agent access' : 'Private'}
        </button>
        {(note.folder || folder) && (
          <>
            <ChevronRight size={13} />
            <button disabled={!writable} onClick={() => show('organize')}>
              {note.folder || folder}
            </button>
          </>
        )}
        {note.tags.map((t) => (
          <span key={t}>#{t}</span>
        ))}
      </div>
      {writable ? (
        <textarea
          rows={1}
          ref={title}
          className="note-title set-display"
          value={note.title}
          maxLength={180}
          aria-label="Note title"
          placeholder="Untitled"
          onChange={(e) => edit({ title: e.target.value.replace(/[\r\n]/g, ' ') })}
          onBlur={() => {
            if (note.id && !note.title.trim()) edit({ title: current?.title || initial.title || 'Untitled' });
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (raw) body.current?.focus();
            else if (editor.current) {
              editor.current.commands.setTextSelection(1);
              editor.current.view.focus();
            }
          }}
        />
      ) : (
        <h1 className="note-title set-display">{note.title}</h1>
      )}
      {raw ? (
        <textarea
          ref={body}
          autoFocus
          className="note-raw"
          value={note.markdown}
          maxLength={200000}
          aria-label="Markdown"
          onChange={(e) => edit({ markdown: e.target.value, content: null })}
        />
      ) : (
        <Editor
          readOnly={!writable}
          privateNote={{ targets: links, upload: access.files ? attach : undefined, toolbar }}
          markdown={note.markdown}
          content={note.content ?? undefined}
          onReady={position}
          onWikiClick={wiki}
          debounceMs={160}
          onTyping={state.typing}
          onSave={(markdown, content) => edit({ markdown, content: content ?? null })}
        />
      )}
      {note.id &&
        !!(refs.length || backlinks.length || related.length || /\]\(https?:/i.test(note.markdown)) && (
          <aside className="note-related">
            <button onClick={more}>
              <Link2 size={16} />
              {refs.length || backlinks.length
                ? `Links (${refs.length}) · Backlinks (${backlinks.length})`
                : 'Related notes and links'}
            </button>
            {backlinks.slice(0, 4).map((n) => (
              <button key={n.id} onClick={() => open(n.id)}>
                <FileText size={15} />
                {notePath(n)}
              </button>
            ))}
          </aside>
        )}
      {panel === 'options' && (
        <Sheet title="Note actions" close={close}>
          <div className="note-options">
            {writable && (
              <button onClick={() => show('organize')}>
                <FolderOpen size={17} /> Organize note
              </button>
            )}
            {writable && (
              <button
                disabled={pending && !!note.content}
                onClick={() => {
                  close();
                  void writeMarkdown();
                }}
              >
                <CodeXml size={17} />
                {raw ? 'Rich editor' : 'Edit Markdown'}
              </button>
            )}
            {writable && !raw && (
              <button onClick={() => show('pages')}>
                <Link2 size={17} /> Link a workspace item
              </button>
            )}
            {note.id && (
              <>
                {writable && (
                  <button
                    disabled={pending}
                    onClick={() =>
                      navigate('/app/space/' + space + '/memory', {
                        state: { sourceKind: 'note', sourceId: note.id },
                      })
                    }
                  >
                    <BookMarked size={17} /> Save to memory
                  </button>
                )}
                {writable && access.pages && note.markdown.trim() && (
                  <button disabled={pending || newer} onClick={() => show('excerpt')}>
                    <ArrowUpRight size={17}/> Share a passage
                  </button>
                )}
                <button onClick={more}>
                  <Link2 size={17} /> Links and backlinks
                </button>
                <button onClick={() => show('history')}>
                  <Clock size={17} /> Version history
                </button>
                {!note.archived && (
                  <button onClick={() => show('access')}>
                    <Bot size={17} /> Agent access
                  </button>
                )}
                {access.download && !note.archived && !pending && (
                  <ExportNotes path={root + '/export?id=' + note.id} single />
                )}
                {writable && (
                  <button disabled={pending} className="text-set-err" onClick={remove}>
                    <Trash2 size={17} /> Move to Trash
                  </button>
                )}
              </>
            )}
          </div>
        </Sheet>
      )}
      {panel === 'organize' && <Organize note={note} folders={folders} close={close} change={edit} />}
      {panel === 'access' && (
        <AgentAccess
          path={path + '/access'}
          close={close}
          update={onAccess}
          canGrant={access.agents && writable}
          space={space}
        />
      )}
      {panel === 'history' && (
        <History
          path={path + '/history'}
          close={close}
          restore={
            writable && !pending
              ? (n) =>
                  change(
                    {
                      title: n.title,
                      folder: n.folder,
                      markdown: n.markdown,
                      content: n.content,
                      tags: n.tags,
                      template: n.template,
                    },
                    true,
                  )
              : undefined
          }
        />
      )}
      {panel === 'follow' && follow && <Follow space={space} target={follow} close={close} />}
      {panel === 'pages' && (
        <LinkPicker
          space={space}
          close={close}
          insert={(target, text) => {
            editor.current
              ?.chain()
              .focus()
              .insertContent([
                { type: 'text', text, marks: [{ type: 'wikiLink', attrs: { target } }] },
                { type: 'text', text: ' ' },
              ])
              .run();
          }}
        />
      )}
      {panel === 'excerpt' && writable && access.pages &&
        <ShareExcerpt space={space} user={user} note={note} close={close}/>}
      {panel === 'links' && (
        <Sheet title={target ? 'Open linked note' : 'Links and backlinks'} close={close}>
          <div className="note-options">
            {target ? (
              <>
                <p>
                  {hits.length
                    ? 'Choose a note'
                    : complete
                      ? 'Unresolved link'
                      : 'No match in the loaded notes'}{' '}
                  · {target}
                </p>
                {hits.map((n) => (
                  <button
                    key={n.id}
                    onClick={() => {
                      close();
                      open(n.id);
                    }}
                  >
                    {notePath(n)}
                  </button>
                ))}
                {missing && (
                  <button
                    className="text-set-accent"
                    onClick={() => {
                      close();
                      create(missing);
                    }}
                  >
                    <Plus size={17} />
                    Create “{notePath(missing)}”
                  </button>
                )}
                {!hits.length && (
                  <button
                    onClick={() => {
                      close();
                      find();
                    }}
                  >
                    Find another note
                  </button>
                )}
              </>
            ) : (
              <>
                <h3>Links from this note</h3>
                {!refs.length && <p>Type [[ in the editor to link a note.</p>}
                {refs.map((t) => (
                  <button
                    key={t}
                    onClick={() => {
                      close();
                      wiki(t);
                    }}
                  >
                    <Link2 size={16} />
                    {sharedLabel(t, note.markdown) ??
                      (t.startsWith('note:')
                        ? (graph.find(t, note.folder)[0]?.title ?? 'Unavailable note')
                        : t)}
                  </button>
                ))}
                {!!external.length && (
                  <>
                    <h3>Web links</h3>
                    {external.map((item) => (
                      <a key={item.href} href={item.href} target="_blank" rel="noopener noreferrer">
                        <ArrowUpRight size={16} />
                        <span>
                          {item.name}
                          <small className="block text-set-dim">{item.host}</small>
                        </span>
                      </a>
                    ))}
                  </>
                )}
                {note.id && <SourcePages space={space} note={note}/>}
                <h3>Backlinks</h3>
                {!backlinks.length && <p>No other notes link here.</p>}
                {backlinks.map((n) => (
                  <Link key={n.id} to={'/app/space/' + space + '/notes/' + n.id}>
                    {notePath(n)}
                  </Link>
                ))}
                {!!related.length && (
                  <>
                    <h3>Suggested by tag</h3>
                    {related.map(({ note: n, tags }) => (
                      <button key={n.id} onClick={() => open(n.id)}>
                        <FileText size={16} />
                        <span>
                          {notePath(n)}
                          <small className="block text-set-dim">{tags.map((t) => '#' + t).join(' ')}</small>
                        </span>
                      </button>
                    ))}
                  </>
                )}
              </>
            )}
          </div>
        </Sheet>
      )}
    </article>
  );
}

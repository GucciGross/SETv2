import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Text, View } from 'react-native';
import { findNotes, openNote, type PrivateDraft, type SavedNote } from './notes';
import { personalSession, privateDrafts } from './offline';
import {
  choiceLimit, exactNotes, libraryLimit, listedNotes, localNotes, noteLinks, titleKey,
  type Library, type ListedNote,
} from './noteLinks';
import { useTheme, useWorkspace } from './session';
import { Header, Notice, TextAction, Wrap, WritingScroll } from './ui';

export type LinkSource = PrivateDraft | (SavedNote & { delegated: boolean });
type Props = {
  source: LinkSource;
  library: Library;
  leaveLinks: RefObject<(() => void) | null>;
  close: () => void;
};
type Selection = {
  title: string;
  results?: Library;
  busy?: string;
  error?: string;
};
const maxDepth = 6;
const path = (n: ListedNote) => [n.folder, n.title].filter(Boolean).join('/');

export function LinkedNotes({ source, library, leaveLinks, close }: Props) {
  const s = useTheme();
  const { session, space } = useWorkspace();
  const [trail, setTrail] = useState<LinkSource[]>([]);
  const [selection, select] = useState<Selection>();
  const [drafts, setDrafts] = useState<PrivateDraft[]>([]);
  const [checking, check] = useState(space.role !== 'viewer');
  const [deviceNotice, report] = useState('');
  const pending = useRef<object | null>(null);
  const current = trail.at(-1) ?? source;
  const { title, markdown } = current;
  const { links, limited } = useMemo(() => noteLinks(markdown), [markdown]);
  const id = 'localId' in current ? current.base?.id : current.id;
  const incoming = useMemo(() => {
    const key = titleKey(title);
    return key ? library.notes.filter(n => n.id !== id && n.targets?.includes(key)) : [];
  }, [library, id, title]);

  // The direct Create shortcut has no list. Only read existing, scoped
  // drafts on entry here. Saved private note bodies have no device cache.
  useEffect(() => {
    if (space.role === 'viewer') return;
    let active = true;
    privateDrafts(session, space.id, libraryLimit + 1).then(rows => {
      if (!active || !personalSession(session)) return;
      const local = localNotes(rows, session, space);
      setDrafts(local.filter(d => !('localId' in source) || d.localId !== source.localId));
      if (rows.length > libraryLimit) report('Only the most recent drafts are included.');
      check(false);
    }, () => {
      if (!active) return;
      report('Couldn’t check drafts on this device.');
      check(false);
    });
    return () => { active = false; };
  }, [session, space, source]);

  // Back cancels a pending read before it can replace another note.
  useLayoutEffect(() => () => { pending.current = null; }, []);
  function back() {
    pending.current = null;
    if (selection) select(undefined);
    else if (trail.length) setTrail(trail.slice(0, -1));
    else close();
  }
  useLayoutEffect(() => {
    leaveLinks.current = back;
    return () => { leaveLinks.current = null; };
  });

  function read(note: LinkSource) {
    if (!personalSession(session) || trail.length >= maxDepth) return;
    pending.current = null;
    select(undefined);
    setTrail([...trail, note]);
  }

  async function lookup(title: string, item?: ListedNote) {
    if (pending.current || !personalSession(session)) return;
    const ticket = {};
    pending.current = ticket;
    const active = () => ticket === pending.current && personalSession(session);
    select({ title, busy: item ? 'Opening note…' : 'Searching saved notes…' });
    try {
      if (item) {
        const saved = await openNote(session, space, item.id);
        if (!active()) return;
        if (titleKey(saved.title) !== titleKey(title)) {
          select({ title, error: 'The title no longer matches this link. Search again.' });
          return;
        }
        read({ ...saved, delegated: item.delegated });
      } else {
        const page = await findNotes(session, space, title);
        if (active()) select({ title, results: listedNotes(page.notes, page.nextOffset !== null) });
      }
    } catch {
      if (active()) select({ title, error: item
        ? 'This note is unavailable. Check your connection and access.'
        : 'Couldn’t search saved notes. Check your connection and try again.' });
    } finally {
      if (active()) pending.current = null;
    }
  }

  // The editor may contain a newer title than either its saved entry or
  // its last device checkpoint. Return to it instead of reading a stale copy.
  function startsHere(title: string) {
    return titleKey(source.title) === titleKey(title);
  }

  function follow(title: string) {
    const { saved, local, partial } = exactNotes(title, library, drafts);
    if (startsHere(title) || partial || deviceNotice || saved.length + local.length !== 1) select({ title });
    else if (local.length) read(local[0]);
    else void lookup(title, saved[0]);
  }

  function choices(target: Selection) {
    if (target.busy) return <Notice busy>{target.busy}</Notice>;
    const matches = exactNotes(target.title, target.results ?? library, drafts);
    const original = startsHere(target.title);
    const saved = matches.saved.filter(n => !original || !('id' in source) || source.id !== n.id);
    const count = matches.local.length + saved.length + Number(original);
    return (
      <>
        {original && (
          <Notice>
            {'localId' in source ? 'This title matches the note in your editor.' : 'This title matches your starting note.'}
          </Notice>
        )}
        {target.error ? (
          <Notice error>{target.error}</Notice>
        ) : (
          <>
            {count > 1 && <Notice>Choose a note to read.</Notice>}
            {!count && (
              <Notice>{target.results ? 'No exact title in these results.' : 'No exact title in the loaded notes.'}</Notice>
            )}
            {matches.partial && <Notice>Only some notes were checked.</Notice>}
            {matches.more && <Notice>Showing up to {choiceLimit} matches per list.</Notice>}
            {!!deviceNotice && <Notice>{deviceNotice}</Notice>}
          </>
        )}
        {matches.local.map((d, i) => {
          const label = d.title + (d.attempt ? ' · Save unconfirmed' : ' · Unsent draft') +
            (matches.local.length > 1 ? ' ' + (i + 1) : '');
          return (
            <TextAction
              key={d.localId}
              label={label}
              accessibilityLabel={'Read draft on this device, ' + label}
              onPress={() => read(d)}
            />
          );
        })}
        {!target.error && saved.map(n => (
          <TextAction
            key={n.id}
            label={path(n)}
            accessibilityLabel={'Read saved note, ' + path(n)}
            onPress={() => void lookup(target.title, n)}
          />
        ))}
        <TextAction label="Search saved notes" onPress={() => void lookup(target.title)} />
      </>
    );
  }

  function references() {
    if (trail.length === maxDepth) return <Notice>Go back to follow another link.</Notice>;
    return (
      <>
        <Text accessibilityRole="header" style={s.title}>Links from this note</Text>
        {checking && <Notice busy>Checking drafts on this device…</Notice>}
        {!!deviceNotice && <Notice>{deviceNotice}</Notice>}
        {!links.length && !limited && <Text style={s.note}>No title links in this note.</Text>}
        {limited && <Notice>Some links couldn’t be shown.</Notice>}
        {links.map(link => {
          const alias = link.label !== link.title;
          return (
            <TextAction
              key={link.title}
              disabled={checking}
              label={alias ? link.label + ' · ' + link.title : link.title}
              accessibilityLabel={'Follow link, ' + link.label + (alias ? ', ' + link.title : '')}
              onPress={() => follow(link.title)}
            />
          );
        })}
        {!!incoming.length && (
          <>
            <Text accessibilityRole="header" style={s.title}>Loaded notes linking to this title</Text>
            {incoming.length > choiceLimit && <Notice>Showing the first {choiceLimit} notes.</Notice>}
            {incoming.slice(0, choiceLimit).map(n => (
              <TextAction
                key={n.id}
                label={path(n)}
                accessibilityLabel={'Read linking note, ' + path(n)}
                onPress={() => void lookup(n.title, n)}
              />
            ))}
          </>
        )}
      </>
    );
  }

  const exit = 'localId' in source ? 'Back to editor' : 'Back to note';
  const previous = trail.length > 1 ? 'Previous note' : trail.length ? 'Back to links' : exit;
  return (
    <>
      <View style={[s.column, { paddingTop: 6 }]}>
        <Wrap>
          <TextAction label={selection?.busy ? 'Cancel' : selection ? 'Back' : previous} onPress={back} />
          {(!!trail.length || !!selection) && <TextAction label={exit} onPress={close} />}
        </Wrap>
      </View>
      <WritingScroll
        key={selection ? 'target' : trail.length}
        contentContainerStyle={[s.column, { gap: 10, paddingVertical: 12 }]}
      >
        <Header title={selection?.title || title || 'Untitled note'} workspace={space.name} />
        {!selection && !!trail.length && (
          <>
            <Text style={s.note}>{'localId' in current
              ? current.attempt ? 'On this device · Save unconfirmed' : 'On this device · Unsent draft'
              : 'Saved note · Read only'}</Text>
            {current.delegated && <Notice>A connection has access to this note.</Notice>}
            {'content' in current && current.content && (
              <Notice>Markdown preview. Edit the formatted note in the web app.</Notice>
            )}
            <Text selectable style={s.body}>{markdown}</Text>
          </>
        )}
        {selection ? choices(selection) : references()}
      </WritingScroll>
    </>
  );
}

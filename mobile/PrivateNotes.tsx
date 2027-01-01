import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { AppState, FlatList, Keyboard, Modal, Platform, Pressable, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { keepPrivateDraft, personalSession, privateDraft, privateDraftSummary, privateDrafts } from './offline';
import { LinkedNotes, type LinkSource } from './LinkedNotes';
import { HomeSavedLessons, LessonSheet, NoteLessons, resumeLabel, type LessonPlace } from './NoteLessons';
import { listedNotes, type Library } from './noteLinks';
import {
  dirty,
  draftFor,
  findNotes,
  openNote,
  prepareNote,
  savePrivateNote,
  type Entry,
  type NotePage,
  type PrivateDraft,
  type SavedNote,
} from './notes';
import { useTheme, useWorkspace, type Session, type Space } from './session';
import { Action, Header, IconButton, Notice, TextAction, Wrap, WritingScroll, confirmAction } from './ui';
import type { HomeScope } from './work';

// Home owns a single position for the lifetime of this workspace. Searches
// stay in memory. The draft and its retry command stay in private_writing.
export type NotePlace = {
  session: Session; space: string; role: Space['role']; localId: string; term: string; lesson?: LessonPlace;
};
export type NoteStart = 'saved' | 'drafts' | 'new' | 'lessons' | NotePlace;
type Remember = (place?: NotePlace) => void;

function inWorkspace(place: NotePlace, session: Session, space: Space) {
  return place.session === session && place.space === space.id && place.role === space.role &&
    personalSession(session) && space.cloud?.active !== false && (space.role === 'owner' || space.role === 'editor');
}

export function HomePrivateNotes({ visible, open, recent, forget, reviewing, snapshot, reading }: {
  visible: boolean; open: (start: NoteStart) => void; recent?: NotePlace; forget: () => void;
  reviewing: boolean; snapshot?: HomeScope; reading?: LessonPlace;
}) {
  const { session, space } = useWorkspace();
  const s = useTheme();
  const available = personalSession(session) && !!space.id && space.cloud?.active !== false;
  const editable = available && (space.role === 'editor' || space.role === 'owner');
  const localId = recent && inWorkspace(recent, session, space) ? recent.localId : undefined;
  const [result, setResult] = useState<{ session: Session; space: Space; count: number | null; localId?: string }>();

  // A tab switch or closing the notebook can leave a different set of drafts.
  useFocusEffect(useCallback(() => {
    setResult(undefined);
    if (!editable || visible) return;
    let attempt = 0;
    function check(phase: string) {
      const ticket = ++attempt;
      if (phase !== 'active') return setResult(undefined);
      privateDraftSummary(session, space.id, localId).catch(() => ({ count: null })).then(summary => {
        if (ticket === attempt && personalSession(session)) setResult({ session, space, ...summary });
      });
    }
    const listener = AppState.addEventListener('change', check);
    check(AppState.currentState ?? 'active');
    return () => { attempt++; listener.remove(); };
  }, [editable, visible, session, space, localId]));

  const summary = result?.session === session && result.space === space ? result : undefined;
  useEffect(() => {
    if (recent && (!localId || (!visible && summary?.count != null && summary.localId !== localId))) forget();
  }, [recent, localId, visible, summary, forget]);

  if (!available) return null;
  const count = summary?.count;
  const draftId = summary?.localId;
  const resume = recent && localId && localId === draftId ? recent : undefined;
  const label = resume?.lesson ? resumeLabel(resume.lesson) : resume ? 'Resume private draft' : 'Open latest draft';
  const drafts = count == null ? 'Check private drafts' : count === 1 ? '1 private draft' : count + ' private drafts';
  function start(mode: NoteStart) {
    if (!personalSession(session) || space.cloud?.active === false ||
        (typeof mode === 'object' && !inWorkspace(mode, session, space))) return;
    Keyboard.dismiss();
    open(mode);
  }
  return (
    <View style={{ marginTop: 10 }}>
      <View style={[s.bar, { flexWrap: 'wrap' }]}>
        <TextAction label="Private notes" icon="lock" onPress={() => start('saved')} />
        {editable && <TextAction label="New private note" onPress={() => start('new')} />}
      </View>
      {editable && !visible && count !== 0 && <View style={[s.bar, { flexWrap: 'wrap' }]}>
        {draftId && <TextAction icon="icloud.slash" label={label}
          onPress={() => start(resume ?? { session, space: space.id, role: space.role, localId: draftId, term: '' })} />}
        {count === undefined ? <Text style={s.note}>Checking drafts…</Text> :
          <TextAction label={drafts} accessibilityLabel={drafts + ' on this device'} onPress={() => start('drafts')} />}
      </View>}
      {!reviewing && <>
        {draftId && <Text style={s.note}>{resume?.lesson ? 'Offline copy · Private draft' : 'On this device'}</Text>}
        <HomeSavedLessons snapshot={snapshot} last={reading} open={() => start('lessons')} />
      </>}
    </View>
  );
}

export function PrivateNotes({ create = false }: { create?: boolean }) {
  const { session, space } = useWorkspace();
  const [visible, show] = useState(false);
  if (!personalSession(session) || space.cloud?.active === false || (create && space.role === 'viewer'))
    return null;
  return (
    <>
      <TextAction
        label={create ? 'New private note' : 'Private notes'}
        onPress={() => {
          Keyboard.dismiss();
          show(true);
        }}
      />
      {visible && <PrivateNotebook start={create ? 'new' : 'saved'} close={() => show(false)} />}
    </>
  );
}

export function PrivateNotebook({ start, close, home = false, remember, reading }: {
  start: NoteStart; close: (place?: LessonPlace) => void; home?: boolean; remember?: Remember; reading?: LessonPlace;
}) {
  const { session, space } = useWorkspace();
  const leaveEditor = useRef<(() => void) | null>(null);
  const leaveLinks = useRef<(() => void) | null>(null);
  const resume = typeof start === 'object' ? start : undefined;
  // Let iOS finish presenting this modal before restoring a nested reader.
  const [ready, presented] = useState(Platform.OS !== 'ios' || !resume?.lesson);
  const available = resume ? inWorkspace(resume, session, space) : personalSession(session) &&
    space.cloud?.active !== false && (start === 'saved' || start === 'lessons' || space.role === 'editor' || space.role === 'owner');
  useEffect(() => {
    if (!available) close();
  }, [available, close]);
  if (!available) return null;
  if (start === 'lessons') return <LessonSheet from="Home" initial={reading} resume={!!reading} close={close} />;
  return (
    <Modal
      presentationStyle="fullScreen"
      onShow={() => presented(true)}
      onRequestClose={() => {
        if (leaveLinks.current) leaveLinks.current();
        else if (leaveEditor.current) leaveEditor.current();
        else close();
      }}
    >
      {ready && <Notebook
        key={JSON.stringify([session.origin, session.userId, space.id, space.role])}
        create={start === 'new'}
        localFirst={home && start !== 'saved'}
        resume={resume}
        remember={remember}
        close={close}
        leaveEditor={leaveEditor}
        leaveLinks={leaveLinks}
      />}
    </Modal>
  );
}

type Screen = { draft: PrivateDraft; lesson?: LessonPlace } | { saved: SavedNote; delegated: boolean } | undefined;
type Exit = { leaveEditor: RefObject<(() => void) | null> };
type NotebookProps = Exit & {
  leaveLinks: RefObject<(() => void) | null>;
  create: boolean;
  localFirst: boolean;
  resume?: NotePlace;
  remember?: Remember;
  close: () => void;
};
function Notebook({ create, localFirst, close, leaveEditor, leaveLinks, resume, remember }: NotebookProps) {
  const s = useTheme();
  const { session, space } = useWorkspace();
  const [screen, setScreen] = useState<Screen>(() =>
    create ? { draft: draftFor(session, space) } : undefined,
  );
  const [notice, setNotice] = useState('');
  const [term, setTerm] = useState(resume?.term ?? '');
  const [includeSaved, showSaved] = useState(!localFirst);
  const [library, setLibrary] = useState<Library>({ notes: [], partial: true });
  const [source, showLinks] = useState<LinkSource>();
  const [restoring, restore] = useState<'reading' | 'failed' | undefined>(resume ? 'reading' : undefined);
  useEffect(() => {
    if (!resume || restoring !== 'reading') return;
    let active = true;
    privateDraft(session, space, resume.localId).then(draft => {
      if (!active || !inWorkspace(resume, session, space)) return;
      if (draft) setScreen({ draft, lesson: resume.lesson });
      else {
        remember?.();
        setNotice('This draft is no longer on this device.');
      }
      restore(undefined);
    }, () => { if (active) restore('failed'); });
    return () => { active = false; };
  }, [restoring, resume, session, space, remember]);

  if (restoring) return <SafeAreaView style={s.screen}>
    <View style={[s.column, { paddingVertical: 12 }]}>
      <TextAction label="Back to Home" onPress={close} />
      {restoring === 'reading' ? <Notice busy>Opening private draft…</Notice> : <>
        <Notice error>Couldn’t read this draft on your device.</Notice>
        <TextAction label="Try again" onPress={() => restore('reading')} />
      </>}
    </View>
  </SafeAreaView>;
  function links(note: LinkSource) {
    Keyboard.dismiss();
    showLinks(note);
  }
  function back(message = '', localId?: string, lesson?: LessonPlace) {
    // Leaving a blank new note must not erase another draft's Find position.
    if (localId) remember?.({ session, space: space.id, role: space.role, localId, term, lesson });
    setNotice(message);
    setLibrary({ notes: [], partial: true });
    setScreen(undefined);
  }
  return (
    <SafeAreaView style={s.screen}>
      {screen ? (
        // Leave the editor mounted, including its checkpoint, retry and exit guards.
        <View style={{ flex: 1, display: source ? 'none' : 'flex' }}>
          {'draft' in screen ? (
            <WriteNote initial={screen.draft} lesson={screen.lesson} back={back} leaveEditor={leaveEditor} links={links} />
          ) : (
            <>
              <View style={[s.column, s.bar, { paddingTop: 6, flexWrap: 'wrap' }]}>
                <TextAction label="Back to notes" onPress={() => back()} />
                <NoteLessons />
              </View>
              <WritingScroll contentContainerStyle={[s.column, { paddingVertical: 12, gap: 12 }]}>
                <Header title={screen.saved.title} workspace={space.name} />
                {screen.delegated && <Notice>A connection has access to this note.</Notice>}
                {screen.saved.content && <Notice>Markdown preview. Edit the formatted note in the web app.</Notice>}
                <TextAction
                  label="Linked notes"
                  onPress={() => links({ ...screen.saved, delegated: screen.delegated })}
                />
                <Text selectable style={s.body}>
                  {screen.saved.markdown}
                </Text>
              </WritingScroll>
            </>
          )}
        </View>
      ) : (
        <NoteList
          close={close}
          includeSaved={includeSaved}
          showSaved={() => showSaved(true)}
          select={(next, known) => {
            setLibrary(known);
            setScreen(next);
          }}
          message={notice}
          term={term}
          search={setTerm}
        />
      )}
      {source && (
        <LinkedNotes source={source} library={library} leaveLinks={leaveLinks} close={() => showLinks(undefined)} />
      )}
    </SafeAreaView>
  );
}

type ListProps = {
  close: () => void;
  includeSaved: boolean;
  showSaved: () => void;
  select: (screen: Screen, known: Library) => void;
  message: string;
  term: string;
  search: (query: string) => void;
};

function NoteList({ close, includeSaved, showSaved, select: open, message, term, search }: ListProps) {
  const s = useTheme();
  const { session, space } = useWorkspace();
  const editable = space.role !== 'viewer';
  const [drafts, local] = useState<PrivateDraft[]>();
  const [deviceError, setDeviceError] = useState(false);
  const [draftVersion, reloadDrafts] = useState(0);
  const [page, setPage] = useState<NotePage>();
  const [error, fail] = useState('');
  const [reload, retry] = useState(0);
  const [opening, setOpening] = useState(false);
  const [offset, more] = useState(0);
  const [busy, loading] = useState(includeSaved);
  const active = useRef(true);
  function select(screen: Screen) {
    open(screen, listedNotes(page?.notes ?? [], !page || !!term || page.nextOffset !== null));
  }
  useEffect(() => {
    active.current = true;
    if (editable)
      privateDrafts(session, space.id).then(
        (rows) => {
          if (active.current) local(rows);
        },
        () => {
          if (active.current) setDeviceError(true);
        },
      );
    return () => {
      active.current = false;
    };
  }, [session, space.id, editable, draftVersion]);
  useEffect(() => {
    if (!includeSaved) return;
    let current = true;
    loading(true);
    fail('');
    if (!offset) setPage(undefined);
    const timer = setTimeout(
      () => {
        findNotes(session, space, term, offset)
          .then(
            (result) => {
              if (!current) return;
              setPage((previous) => {
                if (!offset || !previous) return result;
                const byId = new Map([...previous.notes, ...result.notes].map((n) => [n.id, n]));
                return { ...result, notes: [...byId.values()] };
              });
            },
            () => {
              if (current) {
                setPage(undefined);
                fail('Couldn’t load private notes. Check your connection and access.');
              }
            },
          )
          .finally(() => {
            if (current) loading(false);
          });
      },
      term && !offset ? 240 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [session, space, term, reload, offset, includeSaved]);

  async function read(item: Entry) {
    if (opening) return;
    setOpening(true);
    fail('');
    Keyboard.dismiss();
    try {
      const saved = await openNote(session, space, item.id);
      if (!active.current) return;
      select(
        saved.content || !editable
          ? { saved, delegated: item.delegated }
          : { draft: draftFor(session, space, saved, item.delegated) },
      );
    } catch {
      if (active.current) fail('Couldn’t open this note. Reload the list to check its availability.');
    } finally {
      if (active.current) setOpening(false);
    }
  }
  function refresh() {
    more(0);
    retry((n) => n + 1);
  }
  const newNote = editable && (
    <Action
      primary={includeSaved || drafts?.length === 0}
      label="New note"
      disabled={opening}
      onPress={() => select({ draft: draftFor(session, space) })}
    />
  );
  return (
    <>
      <View style={[s.column, { paddingTop: 8 }]}>
        <Header title="Private notes" workspace={space.name}>
          <TextAction label="Done" onPress={close} />
        </Header>
      </View>
      <FlatList
        data={page?.notes ?? []}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshing={busy && !!page}
        onRefresh={includeSaved ? refresh : undefined}
        contentContainerStyle={[s.column, { paddingBottom: 32 }]}
        ListHeaderComponent={
          <View style={{ gap: 10 }}>
            {includeSaved && <TextInput
              style={s.field}
              value={term}
              onChangeText={(value) => {
                more(0);
                search(value);
              }}
              maxLength={200}
              returnKeyType="search"
              autoCorrect={false}
              autoCapitalize="none"
              accessibilityLabel="Search private notes"
              placeholder="Search private notes"
              placeholderTextColor={s.note.color}
            />}
            {includeSaved && newNote}
            {!!message && <Notice>{message}</Notice>}
            {deviceError && <>
              <Notice error>Couldn’t read drafts on this device.</Notice>
              <TextAction label="Reload drafts" onPress={() => {
                setDeviceError(false);
                reloadDrafts(n => n + 1);
              }} />
            </>}
            {!includeSaved && !drafts && !deviceError && <Notice busy>Checking drafts on this device…</Notice>}
            {!includeSaved && drafts?.length === 0 && <Notice>No private drafts on this device.</Notice>}
            {!!drafts?.length && (
              <>
                <Text accessibilityRole="header" style={s.title}>
                  On this device
                </Text>
                {drafts.map((draft) => (
                  <Pressable
                    key={draft.localId}
                    accessibilityRole="button"
                    accessibilityLabel={(draft.title || 'Untitled note') + (draft.attempt ? ', Save unconfirmed' : ', Unsent draft')}
                    style={s.row}
                    disabled={opening}
                    onPress={() => select({ draft })}
                  >
                    <Text numberOfLines={1} style={s.subject}>
                      {draft.title || 'Untitled note'}
                    </Text>
                    <Text style={s.note}>{draft.attempt ? 'Save unconfirmed' : 'Unsent draft'}</Text>
                  </Pressable>
                ))}
                {includeSaved && <Text accessibilityRole="header" style={s.title}>Saved notes</Text>}
              </>
            )}
            {!includeSaved && <>
              {newNote}
              <TextAction label="Show saved notes" onPress={showSaved} />
            </>}
            {(opening || busy) && <Notice busy>{opening ? 'Opening note…' : 'Finding notes…'}</Notice>}
            {!!error && (
              <>
                <Notice error>{error}</Notice>
                <TextAction label="Reload notes" onPress={refresh} />
              </>
            )}
            {includeSaved && !busy && !error && !page?.notes.length && (
              <Text style={s.note}>{term ? 'No matching notes.' : 'Your saved notes will appear here.'}</Text>
            )}
          </View>
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            style={s.row}
            disabled={opening}
            onPress={() => void read(item)}
          >
            <Text style={s.subject} numberOfLines={2}>
              {item.title}
            </Text>
            {!!item.preview && (
              <Text style={s.note} numberOfLines={2}>
                {item.preview}
              </Text>
            )}
            {(!!item.folder || item.delegated) && (
              <Text style={s.note} numberOfLines={2}>
                {[item.folder, item.delegated && 'Connection access'].filter(Boolean).join(' · ')}
              </Text>
            )}
          </Pressable>
        )}
        ListFooterComponent={
          page?.nextOffset != null ? (
            <TextAction label="More notes" disabled={busy || opening} onPress={() => more(page.nextOffset!)} />
          ) : undefined
        }
      />
    </>
  );
}

function WriteNote({
  initial,
  lesson,
  back,
  leaveEditor,
  links,
}: Exit & {
  initial: PrivateDraft; lesson?: LessonPlace; back: (message?: string, localId?: string, place?: LessonPlace) => void;
  links: (draft: PrivateDraft) => void;
}) {
  const s = useTheme();
  const { session, space } = useWorkspace();
  const [draft, setDraft] = useState(initial);
  const [busy, processing] = useState(false);
  const [deviceError, localError] = useState(false);
  const [error, fail] = useState('');
  const [conflict, changed] = useState(false);
  const [typing, setTyping] = useState(false);
  const focus = { onFocus: () => setTyping(true), onBlur: () => setTyping(false) };
  const body = useRef<React.ComponentRef<typeof TextInput>>(null);
  const saving = useRef(false);
  const place = useRef(lesson);
  const { title, markdown, base, attempt } = draft;
  const invalid = !title.trim() || title.trim().length > 180 || markdown.length > 200000;
  const modified = dirty({ ...draft, title: title.trim() });
  const locked = busy || !!attempt;
  function remember(value: PrivateDraft) {
    return keepPrivateDraft(session, space.id, value.localId, dirty(value) ? value : undefined);
  }

  useEffect(() => {
    // Opening an existing draft to read it shouldn't rewrite it or change the list order.
    if (locked || draft === initial) return;
    let current = true;
    const checkpoint = () => {
      if (!current || saving.current) return;
      void remember(draft).then(
        () => {
          if (current) localError(false);
        },
        () => {
          if (current) localError(true);
        },
      );
    };
    const timer = setTimeout(checkpoint, 220);
    const state = AppState.addEventListener('change', (phase) => {
      if (phase !== 'active') checkpoint();
    });
    return () => {
      current = false;
      clearTimeout(timer);
      state.remove();
    };
  }, [draft, initial, session, space.id, locked]);

  function update(changes: Partial<Pick<PrivateDraft, 'title' | 'markdown'>>) {
    if (locked || saving.current) return;
    fail('');
    setDraft({ ...draft, ...changes });
  }
  async function leave(discard = false) {
    if (saving.current) return;
    saving.current = true;
    try {
      if (discard) await keepPrivateDraft(session, space.id, draft.localId);
      else if (draft !== initial) await remember(draft);
      back('', !discard && dirty(draft) ? draft.localId : undefined, place.current);
    } catch {
      localError(true);
      saving.current = false;
    }
  }
  useLayoutEffect(() => {
    leaveEditor.current = () => void leave();
    return () => {
      leaveEditor.current = null;
    };
  });
  async function save() {
    if (invalid || !modified || saving.current) return;
    saving.current = true;
    processing(true);
    Keyboard.dismiss();
    fail('');
    try {
      const command = prepareNote(draft);
      setDraft(command);
      await savePrivateNote(session, space, command);
      back('Saved to private notes.');
    } catch (e) {
      const status = (e as { status?: number })?.status;
      if (status && [400, 401, 402, 403, 404, 409, 413, 422].includes(status)) {
        setDraft({ ...draft, attempt: undefined });
        changed(status === 409);
        fail(
          status === 409
            ? 'Check the saved version before retrying. You can keep these changes as a new private note.'
            : 'Couldn’t save. Check this workspace, your access and the note text.',
        );
      } else {
        fail('Save unconfirmed. Retry the same note when connected.');
      }
      saving.current = false;
      processing(false);
    }
  }

  return (
    <>
      <View style={[s.column, s.bar, { paddingTop: 6, flexWrap: 'wrap' }]}>
        <TextAction
          label="Notes"
          accessibilityLabel="Back to private notes"
          disabled={busy}
          onPress={() => void leave()}
        />
        {Platform.OS === 'ios' && typing && (
          <IconButton label="Hide keyboard" name="keyboard.chevron.compact.down" onPress={Keyboard.dismiss} />
        )}
        <Action
          primary
          label={busy ? 'Saving…' : attempt ? 'Retry save' : 'Save note'}
          disabled={busy || invalid || !modified}
          onPress={() => void save()}
        />
      </View>
      <View style={[s.column, s.bar, { flexWrap: 'wrap' }]}>
        <TextAction label="Linked notes" disabled={busy} onPress={() => {
          if (!saving.current) links(draft);
        }} />
        <NoteLessons saving={saving} busy={busy} initial={lesson} onReturn={last => { place.current = last; }} />
      </View>
      <WritingScroll contentContainerStyle={[s.column, { gap: 12, paddingVertical: 14 }]}>
        <Text style={s.note}>
          {space.name} · Private note{draft.delegated ? ' · Connection access' : ''}
        </Text>
        {(deviceError || error) && (
          <Notice error>
            {deviceError ? 'Couldn’t store this draft on your device. Copy the text before leaving.' : error}
          </Notice>
        )}
        {attempt && !busy && !error && <Notice>Save unconfirmed. Retry checks the original request.</Notice>}
        {conflict && base && (
          <Wrap>
            <TextAction
              label="Keep as a new note"
              disabled={busy}
              onPress={() => {
                setDraft({
                  ...draft,
                  base: undefined,
                  delegated: false,
                  title: draft.title.slice(0, 170) + ' (copy)',
                });
                changed(false);
                fail('');
              }}
            />
          </Wrap>
        )}
        <TextInput
          accessibilityLabel="Note title"
          autoFocus={!lesson && !base && !attempt && !title}
          placeholder="Title"
          placeholderTextColor={s.note.color}
          returnKeyType="next"
          style={s.heading}
          editable={!locked}
          value={title}
          onChangeText={(value) => update({ title: value })}
          {...focus}
          onSubmitEditing={() => body.current?.focus()}
        />
        <TextInput
          ref={body}
          multiline
          accessibilityLabel="Note content"
          placeholder="Write a note"
          placeholderTextColor={s.note.color}
          style={[s.body, { minHeight: 240, textAlignVertical: 'top' }]}
          editable={!locked}
          value={markdown}
          onChangeText={(value) => update({ markdown: value })}
          {...focus}
        />
        {(title.trim().length > 180 || markdown.length > 200000) && (
          <Notice error>Use up to 180 characters for the title and 200,000 for the note.</Notice>
        )}
        {dirty(draft) && !busy && (
          <>
            <Text style={s.note}>Unsent drafts stay on this device until you sign out.</Text>
            <TextAction
              label="Discard draft"
              danger
              onPress={() =>
                confirmAction(
                  'Discard this draft?',
                  'This removes the local draft. Any saved version stays in SET.',
                  'Discard',
                  () => void leave(true),
                  true,
                )
              }
            />
          </>
        )}
      </WritingScroll>
    </>
  );
}

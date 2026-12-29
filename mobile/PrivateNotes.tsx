import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { AppState, FlatList, Keyboard, Modal, Platform, Pressable, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { keepPrivateDraft, personalSession, privateDrafts } from './offline';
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
import { useTheme, useWorkspace } from './session';
import { Action, Header, IconButton, Notice, TextAction, Wrap, WritingScroll, confirmAction } from './ui';

export function PrivateNotes({ create = false }: { create?: boolean }) {
  const { session, space } = useWorkspace();
  const [visible, show] = useState(false);
  const leaveEditor = useRef<(() => void) | null>(null);
  if (!personalSession(session) || (create && space.role === 'viewer')) return null;
  return (
    <>
      <TextAction
        label={create ? 'New private note' : 'Private notes'}
        onPress={() => {
          Keyboard.dismiss();
          show(true);
        }}
      />
      {visible && (
        <Modal
          presentationStyle="fullScreen"
          onRequestClose={() => {
            if (leaveEditor.current) leaveEditor.current();
            else show(false);
          }}
        >
          <Notebook
            key={[session.origin, session.userId, space.id, space.role].join('/')}
            create={create}
            close={() => show(false)}
            leaveEditor={leaveEditor}
          />
        </Modal>
      )}
    </>
  );
}

type Screen = { draft: PrivateDraft } | { saved: SavedNote; delegated: boolean } | undefined;
type Exit = { leaveEditor: RefObject<(() => void) | null> };
function Notebook({ create, close, leaveEditor }: Exit & { create: boolean; close: () => void }) {
  const s = useTheme();
  const { session, space } = useWorkspace();
  const [screen, setScreen] = useState<Screen>(() =>
    create ? { draft: draftFor(session, space) } : undefined,
  );
  const [notice, setNotice] = useState('');
  const [term, setTerm] = useState('');
  function back(message = '') {
    setNotice(message);
    setScreen(undefined);
  }
  return (
    <SafeAreaView style={s.screen}>
      {screen && 'draft' in screen ? (
        <WriteNote initial={screen.draft} back={back} leaveEditor={leaveEditor} />
      ) : screen ? (
        <WritingScroll contentContainerStyle={[s.column, { paddingVertical: 12, gap: 12 }]}>
          <TextAction label="Back to notes" onPress={() => back()} />
          <Header title={screen.saved.title} workspace={space.name} />
          {screen.delegated && <Notice>A connection has access to this note.</Notice>}
          {screen.saved.content && <Notice>Markdown preview. Edit the formatted note in the web app.</Notice>}
          <Text selectable style={s.body}>
            {screen.saved.markdown}
          </Text>
        </WritingScroll>
      ) : (
        <NoteList close={close} select={setScreen} message={notice} term={term} search={setTerm} />
      )}
    </SafeAreaView>
  );
}

type ListProps = {
  close: () => void;
  select: (screen: Screen) => void;
  message: string;
  term: string;
  search: (query: string) => void;
};

function NoteList({ close, select, message, term, search }: ListProps) {
  const s = useTheme();
  const { session, space } = useWorkspace();
  const editable = space.role !== 'viewer';
  const [drafts, local] = useState<PrivateDraft[]>([]);
  const [deviceError, setDeviceError] = useState(false);
  const [page, setPage] = useState<NotePage>();
  const [error, fail] = useState('');
  const [reload, retry] = useState(0);
  const [opening, setOpening] = useState(false);
  const [offset, more] = useState(0);
  const [busy, loading] = useState(true);
  const active = useRef(true);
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
  }, [session, space.id, editable]);
  useEffect(() => {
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
  }, [session, space, term, reload, offset]);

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
        onRefresh={refresh}
        contentContainerStyle={[s.column, { paddingBottom: 32 }]}
        ListHeaderComponent={
          <View style={{ gap: 10 }}>
            <TextInput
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
            />
            {editable && (
              <Action
                primary
                label="New note"
                disabled={opening}
                onPress={() => select({ draft: draftFor(session, space) })}
              />
            )}
            {!!message && <Notice>{message}</Notice>}
            {deviceError && <Notice error>Couldn’t read drafts on this device.</Notice>}
            {!!drafts.length && (
              <>
                <Text accessibilityRole="header" style={s.title}>
                  On this device
                </Text>
                {drafts.map((draft) => (
                  <Pressable
                    key={draft.localId}
                    accessibilityRole="button"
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
                <Text accessibilityRole="header" style={s.title}>
                  Saved notes
                </Text>
              </>
            )}
            {(opening || busy) && <Notice busy>{opening ? 'Opening note…' : 'Finding notes…'}</Notice>}
            {!!error && (
              <>
                <Notice error>{error}</Notice>
                <TextAction label="Reload notes" onPress={refresh} />
              </>
            )}
            {!busy && !error && !page?.notes.length && (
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
  back,
  leaveEditor,
}: Exit & { initial: PrivateDraft; back: (message?: string) => void }) {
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
  const { title, markdown, base, attempt } = draft;
  const invalid = !title.trim() || title.trim().length > 180 || markdown.length > 200000;
  const modified = dirty({ ...draft, title: title.trim() });
  const locked = busy || !!attempt;
  function remember(value: PrivateDraft) {
    return keepPrivateDraft(session, space.id, value.localId, dirty(value) ? value : undefined);
  }

  useEffect(() => {
    if (locked) return;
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
  }, [draft, session, space.id, locked]);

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
      else await remember(draft);
      back();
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
          autoFocus={!base && !attempt && !title}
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

import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Keyboard, Linking, Modal, ScrollView, Share, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { go } from './demo';
import { cached, canResume, draftStatus, drafts, editBase, queueEdit, rememberWriting, syncDraft, type EditBase } from './offline';
import { PageBody } from './PageBody';
import { browserPage } from './reading';
import { request, useTheme, useWorkspace } from './session';
import { Action, IconButton, Notice, TextAction, WritingScroll } from './ui';

type Page = {
  title: string;
  text: string;
  content?: unknown;
  revision?: string;
  base?: EditBase;
  note: string;
  offline: boolean;
};

export function PageReader({ id, title, close, changed }: {
  id: string; title: string; close: () => void; changed: () => void;
}) {
  const s = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const compact = (width - 112) / fontScale < 176;
  const { session, space, writing } = useWorkspace();
  const [page, show] = useState<Page>();
  const [draft, edit] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, fail] = useState('');
  const [message, report] = useState('');
  const [loading, setLoading] = useState(true);
  const generation = useRef(0);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const path = '/pages/' + id;
  const web = browserPage(session, space.id, id);
  const editKey = space.id + '/' + id;
  const local = writing.edits.get(editKey);
  const conflict = local && (!page?.revision || !canResume(local, page.base));

  const read = useCallback(async () => {
    const attempt = ++generation.current;
    setLoading(true);
    fail('');
    try {
      const { page: source, offline, savedAt } = await cached(session, path);
      if (source?.space_id !== space.id || source.id !== id) throw Error('Wrong workspace');
      const job = !go && (await drafts(session, space.id).catch(() => [])).find(d => d.page === id);
      if (attempt !== generation.current) return;
      const base = editBase(source);
      show({
        title: source.title || 'Untitled', text: source.markdown ?? '', content: source.content, base, offline,
        note: [
          offline && 'Offline · Saved ' + new Date(savedAt).toLocaleString() + '. This copy may be out of date.',
          source.workingCopy && 'Working copy · See Home for your approved assignment.',
          source.superseded && 'Replaced procedure · See Home for the current release.',
          job && draftStatus(job) + ' Open Connect to review it.',
          !base && !go && space.role !== 'viewer' && 'Reconnect to an updated server to edit safely.',
        ].filter(Boolean).join('\n'),
        revision: !job && (go || base) ? source.revision : undefined,
      });
    } catch (e) {
      if (attempt !== generation.current) return;
      show(undefined);
      fail((e as { status?: number }).status === 403 ? 'You no longer have access to this page.'
        : 'Could not open this page. Check your connection or workspace access.');
    } finally {
      if (attempt === generation.current) setLoading(false);
    }
  }, [path, id, space, session]);

  useEffect(() => {
    void read();
    return () => { generation.current++; };
  }, [read]);

  function change(text: string) {
    edit(text);
    if (!page?.base || go) return;
    const value = text === page.text ? undefined : { text, base: page.base };
    if (value) writing.edits.set(editKey, value);
    else writing.edits.delete(editKey);
    void rememberWriting(session, space.id, id, value).then(() => fail(''),
      () => fail('Could not keep this edit on your device. Copy your text before leaving.'));
  }

  function discardEdit() {
    Alert.alert('Discard your changes?', 'This removes the unsaved edit from your device.', [
      { text: 'Keep edit', style: 'cancel' },
      { text: 'Discard changes', style: 'destructive', onPress: async () => {
        try {
          await rememberWriting(session, space.id, id);
          writing.edits.delete(editKey);
          edit(undefined);
          fail('');
          report('');
          scroll.current?.scrollTo({ y: 0, animated: false });
          if (conflict) await read();
        } catch {
          fail('Could not discard the edit. Try again.');
        }
      } },
    ]);
  }

  function cancel() {
    if (saving) return;
    if (draft === undefined) return close();
    if (draft === page?.text) return edit(undefined);
    discardEdit();
  }

  async function save() {
    if (draft === undefined || !page?.revision || draft === page.text || saving || space.role === 'viewer') return;
    Keyboard.dismiss();
    setSaving(true);
    fail('');
    try {
      if (go) {
        await request(session, path + '?markdownOnly=1', { markdown: draft, revision: page.revision }, 'PATCH');
        report('Changes saved.');
      } else {
        if (!page.base) throw Error('Reopen this page to review its release.');
        const key = await queueEdit(session, space.id, id, page.title, draft, page.base);
        writing.edits.delete(editKey);
        report('Saved on this device. Syncing…');
        try {
          const job = await syncDraft(session, space.id, key);
          report(job ? '' : 'Changes saved.');
        } catch {
          report('Saved on this device. Check sync in Connect.');
        }
      }
      edit(undefined);
      scroll.current?.scrollTo({ y: 0, animated: false });
      // Read the canonical content and next revision, including release or
      // conflict status, before offering another edit.
      await read();
      changed();
    } catch {
      scroll.current?.scrollTo({ y: 0, animated: false });
      fail(go ? 'Save unconfirmed. Check the latest version and copy your draft before closing.'
        : 'Could not save on this device. Check Connect for a pending edit or copy your text before closing.');
    } finally {
      setSaving(false);
    }
  }

  async function share() {
    if (!page || draft !== undefined) return;
    try {
      await Share.share({ message: page.title + '\n\n' + page.text });
    } catch {
      fail('Could not open sharing. You can select and copy the text.');
    }
  }

  return <Modal visible presentationStyle="pageSheet" onRequestClose={cancel}>
    <SafeAreaView style={s.screen}>
      <View style={[s.column, s.bar, { paddingVertical: 4 }]}>
        <View style={{ minWidth: 48 }}>
          <TextAction label={draft === undefined ? 'Done' : 'Cancel'}
            accessibilityLabel={draft === undefined ? 'Done' : 'Cancel edit'} disabled={saving} onPress={cancel} />
        </View>
        {draft !== undefined ? <View style={{ flexShrink: 1 }}>
          <Action primary label={saving ? 'Saving…' : 'Save changes'}
            disabled={saving || draft === page?.text} onPress={save} />
        </View> :
          page && !loading && <View style={[s.bar, { flexShrink: 1 }]}>
            <IconButton label="Share page" name="square.and.arrow.up" onPress={share} />
            {!!page.revision && !conflict && space.role !== 'viewer' &&
              <TextAction label={local ? 'Resume edit' : compact ? 'Edit' : 'Edit Markdown'}
                accessibilityLabel={local ? 'Resume edit' : 'Edit Markdown'} onPress={() => {
                report(''); fail(''); edit(local?.text ?? page.text);
                scroll.current?.scrollTo({ y: 0, animated: false });
              }} />}
          </View>}
      </View>
      <WritingScroll ref={scroll}
        contentContainerStyle={[s.column, { gap: 14, paddingBottom: 44, paddingTop: 12 }]}>
        <Text accessibilityRole="header" style={draft === undefined ? s.heading : s.subject}>
          {page?.title ?? (title || 'Untitled')}
        </Text>
        {!!message && <Notice busy={saving} icon="checkmark.circle">{message}</Notice>}
        {!!error && <Notice error>{error}</Notice>}
        {loading ? <Notice busy>Opening page…</Notice> : !page ?
          <Action label="Try again" onPress={read} icon="arrow.clockwise" /> : <>
          {!!page.note && <Notice icon={page.offline ? 'icloud.slash' : undefined}>{page.note}</Notice>}
          {draft !== undefined ? (
            <TextInput multiline autoFocus accessibilityLabel="Edit Markdown"
              style={[s.field, s.body, { minHeight: 244, textAlignVertical: 'top' }]}
              value={draft} editable={!saving} onChangeText={change} />
          ) : <>
            {local && space.role !== 'viewer' && (conflict ? <View style={{ gap: 8 }}>
              <Notice error>This page has changed. Compare your unsaved edit with the current page below.</Notice>
              <Text style={s.subject}>Unsaved edit</Text>
              <Text selectable style={s.body}>{local.text || 'All text removed'}</Text>
              <TextAction label="Discard local edit" danger onPress={discardEdit} />
              <Text style={s.subject}>Current page</Text>
            </View> : <Notice>Unfinished edit on this device.</Notice>)}
            {page.offline && <TextAction label="Refresh page" onPress={read} icon="arrow.clockwise" />}
            <View style={{ height: 1, backgroundColor: s.row.borderColor, marginBottom: 5 }} />
            <PageBody content={page.content} text={page.text} files />
            {web && <TextAction label="Open page in browser" link onPress={() =>
              Linking.openURL(web).catch(() => fail('Could not open the browser. Open this page in SET on the web.'))} />}
          </>}
        </>}
      </WritingScroll>
    </SafeAreaView>
  </Modal>;
}

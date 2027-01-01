import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Alert, Keyboard, Linking, Modal, Platform, ScrollView, Share, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { demoOrigin, go } from './demo';
import { cached, canResume, draftStatus, drafts, editBase, queueEdit, rememberWriting, syncDraft, type EditBase } from './offline';
import { PageBody } from './PageBody';
import { PageLearning } from './PageLearning';
import { LessonReview } from './LessonReview';
import { browserPage, findInPage, findQueryLimit, pageReading, type ReadingTarget } from './reading';
import { request, useTheme, useWorkspace } from './session';
import { readerPage, type LearningSource } from './sourceLearning';
import { homeScope, lessonSource, type LessonSource } from './work';
import { Action, IconButton, Notice, TextAction, WritingScroll } from './ui';

type Page = {
  title: string;
  text: string;
  content?: unknown;
  revision?: string;
  base?: EditBase;
  note: string;
  offline: boolean;
  learning: LearningSource;
  source?: LessonSource;
  pending?: string;
};

export type FindPosition = { mode: 'find'; query: string; index: number };
type Navigation = { mode: 'read'; target?: ReadingTarget } | { mode: 'outline' } | FindPosition;

// Keep the controls above the scroll view so the next jump stays in reach.
export function usePageNavigation(page?: Pick<Page, 'text' | 'content'>, initialFind?: FindPosition,
  anchor?: { label: string; target: ReadingTarget }) {
  const s = useTheme();
  const [nav, setNav] = useState<Navigation>(initialFind ?? { mode: 'read', target: anchor?.target });
  const reset = useCallback(() => setNav({ mode: 'read' }), []);
  const reading = useMemo(() => page && pageReading(page.content, page.text), [page]);
  const query = nav.mode === 'find' ? nav.query : '';
  const results = useMemo(() => reading && query.trim() ? findInPage(reading, query) : undefined, [reading, query]);
  const count = results?.matches.length ?? 0;
  const index = nav.mode === 'find' ? nav.index : 0;
  // Submitting the same query jumps back to its current match after scrolling.
  const target = useMemo(() => {
    if (nav.mode === 'read') return nav.target;
    const match = results?.matches[index];
    return match && { ...match };
  }, [nav, results, index]);
  const status = !results ? '' : !count ? 'No matches' : `${index + 1} of ${count}${results.more ? '+' : ''}`;
  const announcement = results && target
    ? 'Match ' + status + ', ' + target.text.slice(Math.max(0, target.start - 32), target.end + 32)
    : status;
  useEffect(() => {
    if (Platform.OS !== 'ios' || !announcement || nav === initialFind) return;
    const timer = setTimeout(() => AccessibilityInfo.announceForAccessibility(announcement), 350);
    return () => clearTimeout(timer);
  }, [announcement, nav, initialFind]);

  function find(query: string) {
    setNav({ mode: 'find', query, index: 0 });
  }
  function step(direction: number) {
    Keyboard.dismiss();
    if (!count) return;
    setNav({ mode: 'find', query, index: (index + direction + count) % count });
  }

  let controls;
  if (reading && (reading.blocks || page?.text)) {
    const { headings, moreHeadings, limited } = reading;
    controls = <View style={[s.column, { borderBottomWidth: 1, borderColor: s.row.borderColor }]}>
      {nav.mode === 'find' ? <>
        <View style={s.bar}>
          <View style={[s.field, s.bar, { flex: 1, paddingVertical: 0, paddingRight: 0 }]}>
            <TextInput autoFocus={nav !== initialFind} accessibilityLabel="Find in page" placeholder="Find in page" placeholderTextColor={s.note.color}
              autoCapitalize="none" autoCorrect={false} returnKeyType="search" maxLength={findQueryLimit}
              style={[s.body, { flex: 1, minHeight: 48 }]} value={query} onChangeText={find}
              onSubmitEditing={() => step(0)} />
            {!!query && <IconButton name="xmark.circle.fill" label="Clear search" onPress={() => find('')} />}
          </View>
          <TextAction label="Close" accessibilityLabel="Close find in page" onPress={() => { Keyboard.dismiss(); reset(); }} />
        </View>
        {!!results && <View style={[s.bar, { flexWrap: 'wrap' }]}>
          <TextAction label="Previous" accessibilityLabel="Previous match" disabled={count < 2} onPress={() => step(-1)} />
          <Text style={s.caption} accessibilityLabel={announcement} accessibilityLiveRegion="polite">{status}</Text>
          <TextAction label="Next" accessibilityLabel="Next match" disabled={count < 2} onPress={() => step(1)} />
        </View>}
        {results?.more && <Text style={s.note}>Showing the first {count} matches. Try a longer phrase.</Text>}
      </> : <>
        <View style={[s.bar, { flexWrap: 'wrap' }]}>
          {anchor && <TextAction label={anchor.label} icon="checkmark.square"
            onPress={() => setNav({ mode: 'read', target: { ...anchor.target } })} />}
          {headings.length ? <TextAction label={nav.mode === 'outline' ? 'Hide outline' : 'Outline'} icon="book"
            onPress={() => setNav({ mode: nav.mode === 'outline' ? 'read' : 'outline' })} />
            : !anchor && <Text style={s.note}>No headings</Text>}
          <TextAction label="Find in page" icon="magnifyingglass" onPress={() => find('')} />
        </View>
        {nav.mode === 'outline' && <ScrollView style={{ maxHeight: 216 }} keyboardShouldPersistTaps="handled">
          {headings.map((heading, i) => <View key={i} style={{ paddingLeft: 12 * (heading.level - 1) }}>
            <TextAction label={heading.title}
              accessibilityLabel={`Go to heading ${i + 1}, level ${heading.level}, ${heading.title}`}
              onPress={() => setNav({ mode: 'read', target: heading })} />
          </View>)}
          {moreHeadings && <Text style={s.note}>Showing the first {headings.length} headings.</Text>}
        </ScrollView>}
      </>}
      {limited && <Text style={s.note}>Outline and find cover only the first part of this page.</Text>}
    </View>;
  }
  return { controls, reading, target, reset, findPosition: nav.mode === 'find' ? nav : undefined };
}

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
  const { controls, reading, target, reset } = usePageNavigation(!loading && draft === undefined ? page : undefined);
  const jump = useCallback((y: number) => scroll.current?.scrollTo({ y: Math.max(0, y - 12), animated: false }), []);

  const read = useCallback(async () => {
    const attempt = ++generation.current;
    const scope = homeScope(session, space.id);
    reset();
    setLoading(true);
    fail('');
    try {
      const { page: source, offline, savedAt } = await cached(session, path, data => readerPage(data, space.id, id));
      const job = !go && (await drafts(session, space.id).catch(() => [])).find(d => d.page === id);
      if (attempt !== generation.current) return;
      const base = editBase(source);
      show({
        title: source.title || 'Untitled', text: source.markdown ?? '', content: source.content, base, offline,
        // A saved page can identify a lesson for a fresh check. Refreshing
        // the whole page instead would discard the reader's Find position.
        source: go ? undefined : lessonSource(scope, source),
        pending: job ? draftStatus(job) : undefined,
        learning: {
          id, space: source.space_id, savedAt: offline ? savedAt : undefined,
          lessons: source.lessons, editionUrl: source.editionUrl, superseded: source.superseded,
        },
        note: [
          offline && 'Offline · Saved ' + new Date(savedAt).toLocaleString() + '. This copy may be out of date.',
          source.workingCopy && 'This working copy differs from the approved procedure.',
          source.superseded && 'This page was replaced. Do not use it as current guidance.',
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
  }, [path, id, space, session, reset]);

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
                reset();
                report(''); fail(''); edit(local?.text ?? page.text);
                scroll.current?.scrollTo({ y: 0, animated: false });
              }} />}
          </View>}
      </View>
      {controls}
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
            {page.source && <LessonReview source={page.source} saved={page.offline}
              edit={page.pending || (local && space.role !== 'viewer' ? 'Shared page · Unsent edit on this device' : undefined)} />}
            {page.offline && <TextAction label="Refresh page" onPress={read} icon="arrow.clockwise" />}
            {session.origin !== demoOrigin && <PageLearning source={page.learning} title={page.title} />}
            <View style={{ height: 1, backgroundColor: s.row.borderColor, marginBottom: 5 }} />
            <PageBody reading={reading} text={page.text} files target={target} onJump={jump} />
            {web && !page.offline && <TextAction label="Open page in browser" link onPress={() =>
              Linking.openURL(web).catch(() => fail('Could not open the browser. Open this page in SET on the web.'))} />}
          </>}
        </>}
      </WritingScroll>
    </SafeAreaView>
  </Modal>;
}

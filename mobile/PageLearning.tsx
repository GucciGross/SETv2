import { useEffect, useRef, useState } from 'react';
import { Keyboard, Linking, Modal, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme, useWorkspace } from './session';
import {
  learningTarget, lessonLimit, releaseLimit, sourceLearning, type LearningLink, type LearningSource, type Relationships,
} from './sourceLearning';
import { Notice, TextAction } from './ui';

type Props = { source: LearningSource; title: string };

export function PageLearning({ source, title }: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <TextAction label="Procedures and lessons" icon="book" onPress={() => {
      Keyboard.dismiss();
      setOpen(true);
    }} />
    {open && <LearningSheet source={source} title={title} close={() => setOpen(false)} />}
  </>;
}

// Leave the page, its scroll position and any active find result mounted.
// Closing this sheet also drops the personal citation response.
function LearningSheet({ source, title, close }: Props & { close: () => void }) {
  const s = useTheme();
  const { session, space } = useWorkspace();
  const [attempt, retry] = useState(0);
  const [links, show] = useState<Relationships>();
  const [failed, report] = useState('');
  const visible = useRef<Relationships | null>(null);
  const opening = useRef(false);

  useEffect(() => {
    let active = true;
    void sourceLearning(session, space.id, source).then(result => {
      if (!active) return;
      visible.current = result;
      show(result);
    });
    return () => { active = false; visible.current = null; };
  }, [session, space.id, source, attempt]);

  async function open(row: LearningLink, target: string) {
    if (opening.current || visible.current !== links || target !== learningTarget(session, space.id, source, row)) return;
    opening.current = true;
    report('');
    try {
      await Linking.openURL(target);
      // Switching back to SET returns directly to the source page.
      if (visible.current === links) close();
    } catch {
      if (visible.current === links) report(target);
    } finally {
      opening.current = false;
    }
  }

  function link(row: LearningLink, label: string, name: string) {
    if (links?.status === 'offline' || links?.status === 'failed') return null;
    const target = learningTarget(session, space.id, source, row);
    if (!target) return null;
    return <>
      <TextAction label={label} accessibilityLabel={label + ', ' + name} link onPress={() => open(row, target)} />
      {failed === target && <Notice error>Couldn’t open the browser. Try again or open Learning Paths on the web.</Notice>}
    </>;
  }

  function relationships(data: Relationships) {
    const { status, releases = [], lessons, editionUrl } = data;
    const first = lessons.slice(0, lessonLimit);
    const retryable = status === 'failed' || status === 'denied' || status === 'unavailable';
    const destination = editionUrl || releases.find(r => r !== null) || first.find(l => l !== null);
    return <>
      {status === 'offline' && <Notice icon="icloud.slash">
        Offline · Saved {new Date(source.savedAt!).toLocaleString()}. Refresh the page online to check citations and lessons.
      </Notice>}
      {status === 'personal' && <Notice>Sign in to SET directly to check procedure citations.</Notice>}
      {status === 'denied' && <Notice error>Couldn’t verify access. Check your sign-in and workspace.</Notice>}
      {status === 'failed' && <Notice error>Couldn’t check citations. Check your connection and try again.</Notice>}
      {status === 'unavailable' && <Notice>Procedure citations are unavailable for this page.</Notice>}
      {retryable && <TextAction label="Try again" icon="arrow.clockwise" onPress={() => {
        show(undefined);
        report('');
        retry(n => n + 1);
      }} />}
      {destination && status !== 'offline' && status !== 'failed' && <Text style={s.note}>
        {learningTarget(session, space.id, source, destination)
          ? 'Sign in with the same account in your browser.'
          : 'No direct HTTPS address is available. Check Home for your assignments.'}
      </Text>}
      {!!editionUrl && <View style={s.row}>
        <Text style={s.subject}>Approved version of this page</Text>
        {link(editionUrl, 'Open approved edition in browser', title)}
      </View>}
      {!!releases.length && <View>
        <Text accessibilityRole="header" style={s.title}>Cited in procedures</Text>
        {releases.map(r => r && <View key={r.releaseId + '/' + r.observationId} style={s.row}>
          <Text style={s.subject}>{r.title}</Text>
          <Text style={s.caption}>{r.current ? 'Current release' : 'Replaced release'} · Edition {r.number}</Text>
          <Text style={s.note}>Memory v{r.observationVersion}</Text>
          {r.changed && <Notice icon="exclamationmark.circle">Source evidence changed.</Notice>}
          {link(r, 'Open edition ' + r.number + ' in browser', r.title)}
        </View>)}
        {releases.includes(null) && <Notice>Some procedure citations couldn’t be verified.</Notice>}
        {releases.some(r => r?.current === false) && <Notice>In the web reader, you can open past editions assigned to you.</Notice>}
      </View>}
      {data.more && <Notice>More citations are available. Showing up to {releaseLimit}.</Notice>}
      {!!first.length && <View>
        <Text accessibilityRole="header" style={s.title}>{status === 'offline' ? 'Saved lesson details' : 'Live lessons'}</Text>
        {first.map(l => l && <View key={l.pathId + '/' + l.index} style={s.row}>
          <Text style={s.subject}>{l.title}</Text>
          <Text style={s.note}>Lesson {l.index + 1} of {l.total}{l.done ? ' · Completed' : l.assigned ? ' · Assigned to you' : ''}</Text>
          {link(l, 'Open lesson ' + (l.index + 1) + ' in browser', l.title)}
        </View>)}
        {first.includes(null) && <Notice>Some lesson details couldn’t be verified.</Notice>}
        {lessons.length > lessonLimit && <Notice>Showing up to {lessonLimit} lessons.</Notice>}
      </View>}
      {status === 'ready' && !releases.length && !data.more && <Text style={s.note}>
        {lessons.length ? 'No procedure citations listed for this page.' : 'No procedure citations or live lessons listed for this page.'}
      </Text>}
    </>;
  }

  return <Modal visible presentationStyle="fullScreen" onRequestClose={close}>
    <SafeAreaView style={s.screen} accessibilityViewIsModal onAccessibilityEscape={close}>
      <View style={s.column}>
        <TextAction label="Back to page" onPress={close} />
      </View>
      <ScrollView contentContainerStyle={[s.column, { gap: 10, paddingVertical: 12, paddingBottom: 44 }]}>
        <Text accessibilityRole="header" style={s.heading}>Procedures and lessons</Text>
        <Text style={s.body}>{space.name} · {title}</Text>
        {links ? relationships(links) : <Notice busy>Checking procedures and lessons…</Notice>}
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}

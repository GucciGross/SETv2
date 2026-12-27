import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { cached, drafts, type Draft } from './offline';
import { go } from './demo';
import { useTheme, useWorkspace, type Space } from './session';
import { Action, Header, Icon, Notice, TextAction, usePalette } from './ui';

export function Workspaces() {
  const s = useTheme(), p = usePalette();
  const { space, spaces, switchTo } = useWorkspace();
  return <>
    <Text accessibilityRole="header" style={[s.title, { marginTop: 22 }]}>Workspaces</Text>
    {spaces.map(w => {
      const selected = space.id === w.id;
      const status = w.cloud?.active === false ? 'Inactive' : w.role[0].toUpperCase() + w.role.slice(1);
      return <Pressable accessibilityRole="button" accessibilityState={{ selected, disabled: selected }}
        style={({ pressed }) => [s.row, s.bar, { minHeight: 56, opacity: pressed ? 0.6 : 1 }]} key={w.id}
        disabled={selected} onPress={() => switchTo(w)}>
        <Text style={[selected ? s.subject : s.body, { flex: 1 }]}>{w.name}</Text>
        <Text style={s.note}>{status}</Text>
        <Icon name={selected ? 'checkmark' : 'chevron.right'} color={selected ? p.accent : s.note.color} size={18} />
      </Pressable>;
    })}
  </>;
}

// Keep local text accessible while the server cannot accept writes. Do
// not mount the tabs, fetch protected pages or start the retry timer.
export function InactiveWorkspace({ resume }: { resume: (spaces: Space[], current: Space) => void }) {
  const { space, session, spaces, logout, writing } = useWorkspace();
  const s = useTheme();
  const [checking, setChecking] = useState(false);
  const [message, report] = useState('');
  const [queue, setQueue] = useState<Draft[]>([]);
  const note = writing.notes.get(space.id);
  const edits = [...writing.edits].filter(([key]) => key.startsWith(space.id + '/'));
  useEffect(() => {
    if (!go) void drafts(session, space.id).then(setQueue).catch(() => report('Could not read saved changes.'));
  }, [session, space.id]);

  async function check() {
    setChecking(true);
    report('');
    try {
      const result = await cached(session, '/spaces');
      if (result.offline) throw Error();
      const current = result.spaces.find((w: Space) => w.id === space.id);
      if (!current) return report('Workspace access changed. Sign in again to refresh your workspaces.');
      if (!current.cloud?.active) return report('This workspace is still inactive.');
      resume(result.spaces, current);
    } catch {
      report('Could not check access. Check your connection and try again.');
    } finally {
      setChecking(false);
    }
  }

  return <SafeAreaView style={s.screen}>
    <ScrollView contentContainerStyle={[s.column, { paddingTop: 16, paddingBottom: 32 }]}>
      <Header title="Workspace inactive" workspace={space.name} />
      <Text style={[s.body, { marginBottom: 16 }]}>{space.role === 'owner'
        ? 'Check this workspace’s SET Cloud subscription on the web.'
        : 'Ask the workspace owner to check the SET Cloud subscription.'}</Text>
      {!!message && <Notice>{message}</Notice>}
      <Action label={checking ? 'Checking…' : 'Check again'} disabled={checking} onPress={check} icon="arrow.clockwise" />
      {spaces.length > 1 && <Workspaces />}
      {(!!note || edits.length > 0 || queue.length > 0) && <>
        <Text accessibilityRole="header" style={s.title}>On this device</Text>
        {note && <View style={s.row}>
          <Text style={s.note}>Unsubmitted note</Text>
          <Text selectable style={s.subject}>{note.title || 'Untitled'}</Text>
          {!!note.body && <Text selectable style={s.body}>{note.body}</Text>}
          {!!note.attachment && <Text style={s.note}>{note.attachment.name}</Text>}
        </View>}
        {edits.map(([id, edit]) => <View key={id} style={s.row}>
          <Text style={s.note}>Unsubmitted edit</Text>
          <Text selectable style={s.body}>{edit.text}</Text>
        </View>)}
        {queue.map(item => <View key={item.id} style={s.row}>
          <Text style={s.note}>{item.blocked ? 'Sync stopped' : 'Waiting for access to sync'}</Text>
          <Text selectable style={s.subject}>{item.title}</Text>
          <Text selectable style={s.body}>{item.markdown}</Text>
        </View>)}
      </>}
      <TextAction label="Sign out" danger onPress={logout} />
    </ScrollView>
  </SafeAreaView>;
}

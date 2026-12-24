import IntelligenceEntry from './IntelligenceSheet';
import {linkLabel} from './connect';
import { phoneHost } from './servers';
import { File } from 'expo-file-system';
import { go, demoOrigin } from './demo';
import { randomUUID } from 'expo-crypto';
import { cached, editBase, enqueue, flush, queueEdit, drafts, draftStatus, type EditBase } from './offline';
import { LearningHome } from './LearningHome';
import { PushSettings } from './device';
import { AppState, Share } from 'react-native';
import * as Sharing from 'expo-sharing';
import * as Picker from 'expo-document-picker';
import { useEffect, useCallback, useMemo, useState, type ReactNode } from 'react';
import { useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Linking, Modal, Pressable, ScrollView, Text, TextInput } from 'react-native';
import { request, useTheme, useWorkspace } from './session';

function Screen({ title, children }: { title: string; children: ReactNode }) {
  const s = useTheme(),
    { space } = useWorkspace();
  return (
    <SafeAreaView style={s.screen} edges={['top', 'left', 'right']}>
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 20, gap: 10, paddingBottom: 120 }}
      >
        <Text style={s.note}>{space.name}</Text>
        <Text style={s.heading}>{title}</Text>
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

function useResource<T>(path: string) {
  const { session, space } = useWorkspace();
  const [data, setData] = useState<T>(),
    [error, setError] = useState('');
  const [version, reload] = useState(0);
  useFocusEffect(
    useCallback(() => {
      let active = true;
      setError('');
      setData(undefined);
      if (path)
        cached(session, '/spaces/' + space.id + path)
          .then((r) => {
            if (active) {
              setData(r);
              if (r.offline) setError('Offline · copy saved ' + new Date(r.savedAt).toLocaleString() + ' · May be out of date');
            }
          })
          .catch(() => {
            if (active) setError('Could not load data. Tap to retry.');
          });
      return () => {
        active = false;
      };
    }, [path, space.id, session, version]),
  );
  const s = useTheme();
  return {
    data,
    status:
      data && error ? (
        <Text style={s.note}>{error}</Text>
      ) : !data && path ? (
        <Pressable onPress={() => reload(version + 1)} disabled={!error}>
          <Text style={s.note}>{error || 'Loading…'}</Text>
        </Pressable>
      ) : null,
  };
}

type Page = { id: string; title: string; updated_at: string; is_template: boolean };

export function Library({ home = false }: { home?: boolean }) {
  const s = useTheme(),
    { session, space } = useWorkspace();
  const { data, status } = useResource<{ pages: Page[] }>('/pages');
  const [query, search] = useState(''),
    [selected, select] = useState<{ id: string; title: string; text: string; revision?: string; base?: EditBase; note?: string }>();
  const [draft, setDraft] = useState<string>(),
    [saving, setSaving] = useState(false),
    [feedback, report] = useState('');
  async function saveEdit() {
    if (!selected?.revision || draft === undefined || saving) return;
    setSaving(true);
    try {
      if (go) {
        const { page } = await request(
          session,
          '/pages/' + selected.id + '?markdownOnly=1',
          { markdown: draft, revision: selected.revision },
          'PATCH',
        );
        select({ ...selected, text: page.markdown, revision: page.revision });
        setDraft(undefined);
        report('Saved.');
        return;
      }
      if (!selected.base) throw Error('Reopen this page to review its release.');
      await queueEdit(session, space.id, selected.id, selected.title, draft, selected.base);
      setDraft(undefined);
      select({ ...selected, text: draft, revision: undefined });
      report('Saved on device.');
      await flush(session, space.id).catch(() => {});
      const job = (await drafts(session, space.id)).find(d => d.page === selected.id);
      report(job ? draftStatus(job) + ' See Connect.' : 'Synced.');
    } catch {
      report(
        go
          ? 'Could not save. Check connectivity and the latest revision. Copy your draft before closing.'
          : 'Unable to queue. Check Connect for a previous edit or copy this text before closing.',
      );
    } finally {
      setSaving(false);
    }
  }
  const pages = (data?.pages ?? [])
    .filter((p) => !p.is_template && p.title.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  async function read(id: string, title: string) {
    setDraft(undefined);
    report('');
    select({ id, title, text: 'Loading…' });
    try {
      const { page, offline, savedAt } = await cached(session, '/pages/' + id);
      if (page?.space_id !== space.id || page.id !== id) throw Error('Wrong workspace');
      const job = !go && (await drafts(session, space.id).catch(() => [])).find(d => d.page === id);
      const base = editBase(page);
      select((prev) =>
        prev?.id === id
          ? {
              id,
              title: page.title,
              text: page.markdown ?? '',
              base,
              note: [
                offline && 'Offline · copy saved ' + new Date(savedAt).toLocaleString() + ' · May be out of date',
                page.workingCopy && 'Working copy · See Home for your approved assignment.',
                page.superseded && 'Replaced procedure · See Home for the current release.',
                job && draftStatus(job) + ' Open Connect to review it.',
                !base && !go && 'Reconnect to an updated server to edit safely.',
              ].filter(Boolean).join('\n'),
              revision: !job && (go || base) ? page.revision : undefined,
            }
          : prev,
      );
    } catch {
      select((prev) => (prev?.id === id ? { id, title, text: 'Unable to open page.' } : prev));
    }
  }
  const recent = (
    <>
      {status}
      {data && !pages.length && <Text style={s.note}>No pages found.</Text>}
      {(home ? pages.slice(0, 6) : pages).map((p) => (
        <Pressable style={s.row} key={p.id} onPress={() => read(p.id, p.title)}>
          <Text style={s.body}>{p.title || 'Untitled'}</Text>
          <Text style={s.note}>{new Date(p.updated_at).toLocaleString()}</Text>
        </Pressable>
      ))}
    </>
  );
  return (
    <>
      {home ? (
        <LearningHome header={<IntelligenceEntry key={space.id} home />} footer={recent} read={read} />
      ) : (
        <Screen title="Library">
          <TextInput
            style={s.field}
            accessibilityLabel="Search titles"
            placeholder="Search titles"
            value={query}
            onChangeText={search}
          />
          <IntelligenceEntry key={space.id} initial="Search" query={query} />
          {recent}
        </Screen>
      )}
      <Modal
        visible={!!selected}
        presentationStyle="pageSheet"
        onRequestClose={() => {
          if (!saving && draft === undefined) select(undefined);
        }}
      >
        <SafeAreaView style={s.screen}>
          <ScrollView
            automaticallyAdjustKeyboardInsets
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ padding: 22, gap: 14 }}
          >
            <Pressable
              disabled={saving}
              onPress={() => (draft === undefined ? select(undefined) : setDraft(undefined))}
            >
              <Text style={s.action}>{draft === undefined ? 'Done' : 'Cancel edit'}</Text>
            </Pressable>
            <Text style={s.heading}>{selected?.title}</Text>
            {!!selected?.note && <Text style={s.note}>{selected.note}</Text>}
            <Pressable
              onPress={() => selected && Share.share({ message: selected.title + '\n\n' + selected.text })}
            >
              <Text style={s.action}>Share page</Text>
            </Pressable>
            {!!feedback && <Text style={s.note}>{feedback}</Text>}
            {draft !== undefined ? (
              <>
                <TextInput
                  accessibilityLabel="Edit Markdown"
                  multiline
                  style={[s.field, { minHeight: 180 }]}
                  value={draft}
                  editable={!saving}
                  onChangeText={setDraft}
                />
                <Pressable disabled={saving || draft === selected?.text} onPress={saveEdit}>
                  <Text style={s.action}>Save changes</Text>
                </Pressable>
              </>
            ) : (
              <>
                {selected?.revision && space.role !== 'viewer' && (
                  <Pressable onPress={() => setDraft(selected.text)}>
                    <Text style={s.action}>Edit Markdown</Text>
                  </Pressable>
                )}
                <Text selectable style={s.body}>
                  {selected?.text || 'Empty page'}
                </Text>
              </>
            )}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </>
  );
}

export function Create() {
  const s = useTheme(),
    { space, session } = useWorkspace();
  const [title, setTitle] = useState(''),
    [body, setBody] = useState(''),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  const [attachment, attach] = useState<{ uri: string; name: string; type: string }>();
  async function receive() {
    if (go) return;
    try {
      const item = Sharing.getSharedPayloads()[0];
      if (!item) return;
      if (item.shareType === 'url' || item.shareType === 'text') {
        setBody((old) => [old, item.value].filter(Boolean).join('\n'));
        setTitle((old) => old || item.value.slice(0, 80));
        Sharing.clearSharedPayloads();
      } else {
        const [file] = await Sharing.getResolvedSharedPayloadsAsync();
        if (file?.contentUri?.startsWith('file://'))
          attach({
            uri: file.contentUri,
            name: file.contentUri.split('/').pop() || 'Shared file',
            type: item.mimeType || 'application/octet-stream',
          });
      }
    } catch {
      setMessage('Could not read shared content.');
    }
  }
  useEffect(() => {
    void receive();
    const event = AppState.addEventListener('change', (v) => {
      if (v === 'active') void receive();
    });
    return () => event.remove();
  }, []);
  async function pick() {
    const r = await Picker.getDocumentAsync({ copyToCacheDirectory: true });
    if (!r.canceled) {
      const file = r.assets[0];
      attach({ uri: file.uri, name: file.name, type: file.mimeType || 'application/octet-stream' });
    }
  }
  async function upload() {
    if (!attachment || busy) return;
    setBusy(true);
    try {
      const path = '/spaces/' + space.id + '/files';
      let file;
      if (session.connection || (phoneHost && session.origin === phoneHost)) {
        const source = new File(attachment.uri);
        if (source.size > 5 * 1024 * 1024) {
          setMessage('Choose a test file up to 5 MiB.');
          return;
        }
        file = (
          await request(session, path, {
            name: attachment.name,
            type: attachment.type,
            data: await source.base64(),
          })
        ).files[0];
      } else {
        const data = new FormData();
        data.append('file', attachment as any);
        const res = await fetch(session.origin + '/api' + path, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + session.token },
          body: data,
          redirect: 'error',
        });
        if (!res.ok) throw Error();
        file = (await res.json()).files[0];
      }
      setTitle((old) => old || file.name);
      setBody((old) => [old, '[Open attachment](/api/files/' + file.id + ')'].filter(Boolean).join('\n'));
      attach(undefined);
      if (!go) Sharing.clearSharedPayloads();
      setMessage('File uploaded. Save the note separately.');
    } catch {
      setMessage('Upload unconfirmed. Check workspace files before retrying.');
    } finally {
      setBusy(false);
    }
  }
  const requestId = useMemo(() => randomUUID(), [space.id, title, body]);
  async function save() {
    if (busy || !title.trim()) return;
    setBusy(true);
    setMessage('');
    try {
      if (title.trim().length > 300 || body.length > 120000) {
        setMessage('Use up to 300 title characters and 120,000 note characters.');
        return;
      }
      if (go) {
        await request(session, '/spaces/' + space.id + '/capture', {
          requestId,
          title: title.trim(),
          markdown: body,
        });
        setTitle('');
        setBody('');
        setMessage('Saved to Library.');
        return;
      }
      await enqueue(session, space.id, title.trim(), body);
      setTitle('');
      setBody('');
      setMessage(
        (await flush(session, space.id).catch(() => 1))
          ? 'Queued on this device. SET retries while open.'
          : 'Saved to Library.',
      );
    } catch {
      setMessage(
        go
          ? 'Save unconfirmed. Retry without changing the text to avoid duplicates.'
          : 'Could not queue this note. Check encrypted storage and sign in again.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen title="Create">
      {space.role === 'viewer' ? (
        <Text style={s.note}>Editor access required.</Text>
      ) : (
        <>
          <Text style={s.note}>This page and uploaded files will be visible to members of {space.name}.</Text>
          <Pressable disabled={busy || session.origin === demoOrigin} onPress={pick}>
            <Text style={s.action}>Choose file</Text>
          </Pressable>
          {attachment && (
            <>
              <Pressable disabled={busy} onPress={upload}>
                <Text style={s.action}>Upload {attachment.name}</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  attach(undefined);
                  if (!go) Sharing.clearSharedPayloads();
                }}
              >
                <Text style={s.action}>Remove file</Text>
              </Pressable>
            </>
          )}
          <TextInput
            style={s.field}
            accessibilityLabel="Title"
            placeholder="Title"
            value={title}
            editable={!busy}
            onChangeText={setTitle}
          />
          <TextInput
            multiline
            style={[s.field, { minHeight: 210, textAlignVertical: 'top' }]}
            accessibilityLabel="Page content"
            placeholder="Write a note…"
            value={body}
            editable={!busy}
            onChangeText={setBody}
          />
          <Pressable disabled={!title.trim() || busy} onPress={save}>
            <Text style={[s.action, { opacity: title.trim() ? 1 : 0.45 }]}>
              {busy ? 'Saving…' : 'Save page'}
            </Text>
          </Pressable>
          <Text style={s.note}>{message}</Text>
        </>
      )}
    </Screen>
  );
}

type Event = {
  id: string;
  actor_name: string;
  type: string;
  created_at: string;
  payload: { agentName?: string; title?: string };
};
export function Activity() {
  const s = useTheme(),
    [agents, filter] = useState(false);
  const { data, status } = useResource<{ activities: Event[] }>(
    '/activity?limit=100' + (agents ? '&type=agent_edit' : ''),
  );
  return (
    <Screen title="Activity">
      <Pressable onPress={() => filter(!agents)}>
        <Text style={s.action}>{agents ? 'Show all events' : 'Show agent edits'}</Text>
      </Pressable>
      {status}
      {data?.activities.length === 0 && <Text style={s.note}>No recent events.</Text>}
      {data?.activities.map((a) => (
        <SafeAreaView edges={[]} style={s.row} key={a.id}>
          <Text style={s.body}>
            {a.payload?.agentName || a.actor_name} ·{' '}
            {a.type === 'agent_edit' ? 'Edited page' : a.type.replaceAll('_', ' ')}
          </Text>
          {!!a.payload?.title && <Text style={s.body}>{a.payload.title}</Text>}
          <Text style={s.note}>
            {a.payload?.agentName ? 'via ' + a.actor_name + ' · ' : ''}
            {new Date(a.created_at).toLocaleString()}
          </Text>
        </SafeAreaView>
      ))}
    </Screen>
  );
}

type Agent = { id: string; client_name: string; label?: string; policy: string; sponsor: string };
export function Connect() {
  const s = useTheme(),
    { space, spaces, session, switchTo, switchServer, logout } = useWorkspace();
  const { data, status } = useResource<{ agents: Agent[] }>(space.role === 'owner' ? '/mcp/agents' : '');
  return (
    <Screen title="Connect">
      <Text style={s.note}>{linkLabel(session)}</Text>
      <IntelligenceEntry key={space.id} initial="Index"/>
      <Text style={s.title}>Workspaces</Text>
      {spaces.map((w) => (
        <Pressable style={s.row} key={w.id} disabled={space.id === w.id} onPress={() => switchTo(w)}>
          <Text style={s.body}>
            {space.id === w.id ? '✓ ' : ''}
            {w.name}
          </Text>
          <Text style={s.note}>{w.role}</Text>
        </Pressable>
      ))}
      {space.role === 'owner' && <Text style={s.title}>Agents</Text>}
      {status}
      {data?.agents.map((a) => (
        <SafeAreaView edges={[]} style={s.row} key={a.id}>
          <Text style={s.body}>{a.label || a.client_name}</Text>
          <Text style={s.note}>
            {a.sponsor} ·{' '}
            {a.policy === 'granted'
              ? 'As authorized'
              : a.policy === 'observe'
                ? 'Read only'
                : a.policy === 'pages'
                  ? 'Read + page edits'
                  : 'Paused'}
          </Text>
        </SafeAreaView>
      ))}
      {session.origin.startsWith('https://') && (
        <Pressable
          onPress={() => Linking.openURL(session.origin + '/app/space/' + space.id + '/settings?tab=mcp')}
        >
          <Text style={s.action}>Manage connections in browser ↗</Text>
        </Pressable>
      )}
      {session.connection && <Text style={s.note}>Paired with this workspace. Sign out here or revoke access from Connect iPhone on the dashboard.</Text>}
      {go ? (
        <Text style={s.note}>Expo Go · Offline sync, push and incoming shares require a native build.</Text>
      ) : (
        <PushSettings />
      )}
      {session.connection&&<Pressable onPress={switchServer}><Text style={s.action}>Switch or add server</Text></Pressable>}
      <Pressable onPress={logout}>
        <Text style={s.action}>Sign out</Text>
      </Pressable>
    </Screen>
  );
}

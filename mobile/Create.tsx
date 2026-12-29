import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Platform, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import * as Sharing from 'expo-sharing';
import * as Picker from 'expo-document-picker';
import { demoOrigin, go } from './demo';
import { discardIncoming, hasIncoming, removeAttachment, stagedFile, stagePickedFile, takeSharedFile } from './incoming';
import { draftStatus, enqueue, rememberWriting, syncDraft } from './offline';
import { phoneHost } from './servers';
import { PrivateNotes } from './PrivateNotes';
import { request, useTheme, useWorkspace, type ComposerDraft } from './session';
import { appendShare, withFiles } from './reading';
import { Action, confirmAction, Header, Icon, IconButton, Notice, TextAction, Wrap, WritingScroll } from './ui';

const blank: ComposerDraft = { title: '', body: '', files: [], attachment: undefined };

// On iOS an empty multiline input appends its placeholder to its spoken name.
function fieldName(label: string, value: string) {
  return { placeholder: label, accessibilityLabel: Platform.OS === 'ios' && !value ? undefined : label };
}

export function Create() {
  const s = useTheme();
  const { space, session, writing, shareSequence } = useWorkspace();
  const { notes, restored } = writing;
  const [note, setNote] = useState(() => notes.get(space.id) ?? blank);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const [storageError, setStorageError] = useState(false);
  const [typing, setTyping] = useState(false);
  const focus = { onFocus: () => setTyping(true), onBlur: () => setTyping(false) };
  const [operation, working] = useState<'save' | 'upload' | 'pick' | null>(null);
  const [receiving, setReceiving] = useState(false);
  const [failedShare, setFailedShare] = useState<Sharing.SharePayload>();
  const busy = operation || receiving;
  const content = useRef<React.ComponentRef<typeof TextInput>>(null);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);

  function report(text: string, error = false) {
    if (text) scroll.current?.scrollTo({ y: 0, animated: false });
    setMessage(text ? { text, error } : undefined);
  }

  // Connect owns the live queue. A save receipt in Create describes only
  // that attempt and should not follow the user back from a later sync.
  useFocusEffect(useCallback(() => () => setMessage(undefined), []));

  const update = useCallback((patch: Partial<ComposerDraft>) => {
    const next = { ...(notes.get(space.id) ?? blank), ...patch };
    restored.delete(space.id);
    if (next.title || next.body || next.attachment || next.files.length) notes.set(space.id, next);
    else notes.delete(space.id);
    setNote(next);
    void rememberWriting(session, space.id, '', notes.get(space.id))
      .then(() => setStorageError(false), () => setStorageError(true));
  }, [notes, restored, session, space.id]);

  function submitted() {
    notes.delete(space.id);
    restored.delete(space.id);
    setStorageError(false);
    setNote(blank);
  }

  useEffect(() => {
    if (!shareSequence || space.role === 'viewer' || operation) return;
    if (failedShare) {
      if (!hasIncoming(failedShare)) setFailedShare(undefined);
      return;
    }
    let active = true;
    async function receive() {
      let incoming: Sharing.SharePayload | undefined;
      try {
        const [item, extra] = Sharing.getSharedPayloads();
        if (!item) return;
        if (extra) {
          Sharing.clearSharedPayloads();
          return report('Share one item at a time.', true);
        }
        const existing = notes.get(space.id) ?? blank;
        if (item.shareType === 'url' || item.shareType === 'text') {
          Sharing.clearSharedPayloads();
          update(appendShare(existing, item.value));
          report('');
        } else {
          if (existing.attachment) {
            Sharing.clearSharedPayloads();
            return report('Upload or remove the current file, then share the new file again.', true);
          }
          incoming = item;
          setReceiving(true);
          const attachment = await takeSharedFile(item, () => active);
          if (attachment) {
            update({ attachment });
            report('');
          }
        }
      } catch {
        if (!active) return;
        if (incoming && hasIncoming(incoming)) {
          report('');
          scroll.current?.scrollTo({ y: 0, animated: false });
          setFailedShare(incoming);
        } else {
          report('Could not open the shared item. Share it again or choose a file.', true);
        }
      } finally {
        if (active) setReceiving(false);
      }
    }
    void receive();
    return () => { active = false; };
  }, [shareSequence, failedShare, space.id, space.role, operation, notes, update]);

  async function pick() {
    Keyboard.dismiss();
    working('pick');
    try {
      const r = await Picker.getDocumentAsync({ copyToCacheDirectory: true });
      if (!r.canceled) {
        const picked = await stagePickedFile(r.assets[0]);
        removeAttachment(attachment);
        update({ attachment: picked });
        report('');
      }
    } catch {
      report('Could not open that file. Choose it again or try another file.', true);
    } finally {
      working(null);
    }
  }

  async function upload() {
    if (!attachment || busy) return;
    Keyboard.dismiss();
    working('upload');
    report('');
    try {
      const path = '/spaces/' + space.id + '/files';
      let file;
      const source = stagedFile(attachment.requestId);
      if (!source.exists) {
        update({ attachment: { ...attachment, missing: true } });
        return;
      }
      if (session.connection || (phoneHost && session.origin === phoneHost)) {
        if (source.size > 5 * 1024 * 1024) {
          report('Choose a file up to 5 MiB for this connection.', true);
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
        // Expo reads bytes(), while the picker caches the file under a random
        // name. Supply the original metadata, not the cache filename.
        const { name, type, requestId } = attachment;
        Object.defineProperties(source, { name: { value: name }, type: { value: type } });
        data.append('file', source);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 120000);
        try {
          const res = await fetch(session.origin + '/api' + path, {
            method: 'POST', redirect: 'error', signal: controller.signal, body: data,
            headers: { Authorization: 'Bearer ' + session.token, 'Idempotency-Key': requestId,
              'X-SET-Filename-Encoding': 'percent' },
          });
          if (res.status === 413) return report('This file is too large. Choose a smaller file.', true);
          if (res.status === 403) return report('You don’t have access to upload files here.', true);
          if (!res.ok) throw Error();
          file = (await res.json()).files[0];
        } finally {
          clearTimeout(timer);
        }
      }
      update({
        title: note.title || attachment.name,
        files: [...note.files, { name: attachment.name, id: file.id }],
        attachment: undefined,
      });
      removeAttachment(attachment);
      report('File uploaded. Save the page to keep the link.');
    } catch {
      report('Upload unconfirmed. Check workspace files before retrying.', true);
    } finally {
      working(null);
    }
  }

  const { title, body, attachment, files } = note;
  const markdown = useMemo(() => withFiles(body, files), [body, files]);
  const requestId = useMemo(() => randomUUID(), [space.id, title, markdown]);
  const tooLong = title.trim().length > 300 || markdown.length > 120000;
  const canSave = space.role !== 'viewer' && !!title.trim() && !tooLong && !attachment && !busy;

  async function save() {
    if (!canSave) return;
    Keyboard.dismiss();
    working('save');
    report('');
    try {
      if (go) {
        await request(session, '/spaces/' + space.id + '/capture', {
          requestId, title: title.trim(), markdown,
        });
        submitted();
        report('Saved to Library.');
        return;
      }
      const id = await enqueue(session, space.id, title.trim(), markdown);
      submitted();
      report('Saved on this device. Syncing…');
      try {
        const job = await syncDraft(session, space.id, id);
        if (job?.blocked) report(draftStatus(job) + ' Open Connect to review.', true);
        else report(job ? 'Saved on this device. Check sync in Connect.' : 'Saved to Library.');
      } catch {
        report('Saved on this device. Check sync in Connect.', true);
      }
    } catch {
      report(go ? 'Save unconfirmed. Retry without changing the text to avoid duplicates.'
        : 'Could not save on this device. Copy your note before signing in again.', true);
    } finally {
      working(null);
    }
  }

  return <SafeAreaView style={s.screen} edges={['top', 'left', 'right']}>
    <View style={[s.column, { paddingTop: 16 }]}>
      <Header title="Create" workspace={space.name}>
        {Platform.OS === 'ios' && typing && space.role !== 'viewer' &&
          <IconButton label="Hide keyboard" name="keyboard.chevron.compact.down" onPress={Keyboard.dismiss} />}
        {space.role !== 'viewer' && <Action label={busy === 'save' ? 'Saving…' : 'Save page'}
          primary onPress={save} disabled={!canSave} />}
      </Header>
    </View>
    <WritingScroll ref={scroll}
      contentContainerStyle={[s.column, { paddingBottom: 64, gap: 12 }]}>
      {space.role === 'viewer' ? <Notice>Editor access required.</Notice> : <>
        {failedShare && <>
          <Notice error>Couldn’t add the shared file. Dismissing it keeps the original.</Notice>
          <Wrap>
            <TextAction label="Try again" disabled={!!busy} onPress={() => setFailedShare(undefined)} />
            <TextAction label="Dismiss share" disabled={!!busy} onPress={() => {
              discardIncoming(failedShare);
              setFailedShare(undefined);
            }} />
          </Wrap>
        </>}
        {receiving ? <Notice busy>Opening file…</Notice> : !!message && <Notice error={message.error} busy={!!busy}
          icon={message.text === 'Saved to Library.' ? 'checkmark.circle' : undefined}>{message.text}</Notice>}
        {storageError ? <Notice error>Could not keep this draft on your device. Copy your text before leaving.</Notice>
          : restored.has(space.id) && !message && <Notice>Draft restored on this device.</Notice>}
        {session.origin === demoOrigin
          ? <Notice>Demo pages disappear when you leave the demo or reload SET.</Notice>
          : <Notice icon="person.2">Members of {space.name} can see saved pages and uploaded files.</Notice>}
        {!busy && !title && !body && !attachment && !files.length && <PrivateNotes create />}
        {/* Native tabs can restore an old input value after a share. A new
            delivery starts fresh fields backed by the current draft. */}
        <View key={shareSequence} style={[s.field, { paddingVertical: 0 }]}>
          <TextInput multiline {...fieldName('Title', title)} {...focus} placeholderTextColor={s.note.color}
            value={title} editable={!busy} returnKeyType="next" submitBehavior="submit"
            onSubmitEditing={() => content.current?.focus()}
            style={[s.title, { fontSize: 23, paddingVertical: 14, paddingHorizontal: 0, marginTop: 0 }]}
            onChangeText={value => { update({ title: value.replace(/[\r\n]+/g, ' ') }); report(''); }} />
          <View style={{ height: 1, backgroundColor: s.row.borderColor }} />
          <TextInput ref={content} multiline {...fieldName('Page content', body)} {...focus}
            placeholderTextColor={s.note.color} style={[s.body, { minHeight: 178, textAlignVertical: 'top',
              paddingVertical: 14, paddingHorizontal: 0 }]}
            value={body} editable={!busy} onChangeText={value => { update({ body: value }); report(''); }} />
        </View>
        {tooLong && <Notice error>Use up to 300 characters for the title and 120,000 for the note.</Notice>}
        {files.map(file => <View key={file.id} style={s.bar}>
          <Icon name="paperclip" color={s.note.color} />
          <Text style={[s.caption, { flex: 1 }]}>{file.name}</Text>
          <IconButton label={'Remove link to ' + file.name} name="xmark" disabled={!!busy} onPress={() => {
            update({ files: files.filter(f => f.id !== file.id) });
            report('Link removed. The file remains in the workspace.');
          }} />
        </View>)}
        {attachment ? <View style={{ gap: 10 }}>
          <Text style={s.subject}>{attachment.name}</Text>
          {attachment.missing ? <Notice error>The temporary copy is gone. Choose the file again or remove it.</Notice>
            : <Text style={s.note}>Uploading shares this file with the workspace immediately. Save the page separately.</Text>}
          <Wrap>
            <Action label={attachment.missing ? 'Choose file' : busy === 'upload' ? 'Uploading…' : 'Upload file'} primary
              disabled={!!busy} icon="paperclip" onPress={attachment.missing ? pick : upload} />
            <TextAction label="Remove file" disabled={!!busy} onPress={() => {
              update({ attachment: undefined });
              removeAttachment(attachment);
              report('');
            }} />
          </Wrap>
        </View> : <View style={[s.bar, { flexWrap: 'wrap', columnGap: 24 }]}>
          {session.origin !== demoOrigin &&
            <TextAction label="Choose file" icon="paperclip" disabled={!!busy} onPress={pick} />}
          {notes.has(space.id) && <TextAction label="Discard draft" disabled={!!busy} danger onPress={() =>
            confirmAction('Discard draft?', files.length ? 'Uploaded files will stay in this workspace.'
              : 'This removes the unsaved note from your device.', 'Discard', () => {
                Keyboard.dismiss();
                update(blank);
                report('');
              }, true)} />}
        </View>}
      </>}
    </WritingScroll>
  </SafeAreaView>;
}

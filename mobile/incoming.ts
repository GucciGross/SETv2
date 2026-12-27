import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { ComposerDraft } from './session';

type Attachment = NonNullable<ComposerDraft['attachment']>;
const inboxName = /^set-inbox-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const outboxName = /^set-outbox-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

// Derive the path from the current app container. iOS can move it on update.
export function stagedFile(requestId: string) {
  const name = 'set-inbox-' + requestId;
  if (!inboxName.test(name)) throw Error('Invalid attachment');
  return new File(Paths.cache, name);
}

export function removeAttachment(file?: Attachment) {
  if (!file) return;
  try { stagedFile(file.requestId).delete(); } catch { /* Cache already evicted. */ }
}

export async function stagePickedFile(file: { uri: string; name: string; mimeType?: string }) {
  const requestId = randomUUID();
  const source = new File(file.uri);
  const target = stagedFile(requestId);
  // Only move the private copy requested from DocumentPicker. Never move
  // an original document supplied by the user or a file provider.
  if (source.uri.startsWith(Paths.cache.uri.replace(/\/?$/, '/') + 'DocumentPicker/')) {
    await source.move(target);
  } else {
    await source.copy(target);
  }
  return { name: file.name, type: file.mimeType || 'application/octet-stream', requestId };
}

export function recoverAttachments(notes: Map<string, ComposerDraft>) {
  const pending = new Set<string>();
  for (const { attachment } of notes.values()) {
    if (!attachment) continue;
    const file = stagedFile(attachment.requestId);
    pending.add(file.name);
    attachment.missing = !file.exists;
  }
  // Interrupted copies and completed system sheets can leave temporary
  // files behind. Limit cleanup to SET's own private UUID names.
  let entries: (Directory | File)[];
  try { entries = Paths.cache.list(); } catch { return; }
  for (const entry of entries) {
    if ((entry instanceof File && inboxName.test(entry.name) && !pending.has(entry.name)) ||
        (entry instanceof Directory && outboxName.test(entry.name))) {
      try { entry.delete(); } catch { /* The OS can also purge the cache. */ }
    }
  }
}

export function hasIncoming(expected?: Sharing.SharePayload) {
  try {
    const [item] = Sharing.getSharedPayloads();
    return !!item && (!expected || (item.shareType === expected.shareType && item.value === expected.value));
  } catch {
    // Builds without the share extension cannot read its app group.
    return false;
  }
}

export function discardIncoming(expected?: Sharing.SharePayload) {
  if (!hasIncoming(expected)) return false;
  Sharing.clearSharedPayloads();
  return true;
}

export function endSharing(notes: Map<string, ComposerDraft>) {
  for (const note of notes.values()) removeAttachment(note.attachment);
  notes.clear();
  discardIncoming();
}

// The extension clears its entire cache with every consumed share. Keep the
// pending file independently so another share cannot break an upload or retry.
export async function takeSharedFile(item: Sharing.SharePayload, active: () => boolean) {
  const [file] = await Sharing.getResolvedSharedPayloadsAsync();
  const current = () => active() && hasIncoming(item);
  if (!current()) return;
  const uri = file?.contentUri?.replace(/^file:\/(?!\/)/, 'file:///');
  if (file?.value !== item.value || !uri?.startsWith('file:///')) throw Error('Missing shared file');
  const requestId = randomUUID();
  const copy = stagedFile(requestId);
  const attachment: Attachment = {
    name: file.originalName || decodeURIComponent(uri.split('/').pop() || 'Shared file'),
    type: file.contentMimeType || item.mimeType || 'application/octet-stream',
    requestId,
  };
  let kept = false;
  try {
    await new File(uri).copy(copy);
    if (!current()) return;
    Sharing.clearSharedPayloads();
    kept = true;
    return attachment;
  } finally {
    if (!kept) removeAttachment(attachment);
  }
}

import { randomUUID } from 'expo-crypto';
import { fetch } from 'expo/fetch';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { fileMark } from './reading';
import type { Session } from './session';

export function canShareFiles(s: Session) {
  return !s.connection && !!s.token && s.origin.startsWith('https://');
}

// Treat both the page's link label and the response filename as untrusted.
function attachmentName(disposition: string | null) {
  const encoded = disposition?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (!encoded) return;
  const name = decodeURIComponent(encoded);
  if (!name.trim() || name === '.' || name === '..' || /[\/\\\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name)) return;
  return name;
}

export async function shareAttachment(s: Session, space: string, href: string, signal: AbortSignal) {
  if (!canShareFiles(s) || !fileMark({ type: 'link', attrs: { href } })) return 'Open the page on the web to get this file.';
  const response = await fetch(s.origin + href + '?spaceId=' + encodeURIComponent(space), {
    signal, credentials: 'omit', redirect: 'error', headers: { Authorization: 'Bearer ' + s.token },
  });
  if ([401, 403, 404].includes(response.status)) return 'File unavailable. Check your access to this workspace.';
  if (!response.ok || !response.body) throw Error('File unavailable');
  const name = attachmentName(response.headers.get('Content-Disposition'));
  if (!name || response.headers.get('X-SET-File-Space') !== space) {
    await response.body.cancel();
    return 'Open the page on the web to get this file.';
  }
  const folder = new Directory(Paths.cache, 'set-outbox-' + randomUUID());
  folder.create();
  try {
    const file = new File(folder, name);
    file.create();
    await response.body.pipeTo(file.writableStream(), { signal });
    if (!signal.aborted) await Sharing.shareAsync(file.uri, { dialogTitle: name });
  } finally {
    try { folder.delete(); } catch { /* The OS can evict temporary copies. */ }
  }
}

import { getToken } from './api';
import { createGoogleFile, readGoogleFile } from './googleFiles';
import { createCalendarEvent, createGmailDraft, listGoogleItems as list, readGoogleItem, type GooglePersonalKind } from './googlePersonal';

export type GoogleConfig = { clientId: string; apiKey: string; appId: string };
type Source = { id: string; title: string; text: string; warnings: string[] };
const driveFile = 'https://www.googleapis.com/auth/drive.file';
const docType = 'application/vnd.google-apps.document';
type DriveKind = 'docs' | 'sheet' | 'slides';
export type GoogleDestination = DriveKind | GooglePersonalKind;
const types = {
  docs: { view: 'DOCUMENTS', mime: docType, label: 'Google Docs' },
  sheet: { view: 'SPREADSHEETS', mime: 'application/vnd.google-apps.spreadsheet', label: 'Google Sheets' },
  slides: { view: 'PRESENTATIONS', mime: 'application/vnd.google-apps.presentation', label: 'Google Slides' },
} as const;
function permissionFor(kind: GoogleDestination, write: boolean) {
  const auth = 'https://www.googleapis.com/auth/';
  if (kind === 'gmail') return auth + (write ? 'gmail.compose' : 'gmail.readonly');
  if (kind === 'calendar') return auth + (write ? 'calendar.events.owned' : 'calendar.events.owned.readonly');
  return driveFile;
}
const withoutSuggestions = 'PREVIEW_WITHOUT_SUGGESTIONS';
const validId = (id: unknown): id is string => typeof id === 'string' && /^[\w-]{1,256}$/.test(id);

// Only the GIS token client and the Picker component are loaded, on a Google
// action. No Drive discovery, refresh token, background sync or browser storage.
interface Identity {
  initTokenClient(options: {
    client_id: string; scope: string; include_granted_scopes: false; prompt: 'select_account';
    callback: (response: { access_token?: string; expires_in?: number; scope?: string; error?: string }) => void;
    error_callback: (error: { type: string }) => void;
  }): { requestAccessToken(): void };
  revoke(token: string, done: (result: { successful: boolean }) => void): void;
}
type Selection = { action: string; docs?: { id: string; mimeType?: string }[] };
interface Builder {
  addView(id: string): this;
  setSelectableMimeTypes(mime: string): this;
  setMaxItems(max: number): this;
  enableFeature(feature: string): this;
  setDeveloperKey(key: string): this;
  setAppId(id: string): this;
  setOrigin(origin: string): this;
  setOAuthToken(token: string): this;
  setCallback(callback: (result: Selection) => void): this;
  build(): { setVisible(visible: boolean): void; dispose(): void };
}
interface Picker {
  PickerBuilder: new () => Builder;
  ViewId: { DOCUMENTS: string; PRESENTATIONS: string; SPREADSHEETS: string };
  Feature: { MULTISELECT_ENABLED: string };
  Action: { CANCEL: string; PICKED: string; ERROR: string };
}
type Browser = Window & {
  google?: { accounts?: { oauth2: Identity }; picker?: Picker };
  gapi?: { load(name: string, options: { callback(): void; onerror(): void; timeout: number; ontimeout(): void }): void };
};
const browser = () => window as Browser;
const identity = () => browser().google?.accounts?.oauth2;
const unavailable = 'Google could not load. Check your connection or browser settings and try again.';
const reconnect = 'Google access expired or the SET session changed. Connect again.';

async function script(src: string) {
  const tag = document.createElement('script');
  tag.async = true;
  // Override SET's no-referrer only here. Send the authorized origin, never the page path.
  tag.referrerPolicy = 'strict-origin';
  tag.src = src;
  await new Promise<void>((resolve, reject) => {
    const fail = () => { clearTimeout(timer); tag.remove(); reject(new Error(unavailable)); };
    const timer = setTimeout(fail, 15_000);
    tag.onerror = fail;
    tag.onload = () => { clearTimeout(timer); resolve(); };
    document.head.append(tag);
  });
}

async function pickerLibrary() {
  if (!browser().google?.picker) {
    if (!browser().gapi) await script('https://apis.google.com/js/api.js');
    const gapi = browser().gapi;
    if (!gapi) throw new Error(unavailable);
    await new Promise<void>((resolve, reject) => {
      const fail = () => reject(new Error(unavailable));
      gapi.load('picker', { callback: resolve, onerror: fail, timeout: 15_000, ontimeout: fail });
    });
  }
  const picker = browser().google?.picker;
  if (!picker) throw new Error(unavailable);
  return picker;
}

// Retain only the current permission. Switching service or moving from
// reading mail/events to creating an item always opens the account chooser.
type Session = { permission: string; selected?: Set<string>; scope: string; login: string; clientId: string; token: string; until: number };
let current: Session | undefined;
let busy = false;

function active(session: Session) {
  return session === current && session.login === getToken() && Date.now() < session.until;
}

export function googleConnected(scope: string): boolean {
  return !!current && current.scope === scope && !!current.token && active(current);
}

export async function disconnectGoogle(scope: string): Promise<void> {
  if (!current || current.scope !== scope || current.login !== getToken()) return;
  const { token } = current;
  current = undefined;
  if (!token) return;
  const oauth = identity();
  const error = new Error('Disconnected in SET. Check your Google Account connections to confirm access was revoked.');
  if (!oauth) throw error;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(error), 15_000);
    oauth.revoke(token, result => {
      clearTimeout(timer);
      if (result?.successful) resolve();
      else reject(error);
    });
  });
}

async function authorize(config: GoogleConfig, scope: string, permission: string): Promise<Session> {
  const { protocol, hostname } = window.location;
  if (protocol !== 'https:' && !(protocol === 'http:' && /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(hostname))) {
    throw new Error('Google Workspace requires HTTPS or localhost.');
  }
  const login = getToken();
  if (!login || !scope) throw new Error(reconnect);
  if (current?.clientId === config.clientId && current.permission === permission && googleConnected(scope)) return current;
  const session = { permission, scope, login, clientId: config.clientId, token: '', until: 0 };
  current = session;
  if (!identity()) await script('https://accounts.google.com/gsi/client');
  const oauth = identity();
  if (!oauth) throw new Error(unavailable);
  if (current !== session || getToken() !== login) throw new Error(reconnect);
  const result = await new Promise<{ token: string; until: number }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Google sign-in timed out. Try again.')), 120_000);
    const client = oauth.initTokenClient({
      client_id: config.clientId, scope: permission, include_granted_scopes: false, prompt: 'select_account',
      callback: response => {
        clearTimeout(timer);
        const seconds = Number(response.expires_in);
        if (response.error || !response.access_token || !response.scope?.split(/\s+/).includes(permission) ||
            !Number.isFinite(seconds) || seconds <= 30) {
          reject(new Error('Google did not grant access for this action. Try again or check with your administrator.'));
          return;
        }
        resolve({ token: response.access_token, until: Date.now() + (Math.min(seconds, 3600) - 30) * 1000 });
      },
      error_callback: error => {
        clearTimeout(timer);
        reject(new Error(error.type === 'popup_failed_to_open'
          ? 'Allow Google sign-in pop-ups for this site, then try again.' : 'Google sign-in did not finish.'));
      },
    });
    client.requestAccessToken();
  });
  if (current !== session || getToken() !== login) throw new Error(reconnect);
  Object.assign(session, result);
  return session;
}

async function withGoogle<T>(config: GoogleConfig, scope: string, action: (session: Session) => Promise<T>, permission = driveFile) {
  if (busy) throw new Error('Finish the current Google action first.');
  busy = true;
  try {
    const session = await authorize(config, scope, permission);
    const result = await action(session);
    if (!active(session)) throw new Error(reconnect);
    return result;
  } finally { busy = false; }
}

export function connectGoogle(config: GoogleConfig, scope: string, kind: GoogleDestination = 'docs'): Promise<void> {
  return withGoogle(config, scope, async () => {}, permissionFor(kind, true));
}

async function choose(config: GoogleConfig, session: Session, limit: number, kind: DriveKind) {
  const type = types[kind];
  const picker = await pickerLibrary();
  if (!active(session)) throw new Error(reconnect);
  const builder = new picker.PickerBuilder()
    .setAppId(config.appId).setDeveloperKey(config.apiKey).setOAuthToken(session.token)
    .setOrigin(window.location.origin).addView(picker.ViewId[type.view])
    .setSelectableMimeTypes(type.mime).setMaxItems(limit);
  if (limit > 1) builder.enableFeature(picker.Feature.MULTISELECT_ENABLED);
  let dialog: ReturnType<Builder['build']> | undefined;
  const docs = await new Promise<NonNullable<Selection['docs']>>((resolve, reject) => {
    dialog = builder.setCallback(result => {
      if (result.action === picker.Action.CANCEL) resolve([]);
      if (result.action === picker.Action.ERROR) reject(new Error('Google Picker could not open these files.'));
      if (result.action === picker.Action.PICKED) resolve(result.docs ?? []);
    }).build();
    dialog.setVisible(true);
  }).finally(() => dialog?.dispose());
  if (docs.length > limit) throw new Error(`Choose up to ${limit} ${type.label}.`);
  if (docs.some(doc => !validId(doc.id) || (doc.mimeType && doc.mimeType !== type.mime))) {
    throw new Error('Choose ' + type.label + ' only.');
  }
  return [...new Set(docs.map(doc => doc.id))];
}

type Block = {
  paragraph?: { elements?: { textRun?: { content?: string } }[] };
  table?: { tableRows?: { tableCells?: { content: Block[] }[] }[] };
  tableOfContents?: { content: Block[] };
  sectionBreak?: unknown;
};
type Tab = { title?: string; documentTab?: { body?: { content: Block[] } }; childTabs?: Tab[] };
type Doc = { documentId: string; title: string; tabs?: Tab[]; suggestionsViewMode?: string };
type Metadata = { id: string; mimeType: string; capabilities?: { canDownload?: boolean; canCopy?: boolean } };

function extract(doc: Doc): Source {
  const warnings = new Set(['Only body text is imported. Formatting, images, comments, pending suggestions, headers, footers and footnotes are excluded.']);
  const blocks = (content: Block[]): string => content.map(block => {
    if (block.paragraph) return (block.paragraph.elements ?? []).map(part => {
      if (typeof part.textRun?.content === 'string') return part.textRun.content;
      warnings.add('Some embedded elements have no plain text. Check the original for missing details.');
      return ' ';
    }).join('').replace(/\n$/, '');
    if (block.table) {
      warnings.add('Table cells are separated with |. Check the row and column order.');
      return (block.table.tableRows ?? []).map(row => (row.tableCells ?? [])
        .map(cell => blocks(cell.content).trim()).join(' | ')).join('\n');
    }
    if (block.tableOfContents) return blocks(block.tableOfContents.content);
    if (!block.sectionBreak) warnings.add('Some content could not be converted to text.');
    return '';
  }).join('\n');
  const parts: string[] = [];
  const multiple = (doc.tabs?.length ?? 0) > 1 || !!doc.tabs?.[0].childTabs?.length;
  function visit(tab: Tab) {
    const content = tab.documentTab?.body?.content;
    if (!content) throw new Error('Google did not return every tab. Try again or choose a different document.');
    const body = blocks(content).trim();
    if (body) parts.push(multiple && tab.title ? tab.title + '\n' + body : body);
    else warnings.add('A tab with no readable text was skipped.');
    tab.childTabs?.forEach(visit);
  }
  doc.tabs?.forEach(visit);
  const text = parts.join('\n\n');
  if (!text) throw new Error('A selected Google Doc has no readable text. Choose another document.');
  const title = doc.title.slice(0, 160).replace(/[\uD800-\uDBFF]$/, '') || 'Untitled document';
  if (doc.title.length > 160) warnings.add('The source title was shortened to 160 characters.');
  return { id: doc.documentId, title, text, warnings: [...warnings] };
}

class GoogleDenied extends Error {}

// Isolate Google calls from SET credentials, redirects and provider error details.
async function request<T>(session: Session, url: string, upload?: object): Promise<T> {
  if (!active(session)) throw new Error(reconnect);
  const endpoint = new URL(url);
  const origin = endpoint.origin;
  const allowed = session.permission === driveFile
    ? ['https://docs.googleapis.com', 'https://sheets.googleapis.com', 'https://slides.googleapis.com'].includes(origin) ||
      (origin === 'https://www.googleapis.com' && /^\/(upload\/)?drive\/v3\/files\b/.test(endpoint.pathname))
    : session.permission.includes('/gmail.')
      ? origin === 'https://gmail.googleapis.com' && endpoint.pathname.startsWith('/gmail/v1/users/me/')
      : origin === 'https://www.googleapis.com' && endpoint.pathname.startsWith('/calendar/v3/calendars/primary/events');
  if (!allowed) throw new GoogleDenied('Invalid Google destination.');
  const json = upload && !(upload instanceof Blob);
  const response = await fetch(url, {
    method: upload ? 'POST' : 'GET', body: upload instanceof Blob ? upload : JSON.stringify(upload),
    headers: { Authorization: 'Bearer ' + session.token, ...json && { 'Content-Type': 'application/json' } },
    cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null);
  if (response?.status === 401) {
    if (current === session) current = undefined;
    throw new GoogleDenied(reconnect);
  }
  if (response?.status === 400 || response?.status === 403 || response?.status === 404) {
    throw new GoogleDenied(upload ? 'Google denied the export. Check access and storage.' :
      'Check the selected item, range, account and Google permissions.');
  }
  if (!response?.ok) throw new Error('Google did not respond. Try again.');
  const data = await response.json().catch(() => null);
  if (!data) throw new Error('Google returned an incomplete response.');
  if (!active(session)) throw new Error(reconnect);
  return data as T;
}

export async function pickGoogleDocs(config: GoogleConfig, scope: string, limit: number): Promise<Source[]> {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Remove a source before adding a Google Doc.');
  return withGoogle(config, scope, async session => {
    const ids = await choose(config, session, limit, 'docs');
    const result: Source[] = [];
    let total = 0;
    for (const id of ids) {
      const file = await request<Metadata>(session,
        `https://www.googleapis.com/drive/v3/files/${id}?supportsAllDrives=true&fields=id,mimeType,capabilities(canDownload,canCopy)`);
      if (file.id !== id || file.mimeType !== docType) throw new Error('Choose Google Docs only.');
      if (file.capabilities?.canDownload !== true || file.capabilities.canCopy !== true) {
        throw new Error('A selected Google Doc does not allow downloads or copying. Choose another document.');
      }
      const doc = await request<Doc>(session,
        `https://docs.googleapis.com/v1/documents/${id}?includeTabsContent=true&suggestionsViewMode=${withoutSuggestions}`);
      if (doc.documentId !== id || (doc.suggestionsViewMode && doc.suggestionsViewMode !== withoutSuggestions)) {
        throw new Error('Google could not provide the selected document without suggestions.');
      }
      const source = extract(doc);
      total += source.text.length;
      if (total > 60_000) throw new Error('Choose fewer or shorter Google Docs. The combined source limit is 60,000 characters.');
      result.push(source);
    }
    return result;
  });
}

function requester(session: Session) {
  return <T>(url: string, body?: object) => request<T>(session, url, body);
}

async function readAll(ids: string[], load: (id: string) => Promise<Source>) {
  const result: Source[] = [];
  let total = 0;
  for (const id of ids) {
    const source = await load(id);
    total += source.text.length;
    if (total > 60_000) throw new Error('Choose fewer items. The combined source limit is 60,000 characters.');
    result.push(source);
  }
  return result;
}

export async function pickGoogleFiles(config: GoogleConfig, scope: string, limit: number, kind: 'sheet' | 'slides', range?: string) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 12) throw new Error('Select up to 12 sources.');
  return withGoogle(config, scope, async session => {
    const ids = await choose(config, session, limit, kind);
    return readAll(ids, id => readGoogleFile(requester(session), kind, id, range));
  });
}

export function listGoogleItems(config: GoogleConfig, scope: string, kind: GooglePersonalKind, query: string) {
  return withGoogle(config, scope, async session => {
    session.selected = undefined;
    const items = await list(requester(session), kind, query);
    session.selected = new Set(items.map(item => item.id));
    return items;
  }, permissionFor(kind, false));
}

export async function readGoogleItems(config: GoogleConfig, scope: string, kind: GooglePersonalKind, ids: string[]) {
  const permission = permissionFor(kind, false);
  // Never reopen a stale selection with a different account.
  if (!googleConnected(scope) || current?.clientId !== config.clientId || current.permission !== permission ||
      !ids.length || ids.length > 10 || new Set(ids).size !== ids.length || !ids.every(id => current?.selected?.has(id))) {
    throw new Error('Load the list again and select items from this account.');
  }
  return withGoogle(config, scope, session => readAll(ids, id => readGoogleItem(requester(session), kind, id)), permission);
}

// No automatic retries for ambiguous creation. Keep only a digest in this tab.
const uncertain = new Set<string>();
type EventTimes = { startISO: string; endISO: string };
export async function exportGoogleCopy(config: GoogleConfig, scope: string, kind: GoogleDestination,
  title: string, text: string, times?: EventTimes): Promise<{ url: string }> {
  if (!title.trim() || !text.trim()) throw new Error('Add a title and text before exporting.');
  if (kind === 'calendar' && !times) throw new Error('Choose the event start and end.');
  return withGoogle(config, scope, async session => {
    const content = JSON.stringify([scope, kind, title, text, times?.startISO, times?.endISO]);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content));
    const fingerprint = new Uint8Array(digest).join('-');
    const product = kind === 'gmail' ? 'Gmail drafts' : kind === 'calendar' ? 'Calendar' : 'Google Drive';
    if (uncertain.has(fingerprint) && !window.confirm('Have you checked ' + product + ' and want to create another copy?')) {
      throw new Error('Export canceled. Check ' + product + ' for the previous copy.');
    }
    let attempted = false;
    const post = <T>(url: string, body?: object) => {
      attempted = true;
      return request<T>(session, url, body);
    };
    if (!active(session)) throw new Error(reconnect);
    try {
      const result = kind === 'gmail' ? await createGmailDraft(post, title, text)
        : kind === 'calendar' ? await createCalendarEvent(post, title, text, times!.startISO, times!.endISO)
        : kind === 'docs' ? await uploadDoc(title, text, post)
        : await createGoogleFile(post, kind, title, text);
      uncertain.delete(fingerprint);
      return result;
    } catch (error) {
      if (!attempted || error instanceof GoogleDenied) throw error;
      uncertain.add(fingerprint);
      throw new Error('Export could not be confirmed. Check ' + product + ' before trying again.' +
        (kind === 'slides' ? ' A separate empty presentation may exist.' : ''));
    }
  }, permissionFor(kind, true));
}

export function createGoogleDoc(config: GoogleConfig, scope: string, title: string, text: string) {
  return exportGoogleCopy(config, scope, 'docs', title, text);
}

async function uploadDoc(title: string, text: string, post: ReturnType<typeof requester>) {
  const boundary = 'set-' + crypto.randomUUID();
  const metadata = JSON.stringify({ name: title.trim(), mimeType: docType });
  const parts = [
    '--' + boundary, 'Content-Type: application/json; charset=UTF-8', '', metadata,
    '--' + boundary, 'Content-Type: text/plain; charset=UTF-8', '', text, '--' + boundary + '--', '',
  ];
  const upload = new Blob([parts.join('\r\n')], { type: 'multipart/related; boundary=' + boundary });
  const result = await post<{ id: string }>('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', upload);
  if (!validId(result.id)) throw new Error('Google did not return a document ID.');
  return { url: 'https://docs.google.com/document/d/' + result.id + '/edit' };
}

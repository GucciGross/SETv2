import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const config = { clientId: 'demo.apps.googleusercontent.com', apiKey: 'browser-fixture', appId: '1234' };
const scope = 'editor:workspace';
const driveFile = 'https://www.googleapis.com/auth/drive.file';
const mimeType = 'application/vnd.google-apps.document';
const selected = { id: 'doc_1', mimeType };
const capabilities = { canCopy: true, canDownload: true };
const metadata = { ...selected, capabilities };
const paragraph = (text: string) => ({ paragraph: { elements: [{ textRun: { content: text + '\n' } }] } });
const tab = (title: string, ...content: unknown[]) => ({ title, documentTab: { body: { content } } });
const doc = { documentId: selected.id, title: 'Handover', tabs: [tab('Main', paragraph('Return the cart.'))] };
const google = () => import('./googleWorkspace');

beforeEach(() => { vi.resetModules(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

function browser() {
  const grant = { scope: driveFile, access_token: 'access-fixture', expires_in: 3600 };
  const selection = { action: 'picked', docs: [selected] };
  const load = vi.fn();
  const dispose = vi.fn();
  const picker = {
    setAppId: vi.fn().mockReturnThis(), setDeveloperKey: vi.fn().mockReturnThis(),
    setOAuthToken: vi.fn().mockReturnThis(), setOrigin: vi.fn().mockReturnThis(),
    addView: vi.fn().mockReturnThis(), setSelectableMimeTypes: vi.fn().mockReturnThis(),
    setMaxItems: vi.fn().mockReturnThis(), enableFeature: vi.fn().mockReturnThis(),
    setCallback(callback: (event: typeof selection) => void) {
      return { build: () => ({ setVisible: () => callback(selection), dispose }) };
    },
  };
  const initTokenClient = vi.fn((options: { callback: (value: typeof grant) => void }) => ({
    requestAccessToken: () => options.callback(grant),
  }));
  const revoke = vi.fn((_token: string, done: (result: { successful: boolean }) => void) => done({ successful: true }));
  const sdk = {
    accounts: { oauth2: { initTokenClient, revoke } },
    picker: {
      PickerBuilder: class { constructor() { return picker; } },
      Action: { PICKED: 'picked', CANCEL: 'cancel', ERROR: 'error' },
      Feature: { MULTISELECT_ENABLED: 'multiple' },
      ViewId: { DOCUMENTS: 'documents', SPREADSHEETS: 'spreadsheets', PRESENTATIONS: 'presentations' },
    },
  };
  const set = { location: new URL('https://set.example/'), google: {} as Partial<typeof sdk>,
    gapi: { load(name: string, options: { callback(): void }) {
      load(name); set.google.picker = sdk.picker; options.callback();
    } }, confirm: vi.fn(() => false) };
  const append = vi.fn((tag: HTMLScriptElement) => {
    set.google.accounts = sdk.accounts;
    tag.onload?.(new Event('load'));
  });
  const store = { getItem: vi.fn(() => 'set-login-fixture'), setItem: vi.fn() };
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('localStorage', store);
  vi.stubGlobal('sessionStorage', store);
  vi.stubGlobal('window', set);
  vi.stubGlobal('document', { createElement: () => ({}), head: { append } });
  return { set, fetch, picker, selection, grant, initTokenClient, revoke, append, store, dispose, load };
}

it('loads only after opt-in, requests per-file access, and clears the local session even if revocation fails', async () => {
  const b = browser();
  const api = await google();
  expect(api.googleConnected(scope)).toBe(false);
  expect(b.append).not.toHaveBeenCalled();
  b.set.location = new URL('http://192.168.0.1:8080');
  await expect(api.connectGoogle(config, scope)).rejects.toThrow('HTTPS');
  expect(b.append).not.toHaveBeenCalled();
  b.set.location = new URL('http://localhost:8080');
  await api.connectGoogle(config, scope);
  expect(b.append).toHaveBeenCalledWith(expect.objectContaining({
    src: 'https://accounts.google.com/gsi/client', referrerPolicy: 'strict-origin',
  }));
  expect(b.initTokenClient).toHaveBeenCalledWith(expect.objectContaining({
    client_id: config.clientId, scope: driveFile, include_granted_scopes: false,
  }));
  expect(api.googleConnected(scope)).toBe(true);
  expect(api.googleConnected('other:workspace')).toBe(false);
  await api.disconnectGoogle('other:workspace');
  expect(b.revoke).not.toHaveBeenCalled();
  b.revoke.mockImplementationOnce((_token, done) => done({ successful: false }));
  await expect(api.disconnectGoogle(scope)).rejects.toThrow('Google Account');
  expect(b.revoke).toHaveBeenCalledWith(b.grant.access_token, expect.any(Function));
  expect(api.googleConnected(scope)).toBe(false);
  expect(b.store.setItem).not.toHaveBeenCalled();
  expect(b.fetch).not.toHaveBeenCalled();
});

it('requires new consent after a SET login or workspace change and never silently refreshes an expired token', async () => {
  vi.useFakeTimers();
  const b = browser();
  const api = await google();
  await api.connectGoogle(config, scope);
  await api.connectGoogle(config, scope);
  expect(b.initTokenClient).toHaveBeenCalledTimes(1);
  b.store.getItem.mockReturnValue('new-session');
  expect(api.googleConnected(scope)).toBe(false);
  await api.connectGoogle(config, scope);
  await api.connectGoogle(config, 'editor:another');
  expect(b.initTokenClient).toHaveBeenCalledTimes(3);
  vi.advanceTimersByTime(3600_000);
  expect(api.googleConnected('editor:another')).toBe(false);
  expect(b.initTokenClient).toHaveBeenCalledTimes(3);
  b.grant.scope = 'profile';
  await expect(api.pickGoogleDocs(config, scope, 2)).rejects.toThrow('grant access');
  expect(b.fetch).not.toHaveBeenCalled();
});

it('reads only selected files in order, traversing subtabs and tables and excluding pending suggestions', async () => {
  const b = browser();
  const { pickGoogleDocs } = await google();
  b.selection.docs.push({ ...selected, id: 'doc_2' });
  const table = { table: { tableRows: [{ tableCells: [
    { content: [paragraph('Friday')] }, { content: [paragraph('Blue drawer')] },
  ] }] } };
  b.fetch.mockResolvedValueOnce(Response.json(metadata)).mockResolvedValueOnce(Response.json({
    ...doc, tabs: [
      { ...tab('Returns', paragraph('Scan each book.')), childTabs: [tab('Rules', table)] },
      tab('Closing', paragraph('Log returns.'), { paragraph: { elements: [{ inlineObjectElement: {} }] } }),
    ],
  })).mockResolvedValueOnce(Response.json({ ...metadata, id: 'doc_2' }))
    .mockResolvedValueOnce(Response.json({ ...doc, documentId: 'doc_2' }));
  const result = await pickGoogleDocs(config, scope, 2);
  expect(b.picker.setMaxItems).toHaveBeenCalledWith(2);
  expect(b.picker.enableFeature).toHaveBeenCalledWith('multiple');
  expect(b.picker.setSelectableMimeTypes).toHaveBeenCalledWith(mimeType);
  expect(b.picker.setAppId).toHaveBeenCalledWith(config.appId);
  expect(b.picker.setDeveloperKey).toHaveBeenCalledWith(config.apiKey);
  expect(b.dispose).toHaveBeenCalledOnce();
  expect(result.map(d => d.id)).toEqual(['doc_1', 'doc_2']);
  expect(result[0].text).toBe('Returns\nScan each book.\n\nRules\nFriday | Blue drawer\n\nClosing\nLog returns.');
  expect(result[0].warnings.join(' ')).toMatch(/suggestions.*Table.*embedded/);
  expect(result[1].text).toBe('Return the cart.');
  const calls = b.fetch.mock.calls;
  expect(calls).toHaveLength(4);
  for (const [url, init] of calls) {
    expect(init).toMatchObject({ method: 'GET', headers: { Authorization: 'Bearer access-fixture' },
      credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error' });
    expect(url).not.toContain('access-fixture');
    if (url.includes('docs.googleapis.com')) {
      const params = new URL(url).searchParams;
      expect(params.get('includeTabsContent')).toBe('true');
      expect(params.get('suggestionsViewMode')).toBe('PREVIEW_WITHOUT_SUGGESTIONS');
    } else expect(url).toContain('capabilities(canDownload,canCopy)');
  }
  expect(b.store.setItem).not.toHaveBeenCalled();
});

it('handles cancellation and rejects excessive, unsafe and non-Docs selections before reading any file', async () => {
  const b = browser();
  const { pickGoogleDocs } = await google();
  b.selection.action = 'cancel';
  expect(await pickGoogleDocs(config, scope, 1)).toEqual([]);
  b.selection.action = 'picked';
  b.selection.docs = [selected, selected];
  await expect(pickGoogleDocs(config, scope, 1)).rejects.toThrow('Choose up to 1');
  for (const patch of [{ id: '../other' }, { mimeType: 'text/plain' }]) {
    b.selection.docs = [{ ...selected, ...patch }];
    await expect(pickGoogleDocs(config, scope, 1)).rejects.toThrow('Google Docs only');
  }
  expect(b.fetch).not.toHaveBeenCalled();
});

it.each([{}, { canCopy: false, canDownload: true }, { canCopy: true, canDownload: false }])(
  'does not read restricted content when permissions are %o', async restricted => {
    const b = browser();
    const { pickGoogleDocs } = await google();
    b.fetch.mockResolvedValueOnce(Response.json({ ...metadata, capabilities: restricted }));
    await expect(pickGoogleDocs(config, scope, 1)).rejects.toThrow('downloads or copying');
    expect(b.fetch).toHaveBeenCalledOnce();
  });

it('rejects stale access between metadata and content requests', async () => {
  const b = browser();
  const { pickGoogleDocs } = await google();
  b.fetch.mockImplementationOnce(async () => {
    b.store.getItem.mockReturnValue('');
    return Response.json(metadata);
  });
  await expect(pickGoogleDocs(config, scope, 1)).rejects.toThrow('session changed');
  expect(b.fetch).toHaveBeenCalledOnce();
});

it('rejects a document with unreviewed suggestions or oversized content without truncation', async () => {
  const b = browser();
  const { pickGoogleDocs } = await google();
  for (const patch of [{ suggestionsViewMode: 'SUGGESTIONS_INLINE' }, { tabs: [tab('Too long', paragraph('x'.repeat(60_001)))] }]) {
    b.fetch.mockResolvedValueOnce(Response.json(metadata)).mockResolvedValueOnce(Response.json({ ...doc, ...patch }));
    await expect(pickGoogleDocs(config, scope, 1)).rejects.toThrow(/without suggestions|60,000/);
  }
});

it('creates one fresh Doc by converting a multipart plain-text upload, ignoring provider links', async () => {
  const b = browser();
  const { createGoogleDoc } = await google();
  b.fetch.mockResolvedValueOnce(Response.json({ id: 'fresh-doc', webViewLink: 'https://unexpected.example' }));
  const copy = await createGoogleDoc(config, scope, 'Library', 'Friday\nCafé');
  expect(copy.url).toBe('https://docs.google.com/document/d/fresh-doc/edit');
  expect(b.fetch).toHaveBeenCalledOnce();
  const [url, init] = b.fetch.mock.calls[0];
  expect(url).toBe('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id');
  expect(init.method).toBe('POST');
  const blob = init.body as Blob;
  expect(blob.type).toMatch(/^multipart\/related; boundary=/);
  const boundary = blob.type.split('boundary=')[1];
  const parts = (await blob.text()).split('--' + boundary);
  expect(parts).toHaveLength(4);
  expect(JSON.parse(parts[1].split('\r\n\r\n')[1])).toEqual({ name: 'Library', mimeType });
  expect(parts[2]).toBe('\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\nFriday\nCafé\r\n');
});

it('never replays a lost export automatically and requires explicit confirmation to repeat it', async () => {
  const b = browser();
  const { createGoogleDoc } = await google();
  const create = () => createGoogleDoc(config, scope, 'Library', 'Text');
  b.fetch.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(Response.json({ id: 'fresh' }));
  await expect(create()).rejects.toThrow('Check Google Drive');
  await expect(create()).rejects.toThrow('canceled');
  expect(b.fetch).toHaveBeenCalledOnce();
  b.set.confirm.mockReturnValue(true);
  expect((await create()).url).toContain('/fresh/');
  expect(b.fetch).toHaveBeenCalledTimes(2);
});

it('selects Sheets and Slides with the per-file permission and stops on a mismatched selection', async () => {
  const b = browser();
  const { pickGoogleFiles } = await google();
  await expect(pickGoogleFiles(config, scope, 1, 'sheet')).rejects.toThrow('Google Sheets only');
  expect(b.picker.addView).toHaveBeenCalledWith('spreadsheets');
  expect(b.picker.setSelectableMimeTypes).toHaveBeenCalledWith('application/vnd.google-apps.spreadsheet');
  await expect(pickGoogleFiles(config, scope, 1, 'slides')).rejects.toThrow('Google Slides only');
  expect(b.picker.addView).toHaveBeenCalledWith('presentations');
  expect(b.picker.setSelectableMimeTypes).toHaveBeenCalledWith('application/vnd.google-apps.presentation');
  expect(b.initTokenClient).toHaveBeenCalledTimes(1);
  expect(b.fetch).not.toHaveBeenCalled();
});

it('separates mail and calendar permissions, pins selections to the current account and requests write access separately', async () => {
  const b = browser();
  const api = await google();
  const auth = 'https://www.googleapis.com/auth/';
  const events = { items: [{ id: 'evt', summary: 'Handover', start: { date: '2026-10-09' } }] };
  b.grant.scope = auth + 'calendar.events.owned.readonly';
  b.fetch.mockResolvedValueOnce(Response.json(events));
  const rows = await api.listGoogleItems(config, scope, 'calendar', '');
  expect(rows[0].title).toBe('Handover');
  await expect(api.readGoogleItems(config, scope, 'calendar', ['other'])).rejects.toThrow('Load the list');
  expect(b.fetch).toHaveBeenCalledTimes(1);
  b.grant.scope = auth + 'gmail.readonly';
  b.fetch.mockResolvedValueOnce(Response.json({ messages: [] }));
  expect(await api.listGoogleItems(config, scope, 'gmail', 'Returns')).toEqual([]);
  await expect(api.readGoogleItems(config, scope, 'calendar', ['evt'])).rejects.toThrow('Load the list');
  expect(b.initTokenClient).toHaveBeenCalledTimes(2);
  await expect(api.connectGoogle(config, scope, 'gmail')).rejects.toThrow('grant access');
  b.grant.scope = auth + 'gmail.compose';
  await api.connectGoogle(config, scope, 'gmail');
  b.fetch.mockResolvedValueOnce(Response.json({ id: 'new_draft' }));
  await api.exportGoogleCopy(config, scope, 'gmail', 'New title', 'Return notes');
  expect(b.initTokenClient).toHaveBeenCalledTimes(4);
  expect(b.initTokenClient).toHaveBeenLastCalledWith(expect.objectContaining({
    scope: auth + 'gmail.compose', include_granted_scopes: false, prompt: 'select_account',
  }));
  expect(b.fetch.mock.calls[2][0]).toMatch(/^https:\/\/gmail\.googleapis\.com\/gmail\/v1\/users\/me\/drafts\?/);
  expect(b.fetch.mock.calls[2][1]).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/json' },
    credentials: 'omit', redirect: 'error' });
  expect(b.store.setItem).not.toHaveBeenCalled();
});

it('requires confirmation after an ambiguous Calendar write, with no silent retry or invitation', async () => {
  const b = browser();
  const api = await google();
  b.grant.scope = 'https://www.googleapis.com/auth/calendar.events.owned';
  const times = { startISO: '2027-04-10T14:00:00Z', endISO: '2027-04-10T15:00:00Z' };
  const create = () => api.exportGoogleCopy(config, scope, 'calendar', 'Workshop', 'Plan', times);
  b.fetch.mockRejectedValueOnce(new Error('offline'));
  await expect(create()).rejects.toThrow('Check Calendar');
  await expect(create()).rejects.toThrow('canceled');
  expect(b.fetch).toHaveBeenCalledOnce();
  expect(b.fetch.mock.calls[0][0]).toContain('sendUpdates=none');
  expect(JSON.parse(b.fetch.mock.calls[0][1].body as string)).not.toHaveProperty('attendees');
});

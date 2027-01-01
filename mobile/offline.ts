import { go } from './demo';
import * as SQLite from 'expo-sqlite';
import * as Crypto from 'expo-crypto';
import * as Secure from 'expo-secure-store';
import { request, type ComposerDraft, type Session, type Space } from './session';
import type { PrivateDraft } from './notes';

let opened: Promise<SQLite.SQLiteDatabase> | undefined;
async function init() {
  let key = await Secure.getItemAsync('set.offline.key');
  if (!key) {
    key = Array.from(await Crypto.getRandomBytesAsync(32), (n) => n.toString(16).padStart(2, '0')).join('');
    await Secure.setItemAsync('set.offline.key', key, {
      keychainAccessible: Secure.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  }
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error('Invalid offline key.');
  const db = await SQLite.openDatabaseAsync('set-v1.db');
  await db.execAsync(`PRAGMA key="x'${key}'";`);
  if (!(await db.getFirstAsync('PRAGMA cipher_version')))
    throw Error('Encrypted storage requires a development build.');
  await db.execAsync(
    'CREATE TABLE IF NOT EXISTS cache(account TEXT,path TEXT,value TEXT,stamp INTEGER,PRIMARY KEY(account,path)); CREATE TABLE IF NOT EXISTS pending(id TEXT PRIMARY KEY,account TEXT,space TEXT,title TEXT,markdown TEXT); CREATE TABLE IF NOT EXISTS edits(id TEXT PRIMARY KEY,account TEXT,space TEXT,page TEXT,title TEXT,markdown TEXT,revision TEXT,blocked INTEGER DEFAULT 0, UNIQUE(account,page));',
  );
  const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(pending)');
  if (!columns.some(c => c.name === 'blocked'))
    await db.execAsync('ALTER TABLE pending ADD COLUMN blocked INTEGER DEFAULT 0');
  // Only explicit saves enter pending/edits. Retire the corresponding local
  // text in the very same SQLite statement, including across a process exit.
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS writing(
      account TEXT, space TEXT, page TEXT, value TEXT, PRIMARY KEY(account,space,page)
    );
    CREATE TABLE IF NOT EXISTS private_writing(
      account TEXT, space TEXT, local_id TEXT, value TEXT, PRIMARY KEY(account,space,local_id)
    );
    CREATE TRIGGER IF NOT EXISTS submit_note AFTER INSERT ON pending BEGIN
      DELETE FROM writing WHERE account=NEW.account AND space=NEW.space AND page='';
    END;
    CREATE TRIGGER IF NOT EXISTS submit_edit AFTER INSERT ON edits BEGIN
      DELETE FROM writing WHERE account=NEW.account AND space=NEW.space AND page=NEW.page;
    END;
  `);
  return db;
}
const database = () => (opened ??= init());
const owner = (s: Session) => s.origin + '|' + s.userId;
const closed = new WeakSet<Session>();
const generation = new Map<string, number>();

export type LocalEdit = { text: string; base: EditBase };
export function emptyWriting() {
  return {
    notes: new Map<string, ComposerDraft>(),
    noteListeners: new Set<() => void>(),
    edits: new Map<string, LocalEdit>(),
    restored: new Set<string>(),
  };
}
export type Writing = ReturnType<typeof emptyWriting>;

export function setComposerDraft(writing: Writing, space: string, note?: ComposerDraft) {
  writing.restored.delete(space);
  if (note && (note.title || note.body || note.attachment || note.files.length)) writing.notes.set(space, note);
  else writing.notes.delete(space);
  for (const notify of writing.noteListeners) notify();
}

export async function restoreWriting(s: Session, spaces: Space[]) {
  const writing = emptyWriting();
  if (go || !s.userId || closed.has(s)) return writing;
  const db = await database();
  if (personalSession(s)) {
    const privateSpaces = await db.getAllAsync<{ space: string }>(
      'SELECT DISTINCT space FROM private_writing WHERE account=?', owner(s),
    );
    for (const row of privateSpaces) {
      if (!spaces.some(t => t.id === row.space && (t.role === 'editor' || t.role === 'owner')))
        await db.runAsync('DELETE FROM private_writing WHERE account=? AND space=?', owner(s), row.space);
    }
  }
  const rows = await db.getAllAsync<{ space: string; page: string; value: string }>(
    'SELECT space,page,value FROM writing WHERE account=?', owner(s),
  );
  for (const { space, page, value } of rows) {
    if (!spaces.some(t => t.id === space && (t.role === 'editor' || t.role === 'owner'))) {
      await db.runAsync('DELETE FROM writing WHERE account=? AND space=?', owner(s), space);
    } else if (page) {
      writing.edits.set(space + '/' + page, JSON.parse(value));
    } else {
      writing.notes.set(space, JSON.parse(value));
      writing.restored.add(space);
    }
  }
  return writing;
}

// Serialize snapshots with other keystrokes, Save and sign-out. Native async
// statements can otherwise finish in a different order than they were issued.
const writes = new WeakMap<Session, Promise<void>>();
export function rememberWriting(s: Session, space: string, page: string, value?: ComposerDraft | LocalEdit) {
  if (go || !s.userId || closed.has(s)) return Promise.resolve();
  return serialize(s, async () => {
    const db = await database();
    if (closed.has(s)) return;
    if (value) {
      await db.runAsync('INSERT OR REPLACE INTO writing VALUES(?,?,?,?)',
        owner(s), space, page, JSON.stringify(value));
    } else {
      await db.runAsync('DELETE FROM writing WHERE account=? AND space=? AND page=?', owner(s), space, page);
    }
  });
}

function serialize(s: Session, write: () => Promise<void>) {
  const previous = writes.get(s);
  const next = previous ? previous.then(write) : write();
  writes.set(s, next.catch(() => {}));
  return next;
}

// A paired device can be revoked while a read is still in flight.
export function sessionOpen(s: Session) {
  return !!s.userId && !closed.has(s);
}

// Separate storage also keeps downgrades safe. Older clients only upload
// pending and edits, both of which create or change shared workspace pages.
export function personalSession(s: Session) {
  return !go && sessionOpen(s) && !s.connection && s.origin.startsWith('https://');
}

export async function hasPrivateDrafts(s: Session) {
  if (!personalSession(s)) return false;
  await writes.get(s);
  return !!await (await database()).getFirstAsync(
    'SELECT 1 FROM private_writing WHERE account=? LIMIT 1', owner(s),
  );
}

// Prefer the in-memory shortcut when it still exists. Otherwise use the
// draft list's last-written order. Home never needs a private title or body.
export async function privateDraftSummary(s: Session, space: string, localId?: string) {
  if (!personalSession(s)) throw Error('Open a personal session.');
  await writes.get(s);
  const row = await (await database()).getFirstAsync<{ count: number; local_id: string }>(
    'SELECT count(*) OVER () AS count, local_id FROM private_writing WHERE account=? AND space=? ' +
    'ORDER BY (local_id=?) DESC, rowid DESC LIMIT 1', owner(s), space, localId ?? null,
  );
  if (!personalSession(s)) throw Error('Could not check drafts.');
  return { count: row?.count ?? 0, localId: row?.local_id };
}

// The list is also the recovery screen if an exact draft is unavailable.
// Apply the same identity checks on both paths.
function readPrivateDraft(s: Session, space: string, id: string, value: string) {
  const draft: PrivateDraft = JSON.parse(value);
  if (draft?.localId === id && draft.space === space && draft.user === s.userId && draft.origin === s.origin &&
      typeof draft.title === 'string' && typeof draft.markdown === 'string') return draft;
}

export async function privateDrafts(s: Session, space: string, limit = -1) {
  if (!personalSession(s)) throw Error('Open a personal session.');
  await writes.get(s);
  const rows = await (await database()).getAllAsync<{ local_id: string; value: string }>(
    'SELECT local_id,value FROM private_writing WHERE account=? AND space=? ORDER BY rowid DESC LIMIT ?', owner(s), space, limit,
  );
  if (!personalSession(s)) throw Error('Session closed.');
  return rows.map(row => readPrivateDraft(s, space, row.local_id, row.value)).filter(draft => draft !== undefined);
}

// Resume by local ID, including a locked save attempt. Don't load other
// drafts, reorder the list or fall back to a saved note with the same title.
export async function privateDraft(s: Session, space: Space, id: string) {
  const allowed = () => personalSession(s) && space.cloud?.active !== false &&
    (space.role === 'editor' || space.role === 'owner');
  if (!allowed()) return;
  await writes.get(s);
  const row = await (await database()).getFirstAsync<{ value: string }>(
    'SELECT value FROM private_writing WHERE account=? AND space=? AND local_id=?', owner(s), space.id, id,
  );
  if (!row || !allowed()) return;
  return readPrivateDraft(s, space.id, id, row.value);
}

export function keepPrivateDraft(s: Session, space: string, id: string, draft?: PrivateDraft) {
  return serialize(s, async () => {
    if (!personalSession(s)) throw Error('Open a personal session.');
    const db = await database();
    if (!personalSession(s)) throw Error('Session closed.');
    if (draft) {
      if (draft.localId !== id || draft.space !== space || draft.user !== s.userId || draft.origin !== s.origin)
        throw Error('This draft belongs to a different session.');
      await db.runAsync('INSERT OR REPLACE INTO private_writing VALUES(?,?,?,?)',
        owner(s), space, id, JSON.stringify(draft));
    } else {
      await db.runAsync('DELETE FROM private_writing WHERE account=? AND space=? AND local_id=?', owner(s), space, id);
    }
  });
}

// A late response from the last login must not repopulate a cleared cache
// or start another queued mutation after switching accounts.
export async function closeOfflineSession(s: Session) {
  closed.add(s);
  if (go) return;
  await writes.get(s);
  const db = await database();
  await db.runAsync('DELETE FROM writing WHERE account=?', owner(s));
  await db.runAsync('DELETE FROM private_writing WHERE account=?', owner(s));
  await clearCache(s);
}

// Local lookups share cached()'s expiry and invalidation rules. Keep the
// same generation across reads that need to agree, such as Home and a page.
export function savedCopies(s: Session) {
  const account = owner(s);
  const start = generation.get(account);
  const stale = () => closed.has(s) || account !== owner(s) || start !== generation.get(account);
  const lifetime = 86400000;
  const cutoff = () => Date.now() - lifetime;
  async function read(path: string) {
    if (go || !s.userId || stale()) return;
    const db = await database();
    const row = await db.getFirstAsync<{ value: string; stamp: number }>(
      'SELECT value,stamp FROM cache WHERE account=? AND path=? AND stamp>?',
      account, path, cutoff(),
    );
    if (row && !stale()) return { data: JSON.parse(row.value), savedAt: row.stamp, expiresAt: row.stamp + lifetime };
  }
  // Intersect keys before loading any page text. A large assignment list
  // can include hundreds of pages that have never been opened here.
  async function recentPages(ids: Set<string>) {
    if (!ids.size || go || !s.userId || stale()) return [];
    const rows = await (await database()).getAllAsync<{ path: string }>(
      "SELECT path FROM cache WHERE account=? AND path LIKE '/pages/%' AND stamp>? ORDER BY stamp DESC, path",
      account, cutoff(),
    );
    return stale() ? [] : rows.map(row => row.path.slice('/pages/'.length)).filter(id => ids.has(id));
  }
  // A saved page can have a newer edit waiting in Connect. Its text, base
  // and retry key stay in the queue, separate from the shared copy.
  async function queuedEdit(space: string, page: string) {
    if (!personalSession(s) || stale()) return;
    const row = await (await database()).getFirstAsync<{ blocked: number }>(
      'SELECT blocked FROM edits WHERE account=? AND space=? AND page=?', account, space, page,
    );
    if (row && !stale()) return row.blocked ? 'blocked' as const : 'waiting' as const;
  }
  return { read, stale, recentPages, queuedEdit };
}

export async function cached(s: Session, path: string, project: (data: any) => any = data => data) {
  if (go) return { ...project(await request(s, path)), offline: false };
  // Lesson eligibility only applies online. Keep a single page copy so
  // opening or editing it in Library also refreshes the offline reader.
  const cachePath = path.replace(/^(\/pages\/[\w-]+)\?lesson=1$/, '$1');
  const { read, stale } = savedCopies(s);
  if (stale()) throw Error('Session closed.');
  try {
    const data = project(await request(s, path));
    if (s.userId) {
      const db = await database().catch(() => undefined);
      if (db && !stale()) await db.runAsync('INSERT OR REPLACE INTO cache VALUES(?,?,?,?)',
        owner(s), cachePath, JSON.stringify(data), Date.now()).catch(() => {});
    }
    if (closed.has(s)) throw Error('Session closed.');
    return { ...data, offline: false };
  } catch (e) {
    if (stale() || !s.userId) throw e;
    // Report a temporary server failure to the caller. It says nothing
    // about access and must not erase /spaces needed for an offline launch.
    const status = (e as { status?: number } | null)?.status ?? 0;
    if (status >= 500 && status < 600) throw e;
    if (!(e instanceof TypeError || (e instanceof Error && e.name === 'AbortError'))) {
      await clearCache(s).catch(() => {});
      throw e;
    }
    const copy = await read(cachePath);
    if (!copy || stale()) throw e;
    return { ...project(copy.data), offline: true, savedAt: copy.savedAt };
  }
}
export async function clearCache(s: Session) {
  generation.set(owner(s), (generation.get(owner(s)) ?? 0) + 1);
  const db = await database();
  await db.runAsync('DELETE FROM cache WHERE account=?', owner(s));
}
export async function enqueue(s: Session, space: string, title: string, markdown: string) {
  await writes.get(s);
  if (!s.userId || closed.has(s)) throw Error('Sign in again to save offline.');
  const db = await database();
  const id = Crypto.randomUUID();
  await db.runAsync(
    'INSERT INTO pending(id,account,space,title,markdown) VALUES(?,?,?,?,?)',
    id,
    owner(s),
    space,
    title,
    markdown,
  );
  return id;
}
export type Draft = { id: string; page: string | null; title: string; markdown: string; revision: string | null; blocked: number };
export type EditBase = { revision: string; baseId: string; expectedReleaseId: string | null };

export function canResume(edit: LocalEdit, current?: EditBase) {
  return !!current && edit.base.revision === current.revision && edit.base.baseId === current.baseId &&
    edit.base.expectedReleaseId === current.expectedReleaseId;
}

export function editBase(page: any): EditBase | undefined {
  if (typeof page?.revision !== 'string' || !page.revision || typeof page.history_id !== 'string' ||
      !(page.activeReleaseId === null || typeof page.activeReleaseId === 'string')) return;
  return { revision: page.revision, baseId: page.history_id, expectedReleaseId: page.activeReleaseId };
}

export async function queueEdit(
  s: Session, space: string, page: string, title: string, markdown: string, base: EditBase,
) {
  await writes.get(s);
  if (!s.userId || closed.has(s)) throw Error('Sign in again');
  const db = await database();
  const id = Crypto.randomUUID();
  await db.runAsync(
    'INSERT INTO edits(id,account,space,page,title,markdown,revision) VALUES(?,?,?,?,?,?,?)',
    id, owner(s), space, page, title, markdown, JSON.stringify(base),
  );
  return id;
}

export async function drafts(s: Session, space: string) {
  if (!s.userId || closed.has(s)) return [];
  return (await database()).getAllAsync<Draft>(
    'SELECT id,NULL AS page,title,markdown,NULL AS revision,blocked FROM pending WHERE account=? AND space=? ' +
    'UNION ALL SELECT id,page,title,markdown,revision,blocked FROM edits WHERE account=? AND space=?',
    owner(s), space, owner(s), space,
  );
}

export async function discard(s: Session, space: string, id: string) {
  if (!s.userId || closed.has(s)) return;
  const db = await database();
  for (const table of ['pending', 'edits'])
    await db.runAsync('DELETE FROM ' + table + ' WHERE account=? AND space=? AND id=? AND blocked>0', owner(s), space, id);
}

export function draftStatus(row: Draft) {
  if (row.blocked === 2) return 'Access changed. Copy your draft before discarding it.';
  if (row.blocked === 3) return 'This older draft has no release information. Copy it and compare with the current page.';
  if (row.blocked) return 'Sync stopped. Check the latest release, page and formatting on the web. Copy your text before discarding.';
  return row.page ? 'Pending edit · saved on this device' : 'Pending note · saved on this device';
}

let previous = Promise.resolve(0);
export function flush(s: Session, space: string) {
  previous = previous.catch(() => 0).then(() => sync(s, space));
  return previous;
}

// A different page can be blocked while this write succeeds.
export async function syncDraft(s: Session, space: string, id: string) {
  await flush(s, space);
  const remaining = await drafts(s, space);
  if (closed.has(s)) throw Error('Session closed.');
  return remaining.find(row => row.id === id);
}

async function sync(s: Session, space: string) {
  const jobs = await drafts(s, space);
  let pending = jobs.length;
  if (!jobs.some(job => !job.blocked)) return pending;
  const db = await database();
  // Use a live membership check. Offline /spaces exists only to let the
  // account read its saved material. Resource grants are enforced on PATCH.
  let member: Space | undefined;
  try {
    const { spaces } = await request(s, '/spaces');
    member = spaces.find((row: Space) => row.id === space);
  } catch (error) {
    if ([401,403].includes((error as any).status)) await clearCache(s);
    return pending;
  }
  const allowed = member?.role === 'owner' || member?.role === 'editor';
  if (allowed && member?.cloud?.active === false) {
    s.workspaceInactive?.(space);
    return pending;
  }
  if (!allowed) await clearCache(s);
  for (const job of jobs) {
    if (closed.has(s)) break;
    if (job.blocked) continue;
    const table = job.page ? 'edits' : 'pending';
    const where = ' WHERE account=? AND space=? AND id=?';
    const key = [owner(s), space, job.id];
    const block = (code: number) => db.runAsync('UPDATE ' + table + ' SET blocked=?' + where, code, ...key);
    if (!allowed) {
      await block(2);
      continue;
    }
    try {
      if (!job.page) {
        await request(s, '/spaces/' + space + '/capture', {
          requestId: job.id, title: job.title, markdown: job.markdown,
        });
      } else {
        // Pre-upgrade rows stored only an MD5 revision. Never guess which
        // procedure the author saw or rebase a rejected draft automatically.
        let base: EditBase | undefined;
        try { base = JSON.parse(job.revision!); } catch { /* keep for manual recovery */ }
        if (!base?.baseId || !base.revision || base.expectedReleaseId === undefined) {
          await block(3);
          continue;
        }
        const path = '/pages/' + job.page;
        const { page } = await request(s, path);
        const live = editBase(page);
        if (closed.has(s)) break;
        if (!live || page.space_id !== space || page.id !== job.page ||
            live.expectedReleaseId !== base.expectedReleaseId ||
            (live.baseId !== base.baseId && page.markdown !== job.markdown)) {
          await block(1);
          await db.runAsync('DELETE FROM cache WHERE account=? AND path=?', owner(s), path);
          continue;
        }
        // Always send the original key and base, even after a lost response.
        // The server serializes this check with release approval and editing.
        await request(s, path + '?markdownOnly=1',
          { ...base, requestId: job.id, markdown: job.markdown }, 'PATCH');
        await db.runAsync('DELETE FROM cache WHERE account=? AND path=?', owner(s), path);
      }
      await db.runAsync('DELETE FROM ' + table + where, ...key);
      pending--;
    } catch (error) {
      const status = (error as { status?: number }).status ?? 0;
      if ([401,403,404].includes(status)) await clearCache(s);
      if ([400,403,404,409,413,422].includes(status)) await block(status === 403 || status === 404 ? 2 : 1);
      else break;
    }
  }
  return pending;
}

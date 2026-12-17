import { go } from './demo';
import * as SQLite from 'expo-sqlite';
import * as Crypto from 'expo-crypto';
import * as Secure from 'expo-secure-store';
import { request, type Session } from './session';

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
  return db;
}
const database = () => (opened ??= init());
const owner = (s: Session) => s.origin + '|' + s.userId;
export async function cached(s: Session, path: string) {
  if (go) return { ...(await request(s, path)), offline: false };
  try {
    const data = await request(s, path);
    if (s.userId)
      await database()
        .then((db) =>
          db.runAsync(
            'INSERT OR REPLACE INTO cache VALUES(?,?,?,?)',
            owner(s),
            path,
            JSON.stringify(data),
            Date.now(),
          ),
        )
        .catch(() => {});
    return { ...data, offline: false };
  } catch (e) {
    if (!s.userId || !(e instanceof TypeError || (e instanceof Error && e.name === 'AbortError'))) {
      if (s.userId) await clearCache(s).catch(() => {});
      throw e;
    }
    const db = await database();
    const row = await db.getFirstAsync<{ value: string }>(
      'SELECT value FROM cache WHERE account=? AND path=? AND stamp>?',
      owner(s),
      path,
      Date.now() - 86400000,
    );
    if (!row) throw e;
    return { ...JSON.parse(row.value), offline: true };
  }
}
export async function clearCache(s: Session) {
  const db = await database();
  await db.runAsync('DELETE FROM cache WHERE account=?', owner(s));
}
export async function enqueue(s: Session, space: string, title: string, markdown: string) {
  if (!s.userId) throw Error('Sign in again to save offline.');
  const db = await database();
  await db.runAsync(
    'INSERT INTO pending VALUES(?,?,?,?,?)',
    Crypto.randomUUID(),
    owner(s),
    space,
    title,
    markdown,
  );
}
type Edit = { id: string; page: string; title: string; markdown: string; revision: string; blocked: number };
export async function queueEdit(
  s: Session,
  space: string,
  page: string,
  title: string,
  markdown: string,
  revision: string,
) {
  if (!s.userId) throw Error('Sign in again');
  const db = await database();
  await db.runAsync(
    'INSERT INTO edits(id,account,space,page,title,markdown,revision) VALUES(?,?,?,?,?,?,?)',
    Crypto.randomUUID(),
    owner(s),
    space,
    page,
    title,
    markdown,
    revision,
  );
}
export async function drafts(s: Session, space: string) {
  return (await database()).getAllAsync<Edit>(
    'SELECT * FROM edits WHERE account=? AND space=? AND blocked=1',
    owner(s),
    space,
  );
}
export async function discard(s: Session, id: string) {
  await (await database()).runAsync('DELETE FROM edits WHERE account=? AND id=? AND blocked=1', owner(s), id);
}
let previous = Promise.resolve(0);
export function flush(s: Session) {
  previous = previous.catch(() => 0).then(() => sync(s));
  return previous;
}
async function sync(s: Session) {
  if (!s.userId) return 0;
  const db = await database();
  const jobs = await db.getAllAsync<{ id: string; space: string; title: string; markdown: string }>(
    'SELECT * FROM pending WHERE account=? ORDER BY rowid',
    owner(s),
  );
  let pending = jobs.length;
  for (const job of jobs) {
    try {
      await request(s, '/spaces/' + job.space + '/capture', {
        requestId: job.id,
        title: job.title,
        markdown: job.markdown,
      });
      await db.runAsync('DELETE FROM pending WHERE id=? AND account=?', job.id, owner(s));
      pending--;
    } catch (e) {
      if (e instanceof TypeError) break;
    }
  }
  const edits = await db.getAllAsync<Edit>('SELECT * FROM edits WHERE account=?', owner(s));
  pending += edits.length;
  for (const edit of edits) {
    if (edit.blocked) continue;
    const path = '/pages/' + edit.page;
    try {
      await request(
        s,
        path + '?markdownOnly=1',
        { revision: edit.revision, markdown: edit.markdown },
        'PATCH',
      );
      await db.runAsync('DELETE FROM cache WHERE account=? AND path=?', owner(s), path);
      await db.runAsync('DELETE FROM edits WHERE account=? AND id=?', owner(s), edit.id);
      pending--;
    } catch (error) {
      if ([400, 403, 404, 409, 413].includes((error as { status?: number }).status ?? 0)) {
        await db.runAsync('UPDATE edits SET blocked=1 WHERE account=? AND id=?', owner(s), edit.id);
      } else break;
    }
  }
  return pending;
}

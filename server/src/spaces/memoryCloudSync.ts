import { one, q } from '../db.js';
import { activeSpaceSql } from '../lib/cloud-access.js';
import { body, digest, exchange, SyncError, type Source } from './memorySync.js';
import { openSecret, sealSecret } from './memorySecrets.js';
import {
  grant,
  provider,
  ProviderError,
  settings,
  type Access,
  type Mode,
  type Folder,
} from './memoryProviders.js';

type Job = {
  id: string;
  user: string;
  space: string;
  mode: Mode;
  root: string;
  generation: string;
  secret: string;
};
type Issue = { key: string; reason: 'missing' | 'conflict' | 'error' };

async function sync(job: Job, transport: typeof fetch) {
  const { id, root, mode, generation } = job;
  const source: Source = { id, user: job.user, space: job.space, mode, generation };
  const entries = (await exchange(source, root, { op: 'list' })).entries;
  const known = new Map(entries.map((e) => [e.key, e]));
  const { access, folder } = openSecret('memory-cloud', id, job.secret) as { access: Access; folder: Folder };
  if (settings()[mode] !== access.client) throw Error('Reconnect');
  // A pass can span multiple network calls. Stop before the next one if the
  // pairing, account, workspace or role changed in the meantime.
  const until = Date.now() + 10 * 60 * 1000;
  const authorized: typeof fetch = async (input, init) => {
    if (Date.now() > until) throw new SyncError(403);
    const active = await one(
      `SELECT 1 FROM memory_links l JOIN memberships m USING(user_id,space_id)
      JOIN users u ON u.id=l.user_id AND u.session_version=l.session_version
      WHERE l.id=$1 AND l.key_hash=$2 AND m.role IN ('owner','editor') AND ${activeSpaceSql('m.space_id')}`,
      [id, generation],
    );
    if (!active) throw new SyncError(403);
    return transport(input, init);
  };
  if (access.expires <= Date.now() + 120000) {
    Object.assign(access, await grant(mode, access, authorized));
    // Persist rotating refresh tokens before requesting files.
    const saved = await one(
      'UPDATE memory_links SET secret=$1 WHERE id=$2 AND key_hash=$3 AND secret=$4 RETURNING id',
      [sealSecret('memory-cloud', id, { access, folder }), id, generation, job.secret],
    );
    if (!saved) throw new SyncError(403);
  }
  const files = await provider(mode, access.token, authorized).files(folder);
  const issues: Issue[] = [];
  const seen = new Set<string>();
  for (const file of files) {
    if (Date.now() > until) throw Error('Sync timed out');
    const legacy = digest(file.path);
    const key = file.id ? digest(JSON.stringify([mode,root,file.id])) : legacy;
    if (seen.has(key)) throw Error('Duplicate path');
    seen.add(key);
    const previous = known.get(key) ?? known.get(legacy);
    known.delete(previous?.key ?? key);
    const title = file.path.split('/').pop()!.replace(/\.(md|markdown)$/i, '').trim().slice(0,160) || 'Note';
    const remote = file.revision && digest(JSON.stringify([root, file.path, file.revision]));
    if (remote && previous?.key === key && previous.remote === remote && previous.base === previous.current) continue;
    try {
      const raw = await file.read();
      if (Buffer.byteLength(raw) > 1048576) throw Error('File too large');
      const prefix = raw.match(/^\uFEFF?(?:---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$))?/)?.[0] ?? '';
      const markdown = body.parse(raw.slice(prefix.length).replace(/\r\n/g, '\n'));
      const local = digest(markdown);
      if (previous && (previous.key!==key || previous.title!==title)) {
        // Upgrade a legacy path match only when the content or provider
        // revision also matches. Never infer identity from text alone.
        if (previous.key!==key && previous.base!==local && previous.current!==local &&
            (!remote || previous.remote!==remote)) throw new SyncError(409);
        await exchange(source,root,{op:'rename',key:previous.key,to:key,title,expected:previous.current});
      }
      if (previous?.current === local) {
        if (previous.base !== local) await exchange(source, root, { op: 'ack', key, expected: local });
      } else if (!previous || previous.current === previous.base) {
        await exchange(source, root, { op: 'put', key, markdown, title, expected: previous?.base ?? null });
      } else if (local === previous.base) {
        const expected = previous.current;
        const next = (await exchange(source, root, { op: 'get', key, expected })).markdown!;
        const output = prefix + (raw.includes('\r\n') ? next.replace(/\n/g, '\r\n') : next);
        if (Buffer.byteLength(output) > 1048576) throw Error('File too large');
        await file.write(raw, output);
        await exchange(source, root, { op: 'ack', key, expected });
        continue;
      } else {
        issues.push({ key, reason: 'conflict' });
        continue;
      }
      if (remote && previous?.remote !== remote) {
        await q(
          `UPDATE memory_link_pages p SET remote_revision=$4 FROM memory_links l
          WHERE p.link_id=l.id AND l.id=$1 AND l.key_hash=$2 AND p.source_key=$3 AND p.base_hash=$5`,
          [id, generation, key, remote, local],
        );
      }
    } catch (e) {
      if (
        (e instanceof SyncError && e.status === 403) ||
        (e instanceof ProviderError && [401, 403, 429].includes(e.status))
      )
        throw e;
      issues.push({
        key,
        reason:
          e instanceof SyncError || (e instanceof ProviderError && e.status === 409) ? 'conflict' : 'error',
      });
    }
  }
  for (const key of known.keys()) issues.push({ key, reason: 'missing' });
  await exchange(source, root, { op: 'report', issues: issues.slice(0, 5000) });
}

export async function runCloudSync(transport = fetch) {
  await q('DELETE FROM memory_authorizations WHERE expires_at<=now()');
  const jobs = await q<Job>(`UPDATE memory_links SET next_check=now()+interval '15 minutes'
    WHERE id IN (SELECT l.id FROM memory_links l JOIN memberships m USING(user_id,space_id)
      JOIN users u ON u.id=l.user_id AND u.session_version=l.session_version
      WHERE l.mode IN ('relay','dropbox') AND l.secret IS NOT NULL AND l.next_check<=now()
        AND m.role IN ('owner','editor') AND ${activeSpaceSql('m.space_id')}
      ORDER BY l.next_check LIMIT 4 FOR UPDATE OF l SKIP LOCKED)
    RETURNING id,user_id AS "user",space_id AS space,mode,source_hash AS root,key_hash AS generation,secret`);
  await Promise.all(
    jobs.map(async (job) => {
      let failed = false;
      try {
        await sync(job, transport);
      } catch {
        failed = true;
      }
      await q(
        `UPDATE memory_links SET failed=$3,next_check=now()+
      CASE WHEN $3 THEN interval '3 minutes' ELSE interval '1 minute' END
      WHERE id=$1 AND key_hash=$2`,
        [job.id, job.generation, failed],
      );
    }),
  );
}

export function startCloudSync() {
  let pending = false;
  const timer = setInterval(() => {
    if (pending) return;
    pending = true;
    void runCloudSync()
      .catch(() => console.warn('[memory] unable to check cloud connections'))
      .finally(() => {
        pending = false;
      });
  }, 10000);
  timer.unref();
  return () => clearInterval(timer);
}

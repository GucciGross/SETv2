import { createCipheriv, createDecipheriv, randomBytes, hkdfSync } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { z } from 'zod';
import { config } from '../config.js';
import { one, q } from '../db.js';
import { activeSpaceSql } from '../lib/cloud-access.js';
import { body, digest, exchange, SyncError } from './memorySync.js';

export const notionInput = z
  .object({
    token: z.string().trim().min(12).max(512).regex(/^\S+$/),
    ids: z
      .array(z.string().regex(/^[a-f0-9]{32}$/))
      .min(1)
      .max(30),
  })
  .strict();
type Credentials = z.infer<typeof notionInput>;
function key() {
  if (config.jwtSecret.length < 32 || config.jwtSecret === 'set-dev-secret-change-me') {
    throw new Error('Set a private JWT_SECRET of at least 32 characters before linking Notion.');
  }
  return Buffer.from(hkdfSync('sha256', config.jwtSecret, '', 'SET/notion-connection/v1', 32));
}

export function seal(id: string, credentials: Credentials) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), nonce);
  cipher.setAAD(Buffer.from(id));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(credentials)), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64');
}
function open(id: string, secret: string) {
  const data = Buffer.from(secret, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', key(), data.subarray(0, 12));
  cipher.setAAD(Buffer.from(id));
  cipher.setAuthTag(data.subarray(12, 28));
  return notionInput.parse(
    JSON.parse(Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString()),
  );
}

function readText(reply: any) {
  if (
    reply.truncated !== false ||
    reply.unknown_block_ids?.length ||
    reply.warnings?.length ||
    !body.safeParse(reply.markdown).success ||
    /<(?:unknown|database|page|file|image|audio|video|pdf|synced_block)\b/i.test(reply.markdown)
  )
    throw new Error('Incomplete or unsupported Markdown');
  return String(reply.markdown).replace(/\r\n/g, '\n');
}

type Job = { id: string; user: string; space: string; secret: string };
async function sync(job: Job, transport: typeof fetch) {
  const { ids, token } = open(job.id, job.secret);
  const root = digest(ids.join(','));
  const source = { ...job, mode: 'notion' as const };
  const known = new Map((await exchange(source, root, { op: 'list' })).entries.map((e) => [e.key, e]));
  let next = 0;
  async function request(path: string, patch?: object) {
    await wait(Math.max(0, next - Date.now()));
    next = Date.now() + 360;
    const res = await transport('https://api.notion.com/v1/pages/' + path, {
      method: patch ? 'PATCH' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: 'Bearer ' + token,
        'Notion-Version': '2026-12-01',
        'Content-Type': 'application/json',
      },
      body: patch ? JSON.stringify(patch) : undefined,
    });
    if (!res.ok) throw new Error('Notion request failed');
    return res.json();
  }
  const issues: { key: string; reason: 'conflict' | 'error' }[] = [];
  for (const id of ids) {
    const key = digest(id);
    const previous = known.get(key);
    try {
      const page = await request(id);
      if (page.archived || page.in_trash) throw new Error('Archived page');
      const title =
        Object.values<any>(page.properties)
          .find((p) => p.type === 'title')
          ?.title.map((t: any) => t.plain_text)
          .join('')
          .replace(/[\u0000-\u001f]/g, ' ')
          .trim()
          .slice(0, 160) || 'Notion note';
      const path = id + '/markdown';
      const markdown = readText(await request(path));
      const local = digest(markdown);
      if (previous?.current === local) {
        if (previous.base !== local) await exchange(source, root, { op: 'ack', key, expected: local });
      } else if (!previous || previous.base === previous.current) {
        await exchange(source, root, { op: 'put', key, title, markdown, expected: previous?.base ?? null });
      } else if (previous.base === local) {
        if (readText(await request(path)) !== markdown) throw new SyncError(409);
        const expected = previous.current;
        const updated = (await exchange(source, root, { op: 'get', key, expected })).markdown!;
        const result = await request(path, {
          type: 'update_content',
          update_content: {
            content_updates: [{ old_str: markdown, new_str: updated }],
          },
        });
        if (digest(readText(result)) !== expected) throw new SyncError(409);
        await exchange(source, root, { op: 'ack', key, expected });
      } else issues.push({ key, reason: 'conflict' });
    } catch (e) {
      if (e instanceof SyncError && e.status === 403) throw e;
      issues.push({ key, reason: e instanceof SyncError ? 'conflict' : 'error' });
    }
  }
  await exchange(source, root, { op: 'report', issues });
}

// Claim a bounded batch across API replicas. A restart releases abandoned
// jobs after their lease, while ordinary passes run 30s after completion.
export async function runNotionSync(transport: typeof fetch = fetch) {
  const jobs = await q<Job>(`UPDATE memory_links SET next_check=now()+interval '5 minutes'
    WHERE id IN (SELECT l.id FROM memory_links l JOIN memberships m USING (user_id,space_id)
      JOIN users u ON u.id=l.user_id AND l.session_version=u.session_version
      WHERE l.mode='notion' AND l.secret IS NOT NULL AND l.next_check<=now()
        AND m.role IN ('owner','editor') AND ${activeSpaceSql('m.space_id')}
      ORDER BY l.next_check LIMIT 4 FOR UPDATE OF l SKIP LOCKED)
    RETURNING id,user_id AS "user",space_id AS space,secret`);
  await Promise.all(
    jobs.map(async (job) => {
      let failed = false;
      try {
        await sync(job, transport);
      } catch {
        failed = true;
      }
      await one(
        `UPDATE memory_links SET failed=$2,next_check=now()+interval '30 seconds'
      WHERE id=$1 AND secret=$3 RETURNING id`,
        [job.id, failed, job.secret],
      );
    }),
  );
}

export function startNotionSync() {
  let pending: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (!pending)
      pending = runNotionSync()
        .catch(() => console.warn('[memory] background check unavailable'))
        .finally(() => {
          pending = undefined;
        });
  }, 5000);
  timer.unref();
  return () => clearInterval(timer);
}

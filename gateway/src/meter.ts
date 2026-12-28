import type { Pool, PoolClient } from 'pg';
import { Denied, type Plan, type Usage } from './policy.js';

export interface Identity { spaceId: string; keyId: string }
export interface Hold { spaceId: string; eventId: string }
export interface Meter {
  identify(spaceId: string, key: string): Promise<Identity>;
  reserve(who: Identity, plan: Plan): Promise<Hold>;
  settle(hold: Hold, usage: Usage | null): Promise<void>;
}

const active = `k.revoked_at IS NULL
  AND EXISTS (SELECT 1 FROM public.cloud_active_spaces a WHERE a.space_id = k.space_id)
  AND EXISTS (SELECT 1 FROM providers p WHERE p.space_id = k.space_id
    AND p.name = 'SET Cloud (managed)' AND p.api_key = k.key)`;

const totals = `SELECT
   (SELECT enterprise_id FROM cloud_subscriptions WHERE space_id = $1) AS enterprise_id,
   (SELECT COALESCE(sum(amount_cents), 0) * 10000 FROM credit_ledger WHERE space_id = $1) AS balance,
   (SELECT data->'billing' FROM settings WHERE space_id = $1) AS billing,
   COALESCE(sum(total_tokens), 0) AS tokens, COALESCE(sum(cost_usd), 0) AS usd
   FROM usage_events WHERE space_id = $1 AND created_at >= date_trunc('month', now())`;

export class PostgresMeter implements Meter {
  constructor(private readonly pool: Pool) {}

  private async transaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      const result = await fn(db);
      await db.query('COMMIT');
      return result;
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    } finally {
      db.release();
    }
  }

  async identify(spaceId: string, key: string): Promise<Identity> {
    const row = await this.pool.query(
      `SELECT k.id FROM gateway_keys k WHERE k.space_id = $1 AND k.key = $2 AND ${active}`,
      [spaceId, key]);
    if (!row.rowCount) throw new Denied(401, 'invalid_gateway_credentials');
    return { keyId: row.rows[0].id, spaceId };
  }

  // Serialize spending across gateway replicas. Never keep a transaction or
  // row lock open across a provider call. Pending events count toward caps.
  async reserve({ spaceId, keyId }: Identity, plan: Plan): Promise<Hold> {
    return this.transaction(async db => {
      await db.query('SELECT id FROM spaces WHERE id = $1 FOR UPDATE', [spaceId]);
      const valid = await db.query(
        `UPDATE gateway_keys k SET last_used_at = now() WHERE k.id = $1 AND k.space_id = $2 AND ${active}`,
        [keyId, spaceId]);
      if (!valid.rowCount) throw new Denied(401, 'invalid_gateway_credentials');

      const { prompt, completion, micros } = plan.limit;
      const check = await db.query(
        `WITH t AS (${totals}) SELECT enterprise_id, balance >= $2::numeric AS funded,
          tokens + $3::bigint > NULLIF((billing->>'capTokens')::numeric, 0) AS over_tokens,
          usd + $2::numeric / 1000000 > NULLIF((billing->>'capUsd')::numeric, 0) AS over_usd FROM t`,
        [spaceId, micros, prompt + completion]);
      const status = check.rows[0];
      if (!status.enterprise_id && !status.funded) throw new Denied(429, 'credits_exhausted');
      if (status.over_tokens) throw new Denied(429, 'cap_tokens');
      if (status.over_usd) throw new Denied(429, 'cap_usd');

      const event = await db.query(
        `INSERT INTO usage_events (space_id, kind, model, prompt_tokens, completion_tokens, total_tokens, cost_usd, estimated, enterprise_id)
          VALUES ($1, $2, $3, $4, $5, $6, $7::numeric / 1000000, true, $8) RETURNING id`,
        [spaceId, plan.kind, plan.model, prompt, completion, prompt + completion, micros, status.enterprise_id]);
      const eventId: string = event.rows[0].id;
      if (!status.enterprise_id) await db.query(
        `INSERT INTO credit_ledger(space_id, kind, ref, amount_cents, note)
          VALUES ($1, 'reserve', $2, -$3::numeric / 10000, 'Pending managed AI request')`,
        [spaceId, eventId, micros]);
      return { spaceId, eventId };
    });
  }

  // Explicit rejections release the hold without charging. An ambiguous
  // result (timeout, incomplete receipt, failed commit) retains the hold.
  async settle({ spaceId, eventId }: Hold, usage: Usage | null): Promise<void> {
    await this.transaction(async db => {
      const event = await db.query(
        `SELECT e.* FROM usage_events e WHERE e.space_id = $1 AND e.id = $2 AND e.estimated
         AND (e.enterprise_id IS NOT NULL OR EXISTS (SELECT 1 FROM credit_ledger c
           WHERE c.space_id = e.space_id AND c.ref = e.id::text AND c.kind = 'reserve'))
         FOR UPDATE OF e`, [spaceId, eventId]);
      if (!event.rowCount) return; // Already settled or unrelated workspace.
      const row = event.rows[0];
      if (!row.enterprise_id) await db.query(
        `INSERT INTO credit_ledger(space_id, kind, ref, amount_cents, note)
         VALUES ($1, 'release', $2, $3::numeric * 100, 'Released managed AI reservation')`,
        [spaceId, eventId, row.cost_usd]);
      if (!usage) {
        await db.query('DELETE FROM usage_events WHERE space_id = $1 AND id = $2', [spaceId, eventId]);
        return;
      }
      const { prompt, completion, micros } = usage;
      if (prompt > row.prompt_tokens || completion > row.completion_tokens || micros < 1
        || micros > Math.round(Number(row.cost_usd) * 1e6)) throw Error('Invalid charge');
      await db.query(
        `UPDATE usage_events SET prompt_tokens = $3, completion_tokens = $4, total_tokens = $5,
         cost_usd = $6::numeric / 1000000, estimated = false WHERE id = $1 AND space_id = $2`,
        [eventId, spaceId, prompt, completion, prompt + completion, micros]);
      if (!row.enterprise_id) await db.query(
        `INSERT INTO credit_ledger(space_id, kind, ref, amount_cents, note)
         VALUES ($1, 'usage', $2, -$3::numeric / 10000, $4)`,
        [spaceId, eventId, micros, `${row.kind} ${row.model} · ${prompt + completion} tokens`]);
    });
    if (usage) await this.alerts(spaceId).catch(() => console.error('[gateway] Spend alert unavailable'));
  }

  private async alerts(spaceId: string) {
    await this.transaction(async db => {
      await db.query('INSERT INTO settings (space_id, data) VALUES ($1, $2) ON CONFLICT DO NOTHING', [spaceId, {}]);
      await db.query('SELECT space_id FROM settings WHERE space_id = $1 FOR UPDATE', [spaceId]);
      const { billing, balance, usd, enterprise_id } = (await db.query(totals, [spaceId])).rows[0];
      const alerts = { ...billing?.alerts };
      const notify = (payload: object) => db.query(
        `INSERT INTO notifications (user_id, space_id, type, payload)
          SELECT user_id, space_id, 'billing', $2 FROM memberships WHERE space_id = $1 AND role = 'owner'`,
        [spaceId, payload]);
      const month = new Date().toISOString().slice(0, 7);
      const pct = [95, 80, 50].find(t => billing?.capUsd > 0 && Number(usd) * 100 >= t * billing.capUsd);
      let changed = false;
      if (pct && (alerts.capMonth !== month || pct > alerts.capPct)) {
        await notify({ pct, used: Number(usd), cap: billing.capUsd });
        Object.assign(alerts, { capMonth: month, capPct: pct });
        changed = true;
      }
      if (!enterprise_id && Number(balance) <= 2e6 && Date.now() - (alerts.lowCreditAt || 0) >= 86_400_000) {
        await notify({ balanceUsd: Number(balance) / 1e6 });
        alerts.lowCreditAt = Date.now();
        changed = true;
      }
      if (changed) await db.query(
        `UPDATE settings SET data = jsonb_set(data, '{billing}', $2::jsonb) WHERE space_id = $1`,
        [spaceId, { ...billing, alerts }]);
    });
  }
}

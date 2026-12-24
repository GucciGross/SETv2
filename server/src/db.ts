import pg from 'pg';
import { attributedStatement, setWriter } from './pages/writer.js';
import { config } from './config.js';

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 20 });

// Postgres restarts (docker compose restart db, failover, admin termination)
// emit 'error' on idle pool clients. Unhandled, that crashes the whole server —
// log it instead; in-flight queries still reject and callers handle those.
pool.on('error', (err) => {
  console.error('[db] idle client error (connection likely restarted):', err.message);
});

// jsonb columns come back as parsed objects already; arrays of numbers arrive as {…} only for
// `real[]` which node-postgres parses natively. No custom parsers needed.

export async function q<T = any>(text: string, params: any[] = []): Promise<T[]> {
  // Explicit transactions bind their own writer. Standalone workspace
  // mutations need the same transaction-local attribution on a pooled client.
  if (attributedStatement(text)) {
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      await setWriter(db);
      const result = await db.query(text, params);
      await db.query('COMMIT');
      return result.rows as T[];
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally { db.release(); }
  }
  const res = await pool.query(text, params);
  return res.rows as T[];
}

export async function one<T = any>(text: string, params: any[] = []): Promise<T | null> {
  const rows = await q<T>(text, params);
  return rows[0] ?? null;
}

import { after } from 'node:test';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

export function approvalStore() {
  const db = new PGlite();
  after(() => db.close());
  const setup = db.exec(`CREATE TABLE agent_runs (id uuid PRIMARY KEY, user_id uuid, space_id uuid);
    CREATE TABLE memberships (user_id uuid, space_id uuid, role text, access_rules jsonb DEFAULT '{}');
    ${readFileSync('sql/156_copilot_approvals.sql', 'utf8')}`);
  return {
    query: (sql:string, params:any[] = []) => db.query(sql, params),
    async seed(user: string, space: string, run: string) {
      await setup;
      await db.query("INSERT INTO agent_runs VALUES ($1,$2,$3)",[run,user,space]);
      await db.query("INSERT INTO memberships VALUES ($1,$2,'editor','{}')",[user,space]);
    },
  };
}

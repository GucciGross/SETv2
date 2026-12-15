import { readFileSync } from 'node:fs';
import { pool } from '../db.js';
import { destination, drain, enroll, history, remove, replay } from './delivery.js';

// This entry point is never loaded by the SET application.
async function run() {
  if (!process.env.DATABASE_URL) throw new Error('An explicit operator database connection is required');
  const t = destination(JSON.parse(readFileSync(0, 'utf8')), process.env.SET_DISPOSABLE_TEST === '1');
  switch (process.argv[2]) {
    case 'enroll': return enroll(t);
    case 'drain': return drain(t);
    case 'history': return history(t);
    case 'replay': return replay(t, process.argv[3]);
    case 'remove-and-discard': return remove(t);
    default: throw new Error('Unknown action');
  }
}

try {
  const result = await run();
  if (!result) throw new Error('No matching enrollment or eligible event');
  console.log(JSON.stringify(result));
} catch {
  console.error('Event operation failed. Check the database, private target file, enrollment and event state.');
  process.exitCode = 1;
} finally {
  await pool.end();
}

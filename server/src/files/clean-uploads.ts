import { cleanPendingUploads } from './attachments.js';
import { pool } from '../db.js';

try {
  const { removed, failed } = await cleanPendingUploads();
  console.log(`Expired attachment uploads removed: ${removed}, failed: ${failed}`);
  if (failed) process.exitCode = 1;
} finally { await pool.end(); }

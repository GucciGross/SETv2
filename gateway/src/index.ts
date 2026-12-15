import { Pool } from 'pg';
import { createGateway } from './app.js';
import { PostgresMeter } from './meter.js';
import { configure } from './policy.js';

const config = configure(process.env);
const pool = config ? new Pool({ connectionString: config.databaseUrl }) : null;
pool?.on('error', () => console.error('[gateway] Database connection interrupted'));
const app = createGateway(config, pool ? new PostgresMeter(pool) : undefined);
app.addHook('onClose', async () => { await pool?.end(); });
await app.listen({ port: Number(process.env.PORT || 4100), host: process.env.HOST || '0.0.0.0' });

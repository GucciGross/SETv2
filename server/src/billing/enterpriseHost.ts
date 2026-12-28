import { AsyncLocalStorage } from 'node:async_hooks';
import type { FastifyInstance } from 'fastify';
import { one } from '../db.js';
import { isCloud } from '../lib/cloud-access.js';
import { enterpriseConfig, validCompanySlug } from './enterpriseConfig.js';

type Company = { id: string; spaces: string[] };
const scope = new AsyncLocalStorage<Company>();
export const currentCompany = () => scope.getStore();

// The edge preserves Host. Forwarded host headers, DNS and a matching slug
// never confer membership. A company origin can only narrow a signed-in view.
export function installCompanyHost(app: FastifyInstance) {
  if (!isCloud()) return;
  const { domain } = enterpriseConfig();
  if (!domain) return;
  const canonical = new URL(process.env.APP_URL!).hostname;
  app.addHook('onRequest', (req, reply, done) => {
    const host = (req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
    if (host === canonical || !host.endsWith('.' + domain)) return done();
    const slug = host.slice(0, -domain.length - 1);
    reply.header('Cache-Control', 'private, no-store');
    const unavailable = () => { reply.code(404).send({ error: 'Company address unavailable.' }); };
    if (!validCompanySlug(slug)) return unavailable();
    one<Company>(`SELECT e.id, array_agg(b.space_id) AS spaces
      FROM enterprise_accounts e JOIN cloud_subscriptions b ON b.enterprise_id=e.id
      WHERE e.slug=$1 GROUP BY e.id`, [slug])
      .then(company => company ? scope.run(company, done) : unavailable(), done);
  });
}

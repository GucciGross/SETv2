import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { randomUUID } from 'node:crypto';
import { digest, domain } from './protocol.js';
import { portal, script, styles } from './portal.js';

type Lane = { polls: Set<FastifyReply>; jobs: Map<string, FastifyReply> };
type Authorize = (route: string, key?: string) => Promise<boolean>;
export function createEdge(valid: Authorize, suffix = domain) {
  const app = Fastify({ logger: false, bodyLimit: 512 * 1024, requestTimeout: 25000 });
  // Keep wildcard hosts separate from the standalone pairing API even when
  // a reverse proxy sends both to one port.
  app.register(async (routes) => installEdge(routes, valid, suffix));
  return app;
}

function installEdge(app: FastifyInstance, valid: Authorize, suffix: string) {
  const lanes = new Map<string, Lane>();
  const registrations = new Map<string, number>();
  const reset = setInterval(() => registrations.clear(), 60000);
  reset.unref();
  app.addHook('onClose', async () => {
    clearInterval(reset);
  });
  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string', bodyLimit: 16384 },
    (_, text, done) => {
      const values = new URLSearchParams(String(text));
      done(null, values.size === new Set(values.keys()).size ? Object.fromEntries(values) : {});
    },
  );
  function wait(
    route: string,
    lane: Lane,
    reply: FastifyReply,
    remove: () => void,
    ms: number,
    status: number,
  ) {
    const done = () => {
      clearTimeout(timer);
      remove();
      if (!lane.jobs.size && !lane.polls.size && lanes.get(route) === lane) lanes.delete(route);
    };
    const timer = setTimeout(() => {
      done();
      if (!reply.sent) reply.code(status).send();
    }, ms);
    reply.raw.once('finish', done);
    reply.raw.once('close', done);
  }
  const hostId = (host: string) => host.split('.')[0];
  app.addHook('onRequest', async (req, reply) => {
    reply.headers({
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'content-security-policy':
        "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    });
    const route = hostId(req.hostname);
    if (!/^[a-f0-9]{32}$/.test(route) || req.hostname !== route + '.' + suffix) return reply.code(404).send();
    if (req.headers.origin && req.headers.origin !== 'https://' + req.hostname) return reply.code(403).send();
    const internal = req.url === '/v1/poll' || req.url === '/v1/reply';
    const key = internal ? req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1] : undefined;
    if ((internal && !key) || !(await valid(route, key))) return reply.code(403).send();
  });
  const scopes_supported = ['mcp:read', 'mcp:write'];
  for (const path of [
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/api/mcp',
  ])
    app.get(path, async (req) => ({
      resource: 'https://' + req.hostname + '/api/mcp',
      authorization_servers: ['https://' + req.hostname],
      scopes_supported,
    }));
  app.get('/.well-known/oauth-authorization-server', async (req) => {
    const issuer = 'https://' + req.hostname,
      base = issuer + '/api/oauth/';
    return {
      issuer,
      scopes_supported,
      authorization_endpoint: base + 'authorize',
      token_endpoint: base + 'token',
      revocation_endpoint: base + 'revoke',
      registration_endpoint: base + 'register',
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
    };
  });
  app.get('/', async (_, reply) => reply.type('text/html').send(portal));
  app.get('/relay.js', async (_, reply) => reply.type('application/javascript').send(script));
  app.get('/relay.css', async (_, reply) => reply.type('text/css').send(styles));
  app.post('/v1/poll', (req, reply) => {
    if (req.url !== '/v1/poll') return reply.code(403).send();
    const route = hostId(req.hostname);
    const lane = lanes.get(route) ?? {
      polls: new Set<FastifyReply>(),
      jobs: new Map<string, FastifyReply>(),
    };
    if (lane.polls.size >= 6) return reply.code(429).send();
    lanes.set(route, lane);
    lane.polls.add(reply);
    wait(route, lane, reply, () => lane.polls.delete(reply), 18000, 204);
  });
  app.post('/v1/reply', { bodyLimit: 16 * 1024 * 1024 }, (req, reply) => {
    if (req.url !== '/v1/reply') return reply.code(403).send();
    const lane = lanes.get(hostId(req.hostname));
    const { id, response } = (req.body ?? {}) as any;
    const job = lane?.jobs.get(id);
    if (!lane || !job) return reply.code(404).send();
    lane.jobs.delete(id);
    if (
      job.request.routeOptions.url === '/api/oauth/authorize' &&
      response?.status === 200 &&
      /^[a-f0-9]{64}$/.test(response.data?.request)
    )
      job.redirect('/#authorize/' + response.data.request);
    else if (
      response &&
      Number.isInteger(response.status) &&
      response.status >= 200 &&
      response.status <= 599
    )
      job.code(response.status).type('application/json').send(response.data);
    else job.code(502).send();
    return reply.code(204).send();
  });
  for (const [path, kind, op] of [
    ['/remote', 'browser'],
    ['/api/hermes/relay', 'slack'],
    ['/api/mcp', 'mcp'],
    ['/v1/r/:route', 'mobile'],
    ['/api/oauth/authorize', 'oauth', 'authorize'],
    ['/api/oauth/register', 'oauth', 'register'],
    ['/api/oauth/token', 'oauth', 'token'],
    ['/api/oauth/revoke', 'oauth', 'revoke'],
  ]) {
    app.route({
      method: op === 'authorize' ? 'GET' : 'POST',
      url: path,
      bodyLimit: kind === 'mobile' ? 12000000 : kind === 'slack' || op ? 32768 : 524288,
      handler(req, reply) {
        const route = hostId(req.hostname);
        if (kind === 'mobile' && (req.params as any).route !== digest(route)) return reply.code(404).send();
        if (kind === 'mcp')
          reply.header(
            'WWW-Authenticate',
            'Bearer resource_metadata="https://' +
              req.hostname +
              '/.well-known/oauth-protected-resource/api/mcp"',
          );
        if (op === 'register') {
          const count = registrations.get(route) ?? 0;
          if (count >= 10) return reply.code(429).send();
          registrations.set(route, count + 1);
        }
        const token = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
        if ((kind === 'browser' || kind === 'mcp') && !token) return reply.code(401).send();
        const lane = lanes.get(route);
        const poll = lane?.polls.values().next().value;
        if (!lane || !poll || lane.jobs.size >= 6)
          return reply.code(503).send({ error: 'Workspace offline or busy. Try again shortly.' });
        lane.polls.delete(poll);
        const id = randomUUID();
        lane.jobs.set(id, reply);
        wait(route, lane, reply, () => lane.jobs.delete(id), 62000, 504);
        poll.send({ id, packet: { kind, op, token, body: op === 'authorize' ? req.query : req.body } });
      },
    });
  }
}

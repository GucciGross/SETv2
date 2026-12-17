// Optional host process. Advertises an HTTPS SET server or exposes only encrypted RPC on a private LAN.
import { createServer, request } from 'node:http';
import { createRequire } from 'node:module';
import { networkInterfaces } from 'node:os';
const { Bonjour } = createRequire(new URL('../server/package.json', import.meta.url))('bonjour-service');
const service = new URL(process.env.SET_CONNECT_LOCAL_URL);
if (service.origin !== process.env.SET_CONNECT_LOCAL_URL) throw Error('Use a server origin');
const port = Number(service.port || 443);
const tcp = service.protocol === 'http:';
const bind = service.hostname;
let listener;
if (tcp) {
  if (
    !/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(bind) ||
    !Object.values(networkInterfaces())
      .flat()
      .some((a) => a.address === bind) ||
    port < 1024
  )
    throw Error('Bind only a private LAN address and a high port');
  const upstream = Number(process.env.SET_PORT || 8080);
  listener = createServer((req, res) => {
    const fail = (status = 403) => {
      if (!res.headersSent) res.writeHead(status);
      res.end();
    };
    if (req.headers.host !== service.host || req.headers.origin) return fail();
    if (req.method === 'GET' && req.url === '/api/connect/info') {
    } else if (
      req.method !== 'POST' ||
      req.url !== '/api/connect/rpc' ||
      req.headers['content-type'] !== 'application/json' ||
      !(Number(req.headers['content-length']) <= 12000000)
    )
      return fail();
    const target = request(
      {
        hostname: '127.0.0.1',
        port: upstream,
        method: req.method,
        path: req.url,
        headers:
          req.method === 'GET'
            ? {}
            : { 'content-type': 'application/json', 'content-length': req.headers['content-length'] },
      },
      (reply) => {
        res.writeHead(reply.statusCode, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        reply.pipe(res);
      },
    );
    target.on('error', () => fail(502));
    target.setTimeout(25000, () => target.destroy());
    req.pipe(target);
  });
  listener.maxConnections = 32;
  listener.requestTimeout = 25000;
  listener.listen(port, bind);
} else if (service.protocol !== 'https:') throw Error('Provide a local HTTPS URL.');
const bonjour = new Bonjour(tcp ? { interface: bind } : {}, () =>
  console.warn('Bonjour advertisement unavailable.'),
);
const ad = bonjour.publish({
  name: process.env.SET_CONNECT_NAME || 'SET',
  type: 'set-connect',
  port,
  txt: { origin: service.origin },
});
ad.on('error', () => console.warn('Could not publish Bonjour service.'));
for (const event of ['SIGINT', 'SIGTERM'])
  process.once(event, () => {
    listener?.close();
    bonjour.unpublishAll(() => bonjour.destroy());
  });

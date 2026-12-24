// A closed test zone and Host-preserving HTTPS proxy. No external lookups,
// access logs, cache or fallback to a public domain.
import dgram from 'node:dgram';
import http from 'node:http';
import https from 'node:https';
import { readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';

const zone = /^(?:[0-9a-f]{32}\.)?(alpha|beta)\.example\.test$/;
const ip = Object.values(networkInterfaces()).flat().find(n => n.family === 'IPv4' && !n.internal).address;
const dns = dgram.createSocket('udp4');
dns.on('message', (q, client) => {
  if (q.length < 17 || q.readUInt16BE(4) !== 1) return;
  const labels = [];
  let offset = 12;
  while (q[offset]) {
    const count = q[offset++];
    if (count > 63 || offset + count >= q.length) return;
    labels.push(q.toString('ascii', offset, offset + count));
    offset += count;
  }
  if (offset + 5 > q.length) return;
  const ok = zone.test(labels.join('.'));
  const a = ok && q.readUInt16BE(offset + 1) === 1;
  const reply = Buffer.from(q.subarray(0, offset + 5));
  reply.writeUInt16BE(ok ? 0x8580 : 0x8583, 2);
  reply.fill(0, 6, 12);
  if (a) reply.writeUInt16BE(1, 6);
  const answer = Buffer.from([192, 12, 0, 1, 0, 1, 0, 0, 0, 1, 0, 4, ...ip.split('.').map(Number)]);
  dns.send(a ? Buffer.concat([reply, answer]) : reply, client.port, client.address);
});
dns.bind(53);

https.createServer({ key: readFileSync('/private/site.key'), cert: readFileSync('/private/site.crt') },
  (req, res) => {
    const host = req.headers.host;
    const name = zone.exec(host)?.[1];
    if (!name || host !== req.socket.servername) return res.writeHead(421).end();
    const forward = http.request({ hostname: name, port: 8790, path: req.url, method: req.method, headers: req.headers,
      agent: false }, upstream => {
      res.writeHead(upstream.statusCode, upstream.headers);
      upstream.pipe(res);
    });
    forward.on('error', () => { if (!res.headersSent) res.writeHead(503); res.end(); });
    res.on('close', () => forward.destroy());
    req.pipe(forward);
  }).listen(443);

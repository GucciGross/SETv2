// All child commands have fixed argument boundaries and bounded output.
// Never forward SQL errors, log messages, connection strings or key paths.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { Transform, Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createReadStream, createWriteStream } from 'node:fs';

export function run(cmd, args, input) {
  const result = spawnSync(cmd, args, { input, windowsHide: true, timeout: 60_000, maxBuffer: 2 ** 20 });
  if (result.status !== 0) throw Error('Check ' + cmd + ' and permission to run ' + args[0] + '.');
  return result.stdout.toString().trim();
}
export const docker = (...args) => run('docker', args);

export function collect(limit = 65536) {
  let content = '';
  const output = new Writable({
    write(chunk, _, done) {
      content += chunk.toString();
      done(content.length > limit ? Error('Unexpected metadata size.') : undefined);
    },
  });
  return { output, json: () => JSON.parse(content) };
}

// [program,...args] starts a child, while stream endpoints are local. Drain
// output under backpressure and require *every* pipeline stage to exit zero.
export async function pipe(...stages) {
  const children = [];
  const active = [];
  let previous;
  try {
    for (const stage of stages) {
      let input = stage,
        output = stage;
      if (Array.isArray(stage)) {
        const [command, ...args] = stage;
        const child = spawn(command, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
        children.push(child);
        active.push(
          new Promise((resolve, reject) => {
            const failure = () => reject(Error(command + ' did not complete.'));
            child.once('error', failure);
            child.once('close', (code) => (code === 0 ? resolve() : failure()));
          }),
        );
        input = child.stdin;
        output = child.stdout;
        if (!previous) input.end();
        if (stage === stages.at(-1)) output.resume();
      }
      if (previous) active.push(pipeline(previous, input));
      previous = output;
    }
    await Promise.all(active);
  } catch (error) {
    for (const child of children) if (child.exitCode === null) child.kill();
    throw error;
  }
}
export const input = (text) => Readable.from([Buffer.from(text)]);
export const sink = () =>
  new Writable({
    write(_, encoding, done) {
      done();
    },
  });
export function measure() {
  let bytes = 0;
  const hash = createHash('sha256');
  const stream = new Transform({
    transform(chunk, _, done) {
      hash.update(chunk);
      bytes += chunk.length;
      done(null, chunk);
    },
  });
  return { stream, finish: () => ({ bytes, sha256: hash.digest('hex') }) };
}

export async function encrypt(source, recipient, path) {
  const digest = measure();
  await pipe(
    source,
    digest.stream,
    ['age', '-r', recipient],
    createWriteStream(path, { mode: 0o600, flags: 'wx' }),
  );
  return digest.finish();
}
export async function decrypt(path, identity, output, expected) {
  const digest = measure();
  await pipe(createReadStream(path), ['age', '-d', '-i', identity], digest.stream, output);
  const { bytes, sha256 } = digest.finish();
  if (expected && (!bytes || bytes !== expected.bytes || sha256 !== expected.sha256))
    throw Error('Archive content mismatch.');
}

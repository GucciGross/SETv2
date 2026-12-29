// Executed in an offline, read-only helper with the server's own image.
// Only totals and one digest leave the helper. Paths and file data stay local.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { createInterface } from 'node:readline';

const root = '/app/data';
const references = new Map();
for await (const line of createInterface({ input: process.stdin })) {
  const [path, size, hash] = JSON.parse(line);
  if (!path.startsWith(root + '/') || !Number.isSafeInteger(size) || size < 0)
    throw Error('Invalid file record');
  references.set(path, { size, hash });
}

const digest = createHash('sha256');
let count = 0,
  bytes = 0,
  verified = 0;
async function scan(directory) {
  for (const name of (await readdir(directory)).sort()) {
    const path = directory + '/' + name;
    const info = await lstat(path);
    if (info.isDirectory()) {
      digest.update(JSON.stringify([path, 'directory']) + '\n');
      await scan(path);
    } else {
      if (!info.isFile()) throw Error('Unexpected volume entry');
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(path)) hash.update(chunk);
      const value = hash.digest('hex');
      const file = references.get(path);
      if (file) {
        if (file.size !== info.size || (file.hash && file.hash !== value))
          throw Error('File does not match database');
        references.delete(path);
        verified++;
      }
      bytes += info.size;
      count++;
      digest.update(JSON.stringify([path, info.size, value]) + '\n');
    }
  }
}
await scan(root);
if (references.size) throw Error('A referenced file is missing');
console.log(JSON.stringify({ count, bytes, verified, digest: digest.digest('hex') }));

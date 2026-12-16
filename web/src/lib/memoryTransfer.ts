// Shared by the open tab, the extension worker and the desktop vault plugin.
// The caller controls both the folder boundary and the credential for each pass.
export type Directory = FileSystemDirectoryHandle & {
  entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
  queryPermission(opts: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission(opts: { mode: 'readwrite' }): Promise<PermissionState>;
};
type Entry = { key: string; current: string; base: string };

export type NoteFile = {
  path: string;
  read: () => Promise<ArrayBuffer>;
  write: (before: string, after: string, check: () => void) => Promise<void>;
};
export type Call = <T = unknown>(command: unknown) => Promise<T>;

export async function sha(value: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('');
}

export function allowed(path: string) {
  return path.split('/').every((part) => !!part && !part.startsWith('.') && part !== 'node_modules');
}

export async function* folderNotes(dir: Directory, path = ''): AsyncGenerator<NoteFile> {
  for await (const [name, handle] of dir.entries()) {
    if (!allowed(name)) continue;
    if (handle.kind === 'directory') yield* folderNotes(handle as Directory, path + name + '/');
    else if (/\.(md|markdown)$/i.test(name)) {
      const file = handle as FileSystemFileHandle;
      const note: NoteFile = {
        path: path + name,
        async read() {
          const snapshot = await file.getFile();
          if (snapshot.size > 1024 * 1024) throw Error('File too large');
          return snapshot.arrayBuffer();
        },
        async write(before, after, check) {
          const out = await file.createWritable();
          try {
            await out.write(after);
            if ((await read(note)).raw !== before) throw Error('Changed file');
            check();
            await out.close();
          } catch (error) {
            await out.abort().catch(() => {});
            throw error;
          }
        },
      };
      yield note;
    }
  }
}

async function read(file: NoteFile) {
  const bytes = await file.read();
  if (bytes.byteLength > 1024 * 1024) throw Error('File too large');
  const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const prefix = raw.match(/^\uFEFF?(?:---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$))?/)?.[0] ?? '';
  const markdown = raw.slice(prefix.length).replace(/\r\n/g, '\n');
  if (!markdown.trim() || markdown.length > 200000 || markdown.includes('\0'))
    throw Error('Unsupported text');
  return { raw, prefix, markdown };
}

export async function syncNotes(
  files: AsyncIterable<NoteFile> | Iterable<NoteFile>,
  call: Call,
  check: () => void,
) {
  const { entries } = await call<{ entries: Entry[] }>({ op: 'list' });
  const prior = new Map(entries.map((e) => [e.key, e]));
  const issues: { key: string; reason: string }[] = [];
  for await (const file of files) {
    check();
    const key = await sha(file.path);
    const e = prior.get(key);
    prior.delete(key);
    try {
      const { raw, prefix, markdown } = await read(file);
      const local = await sha(markdown);
      if (e?.current === local) {
        if (e.base !== local) await call({ op: 'ack', key, expected: local });
      } else if (!e || e.current === e.base) {
        await call({
          op: 'put',
          key,
          title: file.path
            .split('/')
            .pop()!
            .replace(/\.(md|markdown)$/i, '')
            .slice(0, 160),
          markdown,
          expected: e?.base ?? null,
        });
      } else if (local === e.base) {
        const expected = e.current;
        const { markdown: next } = await call<{ markdown: string }>({ op: 'get', key, expected });
        if ((await sha(next)) !== expected) throw Error('Changed revision');
        await file.write(raw, prefix + (raw.includes('\r\n') ? next.replace(/\n/g, '\r\n') : next), check);
        if ((await sha((await read(file)).markdown)) !== expected) throw Error('Verify saved copy');
        await call({ op: 'ack', key, expected });
      } else issues.push({ key, reason: 'conflict' });
    } catch (error) {
      if ([401, 403].includes((error as { status: number }).status)) throw error;
      issues.push({ key, reason: 'error' });
    }
  }
  for (const key of prior.keys()) issues.push({ key, reason: 'missing' });
  await call({ op: 'report', issues: issues.slice(0, 5000) });
  return issues.length;
}

import { describe, expect, it } from 'vitest';
import { allowed, sha, syncNotes, type NoteFile } from './memoryTransfer';

describe('local memory sync', () => {
  it('keeps private folders and plugin settings out of Markdown scans', () => {
    expect(allowed('Miyo/Today.md')).toBe(true);
    for (const path of ['.obsidian/config.md', 'a/.private/x.md', 'node_modules/demo.md', '../x.md']) {
      expect(allowed(path)).toBe(false);
    }
  });

  it('recovers a dropped acknowledgement without writing the file twice', async () => {
    const path = 'Miyo/今日.md';
    const key = await sha(path);
    const base = await sha('Old');
    const current = await sha('New\nbody');
    const prefix = '\uFEFF---\r\nid: local\r\n---\r\n';
    let raw = prefix + 'Old';
    let writes = 0;
    const file: NoteFile = {
      path,
      read: async () => new TextEncoder().encode(raw).buffer,
      async write(before, next, check) {
        check();
        expect(before).toBe(raw);
        raw = next;
        writes++;
      },
    };
    const ops: string[] = [];
    let offline = true;
    const call = async (command: any): Promise<any> => {
      ops.push(command.op);
      if (command.op === 'list') return { entries: [{ key, base, current }] };
      if (command.op === 'get') return { markdown: 'New\nbody' };
      if (command.op === 'ack' && offline) throw Error('Lost response');
    };
    const run = () => syncNotes([file], call, () => {});
    expect(await run()).toBe(1);
    offline = false;
    expect(await run()).toBe(0);
    expect(writes).toBe(1);
    expect(raw).toBe(prefix + 'New\r\nbody');
    expect(ops).toEqual(['list', 'get', 'ack', 'report', 'list', 'ack', 'report']);
    raw = 'Other copy';
    expect(await run()).toBe(1);
    expect(ops.slice(-2)).toEqual(['list', 'report']);
    expect(raw).toBe('Other copy');
  });

  it('stops scanning when access is revoked', async () => {
    let reads = 0;
    const file = {
      path: 'Example.md',
      read: async () => {
        reads++;
        return new TextEncoder().encode('Sample').buffer;
      },
      write: async () => {
        throw Error('Unexpected write');
      },
    };
    const send = async ({ op }: any): Promise<any> => {
      if (op === 'list') return { entries: [] };
      throw Object.assign(Error('Revoked'), { status: 403 });
    };
    await expect(syncNotes([file, file], send, () => {})).rejects.toThrow('Revoked');
    expect(reads).toBe(1);
  });
});

import { expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { obsidian } from 'virtual:memory-addons';

const hash = value => createHash('sha256').update(value).digest('hex');

it('resumes a vault pairing on layout ready and limits writes to the selected folder', async () => {
  const module = {};
  const url = 'https://set.example.test';
  let content = '---\nlocal: true\n---\nNorth';
  const commands = [];
  const note = { path: 'Sky/Sun.md', stat: { size: 30 } };
  const pair = { origin: url, key: 'setmem_' + hash('fixture'), root: hash('test'), folder: 'Sky' };
  const transport = {
    request(endpoint, options, reply) {
      const req = new EventEmitter();
      req.end = raw => {
        expect(endpoint).toBe(url + '/api/memory-sync');
        expect(options.headers.Authorization).toBe('Bearer ' + pair.key);
        const { root, command } = JSON.parse(raw);
        expect(root).toBe(pair.root);
        commands.push(command);
        const res = Object.assign(new EventEmitter(), { statusCode: 200, setEncoding() {} });
        reply(res);
        res.emit('data', JSON.stringify({
          entries: [{ key: hash('Sun.md'), base: hash('North'), current: hash('South') }],
          markdown: 'South',
        }));
        res.emit('end');
      };
      return req;
    },
  };
  const api = { Plugin: class {}, PluginSettingTab: class {} };
  const timer = vi.fn();
  runInNewContext(obsidian, {
    SET_HOST: url, module, TextEncoder, TextDecoder, crypto, AbortSignal,
    window: { setInterval: timer },
    require: name => name === 'obsidian' ? api : transport,
  });
  const plugin = new module.exports();
  plugin.registerInterval = vi.fn();
  plugin.addSettingTab = vi.fn();
  plugin.app = {
    loadLocalStorage: () => [pair],
    workspace: { onLayoutReady: ready => ready() },
    vault: {
      getFiles: () => [note, { path: 'Sky/.hidden.md' }, { path: 'Sky Suite/a.md' }, { path: 'Elsewhere.md' }],
      readBinary: async file => {
        expect(file).toBe(note);
        return new TextEncoder().encode(content).buffer;
      },
      process: async (file, edit) => {
        expect(file).toBe(note);
        content = edit(content);
      },
    },
  };
  await plugin.onload();
  await vi.waitFor(() => expect(plugin.status.get(pair.root)).toContain('Synced'));
  expect(content).toBe('---\nlocal: true\n---\nSouth');
  expect(commands.map(c => c.op)).toEqual(['list', 'get', 'ack', 'report']);
  expect(commands.at(-1).issues).toEqual([]);
  expect(timer).toHaveBeenCalledWith(expect.any(Function), 30000);
  plugin.onunload();
  await plugin.run();
  expect(commands).toHaveLength(4);
});

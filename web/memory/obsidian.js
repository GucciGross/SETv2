const { Plugin, PluginSettingTab, Setting, Notice, TFolder } = require('obsidian');
const http = require('node:http');
const https = require('node:https');
import { newPair, host, transfer, checkReply } from './pair';
import { allowed } from '../src/lib/memoryTransfer';

const storageKey = 'set-memory-pairs-v1';

// Use the desktop transport so redirects cannot send credentials to another host.
function send(url, headers, body) {
  return new Promise((resolve, reject) => {
    const transport = url.startsWith('https:') ? https : http;
    const request = transport.request(
      url,
      { method: 'POST', headers, signal: AbortSignal.timeout(20000) },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (part) => {
          text += part;
        });
        res.on('error', reject);
        res.on('end', () => {
          try {
            resolve(checkReply(res.statusCode, text));
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    request.on('error', reject);
    request.end(body);
  });
}

function* notes(vault, folder) {
  const prefix = folder === '/' ? '' : folder + '/';
  for (const file of vault.getFiles()) {
    const path = file.path;
    if (!path.startsWith(prefix) || !allowed(path) || !/\.(md|markdown)$/i.test(path)) continue;
    yield {
      path: path.slice(prefix.length),
      read() {
        if (file.path !== path || file.stat.size > 1024 * 1024) throw Error('File moved or too large');
        return vault.readBinary(file);
      },
      async write(before, after, check) {
        await vault.process(file, (current) => {
          check();
          if (file.path !== path || current !== before) throw Error('File changed');
          return after;
        });
      },
    };
  }
}

class Preferences extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const view = this.containerEl;
    const plugin = this.plugin;
    view.empty();
    view.createEl('h2', { text: 'SET Memory' });
    view.createEl('p', {
      text:
        'Connect a folder to ' +
        host +
        '. Markdown changes sync both ways while this vault is open. Subfolders are included. Edits in SET change your files.',
    });
    plugin.labels.clear();
    for (const pair of plugin.pairs) {
      const setting = new Setting(view)
        .setName(pair.folder === '/' ? 'Entire vault' : pair.folder)
        .setDesc(plugin.status.get(pair.root) || 'Waiting for the first check…')
        .addButton((button) =>
          button.setButtonText('Forget folder').onClick(() => {
            plugin.pairs = plugin.pairs.filter((p) => p !== pair);
            plugin.persist();
            this.display();
          }),
        );
      plugin.labels.set(pair.root, setting);
    }
    view.createEl('p', {
      text: 'For Miyo, select its Markdown folder inside this vault. To revoke a connection and remove its copy, disconnect it in SET.',
    });
    let folder = '';
    let value = '';
    new Setting(view).setName('Folder').addDropdown((dropdown) => {
      dropdown.addOption('', 'Choose a folder').addOption('/', 'Entire vault');
      const folders = this.app.vault
        .getAllLoadedFiles()
        .filter((file) => file instanceof TFolder && allowed(file.path))
        .map((file) => file.path)
        .sort();
      for (const path of folders) dropdown.addOption(path, path);
      dropdown.onChange((path) => {
        folder = path;
      });
    });
    new Setting(view)
      .setName('Pairing code')
      .setDesc('Copy from Pages → Memory in SET.')
      .addText((field) => {
        field.inputEl.type = 'password';
        field.inputEl.autocomplete = 'off';
        field.onChange((text) => {
          value = text;
        });
      });
    new Setting(view).addButton((button) =>
      button
        .setButtonText('Connect and sync')
        .setCta()
        .onClick(async () => {
          button.setDisabled(true);
          try {
            if (!folder) throw Error('Choose a folder.');
            const pair = await newPair(value);
            const overlaps = plugin.pairs.some(
              (p) =>
                p.key === pair.key ||
                folder === '/' ||
                p.folder === '/' ||
                p.folder === folder ||
                p.folder.startsWith(folder + '/') ||
                folder.startsWith(p.folder + '/'),
            );
            if (overlaps) throw Error('This code or folder overlaps an existing connection.');
            plugin.pairs.push({ ...pair, folder });
            plugin.persist();
            this.display();
            void plugin.run();
          } catch (error) {
            new Notice(error.message);
            button.setDisabled(false);
          }
        }),
    );
  }
  hide() {
    this.plugin.labels.clear();
  }
}

module.exports = class MemoryPlugin extends Plugin {
  async onload() {
    this.active = true;
    this.status = new Map();
    this.labels = new Map();
    this.running = new Set();
    this.pairs = this.app.loadLocalStorage(storageKey) || [];
    this.addSettingTab(new Preferences(this.app, this));
    this.app.workspace.onLayoutReady(() => {
      if (!this.active) return;
      void this.run();
      this.registerInterval(window.setInterval(() => void this.run(), 30000));
    });
  }

  persist() {
    // Device-local, vault-scoped. Never save keys in the synced .obsidian directory.
    this.app.saveLocalStorage(storageKey, this.pairs);
  }

  async run() {
    for (const pair of this.pairs) {
      if (!this.active || !this.pairs.includes(pair) || this.running.has(pair.root)) continue;
      this.running.add(pair.root);
      const check = () => {
        if (!this.active || !this.pairs.includes(pair)) throw Error('Unpaired');
      };
      let status;
      try {
        status = await transfer(pair, notes(this.app.vault, pair.folder), send, check);
      } catch (error) {
        status = error.status ? error.message : 'Check SET and your network. Retrying automatically.';
      } finally {
        this.running.delete(pair.root);
      }
      this.status.set(pair.root, status);
      this.labels.get(pair.root)?.setDesc(status);
    }
  }

  onunload() {
    this.active = false;
  }
};

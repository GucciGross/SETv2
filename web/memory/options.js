import { links } from './store';
import { newPair, host, parseCode } from './pair';

const code = document.querySelector('#code');
const message = document.querySelector('[role=alert]');
const section = document.querySelector('section');
const options = { mode: 'readwrite' };
document.querySelector('#host').textContent = host;
const tell = (action, root) => chrome.runtime.sendMessage({ action, root }).catch(() => {});
const show = (e) => {
  message.textContent = e.message;
};

async function render() {
  const rows = await links();
  section.replaceChildren();
  for (const { folder, root, status } of rows) {
    const item = document.createElement('article');
    function add(tag, text) {
      const el = document.createElement(tag);
      el.textContent = text;
      item.append(el);
      return el;
    }
    add('strong', folder.name);
    add('p', status || 'Waiting for the first check…');
    if ((await folder.queryPermission(options)) !== 'granted') {
      add('button', 'Renew access').onclick = async () => {
        if ((await folder.requestPermission(options)) === 'granted') tell('sync');
      };
    }
    add('button', 'Forget folder').onclick = async () => {
      if (!confirm('Stop syncing this folder on this device? Your notes stay in SET.')) return;
      await links('remove', root);
      tell('remove', root);
      await render();
    };
    section.append(item);
  }
}

document.querySelector('form').onsubmit = async (e) => {
  e.preventDefault();
  const button = e.currentTarget.querySelector('button');
  button.disabled = true;
  message.textContent = '';
  try {
    const value = code.value;
    const key = parseCode(value);
    const folder = await window.showDirectoryPicker(options);
    if ((await folder.requestPermission(options)) !== 'granted')
      throw Error('Allow read and write access to sync.');
    for (const old of await links()) {
      if (
        old.key === key ||
        (await folder.resolve(old.folder)) !== null ||
        (await old.folder.resolve(folder)) !== null
      ) {
        throw Error('This code or folder overlaps an existing connection. Check it before pairing again.');
      }
    }
    if (
      !confirm(
        'Sync Markdown files in “' +
          folder.name +
          '” and its subfolders with ' +
          host +
          '? SET edits will change these files.',
      )
    )
      return;
    await links('add', { ...(await newPair(value)), folder });
    code.value = '';
    await render();
    tell('sync');
  } catch (e) {
    if (e.name !== 'AbortError') show(e);
  } finally {
    button.disabled = false;
  }
};

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.action === 'refresh') void render().catch(show);
});
void render().catch(show);

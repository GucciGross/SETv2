import { links } from './store';
import { checkReply, transfer } from './pair';
import { folderNotes } from '../src/lib/memoryTransfer';

const alarm = 'set-folders';
const removed = new Set();
const running = new Set();

async function send(url, headers, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body,
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(20000),
  });
  return checkReply(res.status, await res.text());
}

async function sync(pair) {
  const { folder, root } = pair;
  if (running.has(root) || removed.has(root)) return;
  running.add(root);
  let status;
  try {
    if ((await folder.queryPermission({ mode: 'readwrite' })) !== 'granted') {
      status = 'Renew folder access here to resume.';
    } else {
      status = await transfer(pair, folderNotes(folder), send, () => {
        if (removed.has(root)) throw Error('Unpaired');
      });
    }
  } catch (e) {
    status = e.status ? e.message : 'Check the folder and connection. Retrying automatically.';
  } finally {
    running.delete(root);
  }
  await links('status', { root, status });
}

async function run() {
  const pairs = await links();
  for (const pair of pairs) await sync(pair);
  const current = await links();
  const issue = current.some((p) => p.status && !p.status.endsWith(' · Synced'));
  await chrome.action.setBadgeText({ text: issue ? '!' : '' });
  chrome.runtime.sendMessage({ action: 'refresh' }).catch(() => {});
}
async function schedule() {
  if (!(await chrome.alarms.get(alarm))) await chrome.alarms.create(alarm, { periodInMinutes: 1 });
  await run();
}

chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name === alarm) void run();
});
chrome.runtime.onStartup.addListener(schedule);
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') void chrome.runtime.openOptionsPage();
  void schedule();
});
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.action === 'remove') removed.add(msg.root);
  if (msg.action === 'sync' || msg.action === 'remove') void schedule();
});

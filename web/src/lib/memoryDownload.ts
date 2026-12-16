import { strToU8, zipSync } from 'fflate';
import { worker, options, obsidian } from 'virtual:memory-addons';
import page from '../../memory/options.html?raw';

export async function downloadAddon(mode: 'extension' | 'obsidian') {
  const { protocol, hostname, origin } = location;
  if (protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(hostname)) {
    throw Error('Use HTTPS to connect this device.');
  }
  const script = (source: string) => strToU8('const SET_HOST = ' + JSON.stringify(origin) + ';\n' + source);
  const manifest = (data: object) =>
    strToU8(
      JSON.stringify(
        {
          name: 'SET Memory',
          version: '1.0.0',
          description: 'Sync selected Markdown folders with ' + origin + '.',
          ...data,
        },
        null,
        2,
      ),
    );
  const files: Record<string, Uint8Array> = {};
  if (mode === 'extension') {
    files['manifest.json'] = manifest({
      manifest_version: 3,
      minimum_chrome_version: '122',
      permissions: ['alarms'],
      host_permissions: [protocol + '//' + hostname + '/*'],
      background: { service_worker: 'worker.js' },
      action: { default_title: 'SET Memory' },
      options_page: 'options.html',
      icons: { '128': 'icon.png' },
    });
    files['worker.js'] = script(worker);
    files['options.js'] = script(options);
    files['options.html'] = strToU8(page);
    const icon = await fetch('/icon-192.png');
    if (!icon.ok) throw Error('Cannot download the extension icon. Try again.');
    files['icon.png'] = new Uint8Array(await icon.arrayBuffer());
  } else {
    files['set-memory/manifest.json'] = manifest({
      id: 'set-memory',
      minAppVersion: '1.8.7',
      author: 'SET',
      isDesktopOnly: true,
    });
    files['set-memory/main.js'] = script(obsidian);
  }
  const data = zipSync(files);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([new Uint8Array(data)], { type: 'application/zip' }));
  link.download = mode === 'obsidian' ? 'set-memory-obsidian.zip' : 'set-memory-browser.zip';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

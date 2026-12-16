"""Exercise the signed-in download and the real Chromium extension with a synthetic sandbox folder."""
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import time
from uuid import uuid4
from zipfile import ZipFile

from playwright.sync_api import sync_playwright

if os.environ.get('SET_DISPOSABLE_TEST') != '1':
    raise SystemExit('Only run on an isolated disposable SET instance.')
port = int(os.environ['SET_TEST_PORT'])
assert 0 < port <= 65535
base = f'http://127.0.0.1:{port}'


def exercise(pw, root):
    api = pw.request.new_context(base_url=base)
    token = ''

    def request(method, path, data=None):
        res = api.fetch('/api' + path, method=method, data=data, max_redirects=0,
                        headers={'authorization': 'Bearer ' + token} if token else {})
        assert res.ok, (path, res.status)
        return res.json()

    assert request('GET', '/ready')['ok']
    user = request('POST', '/auth/register', {
        'name': 'Test editor', 'email': str(uuid4()) + '@example.test', 'password': str(uuid4()),
    })
    token = user['token']
    space = request('POST', '/spaces', {'name': 'Synthetic sky atlas'})['space']['id']
    path = '/spaces/' + space + '/memory-links'
    browser = pw.chromium.launch()
    p = browser.new_page(viewport={'width': 375, 'height': 812})
    p.add_init_script("localStorage.setItem('set_token'," + json.dumps(token) + ")")
    p.goto(base + '/app/space/' + space + '/pages')

    def click(name):
        p.get_by_role('button', name=name, exact=True).click()

    click('Skip setup')
    click('Continue without AI')
    click('Memory')
    for provider, mode, method in [('obsidian', 'plugin', 'Obsidian plugin'),
                                   ('miyo', 'extension', 'Chrome or Edge extension')]:
        click('Connect a source')
        p.locator('dialog[open] select').first.select_option(provider)
        p.get_by_label('Connection name').fill('Atlas ' + provider)
        click('Set up ' + method)
        with p.expect_download() as dl:
            click('Download ' + mode)
        code = p.get_by_label('Pairing code').input_value()
        with ZipFile(dl.value.path()) as package:
            assert all(code.split()[1].encode() not in package.read(name) for name in package.namelist())
            package.extractall(root / mode)
        assert p.locator('dialog[open]').evaluate('el => el.scrollWidth <= el.clientWidth + 1')
        click('All connections')
    browser.close()
    print('PASS mobile setup and downloads without credentials')
    ext = str(root / 'extension')

    def launch():
        return pw.chromium.launch_persistent_context(
            root / 'profile', channel='chromium', headless=True,
            args=['--disable-extensions-except=' + ext, '--load-extension=' + ext],
        )

    def change(value):
        current = request('GET', note)
        request('PATCH', note, {'markdown': value, 'revision': current['revision']})

    def last_check():
        return next(row['checkedAt'] for row in request('GET', path)['links'] if row['mode'] == 'extension')

    def verify(value, previous):
        for _ in range(90):
            if last_check() != previous:
                break
            time.sleep(1)
        else:
            raise AssertionError('No background check')
        tab = context.new_page()
        tab.goto(url)
        assert tab.evaluate("""async () => {
            const dir = await navigator.storage.getDirectory();
            return (await (await dir.getFileHandle('Sun.md')).getFile()).text();
        }""") == value
        context.close()

    context = launch()
    worker = context.service_workers[0] if context.service_workers else context.wait_for_event('serviceworker')
    url = worker.url.replace('worker.js', 'options.html')
    tab = context.new_page()
    tab.goto(url)
    tab.on('dialog', lambda dialog: dialog.accept())
    # Use only the test profile's origin-private filesystem. Never select a real user's folder.
    tab.evaluate("""async () => {
        window.showDirectoryPicker = () => navigator.storage.getDirectory();
        const dir = await navigator.storage.getDirectory();
        const file = await dir.getFileHandle('Sun.md', {create: true});
        const out = await file.createWritable();
        await out.write('Sun');
        await out.close();
    }""")
    tab.locator('#code').fill(code)
    tab.get_by_role('button', name='Choose folder').click()
    tab.locator('article').filter(has_text='Synced').wait_for()
    for page in context.pages:
        if page.url.startswith('chrome-extension:'):
            page.close()
    link = next(row['id'] for row in request('GET', path)['links'] if row['mode'] == 'extension')
    note_id = request('GET', path + '/' + link + '/notes')['notes'][0]['id']
    note = '/spaces/' + space + '/memory-notes/' + note_id
    assert request('GET', note)['markdown'] == 'Sun'
    change('Soleil')
    verify('Soleil', last_check())
    print('PASS two-way sync with all SET and settings tabs closed')
    change('Sunrise')
    previous = last_check()
    context = launch()
    verify('Sunrise', previous)
    print('PASS automatic resume on browser restart')
    api.dispose()


with TemporaryDirectory() as tmp, sync_playwright() as playwright:
    exercise(playwright, Path(tmp))

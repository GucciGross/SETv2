"""Loopback-only Studio library checks with simulated uploads and delayed reads."""
import os
import re
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
assert urlsplit(base).hostname in {'localhost', '127.0.0.1'}
space = '10000000-0000-4000-8000-000000000004'
root = base + '/app/space/' + space + '/h5p'
prefix = '/api/spaces/' + space + '/h5p/'
example = dict(id='demo', title='Desk handover', publishedRevision=1, draftRevision=1,
               library='H5P.Blanks 1.14', updatedAt='2026-04-27T12:00:00.000Z')
library = dict(title='Fill in the Blanks', machineName='H5P.Blanks', majorVersion=1, minorVersion=14,
               patchVersion=0, usable=True, summary='Complete the missing words in a sentence.')


def check(browser, width, role):
    editor = role != 'viewer'
    owner = role == 'owner'
    page = browser.new_page(viewport=dict(width=width, height=820), service_workers='block', reduced_motion='reduce')
    page.add_init_script("localStorage.setItem('set_token','fixture-only');localStorage.setItem('set_theme','" +
                         ('dark' if width > 400 else 'light') + "')")
    # WebKit may omit file bytes from intercepted multipart requests. Check
    # the browser's outgoing File and ID together before transport.
    page.add_init_script("""window.sentFiles = [];
        const send = window.fetch;
        window.fetch = async (path, options) => {
          if (String(path).endsWith('/h5p/import')) {
            window.sentFiles.push([options.body.get('requestId'), await options.body.get('files').text()]);
          }
          return send(path, options);
        };""")
    page.route_web_socket('**/*', lambda socket: None)
    errors, held, uploads, requests, checks, catalogs = [], [], [], [], [], []
    page.on('pageerror', lambda e: errors.append(e.name))

    phase = 'offline'

    def route(r):
        req = r.request
        url = urlsplit(req.url)
        if not req.url.startswith(base + '/'):
            return r.abort()
        if not url.path.startswith('/api/'):
            return r.continue_()
        if url.path == prefix + 'status':
            return r.fulfill(json=dict(ready=True, canEdit=editor, canInstall=owner, installed=[library],
                                       bundle=dict(missing=[], contentTypes=1, libraries=3)))
        if url.path == prefix + 'activities' and req.method == 'GET':
            if phase == 'offline':
                return r.fulfill(status=503)
            if phase == 'loading':
                held.append(r)
                return page.evaluate('window.listRequested = true')
            params = parse_qs(url.query)
            requests.append(params)
            activities = [] if params.get('search') else [example]
            return r.fulfill(json=dict(activities=activities, total=len(activities), canEdit=editor))
        if url.path == prefix + 'catalog':
            catalogs.append(True)
            if len(catalogs) == 1:
                return r.fulfill(status=503)
            return r.fulfill(json=dict(catalog=dict(libraries=[library])))
        if url.path == prefix + 'libraries':
            assert owner
            checks.append(req.post_data_json)
            return r.fulfill(json={'verified': True, 'changed': []})
        if url.path == prefix + 'import':
            assert editor
            request_id, content = page.evaluate('window.sentFiles.at(-1)')
            assert re.fullmatch('[a-f0-9-]{36}', request_id) and content == 'sample-package'
            uploads.append(request_id)
            if len(uploads) == 1:
                return r.fulfill(status=422, json={'error': 'This package has no editable activity.'})
            if len(uploads) == 2:
                return r.fulfill(status=503)
            return r.fulfill(json={'activity': example})
        if url.path == '/api/h5p/activities/demo':
            return r.fulfill(status=503)
        assert req.method == 'GET'
        return r.fulfill(json={
            'user': dict(id='pat', name='Pat', email='pat@example.invalid', onboarding={'welcomed': True}, mascot={'enabled': False}),
            'spaces': [dict(id=space, name='Field Guide', kind='team', role=role)],
            'pages': [], 'notifications': [], 'settings': {}, 'notebooks': [], 'subjects': [], 'databases': [],
            'presets': [], 'providers': [], 'agents': {'set_guide': {'name': 'set_guide', 'description': 'Guide'}}, 'version': '1.0',
        })

    page.route('**/*', route)
    page.goto(root, wait_until='domcontentloaded')
    studio = page.get_by_role('region', name='H5P Studio')
    expect(studio).to_be_visible(timeout=60000)

    def capture(name):
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert studio.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
        assert studio.get_by_role('searchbox').bounding_box()['width'] >= 160
        if folder := os.getenv('SET_DESIGN_SCREENSHOTS'):
            Path(folder).mkdir(parents=True, exist_ok=True)
            page.screenshot(path=Path(folder) / f'studio-{name}-{width}.png', animations='disabled')

    def button(name):
        return studio.get_by_role('button', name=name, exact=True)

    expect(button('Retry')).to_be_visible()
    expect(studio.get_by_text('Loading activities…')).to_have_count(0)
    phase = 'loading'
    button('Retry').click()
    page.wait_for_function('() => window.listRequested')
    expect(studio.get_by_text('Loading activities…')).to_be_visible()
    capture('loading')
    phase = 'ready'
    initial = [] if editor else [example]
    held.pop().fulfill(json=dict(activities=initial, total=len(initial), canEdit=editor))
    if editor:
        expect(studio.get_by_text('No activities yet')).to_be_visible()
        expect(button('Create activity')).to_be_enabled()
        capture('empty')
    else:
        expect(studio.get_by_role('heading', name=example['title'])).to_be_visible()
        expect(button('Create activity')).to_have_count(0)
        expect(button('Import .h5p')).to_have_count(0)
        expect(studio.get_by_label('Activity status')).to_have_count(0)
    field = studio.get_by_role('searchbox')
    field.fill('nothing')
    expect(studio.get_by_text('No matching activities')).to_be_visible()
    button('Content types').click()
    button('Retry').click()
    expect(field).to_have_value('')
    expect(studio.get_by_text('Ready 1.14.0')).to_be_visible()
    expect(button('Verify type')).to_have_count(int(owner))
    field.fill('nothing')
    button('Clear search').click()
    if owner:
        button('Verify type').click()
        expect(studio.get_by_text('Fill in the Blanks verified.')).to_be_visible()
        assert checks == [dict(machineName='H5P.Blanks')]
    studio.get_by_role('button', name=re.compile('^Activities')).click()
    expect(field).to_have_value('nothing')
    button('Clear filters').click()
    expect(studio.get_by_role('heading', name=example['title'])).to_be_visible()
    capture('ready')
    if editor:
        upload = studio.get_by_label('Import H5P package', exact=True)
        sample = dict(name='activity.h5p', mimeType='application/zip', buffer=b'sample-package')
        upload.set_input_files(dict(sample, name='wrong.pdf'))
        expect(button('Choose another file')).to_be_visible()
        assert uploads == []
        upload.set_input_files(sample)
        expect(studio.get_by_text('This package has no editable activity.')).to_be_visible()
        expect(button('Retry import')).to_have_count(0)
        capture('rejected')
        upload.set_input_files(sample)
        expect(button('Retry import')).to_be_enabled()
        expect(button('Import .h5p')).to_be_disabled()
        capture('retry')
        button('Retry import').click()
        expect(page).to_have_url(root + '/demo')
        assert len(uploads) == 3 and uploads[0] != uploads[1] == uploads[2]
        expect(page.get_by_role('link', name='Back to Studio')).to_be_visible()
    assert not errors, errors
    page.close()


with sync_playwright() as p:
    chrome = p.chromium.launch()
    check(chrome, 1360, 'owner')
    check(chrome, 360, 'viewer')
    chrome.close()
    webkit = p.webkit.launch()
    check(webkit, 320, 'editor')
    webkit.close()
    print('PASS Studio roles, filters, loading, rejected files and import retries')

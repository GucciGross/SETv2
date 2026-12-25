"""Loopback only. Tokens, clips, device status and clipboard are browser fixtures."""
import os
from pathlib import Path
from urllib.parse import urlsplit, unquote

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
assert urlsplit(base).hostname in {'localhost', '127.0.0.1'}
space = '10000000-0000-4000-8000-000000000004'
other = '10000000-0000-4000-8000-000000000003'
root = base + '/app/space/' + space + '/settings?tab='


def check(browser, role, width, manage=False):
    owner = role == 'owner'
    can_pair = owner or manage
    allowed = ['companion', 'clip'] if manage else []
    state = dict(offline=True, health_down=True, fail_save=True, days=90, stopped=0)
    changes, errors, issued, removed, clips = [], [], [], [], []
    tokens = [dict(id='old', name='Old bookmark', created_at='2026-01-10', spaceId=None)]
    page = browser.new_page(viewport=dict(width=width, height=850), service_workers='block', reduced_motion='reduce')
    page.on('pageerror', lambda e: errors.append(e.name))
    page.add_init_script("""localStorage.setItem('set_token', 'fixture-only');
        Object.defineProperty(navigator, 'clipboard', {value: {writeText: async () => {throw Error()}}})""")
    page.route_web_socket('**/*', lambda socket: None)

    def route(r):
        req = r.request
        url = urlsplit(req.url)
        path = url.path
        if not req.url.startswith(base + '/'):
            return r.abort()
        if not path.startswith('/api/'):
            return r.continue_()
        if path == '/api/clip':
            assert req.headers.get('authorization') == 'Bearer fixture-clip-only'
            clips.append(req.post_data_json)
            return r.fulfill(json={'ok': True})
        if path == '/api/users/clip-tokens':
            if state['offline']:
                return r.fulfill(status=503)
            if req.method == 'POST':
                issued.append(req.post_data_json)
                item = dict(id='new', created_at='2026-03-10', **req.post_data_json)
                tokens.insert(0, item)
                return r.fulfill(json={'token': dict(item, plaintext='fixture-clip-only')})
            return r.fulfill(json={'tokens': tokens})
        if path == '/api/users/clip-tokens/new' and req.method == 'DELETE':
            removed.append('new')
            tokens.pop(0)
            return r.fulfill(json={'ok': True})
        if path.endswith('/companion/health'):
            if state['health_down']:
                return r.fulfill(status=503)
            return r.fulfill(json={'companions': []})
        if path.endswith('/companion/tokens'):
            assert can_pair
            if req.method == 'POST':
                issued.append(req.post_data_json)
                return r.fulfill(json={'token': {'id': 'demo', 'token': 'fixture-pair-only'}})
            return r.fulfill(json={'tokens': []})
        if path.endswith('/companion/stop'):
            assert can_pair
            state['stopped'] += 1
            return r.fulfill(status=503)
        if path.endswith('/settings') and req.method == 'PATCH':
            assert owner
            changes.append(req.post_data_json)
            if state['fail_save']:
                return r.fulfill(status=503)
            state['days'] = req.post_data_json['settings']['captures']['retentionDays']
            return r.fulfill(json={'ok': True})
        return r.fulfill(json={
            'user': {'id': 'example', 'name': 'Pat', 'email': 'pat@example.invalid',
                     'onboarding': {'welcomed': True}, 'mascot': {'enabled': False}},
            'spaces': [dict(id=other, name='Old project', role='owner', kind='team'),
                       dict(id=space, name='Field Guide', kind='team', role=role, permissions=allowed)],
            'settings': {'captures': {'retentionDays': state['days']}}, 'pages': [], 'notifications': [],
            'notebooks': [], 'subjects': [], 'databases': [], 'presets': [], 'providers': [], 'agents': {'set_guide': {'name': 'set_guide', 'description': 'Guide'}},
            'version': '1.0',
        })

    def capture(label, panel):
        assert panel.evaluate('el=>el.scrollWidth<=el.clientWidth+1')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        if folder := os.getenv('SET_DESIGN_SCREENSHOTS'):
            Path(folder).mkdir(parents=True, exist_ok=True)
            page.screenshot(path=Path(folder) / f'{label}-{width}.png', animations='disabled')

    page.route('**/*', route)
    page.goto(root + 'clipper', wait_until='domcontentloaded')
    clipper = page.get_by_role('region', name='Web clipper')
    expect(clipper.get_by_role('alert')).to_contain_text('Couldn’t load tokens', timeout=55000)
    expect(clipper).not_to_contain_text('No active tokens.')
    state['offline'] = False
    clipper.get_by_role('button', name='Try again').click()
    expect(clipper).to_contain_text('Old bookmark')
    expect(clipper).to_contain_text('first available workspace')
    create = clipper.get_by_role('button', name='Create clip token')
    expect(create).to_have_count(int(can_pair))
    capture('clipper', clipper)
    if can_pair:
        clipper.get_by_label('Token name').fill('Workshop laptop')
        create.click()
        bookmark = clipper.get_by_role('link', name='Clip to SET · Field Guide')
        expect(bookmark).to_be_visible()
        assert issued == [dict(name='Workshop laptop', spaceId=space)]
        href = unquote(bookmark.get_attribute('href'))
        assert href.startswith('javascript:') and space in href and other not in href
        # Run the generated bookmarklet on synthetic text with /api/clip intercepted.
        page.evaluate("""() => {
            const node = document.createElement('div')
            node.innerText = 'Field guide example'
            document.body.appendChild(node)
            const range = document.createRange()
            range.selectNodeContents(node)
            const selection = window.getSelection()
            selection.removeAllRanges()
            selection.addRange(range)
        }""")
        with page.expect_response('**/api/clip') as saved:
            page.evaluate(href.removeprefix('javascript:'))
        assert saved.value.ok and len(clips) == 1
        assert clips[0]['spaceId'] == space
        assert clips[0]['text'] == 'Field guide example'
        clipper.get_by_role('button', name='Copy token').click()
        expect(clipper.get_by_role('alert')).to_contain_text('copy it manually')
        clipper.get_by_role('button', name='Hide token').click()
        expect(bookmark).to_have_count(0)
        assert 'fixture-clip-only' not in page.content()
        revoke = clipper.get_by_role('button', name='Revoke Workshop laptop')
        revoke.click()
        page.get_by_role('dialog').get_by_role('button', name='Cancel', exact=True).click()
        assert not removed
        revoke.click()
        page.get_by_role('dialog').get_by_role('button', name='Revoke token').click()
        expect(revoke).to_have_count(0)
        assert removed == ['new']

    page.goto(root + 'companion', wait_until='domcontentloaded')
    companion = page.get_by_role('region', name='Companion', exact=True)
    expect(companion.get_by_role('alert')).to_contain_text('Couldn’t check devices.')
    expect(companion).not_to_contain_text('No paired devices.')
    state['health_down'] = False
    companion.get_by_role('button', name='Try again').click()
    expect(companion).to_contain_text('No paired devices.')
    expect(companion.get_by_role('link', name='Capture history')).to_have_attribute('href', f'/app/space/{space}/captures')
    retention = companion.get_by_role('combobox', name='Keep captures')
    expect(retention).to_have_count(int(owner))
    expect(companion.get_by_role('button', name='Create token')).to_have_count(int(can_pair))
    stop = companion.get_by_role('button', name='Stop pending work')
    expect(stop).to_have_count(int(can_pair))
    capture('companion', companion)
    if owner:
        expect(retention).to_have_value('90')
        retention.select_option('7')
        expect(companion).to_contain_text('next capture deletes screenshots')
        assert not changes
        save = companion.get_by_role('button', name='Save retention')
        save.click()
        expect(companion.get_by_role('alert')).to_contain_text('Couldn’t confirm retention')
        expect(retention).to_have_value('7')
        assert state['days'] == 90
        state['fail_save'] = False
        save.click()
        expect(companion).to_contain_text('Capture retention saved.')
        assert changes == [{'settings': {'captures': {'retentionDays': 7}}}] * 2
    if can_pair:
        stop.click()
        expect(companion.get_by_role('alert')).to_contain_text('Ctrl+C')
        assert state['stopped'] == 1
        companion.get_by_label('Device name').fill('Design laptop')
        companion.get_by_role('button', name='Create token', exact=True).click()
        expect(companion.get_by_label('New pairing token')).to_have_value('fixture-pair-only')
        assert issued[-1] == {'name': 'Design laptop'}
        companion.get_by_role('button', name='Hide token').click()
        assert 'fixture-pair-only' not in page.content()
    else:
        assert not changes and not issued and not removed and not state['stopped']
    assert not errors, errors
    page.close()


with sync_playwright() as p:
    browser = p.chromium.launch()
    check(browser, 'owner', 1320)
    check(browser, 'viewer', 320)
    check(browser, 'viewer', 360, manage=True)
    browser.close()
    print('PASS workspace-bound clips, revoked tokens, owner retention, delegated devices and viewer controls')

"""Dashboard pairing, with a synthetic phone and no live invitations or external requests."""
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
assert urlsplit(base).hostname in ('localhost', '127.0.0.1')
space = '10000000-0000-4000-8000-000000000001'
device = '20000000-0000-4000-8000-000000000002'
endpoint = '/api/spaces/' + space + '/connect'
server = dict(v=1, local='', remote='https://desk.example.test', relay='', key='1' * 64)


def exercise(browser, width):
    page = browser.new_page(viewport=dict(width=width, height=800), reduced_motion='reduce', service_workers='block')
    page.route_web_socket('**/*', lambda socket: None)
    state = dict(devices=[], server=server, pending=False, online=False)
    held, writes, errors = [], [], []
    failure, ttl, lose = 'hold', 120, False
    page.on('pageerror', lambda error: errors.append(str(error)))

    def transport(route):
        req, url = route.request, urlsplit(route.request.url)
        if url.netloc != urlsplit(base).netloc:
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.continue_()
        if url.path == endpoint and req.method == 'GET':
            if failure == 'hold':
                held.append(route)
                return
            return route.fulfill(status=failure or 200, json={} if failure else state)
        if url.path.startswith(endpoint):
            writes.append((req.method, url.path[len(endpoint):], req.post_data_json if req.post_data else None))
            if url.path == endpoint and req.method == 'POST':
                state['pending'] = True
                if lose:
                    return route.fulfill(status=503, json={})
                return route.fulfill(json=dict(qr=dict(server, ticket='2' * 64), code='00000000', ttl=ttl))
            if url.path == endpoint + '/invite' and req.method == 'DELETE':
                state['pending'] = False
            elif url.path == endpoint + '/devices/' + device + '/intelligence' and req.method == 'PATCH':
                state['devices'][0]['full_intelligence'] = req.post_data_json['full']
            elif url.path == endpoint + '/devices/' + device and req.method == 'DELETE':
                state['devices'] = []
            else:
                errors.append('Unexpected request to phone access')
            return route.fulfill(json=dict(ok=True))
        return route.fulfill(json=dict(settings=dict(surfaces=dict(paths=True)), tasks=[], pages=[], paths=[],
            subjects=[], members=[], presets=[], providers=[], databases=[], notebooks=[], notifications=[],
            connections=[], available=False, brief=dict(next=[])))

    page.route('**/*', transport)
    page.goto(base + '/scripts/fixtures/copilot-controls.html?dashboard=1&viewer=1', wait_until='domcontentloaded')
    opener = page.get_by_role('button', name='Connect iPhone')
    expect(opener).to_be_visible(timeout=50000)
    dialog = page.get_by_role('dialog', name='SET Connect')
    button = lambda name: dialog.get_by_role('button', name=name, exact=True)
    issue = button('Show QR and code')
    empty = dialog.get_by_text('No phones paired yet.')

    def capture(name):
        assert dialog.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
        if folder := os.getenv('SET_DESIGN_SCREENSHOTS'):
            Path(folder).mkdir(parents=True, exist_ok=True)
            page.screenshot(path=Path(folder) / f'phones-{name}-{width}.png')

    with page.expect_request(lambda req: urlsplit(req.url).path == endpoint):
        # A native dialog restores the previously focused element after Escape.
        opener.press('Enter')
    expect(dialog.get_by_text('Checking trusted devices…')).to_be_visible()
    expect(empty).to_have_count(0)
    capture('loading')
    failure = 503
    for request in held:
        request.fulfill(status=failure, json={})
    expect(dialog.get_by_role('alert')).to_contain_text('Couldn’t load trusted devices')
    expect(empty).to_have_count(0)
    expect(issue).to_have_count(0)
    capture('offline')
    failure = 403
    button('Retry').click()
    expect(dialog.get_by_role('alert')).to_contain_text('Sign in directly')
    expect(issue).to_have_count(0)
    capture('restricted')
    assert not writes
    failure = None
    button('Retry').click()
    expect(empty).to_be_visible()
    full = dialog.get_by_label('Full Intelligence for this invitation')
    expect(full).not_to_be_checked()
    capture('empty')
    lose = True
    issue.click()
    expect(button('Replace invitation')).to_be_enabled()
    expect(dialog.get_by_role('alert')).to_contain_text('Couldn’t confirm the change')
    assert writes == [('POST', '', dict(full=False))]
    capture('unconfirmed')
    lose = False
    full.check()
    button('Replace invitation').click()
    cancel = button('Cancel invitation')
    expect(cancel).to_be_visible()
    assert writes[-1] == ('POST', '', dict(full=True))
    expect(dialog.get_by_text('0000 0000')).to_be_visible()
    cancel.click()
    expect(full).not_to_be_checked()
    assert writes[-1] == ('DELETE', '/invite', None)
    ttl = 1
    issue.click()
    expect(dialog.get_by_text('Code expired.', exact=False)).to_be_visible()
    expect(dialog.get_by_text('0000 0000')).to_have_count(0)
    state['pending'], ttl = False, 120
    button('Refresh devices').click()
    expect(issue).to_be_enabled()
    issue.click()
    expect(cancel).to_be_visible()
    state['pending'] = False
    state['devices'] = [dict(id=device, label='Study phone', last_seen='2026-06-02T11:00:00Z', full_intelligence=False)]
    phone = dialog.get_by_role('group', name='Study phone')
    expect(phone).to_be_visible(timeout=9000)
    expect(cancel).to_have_count(0)
    expect(dialog.get_by_text('0000 0000')).to_have_count(0)
    capture('paired')
    access = phone.get_by_role('checkbox')
    # This checkbox only reflects confirmed server state after the follow-up read.
    access.click()
    expect(access).to_be_checked()
    assert writes[-1] == ('PATCH', '/devices/' + device + '/intelligence', dict(full=True))
    button('Sign out').click()
    button('Cancel').press('Enter')
    assert len(state['devices']) == 1
    button('Sign out').press('Enter')
    button('Confirm sign out').press('Enter')
    expect(empty).to_be_visible()
    expect(dialog.get_by_text('Access revoked.')).to_be_visible()
    capture('revoked')
    assert writes[-1] == ('DELETE', '/devices/' + device, None)
    page.keyboard.press('Escape')
    expect(dialog).not_to_be_visible()
    expect(opener).to_be_focused()
    assert not errors, errors
    page.close()


with sync_playwright() as p:
    for engine, width in ((p.chromium, 1360), (p.webkit, 320)):
        browser = engine.launch()
        exercise(browser, width)
        browser.close()
        print('PASS', engine.name, 'phone access, retry, restricted, replacement, expiry, permissions and sign-out')

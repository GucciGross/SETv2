"""Touch and keyboard checks for the real PageView with synthetic API, clipboard and sockets."""
import os
import re
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a disposable loopback Vite server')
space = '10000000-0000-4000-8000-000000000001'
note = {'id': '30000000-0000-4000-8000-000000000001', 'title': 'Lab tour', 'space_id': space,
        'markdown': 'Orientation material. ' * 100, 'updated_at': '2026-01-12'}
shares = [{'id': str(i), 'token': f'abc{i:07}', 'view_count': i} for i in range(20)]
errors, writes = [], []


def transport(route):
    request = route.request
    url = urlparse(request.url)
    if url.netloc != urlparse(base).netloc:
        return route.abort()
    if not url.path.startswith('/api/'):
        return route.continue_()
    if request.method == 'DELETE':
        writes.append(url.path)
        shares[0]['revoked_at'] = '2026-01-12'
        return route.fulfill(json={'ok': True})
    if url.path.endswith('/shares'):
        return route.fulfill(json={'shares': shares})
    route.fulfill(json={
        'user': {'id': 'editor', 'name': 'Editor', 'email': 'editor@example.invalid',
                 'onboarding': {'welcomed': True}, 'mascot': {'enabled': False}},
        'spaces': [{'id': space, 'name': 'Course', 'kind': 'team', 'role': 'editor'}],
        'page': note, 'pages': [note], 'settings': {'surfaces': {'wandgx': True}},
        'backlinks': [], 'outgoing': [], 'mentions': [], 'comments': [], 'notebooks': [], 'databases': [],
        'subjects': [], 'notifications': [], 'providers': [], 'presets': [], 'members': [], 'available': False,
        'checkpoints': [], 'activities': [], 'total': 0,
        'agents': {'set_guide': {'name': 'set_guide', 'description': 'Guide'}}, 'version': '1.0',
    })


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    page = browser.new_page(viewport={'width': 375, 'height': 844}, has_touch=True, is_mobile=True,
                            reduced_motion='reduce', service_workers='block')
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.add_init_script("""localStorage.setItem('set_token', 'fixture-only');
        Object.defineProperty(navigator, 'clipboard', {value: {writeText: async value => window.copied = value}});""")
    page.route_web_socket('**/*', lambda socket: None)
    page.route('**/*', transport)
    page.goto(f"{base}/app/space/{space}/page/{note['id']}", wait_until='domcontentloaded', timeout=60000)
    build = page.get_by_role('button', name='build', exact=True)
    expect(build).to_be_visible(timeout=60000)
    expect(page.locator('[data-copilot-popup]')).to_have_count(0)
    session = page.context.new_cdp_session(page)

    def drag(x, y, distance, cancel=False):
        for i in range(11):
            session.send('Input.dispatchTouchEvent', {
                'type': 'touchMove' if i else 'touchStart',
                'touchPoints': [{'x': x, 'y': y + distance * i / 10, 'id': 1}],
            })
        session.send('Input.dispatchTouchEvent', {'type': 'touchCancel' if cancel else 'touchEnd', 'touchPoints': []})

    build.press('Enter')
    sheet = page.get_by_role('dialog', name='Build an app')
    close = sheet.get_by_role('button', name='Close')
    expect(close).to_be_focused()
    close.press('Tab')
    description = sheet.get_by_role('textbox', name='Build description')
    expect(description).to_be_focused()
    description.fill('A learning journal')
    description.press('Escape')
    expect(build).to_be_focused()
    build.tap()
    expect(description).to_have_value('A learning journal')
    assert not sheet.evaluate('el => el.getAnimations().length'), 'Unexpected motion with reduced motion enabled'
    header = sheet.locator('header').bounding_box()
    drag(180, header['y'] + 18, 100, cancel=True)
    expect(sheet).to_have_css('transform', 'none')
    drag(180, header['y'] + 18, 100)
    expect(sheet).to_have_count(0)
    expect(build).to_be_focused()

    share = page.get_by_role('button', name=re.compile('^share'))
    share.press('Enter')
    sheet = page.get_by_role('dialog', name='Share page')
    copy = sheet.get_by_role('button', name='Copy link abc0000000')
    revoke = sheet.get_by_role('button', name='Revoke link abc0000000')
    copy.tap()
    page.wait_for_function("window.copied?.endsWith('/share/abc0000000')")
    revoke.tap()
    prompt = page.get_by_role('dialog', name='Revoke this link?')
    confirm = prompt.get_by_role('button', name='Revoke', exact=True)
    cancel = prompt.get_by_role('button', name='Cancel')
    expect(cancel).to_be_focused()
    expect(prompt).to_have_accessible_description('Anyone opening it will get a "no longer available" page.')
    expect(page.locator('dialog[open]')).to_have_count(2)
    box = prompt.bounding_box()
    assert abs(box['y'] + box['height'] - 832) < 2, box
    page.keyboard.press('Escape')
    expect(revoke).to_be_focused()
    revoke.press('Enter')
    expect(cancel).to_be_focused()
    page.touchscreen.tap(180, 100)
    expect(revoke).to_be_focused()
    assert not writes
    revoke.press('Enter')
    cancel.press('Tab')
    expect(confirm).to_be_focused()
    page.keyboard.press('Enter')
    expect(sheet).to_be_visible()
    expect(revoke).to_have_count(0)
    assert writes == ['/api/share-links/0'], writes

    # A downward swipe in the list scrolls toward earlier links without dragging the sheet.
    links = sheet.locator('.overflow-auto')
    links.evaluate('el => el.scrollTop = 344')
    views = links.locator('[title=views]').nth(6).bounding_box()
    drag(views['x'] + 12, views['y'] + 6, 95)
    expect(sheet).to_have_css('transform', 'none')
    assert links.evaluate('el => el.scrollTop < 344')
    page.mouse.click(180, 100)
    expect(share).to_be_focused()

    page.set_viewport_size({'width': 1280, 'height': 844})
    build.click()
    expect(description).to_have_value('A learning journal')
    expect(page.locator('dialog[open]')).to_have_count(0)
    build.click()
    expect(description).to_have_count(0)
    share.click()
    desktop_revoke = sheet.get_by_role('button', name='Revoke link abc0000001')
    desktop_revoke.click()
    expect(cancel).to_be_focused()
    expect(page.locator('dialog[open]')).to_have_count(1)
    box = prompt.bounding_box()
    assert abs(box['x'] + box['width'] / 2 - 640) < 2 and abs(box['y'] + box['height'] / 2 - 422) < 2, box
    page.keyboard.press('Enter')
    expect(desktop_revoke).to_be_focused()
    assert writes == ['/api/share-links/0'], writes
    assert not errors, errors
    browser.close()
    print('PASS mobile page actions, drag cancellation, scrolling, revoke confirmation and desktop menu')

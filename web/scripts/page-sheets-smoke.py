"""Touch and keyboard checks for the real PageView with synthetic API, clipboard and sockets."""
import os
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a disposable loopback Vite server')
space = '10000000-0000-4000-8000-000000000001'
note = {'id': '30000000-0000-4000-8000-000000000001', 'title': 'Lab tour', 'space_id': space,
        'markdown': 'Orientation material. ' * 100, 'updated_at': '2026-01-12'}
shares = [{'id': str(i), 'token': f'abc{i:07}', 'view_count': i} for i in range(20)]
errors, writes, creates, transfers = [], [], [], []
network = dict(initial=True)


def transport(route):
    request = route.request
    url = urlparse(request.url)
    if url.netloc != urlparse(base).netloc:
        return route.abort()
    if not url.path.startswith('/api/'):
        return route.continue_()
    if url.path.endswith('/export.md'):
        transfers.append(url.path)
        if len(transfers) == 1:
            return route.fulfill(status=403, json={'error': 'Download unavailable'})
        return route.fulfill(content_type='text/markdown', body=note['markdown'])
    if request.method == 'POST' and url.path.endswith('/share'):
        creates.append(request.post_data_json['requestId'])
        if len(creates) == 1:
            shares.insert(0, dict(id='new', token='demo-only-link', view_count=0))
            return route.abort()
        return route.fulfill(json=dict(share=shares[0]))
    if url.path.endswith('/generate'):
        writes.append('unexpected AI request')
        return route.fulfill(status=403)
    if request.method == 'DELETE':
        writes.append(url.path)
        shares[0]['revoked_at'] = '2026-01-12'
        return route.fulfill(json={'ok': True})
    if url.path.endswith('/shares'):
        if network.pop('initial', False):
            network['load'] = route
            return
        if network.pop('denied', False):
            return route.fulfill(status=403, json=dict(error='Denied'))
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
        Object.defineProperty(navigator, 'clipboard', {value: {writeText: async value => {
            if (window.denyCopy) throw new Error('No clipboard');
            window.copied = value;
        }}});""")
    page.route_web_socket('**/*', lambda socket: None)
    page.route('**/*', transport)
    page.goto(f"{base}/app/space/{space}/page/{note['id']}", wait_until='domcontentloaded', timeout=60000)
    tools = page.get_by_role('button', name='Page tools')
    expect(tools).to_have_attribute('aria-expanded', 'false', timeout=60000)
    tools.press('Enter')
    build = page.get_by_role('button', name='Build', exact=True)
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

    ai = page.get_by_role('button', name='Generate AI quiz')
    ai.press('Enter')
    decision = page.get_by_role('dialog', name='Generate an AI quiz?')
    expect(decision).to_contain_text('workspace AI provider. Charges may apply.')
    expect(decision.get_by_role('button', name='Generate quiz')).to_be_visible()
    decision.get_by_role('button', name='Cancel').press('Enter')
    expect(ai).to_be_focused()
    assert not writes
    share = page.get_by_role('button', name='Share', exact=True)
    with page.expect_request('**/pages/*/shares'):
        share.press('Enter')
    sheet = page.get_by_role('dialog', name='Share page')
    expect(sheet).to_contain_text('Checking public links')
    expect(sheet.get_by_role('button', name='Create public link')).to_have_count(0)
    network.pop('load').fulfill(status=503)
    expect(sheet).to_contain_text('Couldn’t load public links.')
    expect(sheet).not_to_contain_text('No active links')
    sheet.get_by_role('button', name='Retry').press('Enter')
    expect(sheet).to_contain_text('Active links · 20')
    expect(sheet).to_contain_text('future edits without signing in')
    expect(page.get_by_text('No published activities here yet.')).to_have_count(0)
    copy = sheet.get_by_role('button', name='Copy link abc0000000')
    revoke = sheet.get_by_role('button', name='Revoke link abc0000000')
    page.evaluate('window.denyCopy = true')
    copy.tap()
    manual = sheet.get_by_role('textbox', name='Public URL')
    expect(manual).to_be_focused()
    assert manual.evaluate("el => el.value.endsWith('/share/abc0000000') && el.selectionEnd === el.value.length")
    page.evaluate('window.denyCopy = false')
    copy.tap()
    expect(manual).to_have_count(0)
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
    assert links.evaluate('el => el.scrollTop') == 344
    visible = links.bounding_box()
    drag(visible['x'] + visible['width'] / 2, visible['y'] + visible['height'] / 4, 95)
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
    sheet.get_by_role('button', name='Create another link').press('Enter')
    expect(sheet).to_contain_text('Couldn’t confirm creation.')
    sheet.get_by_role('button', name='Retry creation').press('Enter')
    expect(sheet).to_contain_text('Public link created.')
    expect(sheet).to_contain_text('Active links · 20')
    assert len(creates) == 2 and creates[0] == creates[1] and len(creates[0]) == 36
    assert len(shares) == 21
    sheet.get_by_role('button', name='Copy link demo-only-').press('Escape')
    expect(sheet).to_have_count(0)
    expect(share).to_be_focused()
    network['denied'] = True
    share.press('Enter')
    expect(sheet).to_contain_text('You can’t manage public links')
    expect(sheet.get_by_role('list', name='Public links')).to_have_count(0)
    expect(sheet.get_by_role('button', name='Create another link')).to_have_count(0)
    sheet.get_by_role('button', name='Retry').press('Escape')
    downloads = []
    page.on('download', lambda item: downloads.append(item))
    get_md = page.get_by_role('button', name='Download Markdown')
    get_md.press('Enter')
    expect(page.get_by_text('Check your access to export this page.')).to_be_visible()
    assert not downloads
    with page.expect_download() as dl:
        get_md.press('Enter')
    assert dl.value.suggested_filename == 'Lab tour.md'
    assert dl.value.path().read_text(encoding='utf-8') == note['markdown']
    assert not errors, errors
    browser.close()
    print('PASS mobile page actions, drag cancellation, scrolling, revoke confirmation and desktop menu')

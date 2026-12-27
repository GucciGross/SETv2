"""Create a synthetic Community account and verify its first page on a disposable stack."""
import os
import re
from urllib.parse import urlparse
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

port = os.environ.get('SET_TEST_PORT', '')
if os.environ.get('SET_DISPOSABLE_TEST') != '1' or not port.isdigit() or not 1 <= int(port) <= 65535:
    raise RuntimeError('Use a disposable loopback instance with SET_DISPOSABLE_TEST=1 and SET_TEST_PORT.')
base = f'http://127.0.0.1:{int(port)}'


with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True,
                            reduced_motion='reduce', service_workers='block')
    assert page.request.get(base + '/api/ready', max_redirects=0).ok
    meta = page.request.get(base + '/api/meta', max_redirects=0).json()
    assert meta['deployment']['edition'] == 'self-hosted' and meta['registrationOpen']
    attempts, errors = [], []
    page.on('pageerror', lambda error: errors.append(type(error).__name__))

    def transport(route):
        request = route.request
        if not request.url.startswith(base + '/'):
            return route.abort()
        if request.method == 'POST' and urlparse(request.url).path == '/api/pages':
            attempts.append(request.post_data_json['requestId'])
            if len(attempts) == 1:
                # The server committed the page, but the browser lost its reply.
                assert route.fetch(max_redirects=0).ok
                return route.abort('connectionclosed')
        route.continue_()

    page.route('**/*', transport)
    page.goto(base + '/login?signup=1')
    page.locator('#name').fill('Robin')
    page.locator('#email').fill(f'{uuid4()}@example.test')
    page.locator('#password').fill(str(uuid4()))
    page.locator('form button[type=submit]').tap()
    guide = page.get_by_role('dialog', name='Welcome to SET')
    guide.get_by_role('button', name='Skip for now').tap()
    root = page.locator('[data-scroll-root]')
    create = root.get_by_role('button', name='New page', exact=True)
    expect(create).to_be_in_viewport()
    home = page.url
    shortcuts = root.get_by_role('navigation', name='Workspace shortcuts')
    expect(shortcuts.get_by_role('link', name='Pages 0', exact=True)).to_be_visible()
    root.get_by_role('button', name='Preview starter pages').tap()
    preview = page.get_by_role('dialog', name='Starter pages')
    expect(preview.get_by_role('region', name='Page preview')).to_be_visible()
    preview.get_by_role('button', name='Back').tap()
    expect(shortcuts.get_by_role('link', name='Pages 0', exact=True)).to_be_visible()
    assert not attempts

    create.tap()
    page.get_by_role('dialog').get_by_role('button', name='Retry', exact=True).tap()
    title = root.get_by_label('Page title', exact=True)
    expect(title).to_be_focused()
    assert len(attempts) == 2 and attempts[0] == attempts[1]
    title.fill('Friday print run')
    title.press('Enter')
    body = root.get_by_role('textbox', name='Page content')
    expect(body).to_be_focused()

    def write_and_save(text):
        with page.expect_response(lambda r: r.request.method == 'PATCH' and '/api/pages/' in r.url
                                  and text in r.request.post_data_json.get('markdown', '')) as save:
            page.keyboard.insert_text(text)
        assert save.value.ok
        expect(root.get_by_role('status').filter(has_text=re.compile('^Saved$'))).to_be_visible()

    text = 'Check the margins on the first proof.'
    write_and_save(text)

    page.set_viewport_size({'width': 1280, 'height': 820})
    page.goto(home)
    expect(shortcuts.get_by_role('link', name='Pages 1', exact=True)).to_be_visible()
    root.get_by_role('link', name='Reopen page Friday print run').click()
    expect(title).to_have_value('Friday print run')
    expect(body).to_have_text(text)

    # Choosing a goal must not create anything. Only New page can do that.
    page.get_by_role('button', name='Quick guide', exact=True).press('Enter')
    page.get_by_role('dialog').get_by_role('button', name='Write a page').press('Enter')
    steps = page.get_by_role('complementary', name='Step-by-step guide')
    expect(steps).to_contain_text('Choose New page')
    expect(steps.get_by_role('link')).to_have_count(0)
    expect(create).to_be_enabled()
    assert len(attempts) == 2
    create.press('Enter')
    expect(title).to_be_focused()
    expect(steps).to_have_count(0)
    assert len(attempts) == 3 and attempts[-1] != attempts[0]
    title.fill('Second proof')
    title.press('Enter')
    expect(body).to_be_focused()
    write_and_save('Check the trim.')
    page.go_back()
    expect(root.get_by_text('Second proof', exact=True).first).to_be_visible()
    expect(steps).to_have_count(0)
    assert not errors, errors
    browser.close()
    print('PASS first workspace, starter preview, lost reply, desktop reopen and guided page creation')

"""Keyboard, pointer and touch checks for the editor with a synthetic page and delayed save."""
import base64
import os
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a disposable loopback Vite server')
space = '10000000-0000-4000-8000-000000000001'
note = {'id': '30000000-0000-4000-8000-000000000001', 'title': 'Lab tour', 'space_id': space,
        'markdown': 'Start here.', 'revision': 'a' * 32, 'updated_at': '2026-01-12'}
errors, pending = [], []
uploads = []
asset = 'ab000000-0000-4000-8000-000000000001'
png = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==')


def transport(route):
    url = urlparse(route.request.url)
    if url.netloc != urlparse(base).netloc:
        return route.abort()
    if not url.path.startswith('/api/'):
        return route.continue_()
    if url.path == f'/api/spaces/{space}/files':
        uploads.append(route)
        return
    if url.path == f'/api/files/{asset}':
        return route.fulfill(body=png, content_type='image/png')
    if route.request.method == 'PATCH':
        pending.append(route)
        return
    route.fulfill(json={
        'user': {'id': 'tester', 'name': 'Tester', 'email': 'tester@example.invalid',
                 'onboarding': {'welcomed': True}, 'mascot': {'enabled': False}},
        'spaces': [{'id': space, 'name': 'Course', 'kind': 'team', 'role': 'editor'}],
        'page': note, 'pages': [note], 'settings': {'surfaces': {}}, 'backlinks': [],
        'outgoing': [], 'mentions': [], 'comments': [], 'notebooks': [], 'databases': [], 'subjects': [],
        'notifications': [], 'providers': [], 'presets': [], 'members': [], 'available': False,
        'checkpoints': [], 'activities': [], 'total': 0,
        'agents': {'set_guide': {'name': 'set_guide', 'description': 'Guide'}}, 'version': '1.0',
    })


def editor(browser, touch=False):
    page = browser.new_page(viewport={'width': 320 if touch else 1440, 'height': 844}, is_mobile=touch,
                            has_touch=touch, reduced_motion='reduce', service_workers='block')
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.add_init_script("localStorage.setItem('set_token', 'fixture-only')")
    page.route_web_socket('**/*', lambda socket: None)
    page.route('**/*', transport)
    page.clock.install(time='2026-01-12T12:00:00Z')
    page.goto(f"{base}/app/space/{space}/page/{note['id']}", wait_until='domcontentloaded', timeout=60000)
    toolbar = page.get_by_role('toolbar', name='Text formatting')
    expect(toolbar).to_be_visible(timeout=60000)
    expect(page.locator('[data-copilot-popup]')).to_have_count(0)
    return page, toolbar, page.locator('[data-scroll-root] .ProseMirror')


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    page, toolbar, body = editor(browser)
    bold, italic, undo, redo = [toolbar.get_by_role('button', name=name, exact=True)
                               for name in ('Bold', 'Italic', 'Undo', 'Redo')]
    tooltip = page.get_by_role('tooltip')
    expect(bold).to_have_attribute('aria-pressed', 'false')
    expect(italic).to_have_attribute('aria-pressed', 'false')
    expect(toolbar.locator('button[tabindex="0"]')).to_have_count(1)

    # Hold the browser clock still to distinguish the first hover from adjacent hovers.
    page.clock.pause_at('2026-01-12T12:05:00Z')
    bold.hover(force=True)
    page.clock.run_for(350)
    expect(tooltip).to_have_count(0)
    page.clock.run_for(100)
    expect(tooltip).to_contain_text('Bold')
    # Crossing a narrow gap keeps the same hint alive without making keyboard
    # users or people who request reduced motion wait through a transition.
    first = tooltip.element_handle()
    italic.hover(force=True)
    expect(tooltip).to_contain_text('Italic')
    assert tooltip.evaluate('(node, first) => node === first && !node.getAnimations().length', first)
    page.emulate_media(reduced_motion='no-preference')
    bold.hover(force=True)
    expect(tooltip).to_contain_text('Bold')
    assert tooltip.evaluate('(node, first) => node === first', first)
    page.emulate_media(reduced_motion='reduce')
    page.mouse.move(0, 0)
    page.clock.run_for(1000)
    expect(tooltip).to_have_count(0)

    body.focus()
    page.keyboard.press('Shift+Tab')
    expect(bold).to_be_focused()
    expect(tooltip).to_contain_text('Bold')
    page.keyboard.press('Escape')
    expect(tooltip).to_have_count(0)
    expect(bold).to_be_focused()
    for key, target in [('ArrowRight', italic), ('End', redo), ('ArrowLeft', undo), ('Home', bold), ('Tab', body)]:
        page.keyboard.press(key)
        expect(target).to_be_focused()
    page.clock.resume()

    # Formatting preserves the selection. Changing the save indicator must not remount controls.
    page.keyboard.press('Control+Home')
    page.keyboard.press('Shift+End')
    with page.expect_request(lambda request: request.method == 'PATCH'):
        bold.click()
        expect(body).to_be_focused()
        expect(body.locator('strong')).to_have_text(note['markdown'])
        assert page.evaluate('window.getSelection().toString()') == note['markdown']
        expect(bold).to_have_attribute('aria-pressed', 'true')
        page.keyboard.press('Shift+Tab')
        page.keyboard.press('ArrowRight')
        expect(italic).to_be_focused()
    expect(page.get_by_role('status').filter(has_text='Saving…')).to_be_visible()
    expect(italic).to_be_focused()
    route = pending.pop()
    assert route.request.post_data_json == {'markdown': '**Start here.**', 'revision': note['revision']}
    route.fulfill(json={'page': {**note, 'markdown': '**Start here.**', 'revision': 'b' * 32}})
    expect(page.get_by_role('status').filter(has_text='Saved')).to_have_text('Saved')
    expect(italic).to_be_focused()
    page.close()

    page, toolbar, body = editor(browser, touch=True)
    expect(toolbar).to_be_in_viewport(ratio=1)
    assert toolbar.get_by_role('button').evaluate_all("""buttons => buttons.every(button => {
        const box = button.getBoundingClientRect()
        return box.width >= 44 && box.height >= 44
    })"""), 'A formatting touch target is smaller than 44px'
    body.tap()
    bold = toolbar.get_by_role('button', name='Bold', exact=True)
    bold.tap()
    expect(bold).to_have_attribute('aria-pressed', 'true')
    page.clock.fast_forward(500)
    expect(page.get_by_role('tooltip')).to_have_count(0)
    # The narrow toolbar scrolls independently without panning the whole page.
    redo = toolbar.get_by_role('button', name='Redo', exact=True)
    redo.scroll_into_view_if_needed()
    expect(redo).to_be_in_viewport(ratio=1)
    expect(toolbar).to_be_in_viewport(ratio=1)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth && scrollX === 0')
    with page.expect_file_chooser() as chooser:
        toolbar.get_by_role('button', name='Insert image', exact=True).click()
    chooser.value.set_files({'name': 'palette.png', 'mimeType': 'image/png', 'buffer': png})
    expect(page.get_by_text('Uploading image…')).to_be_visible()
    uploads.pop().fulfill(status=503, json={'error': 'Unavailable'})
    failure = page.get_by_role('alert').filter(has_text='Image upload failed')
    expect(failure).to_be_visible()
    expect(body.locator('img[src]')).to_have_count(0)
    assert not pending and page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    failure.get_by_role('button', name='Retry').tap()
    expect(page.get_by_text('Uploading image…')).to_be_visible()
    uploads.pop().fulfill(json={'files': [{'id': asset}]})
    expect(body.locator('img[src]')).to_have_attribute('src', '/api/files/' + asset)
    expect(failure).to_have_count(0)
    page.clock.fast_forward(1000)
    expect(page.get_by_role('status').filter(has_text='Saving…')).to_be_visible()
    saved_image = pending.pop()
    markdown = saved_image.request.post_data_json['markdown']
    assert '/api/files/' + asset in markdown
    saved_image.fulfill(json={'page': {**note, 'markdown': markdown, 'revision': 'c' * 32}})
    expect(page.get_by_role('status').filter(has_text='Saved')).to_have_text('Saved')
    assert not pending and not errors, (pending, errors)
    browser.close()
    print('PASS toolbar keyboard navigation, tooltip timing, selected text, save focus, touch controls and image retry')

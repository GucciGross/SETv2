"""Reading controls on real PageView routes with isolated, synthetic data."""
import os
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a disposable loopback Vite server')
space = '10000000-0000-4000-8000-000000000001'
note = {'id': '30000000-0000-4000-8000-000000000001', 'title': 'Library desk handover', 'space_id': space,
        'markdown': '\n\n'.join(f'Step {n}. Check the desk log and review the handover notes before opening the library.'
                                for n in range(1, 36)), 'updated_at': '2026-01-12', 'revision': 'a' * 32}


def exercise(browser, role, mobile):
    page = browser.new_page(viewport={'width': 320 if mobile else 1440, 'height': 720},
                            is_mobile=mobile, has_touch=mobile, reduced_motion='reduce', service_workers='block')
    errors, writes = [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.add_init_script("localStorage.setItem('set_token', 'fixture-only')")
    page.route_web_socket('**/*', lambda socket: None)

    def transport(route):
        request = route.request
        url = urlparse(request.url)
        if url.netloc != urlparse(base).netloc:
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.continue_()
        if request.method != 'GET':
            writes.append((request.method, url.path, request.post_data_json))
            return route.fulfill(json={'page': {**note, **request.post_data_json, 'revision': 'b' * 32}})
        route.fulfill(json={
            'user': {'id': role, 'name': 'Reader', 'email': 'reader@example.invalid',
                     'onboarding': {'welcomed': True}, 'mascot': {'enabled': False}},
            'spaces': [{'id': space, 'name': 'Course', 'kind': 'team', 'role': role}],
            'page': note, 'pages': [note], 'settings': {'surfaces': {'paths': True}},
            'backlinks': [], 'outgoing': [], 'mentions': [], 'comments': [], 'notebooks': [], 'databases': [],
            'subjects': [], 'notifications': [], 'providers': [], 'presets': [], 'members': [], 'available': False,
            'checkpoints': [], 'activities': [], 'total': 0, 'agents': {'set_guide': {'name': 'set_guide'}},
        })

    page.route('**/*', transport)
    page.goto(f"{base}/app/space/{space}/page/{note['id']}", wait_until='domcontentloaded', timeout=60000)
    content = page.get_by_role('document' if role == 'viewer' else 'textbox', name='Page content')
    expect(content).to_be_visible(timeout=60000)
    expect(content).to_have_css('font-size', '16px')
    original = content.inner_html()
    page.evaluate("() => { document.documentElement.classList.add('light'); return document.fonts.ready }")
    trigger = page.get_by_role('button', name='Reading preferences', exact=True)
    panel = page.get_by_role('dialog', name='Reading preferences')
    size = panel.get_by_role('slider', name='Text size')
    spacing = panel.get_by_role('slider', name='Line spacing')
    if mobile:
        trigger.tap()
    else:
        trigger.press('Enter')
        expect(size).to_be_focused()
        for _ in range(3):
            page.keyboard.press('Shift+Tab')
        expect(trigger).to_be_focused()
        expect(panel).to_have_count(0)
        trigger.press('Enter')
    expect(size).to_be_focused()
    assert not panel.evaluate('el => el.getAnimations().length')
    box = panel.bounding_box()
    assert box['x'] >= 0 and box['x'] + box['width'] <= page.viewport_size['width']
    paragraph = content.locator('p').nth(10)
    # Put the middle of the lesson just below the controls, then change both sliders.
    y = box['y'] + box['height'] + 17
    paragraph.evaluate("""(p, y) => {
        p.closest('[data-reading-page]').scrollTop += p.getBoundingClientRect().top - y
    }""", y)

    def first_line():
        return paragraph.evaluate("""p => {
            const range = document.createRange()
            range.setStart(p.firstChild, 0)
            range.setEnd(p.firstChild, 1)
            return range.getBoundingClientRect().top
        }""")

    before = first_line()
    size.press('End')
    expect(content).to_have_css('font-size', '25.6px')
    spacing.press('End')
    expect(paragraph).to_have_css('line-height', '56.32px')
    assert abs(first_line() - before) < 3
    assert panel.bounding_box()['y'] == box['y']
    assert content.inner_html() == original
    assert page.evaluate("JSON.parse(localStorage.set_reading_preferences)") == {'size': 160, 'spacing': 2.2}
    spacing.press('Escape')
    expect(trigger).to_be_focused()
    assert abs(first_line() - before) < 3
    page.reload(wait_until='domcontentloaded')
    expect(content).to_have_css('font-size', '25.6px')
    expect(content).to_have_css('line-height', '56.32px')
    trigger.click()
    panel.get_by_role('button', name='Reset').click()
    expect(content).to_have_css('font-size', '16px')
    expect(content).to_have_css('line-height', '27.52px')
    assert page.evaluate("localStorage.getItem('set_reading_preferences')") is None
    first = content.locator('p').first
    first.click()
    expect(panel).to_have_count(0)
    assert not writes, writes
    if role == 'editor':
        # Ctrl+Home must move the caret off the clicked word before the edit.
        page.keyboard.press('Control+Home')
        expect(content).to_be_focused()
        caret = first.evaluate("""p => {
            const s = window.getSelection()
            return {collapsed: s.isCollapsed, first: s.anchorNode === p.firstChild, offset: s.anchorOffset}
        }""")
        assert caret == {'collapsed': True, 'first': True, 'offset': 0}, caret
        page.keyboard.insert_text('Edited. ')
        trigger.click()
        size.press('ArrowRight')
        expect(size).to_have_value('105')
        expect(page.get_by_role('status').filter(has_text='Saved')).to_have_text('Saved')
        expect(first).to_have_text('Edited. ' + note['markdown'].split('\n\n', 1)[0])
        assert writes == [('PATCH', '/api/pages/' + note['id'],
                           {'markdown': 'Edited. ' + note['markdown'], 'revision': note['revision']})], writes
    assert not errors, errors
    page.close()


with sync_playwright() as p:
    for engine in (p.chromium, p.webkit):
        browser = engine.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE') if engine.name == 'chromium' else None)
        exercise(browser, 'editor', False)
        exercise(browser, 'viewer', True)
        browser.close()
        print('PASS', engine.name, 'reading preferences, live reflow, local reset, viewer and editor saves')

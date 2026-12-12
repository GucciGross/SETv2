"""Check keyboard and touch suggestions in the real page editor with synthetic HTTP and sockets."""
import os
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a disposable loopback Vite server')
space = '10000000-0000-4000-8000-000000000001'
note = {'id': '30000000-0000-4000-8000-000000000001', 'title': 'Lab tour', 'space_id': space,
        'markdown': '', 'revision': 'a' * 32, 'updated_at': '2026-01-12'}
other = {**note, 'id': '30000000-0000-4000-8000-000000000002', 'title': 'Reading list'}


def exercise(browser, touch=False):
    page = browser.new_page(viewport={'width': 320 if touch else 1280, 'height': 680}, is_mobile=touch,
                            has_touch=touch, reduced_motion='reduce', service_workers='block')
    errors, writes = [], []
    role = 'editor'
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
        if request.method == 'PATCH' and url.path == '/api/pages/' + note['id']:
            writes.append(request.post_data_json['markdown'])
            return route.fulfill(json={'page': {**note, 'markdown': writes[-1], 'revision': f'{len(writes):032x}'}})
        route.fulfill(json={
            'user': {'id': 'tester', 'name': 'Tester', 'email': 'tester@example.invalid',
                     'onboarding': {'welcomed': True}, 'mascot': {'enabled': False}},
            'spaces': [{'id': space, 'name': 'Course', 'kind': 'team', 'role': role}],
            'page': {**note, 'markdown': writes[-1]} if writes else note,
            'pages': [note, other], 'settings': {'surfaces': {}}, 'backlinks': [],
            'outgoing': [], 'mentions': [], 'comments': [], 'notebooks': [], 'databases': [], 'subjects': [],
            'notifications': [], 'providers': [], 'presets': [], 'members': [], 'available': False,
            'checkpoints': [], 'activities': [], 'total': 0,
            'agents': {'set_guide': {'name': 'set_guide', 'description': 'Guide'}}, 'version': '1.0',
        })

    page.route('**/*', transport)
    page.goto(f"{base}/app/space/{space}/page/{note['id']}", wait_until='domcontentloaded', timeout=60000)
    body = page.get_by_role('textbox', name='Page content', exact=True)
    blocks = page.get_by_role('listbox', name='Blocks')
    wiki = page.get_by_role('listbox', name='Link to page')
    saved = page.get_by_text('Saved', exact=True)
    expect(body).to_be_visible(timeout=60000)
    expect(page.locator('[data-copilot-popup]')).to_have_count(0)

    if touch:
        body.tap()
    else:
        body.click()
        page.keyboard.type('/')
        options = blocks.get_by_role('option')
        expect(options.first).to_have_attribute('aria-selected', 'true')
        for _ in range(options.count() - 1):
            page.keyboard.press('ArrowDown')
        expect(options.last).to_have_attribute('aria-selected', 'true')
        expect(options.last).to_be_in_viewport(ratio=0.95)
        expect(body).to_be_focused()
        page.keyboard.press('Escape')
        expect(blocks).to_have_count(0)
        expect(body).to_have_text('/')

        # Unrecognized commands are ordinary text. Enter must create a paragraph.
        page.keyboard.type('randomletters')
        expect(blocks).to_have_count(0)
        page.keyboard.press('Enter')
        page.keyboard.type('Read policy')
        expect(saved).to_be_visible()
        assert writes[-1] == '/randomletters\n\nRead policy', writes

        page.keyboard.press('Control+a')
        page.keyboard.type('[[New note')
        new_link = wiki.get_by_role('option', name='Link to “New note”', exact=True)
        expect(new_link).to_have_attribute('aria-selected', 'true')
        page.keyboard.press('Enter')
        expect(wiki).to_have_count(0)
        expect(body.locator('[data-wikilink]')).to_have_text('New note')
        expect(saved).to_be_visible()
        assert writes[-1].rstrip() == '[[New note]]', writes
        page.keyboard.press('Control+a')
        page.keyboard.type('[[Read')
        wiki.get_by_role('option', name=other['title'], exact=True).click()
        expect(body).to_be_focused()
        expect(body.locator('[data-wikilink]')).to_have_text(other['title'])
        expect(saved).to_be_visible()
        assert writes[-1].rstrip() == '[[Reading list]]', writes
        page.keyboard.press('Control+a')

    page.keyboard.type('/task')
    task = blocks.get_by_role('option', name='Task list')
    expect(task).to_have_attribute('aria-selected', 'true')
    if touch:
        expect(blocks).to_be_in_viewport(ratio=1)
        task.tap()
    else:
        page.keyboard.press('Enter')
    expect(blocks).to_have_count(0)
    expect(body).to_be_focused()
    page.keyboard.type('Read policy')
    expect(body.get_by_role('checkbox')).not_to_be_checked()
    expect(saved).to_be_visible()
    assert writes[-1] == '- [ ] Read policy', writes
    page.reload(wait_until='domcontentloaded')
    box = body.get_by_role('checkbox')
    expect(box).to_be_enabled()
    box.click()
    expect(box).to_be_checked()
    expect(saved).to_be_visible()
    assert writes[-1] == '- [x] Read policy', writes
    role = 'viewer'
    page.reload(wait_until='domcontentloaded')
    reader_box = page.get_by_role('document', name='Page content').get_by_role('checkbox', name='Read policy')
    expect(reader_box).to_be_checked()
    expect(reader_box).to_be_disabled()
    assert not errors, errors
    page.close()


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    exercise(browser)
    exercise(browser, touch=True)
    browser.close()
    print('PASS editor block commands, wiki links, keyboard navigation, touch selection and saved Markdown')

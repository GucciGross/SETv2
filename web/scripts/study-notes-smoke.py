"""Private study notes on real lesson routes with synthetic HTTP and sockets only."""
import os
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from training_fixture import serve_training_read

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a disposable loopback Vite server')
space, course, lesson = (str(uuid4()) for _ in range(3))
workspace = f'/app/space/{space}'
endpoint = f'/api/spaces/{space}/study-notes'
target = {'pathId': course, 'pageId': lesson, 'index': 1}
item = {'id': lesson, 'space_id': space, 'title': 'Reception', 'markdown': 'Read the log.', 'updated_at': '2026-01-12'}
path = {'id': course, 'space_id': space, 'title': 'First week', 'items': [{'pageId': lesson}] * 2}


def note(text):
    return {'text': text, 'version': str(uuid4()), 'updatedAt': '2026-01-12T13:00:00Z'}


def exercise(browser, mobile):
    page = browser.new_page(viewport={'width': 320 if mobile else 1280, 'height': 800},
                            has_touch=mobile, is_mobile=mobile, reduced_motion='reduce', service_workers='block')
    errors, writes, reads, pending = [], [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.add_init_script("localStorage.setItem('set_token', 'fixture-only')")
    page.route_web_socket('**/*', lambda socket: None)
    previous = note('Blue badges')
    current = note('Check the red tray')
    enabled = True
    offline = True

    def transport(route):
        request = route.request
        url = urlparse(request.url)
        if url.netloc != urlparse(base).netloc:
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.continue_()
        if serve_training_read(route, url, space):
            return
        if url.path == endpoint and request.method == 'PUT':
            assert not url.query
            writes.append(request.post_data_json)
            pending.append(route)
            return
        if request.method != 'GET':
            errors.append(f'Unexpected write to {url.path}')
        if url.path == endpoint:
            reads.append(url.query)
            if url.query:
                assert parse_qs(url.query) == {'path': [course], 'index': ['1'], 'page': [lesson]}
                if offline:
                    return route.fulfill(status=503, json={'error': 'Offline'})
                return route.fulfill(json={'note': current})
            return route.fulfill(json={'notes': [
                {**target, 'index': i, 'pathTitle': path['title'], 'pageTitle': item['title'], **n}
                for i, n in enumerate([previous, current])
            ]})
        if url.path == f'/api/paths/{course}':
            return route.fulfill(json={'path': path, 'progress': []})
        if url.path == f'/api/pages/{lesson}':
            return route.fulfill(json={'page': item})
        route.fulfill(json={
            'user': {'id': 'reader', 'name': 'Reader', 'email': 'reader@example.invalid',
                     'onboarding': {'welcomed': True}, 'mascot': {'enabled': False}},
            'spaces': [{'id': space, 'name': 'Course', 'kind': 'team', 'role': 'viewer' if mobile else 'editor'}],
            'pages': [item], 'settings': {'surfaces': {'paths': enabled}}, 'paths': [], 'tasks': [], 'completedToday': 0,
            'backlinks': [], 'outgoing': [], 'mentions': [], 'comments': [], 'notebooks': [], 'databases': [],
            'checkpoints': [], 'activities': [], 'total': 0, 'members': [], 'subjects': [], 'notifications': [],
            'providers': [], 'presets': [], 'available': False, 'agents': {'set_guide': {'name': 'set_guide'}},
        })

    page.route('**/*', transport)
    tasks = base + workspace + '/tasks'
    page.goto(tasks, wait_until='domcontentloaded', timeout=60000)
    open_notes = page.get_by_role('button', name='Study notes', exact=True)
    expect(open_notes).to_be_visible(timeout=60000)
    assert not reads
    open_notes.press('Enter')
    recent = page.get_by_role('dialog', name='Private study notes')
    expect(recent.get_by_role('link')).to_have_count(2)
    recent.get_by_role('searchbox').fill('RED TRAY')
    link = recent.get_by_role('link')
    href = f'{workspace}/page/{lesson}?path={course}&step=1'
    expect(link).to_have_attribute('href', href)
    link.click()
    trigger = page.get_by_role('button', name='Study note', exact=True)
    expect(trigger).to_be_visible()
    assert reads and not any(reads) and not writes
    if mobile:
        trigger.tap()
    else:
        trigger.press('Enter')
    editor = page.get_by_role('dialog', name='Private study note', exact=True)
    expect(editor.get_by_role('alert')).to_be_visible()
    offline = False
    editor.get_by_role('button', name='Retry').click()
    text = editor.get_by_role('textbox', name='Study note')
    expect(text).to_have_value(current['text'])
    expect(text).to_have_attribute('maxlength', '4000')
    text.fill('My revision')
    discard = page.get_by_role('dialog', name='Discard study note changes?')
    page.keyboard.press('Escape')
    discard.get_by_role('button', name='Keep writing').press('Enter')
    page.go_back()
    discard.get_by_role('button', name='Keep writing').press('Enter')
    expect(page).to_have_url(base + href)
    expect(text).to_have_value('My revision')
    assert not writes

    def send(button, value, version):
        with page.expect_request(lambda req: req.method == 'PUT'):
            button.press('Enter')
        assert writes[-1] == {**target, 'text': value, 'version': version}, writes
        assert len(pending) == 1
        return pending.pop()

    save = editor.get_by_role('button', name='Save note')
    send(save, 'My revision', current['version']).fulfill(status=503, json={'error': 'Offline'})
    expect(text).to_have_value('My revision')
    retry = send(editor.get_by_role('button', name='Retry save'), 'My revision', current['version'])
    text.fill('A newer draft')
    current = note('My revision')
    retry.fulfill(json={'note': current})
    expect(save).to_be_enabled()
    expect(text).to_have_value('A newer draft')

    # Compare the other tab's change without replacing or resubmitting the local copy.
    stale = send(save, 'A newer draft', current['version'])
    current = note('Another tab')
    stale.fulfill(status=409, json={'error': 'Changed'})
    expect(editor.get_by_text('Another tab')).to_be_visible()
    expect(text).to_have_value('A newer draft')
    assert len(writes) == 3
    assert editor.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    if not mobile:
        editor.get_by_role('button', name='Use latest').press('Enter')
        page.get_by_role('dialog', name='Use the latest version?').get_by_role('button', name='Use latest').press('Enter')
        expect(text).to_have_value('Another tab')
        assert len(writes) == 3
    text.fill('Both edits')
    merged = send(editor.get_by_role('button', name='Save my version') if mobile else save, 'Both edits', current['version'])
    current = note('Both edits')
    merged.fulfill(json={'note': current})
    expect(editor.get_by_role('status')).to_have_text('Note saved')

    delete = editor.get_by_role('button', name='Delete note')
    confirm = page.get_by_role('dialog', name='Delete study note?')
    delete.press('Enter')
    confirm.get_by_role('button', name='Keep note').press('Enter')
    assert len(writes) == 4
    delete.press('Enter')
    empty = str(uuid4())
    send(confirm.get_by_role('button', name='Delete note'), '', current['version']).fulfill(
        json={'note': None, 'emptyVersion': empty})
    expect(text).to_have_value('')
    text.fill('New note')
    current = note('New note')
    send(save, 'New note', empty).fulfill(json={'note': current})
    expect(editor.get_by_role('status')).to_have_text('Note saved')
    text.fill('Discard this')
    page.go_back()
    discard.get_by_role('button', name='Discard changes').press('Enter')
    expect(page).to_have_url(tasks)
    enabled = False
    page.reload(wait_until='domcontentloaded')
    expect(page.get_by_text('No open page tasks in this workspace.')).to_be_visible()
    expect(open_notes).to_have_count(0)
    assert len(writes) == 6 and not errors, errors
    page.close()


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    exercise(browser, mobile=True)
    exercise(browser, mobile=False)
    browser.close()
    print('PASS private study notes, exact lesson links, retries, conflicts, Back and deletion')

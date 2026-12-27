"""Exercise page saves, navigation and remote edits with synthetic HTTP and WebSocket traffic."""
import json
import os
import re
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a disposable loopback Vite server')
space = '10000000-0000-4000-8000-000000000001'
note = {'id': '30000000-0000-4000-8000-000000000001', 'title': 'Lab tour', 'space_id': space,
        'markdown': 'Start here.', 'revision': 'a' * 32, 'updated_at': '2026-01-12'}
other = {**note, 'id': '30000000-0000-4000-8000-000000000002', 'title': 'Second lesson'}
start = f"{base}/app/space/{space}/page/{note['id']}"
role = 'editor'
errors, pending, sockets = [], [], []
page_reads = []


def transport(route):
    request = route.request
    url = urlparse(request.url)
    if url.netloc != urlparse(base).netloc:
        return route.abort()
    if not url.path.startswith('/api/'):
        return route.continue_()
    if url.path == f'/api/spaces/{space}/pages' and page_reads:
        status = page_reads.pop(0)
        if status != 200:
            return route.fulfill(status=status, json={'error': 'Synthetic list failure'})
    if request.method == 'PATCH':
        pending.append(route)
        return
    for item in [note, other]:
        if url.path == '/api/pages/' + item['id']:
            return route.fulfill(json={'page': item})
    route.fulfill(json={
        'user': {'id': 'tester', 'name': 'Tester', 'email': 'tester@example.invalid',
                 'onboarding': {'welcomed': True}, 'mascot': {'enabled': False}},
        'spaces': [{'id': space, 'name': 'Course', 'kind': 'team', 'role': role}],
        'pages': [note, other], 'settings': {'surfaces': {}}, 'backlinks': [other],
        'outgoing': [], 'mentions': [], 'comments': [], 'notebooks': [], 'databases': [], 'subjects': [],
        'notifications': [], 'providers': [], 'presets': [], 'members': [], 'available': False,
        'checkpoints': [], 'activities': [], 'total': 0,
        'agents': {'set_guide': {'name': 'set_guide', 'description': 'Guide'}}, 'version': '1.0',
    })


def remote(markdown, revision, procedure=False):
    note.update(markdown=markdown, revision=revision)
    payload = {'pageId': note['id'], 'by': 'teammate'}
    if procedure:
        payload = {'pageId': other['id'], 'pageIds': [other['id'], note['id']], 'pathId': 'course'}
    sockets[-1].send(json.dumps({'type': 'event', 'event': {
        'type': 'page_updated', 'payload': payload,
    }}))


def answer(expected, status=200, revision=None):
    expect(saving).to_be_visible()
    assert len(pending) == 1, [route.request.post_data_json for route in pending]
    route = pending.pop()
    assert urlparse(route.request.url).path == '/api/pages/' + note['id']
    assert route.request.post_data_json == expected, route.request.post_data_json
    if status != 200:
        return route.fulfill(status=status, json={'error': 'Synthetic save failure'})
    note.update(expected)
    if revision:
        note['revision'] = revision
    route.fulfill(json={'page': note})


def append(text):
    body.click()
    page.keyboard.press('Control+End')
    page.keyboard.insert_text(text)
    expect(body).to_contain_text(text)


def patch():
    return page.expect_request(lambda request: request.method == 'PATCH')


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    page = browser.new_page(viewport={'width': 1440, 'height': 920}, reduced_motion='reduce', service_workers='block')
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.add_init_script("localStorage.setItem('set_token', 'fixture-only')")
    page.route_web_socket('**/*', lambda socket: sockets.append(socket) if urlparse(socket.url).path == '/ws' else None)
    page.route('**/*', transport)
    page.goto(start, wait_until='domcontentloaded', timeout=60000)
    body = page.locator('[data-scroll-root] .ProseMirror')
    title = page.get_by_label('Page title', exact=True)
    next_page = page.get_by_role('button', name='Second lesson', exact=True)
    saving = page.get_by_role('status').filter(has_text='Saving…')
    saved = page.get_by_role('status').filter(has_text=re.compile('^Saved$'))
    alert = page.get_by_role('alert')
    expect(body).to_have_text(note['markdown'], timeout=60000)

    # The page list retries a failed live read without saving or replacing the open document.
    issue = page.get_by_role('status').filter(has_text='Couldn’t refresh the page list.')
    page_reads.extend([503, 200])
    sockets[-1].send(json.dumps({'type': 'event', 'event': {'type': 'page_created', 'payload': {}}}))
    expect(issue).to_be_visible()
    page.evaluate("window.dispatchEvent(new Event('online'))")
    expect(issue).to_have_count(0)
    expect(body).to_have_text(note['markdown'])
    assert not pending and not page_reads and not errors
    page_reads.extend([503, 200])
    sockets[-1].send(json.dumps({'type': 'event', 'event': {'type': 'page_deleted', 'payload': {}}}))
    expect(issue).to_be_visible()
    issue.get_by_role('button', name='Retry').press('Enter')
    expect(issue).to_have_count(0)
    assert not pending and not page_reads and not errors

    # Keep the failed draft when leaving is cancelled, then retry the same revision.
    draft = {'markdown': 'Start here. Draft.', 'revision': note['revision']}
    with patch():
        append(' Draft.')
    answer(draft, status=503)
    expect(alert).to_contain_text('Could not save')
    next_page.click()
    dialog = page.get_by_role('dialog', name='Leave without saving?')
    keep = dialog.get_by_role('button', name='Keep editing')
    expect(keep).to_be_focused()
    expect(dialog.get_by_role('button', name='Leave without saving')).to_be_visible()
    keep.press('Enter')
    expect(page).to_have_url(start)
    expect(body).to_have_text(draft['markdown'])
    with patch():
        alert.get_by_role('button', name='Retry').click()
    answer(draft, revision='b' * 32)
    expect(saved).to_be_visible()
    expect(alert).to_have_count(0)

    # The second edit's debounce expires before the first response.
    with patch():
        append(' First.')
    append(' Second.')
    page.wait_for_timeout(900)
    first = note['markdown'] + ' First.'
    second = first + ' Second.'
    with patch():
        answer({'markdown': first, 'revision': 'b' * 32}, revision='c' * 32)
    expect(body).to_have_text(second)
    answer({'markdown': second, 'revision': 'c' * 32}, revision='d' * 32)
    expect(saved).to_be_visible()

    # A teammate saves during the debounce. Preserve and export the local draft.
    with patch(), page.expect_request(f'**/api/spaces/{space}/pages'):
        append(' Mine.')
        remote('Teammate edit.', 'e' * 32, procedure=True)
    local = second + ' Mine.'
    answer({'markdown': local, 'revision': 'd' * 32}, status=409)
    expect(alert).to_contain_text('Another edit')
    expect(body).to_have_text(local)
    with page.expect_download() as download:
        alert.get_by_role('button', name='Download draft').click()
    assert download.value.path().read_text(encoding='utf-8') == local
    alert.get_by_role('button', name='Load latest').click()
    page.get_by_role('dialog', name='Discard your draft?').get_by_role('button', name='Load latest').click()
    expect(body).to_have_text(note['markdown'])
    expect(alert).to_have_count(0)

    title.fill('Lab visit')
    with patch():
        title.press('Enter')
    answer({'title': 'Lab visit'})
    expect(saved).to_be_visible()

    # Navigation flushes the draft to the original page and waits for confirmation.
    with patch():
        append(' Last edit.')
        next_page.click()
    expect(page).to_have_url(start)
    answer({'markdown': 'Teammate edit. Last edit.', 'revision': 'e' * 32}, revision='f' * 32)
    expect(title).to_have_value(other['title'])

    # A fragment locates one rendered checkbox, including when code samples
    # or duplicated labels precede it. Opening it must not edit the page.
    note.update(markdown=('## Opening\n\n' + 'Desk notes\n\n' * 45 +
        '~~~\n- [ ] Ignore\n~~~\n\n- [ ] Return books\n- [x] Log count\n- [ ] Return books'), revision='6' * 32)
    target = start + '#task-3-' + note['revision']
    page.goto(target, wait_until='domcontentloaded')
    current = body.locator('li[aria-current="true"]')
    expect(current).to_be_in_viewport()
    expect(current).to_have_text('Return books')
    expect(current).to_be_focused()
    expect(body.locator('li').last).to_have_attribute('aria-current', 'true')
    expect(current.get_by_role('checkbox')).not_to_be_checked()
    hit = current.locator('label').bounding_box()
    assert hit['width'] >= 44 and hit['height'] >= 44
    assert not pending and not errors

    role = 'viewer'
    page.reload(wait_until='domcontentloaded')
    expect(current).to_be_in_viewport()
    expect(current.get_by_role('checkbox')).to_be_disabled()
    remote('- [ ] Different task', '7' * 32)
    expect(page.get_by_text('The page changed. Check the latest task list.', exact=False)).to_be_visible()
    expect(current).to_have_count(0)
    expect(page.get_by_role('link', name='Open My Tasks')).to_have_attribute('href', f'/app/space/{space}/tasks')
    page.goto(start, wait_until='domcontentloaded')
    expect(body).to_have_text('Different task')
    expect(title).to_have_count(0)
    expect(body).to_have_attribute('contenteditable', 'false')
    remote('Updated for readers.', '1' * 32)
    expect(body).to_have_text(note['markdown'])
    remote('Approved second lesson.', '2' * 32, procedure=True)
    expect(body).to_have_text(note['markdown'])
    assert not pending and not errors, (pending, errors)
    browser.close()
    print('PASS autosave retries, ordered revisions, conflict recovery, navigation and viewer refresh')

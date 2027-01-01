"""Browse a large import on the Notes route. All API responses are synthetic."""
import os
from urllib.parse import urlparse
from uuid import UUID

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a loopback Vite server')
space = '10000000-0000-4000-8000-000000000001'
root = f'/api/spaces/{space}/notes'
notes = [{'name': f'Field/Log {i}', 'status': 'ready'} for i in range(2000)]
notes += [{'name': f'Tables/Plot {i}', 'status': 'edited'} for i in range(21)]
notes += [
    {'name': 'Field/Café ' + 'x' * 130, 'status': 'ready'},
    {'name': 'Index/Café', 'status': 'in_use'},
    {'name': 'Archive/Plan', 'status': 'trashed'},
]
for i, note in enumerate(notes, 1):
    note['id'] = str(UUID(int=i, version=4))
batch = dict(batchId='20000000-0000-4000-8000-000000000002', title='Field visit', folder='', count=len(notes),
             createdAt='2026-01-12', undone=False)
detail = root + '/imports/' + batch['batchId']
requests, commands, errors = [], [], []


def transport(route):
    request = route.request
    url = urlparse(request.url)
    if url.netloc != urlparse(base).netloc:
        return route.abort()
    if not url.path.startswith('/api/'):
        return route.continue_()
    if url.path.startswith(root):
        requests.append((request.method, url.path, url.query))
    if url.path == root + '/search' and request.method == 'POST':
        return route.fulfill(json={'notes': [], 'nextOffset': None})
    if url.path == detail + '/undo' and request.method == 'POST':
        commands.append(request.post_data_json)
        if len(commands) == 1:
            return route.abort()
        return route.fulfill(status=409, json={'error': 'The notes changed.'})
    if request.method != 'GET':
        errors.append((request.method, url.path))
        return route.abort()
    if url.path == root + '/imports':
        return route.fulfill(json={'batches': [batch], 'nextOffset': None})
    if url.path == detail:
        if commands and requests.count(('GET', url.path, '')) == 2:
            return route.fulfill(status=403, json={'error': 'You need import permission.'})
        if commands:
            updated = [dict(n, status='edited') if n['status'] == 'ready' else n for n in notes]
            return route.fulfill(json={'notes': updated, 'digest': 'b' * 64})
        return route.fulfill(json={'notes': notes, 'digest': 'a' * 64})
    route.fulfill(json={
        'user': {'id': 'reader', 'name': 'Reader', 'email': 'reader@example.invalid',
                 'onboarding': {'welcomed': True}, 'mascot': {'enabled': False}},
        'spaces': [{'id': space, 'name': 'Field', 'kind': 'team', 'role': 'editor'}],
        'settings': {'surfaces': {}}, 'pages': [], 'notifications': [], 'members': [], 'notebooks': [],
        'databases': [], 'subjects': [], 'providers': [], 'presets': [], 'available': False,
        'agents': {'set_guide': {'name': 'set_guide'}},
    })


with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page(service_workers='block', reduced_motion='reduce')
    page.add_init_script("localStorage.setItem('set_token', 'fixture-only')")
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route_web_socket('**/*', lambda socket: None)
    page.route('**/*', transport)
    page.goto(f'{base}/app/space/{space}/notes', wait_until='domcontentloaded')
    page.get_by_role('button', name='Import notes', exact=True).press('Enter', timeout=60000)
    panel = page.get_by_role('dialog')
    panel.get_by_role('button', name='Recent imports').click()
    panel.get_by_role('button', name='Field visit').click()
    browse = panel.get_by_role('searchbox', name='Search this import by name')
    expect(browse).to_be_visible()
    expect(panel.get_by_role('button', name='Move')).to_have_count(0)
    reads = requests.copy()
    browse.fill('  CAFE\u0301  ')
    expect(panel.get_by_role('button', name='Open note Index/Café')).to_be_visible()
    expect(panel.get_by_role('status')).to_have_text('2 matches')
    browse.fill('Archive')
    expect(panel.get_by_role('button', name='Open note')).to_have_count(0)
    panel.get_by_role('button', name='Review undo').press('Enter')
    assert requests == reads and not commands
    search = panel.get_by_role('searchbox', name='Search notes by name')
    move = panel.get_by_role('button', name='Move 2001 notes to Trash')
    expect(move).to_be_enabled()
    expect(move).to_have_accessible_description(
        'Search filters this review only. Undo moves all eligible notes, even those on other pages.')
    reads = requests.copy()
    summaries = ['Move to Trash (2001)', 'Keep · edited (21)', 'Keep · still in use (1)', 'Already in Trash (1)']
    expect(panel.locator('summary')).to_have_text(summaries)
    panel.get_by_text(summaries[0], exact=True).press('Enter')
    panel.get_by_text(summaries[1], exact=True).press('Enter')
    expect(panel.locator('li')).to_have_count(42)
    ready = panel.get_by_role('list', name='Move to Trash')
    panel.get_by_role('button', name='Next page · Move to Trash').press('Enter')
    expect(panel.get_by_role('navigation', name='Move to Trash pages')).to_contain_text('21–40 of 2001')
    expect(ready.locator('li').first).to_have_text('Field/Log 20')
    expect(panel.get_by_role('list', name='Keep · edited').locator('li').first).to_have_text('Tables/Plot 0')
    search.fill('plot')
    forward = panel.get_by_role('button', name='Next page · Keep · edited')
    back = panel.get_by_role('button', name='Previous page · Keep · edited')
    forward.press('Enter')
    expect(forward).to_be_disabled()
    expect(forward).to_be_focused()
    page.keyboard.press('Enter')
    expect(panel.locator('li')).to_have_text(['Tables/Plot 20'])
    expect(panel.get_by_role('navigation', name='Keep · edited pages')).to_contain_text('21 of 21')
    page.keyboard.press('Shift+Tab')
    expect(back).to_be_focused()
    page.keyboard.press('Enter')
    expect(panel.locator('li')).to_have_count(20)
    expect(back).to_be_disabled()
    expect(back).to_be_focused()
    page.set_viewport_size({'width': 320, 'height': 700})
    search.fill('  CAFE\u0301  ')
    expect(panel.locator('li')).to_have_text([notes[-3]['name'], 'Index/Café'])
    expect(panel.get_by_role('status')).to_have_text('2 matches')
    assert panel.evaluate('el => el.scrollWidth <= el.clientWidth')
    search.fill('nothing here')
    expect(panel.get_by_role('status')).to_have_text('No matching notes.')
    expect(panel.locator('summary')).to_have_text([label + ' · 0 matches' for label in summaries])
    expect(move).to_be_enabled()
    panel.get_by_role('button', name='Clear filter').press('Enter')
    expect(search).to_be_focused()
    expect(search).to_have_value('')
    panel.get_by_text(summaries[0], exact=True).press('Enter')
    expect(ready.locator('li').first).to_have_text('Field/Log 0')
    search.fill('Index')
    search.press('Enter')
    assert requests == reads and not commands
    move.click()
    expect(panel.get_by_role('alert')).to_contain_text('confirm')
    search.fill('Archive')
    move.click()
    expect(panel.get_by_role('button', name='Review again')).to_be_visible()
    assert commands == [{'digest': 'a' * 64, 'requestId': commands[0]['requestId']}] * 2
    panel.get_by_role('button', name='Review again').click()
    expect(panel.get_by_role('alert')).to_contain_text('You need import permission.')
    expect(search).to_have_count(0)
    expect(move).to_have_count(0)
    panel.get_by_role('button', name='Retry').click()
    expect(panel).to_contain_text('No unchanged, unused notes remain')
    expect(search).to_have_value('')
    expect(panel.get_by_role('button', name='Move')).to_have_count(0)
    assert not errors, errors
    browser.close()
    print('PASS bounded import review, search, clear, full undo and stale review')

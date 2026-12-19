"""Compare replacement lessons on the real paths screen with isolated synthetic responses."""
import os
from urllib.parse import urlparse
from uuid import UUID

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a disposable loopback Vite server')
space = '10000000-0000-4000-8000-000000000001'
course = '20000000-0000-4000-8000-000000000001'
new_id = '20000000-0000-4000-8000-000000000002'
api = f'/api/spaces/{space}'
paths = f'{base}/app/space/{space}/paths'
original = [
    {'title': 'Opening', 'markdown': 'Sign in.', 'note': 'Private fixture tip'},
    {'title': 'Returns', 'markdown': 'Use the blue tray.', 'recall': {'question': 'Which tray?', 'answer': 'Blue'}},
    {'title': 'Closing', 'markdown': 'File the paper log.'},
]
updated = [
    {'title': 'Opening', 'markdown': 'Sign in.'},
    {'title': 'Returns', 'markdown': 'Use the green tray.'},
    {'title': 'Cart', 'markdown': 'Count each box.', 'recall': {'question': 'What do you count?', 'answer': 'Each box.'}},
    {'title': 'Extra', 'markdown': 'Read the notice.'},
]
path = {'id': course, 'space_id': space, 'title': 'Library', 'description': '',
        'items': [{'pageId': str(i)} for i in range(3)], 'assignees': [], 'due_date': None,
        'done_indices': [0], 'can_edit_steps': False, 'has_activities': False}


def exercise(browser, role):
    mobile = role == 'owner'
    page = browser.new_page(viewport={'width': 320 if mobile else 1280, 'height': 810}, is_mobile=mobile,
                            has_touch=mobile, reduced_motion='reduce', service_workers='block')
    page.add_init_script("localStorage.setItem('set_token', 'fixture-only')")
    page.route_web_socket('**/*', lambda _: None)
    errors, reads, uploads, imports, saves = [], [], [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))

    def transport(route):
        req, url = route.request, urlparse(route.request.url)
        if url.netloc != urlparse(base).netloc:
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.continue_()
        if url.path.endswith('/revision-preview'):
            reads.append(url.path)
            return route.fulfill(json={'title': 'Library (revision)', 'lessons': original, 'warnings': []})
        if req.method == 'POST' and url.path == api + '/training/preview':
            uploads.append(req.post_data_buffer)
            rows = original if len(uploads) == 1 else updated
            return route.fulfill(json={'title': 'File title', 'lessons': rows, 'warnings': ['Check the diagrams.']})
        if req.method == 'POST' and url.path == api + '/training/import':
            imports.append(req.post_data_json)
            if len(imports) == 1:
                return route.fulfill(status=503, json={'error': 'Lost response'})
            return route.fulfill(json={'path': {**path, 'id': new_id, 'title': imports[-1]['title'],
                                               'done_indices': [], 'items': [{'pageId': '3'}, {'pageId': '4'}]}})
        if req.method == 'PUT' and url.path.startswith(api + '/training/drafts/'):
            saves.append(req.post_data_json)
            return route.fulfill(json={'draft': req.post_data_json})
        if req.method != 'GET':
            errors.append((req.method, url.path))
            return route.fulfill(status=403, json={'error': 'Unexpected write'})
        route.fulfill(json={
            'user': {'id': 'reader', 'name': 'Trainer', 'email': 'trainer@example.invalid',
                     'onboarding': {'welcomed': True}, 'mascot': {'enabled': False}},
            'spaces': [{'id': space, 'name': 'Workspace', 'kind': 'team', 'role': role}],
            'settings': {'surfaces': {'paths': True}}, 'paths': [path], 'drafts': [], 'tasks': [],
            'pages': [{'id': str(i), 'title': row['title']} for i, row in enumerate(original + updated[1:3])],
            'members': [], 'activities': [], 'databases': [], 'notebooks': [], 'subjects': [], 'notifications': [],
            'providers': [], 'presets': [], 'available': False, 'agents': {'set_guide': {'name': 'set_guide'}},
        })

    page.route('**/*', transport)
    page.goto(paths + ('?compare=' + course if role == 'viewer' else ''), wait_until='domcontentloaded', timeout=60000)
    card = page.get_by_role('region', name='Library', exact=True)
    expect(card).to_be_visible(timeout=60000)
    link = card.get_by_role('link', name='Compare versions')
    if role == 'viewer':
        expect(link).to_have_count(0)
        expect(page.get_by_role('form', name='Compare versions')).to_have_count(0)
        assert not reads and not uploads and not errors
        page.close()
        return
    link.press('Enter')
    form = page.get_by_role('form', name='Compare versions')
    document = form.get_by_label('Training document', exact=True)
    preview = form.get_by_role('button', name='Preview lessons')
    review = page.get_by_role('button', name='Review refresher')
    document.set_input_files({'name': 'same.md', 'mimeType': 'text/markdown', 'buffer': b'Synthetic document'})
    preview.press('Enter')
    expect(page.get_by_role('heading', name='No lesson changes')).to_be_focused()
    expect(review).to_have_count(0)
    page.get_by_role('button', name='Compare another document').click()
    document.set_input_files({'name': 'replacement.md', 'mimeType': 'text/markdown', 'buffer': b'Synthetic update'})
    preview.click()
    changes = page.get_by_role('region', name='Review changes')
    expect(changes).to_contain_text('1 changed · 2 new · 1 removed · 1 unchanged')
    expect(changes).to_contain_text('3. Closing')
    expect(changes.get_by_text('Current text')).to_be_visible()
    expect(changes.get_by_text('Replacement text')).to_be_visible()
    expect(changes.locator('mark').nth(0)).to_have_text('blue')
    expect(changes.locator('mark').nth(1)).to_have_text('green')
    expect(changes.get_by_role('checkbox')).to_have_count(3)
    assert changes.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    changes.get_by_role('button', name='Clear selection').click()
    expect(review).to_be_disabled()
    changes.get_by_role('button', name='Select all').click()
    changes.get_by_role('checkbox', name='Include 4. Extra').press('Space')
    expect(review).to_have_text('Review refresher (2)')
    assert reads == [f'/api/paths/{course}/revision-preview'] and len(uploads) == 2
    assert not saves and not imports
    review.press('Enter')
    draft = page.get_by_role('form', name='New refresher')
    title = draft.get_by_role('textbox', name='Path title')
    expect(title).to_be_focused()
    expect(title).to_have_value('Library (refresher)')
    expect(draft.get_by_role('heading', name='Lessons (2)')).to_be_visible()
    expect(draft.get_by_role('textbox', name='Lesson text')).to_have_value('Use the green tray.')
    expect(draft.get_by_role('combobox', name='Practice game')).to_have_value('auto')
    expect(draft).to_contain_text('Check the diagrams.')
    if mobile:
        draft.get_by_role('button', name='Save draft').tap()
        expect(card).to_be_visible()
        assert not imports and len(saves) == 1 and saves[0]['lessons'] == updated[1:3]
        assert saves[0]['warnings'] == ['Check the diagrams.'] and 'replacement.md' not in str(saves)
    else:
        draft.get_by_role('button', name='Create refresher').press('Enter')
        draft.get_by_role('button', name='Retry import').press('Enter')
        expect(page.get_by_role('region', name='Library (refresher)', exact=True)).to_be_visible()
        assert not saves and len(imports) == 2 and imports[0] == imports[1]
        request_id = imports[0]['requestId']
        assert UUID(request_id).version == 4
        assert imports[0] == {'requestId': request_id, 'title': 'Library (refresher)', 'description': '',
                              'lessons': updated[1:3], 'activity': 'auto'}
    expect(card).to_contain_text('1/3 complete')
    assert not errors, errors
    page.close()


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    for role in ('viewer', 'editor', 'owner'):
        exercise(browser, role)
    browser.close()
    print('PASS: editor-only comparison, unchanged lessons, selected refresher, draft and safe retry')

"""Real app routes with synthetic editor imports, learner practice and intercepted sockets."""
import os
import re
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse
from uuid import UUID

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a disposable loopback Vite server')
space = '10000000-0000-4000-8000-000000000001'
course = '20000000-0000-4000-8000-000000000001'
lesson = '30000000-0000-4000-8000-000000000001'
tour = '30000000-0000-4000-8000-000000000002'
app = f'{base}/app/space/{space}'
api = f'/api/spaces/{space}'
source = '# First week\n## Arrival\nSign in.'
recall = {'question': 'Where do you sign in?', 'answer': 'At the reception desk.'}
materials = {'question': 'What should you bring?', 'answer': 'A notebook.'}
card = {**recall, 'pathId': course, 'pathTitle': 'Workshop', 'pageId': lesson, 'pageTitle': 'Arrival',
        'index': 0, 'version': 'a' * 32, 'intervals': {'again': 10, 'good': 1440, 'easy': 4320}}
private_answer = 'My own local response'
edition = '20000000-0000-4000-8000-000000000002'
template = {
    'title': 'Workshop (revision)', 'description': 'Reception desk', 'warnings': ['Check linked pages.'],
    'lessons': [
        {'title': 'Arrival', 'markdown': 'Sign in.', 'note': 'Show the desk log.', 'recall': recall},
        {'title': 'Closing', 'markdown': '1. Count badges.\n2. File the log.'},
        {'title': 'Cards', 'markdown': 'Q: Which color?\nA: Blue.'},
        {'title': 'Introduction', 'markdown': 'This is a tour.'},
    ],
}
next_review = (datetime.now(timezone.utc) + timedelta(days=3)).isoformat(timespec='milliseconds')


def combine_documents(page):
    names, held = [], []

    def preview(route):
        files = re.findall(rb'filename="([^"]+)"', route.request.post_data_buffer)
        assert len(files) == 1, 'Preview each source separately'
        name = files[0].decode()
        names.append(name)
        if name == 'Badges.txt' and names.count(name) == 1:
            return route.fulfill(status=503, json={'error': 'Temporary failure'})
        title = name.split('.')[0]
        result = {'title': title, 'lessons': [{'title': title, 'markdown': 'Read ' + title}], 'warnings': []}
        if name == 'Pending.txt':
            held.append((route, result))
            return
        route.fulfill(json=result)

    page.route(f'**{api}/training/preview', preview)
    start = page.get_by_role('button', name='Import training')
    expect(start).to_be_enabled(timeout=60000)
    start.press('Enter')
    form = page.get_by_role('form', name='Import training')
    path_title = form.get_by_role('textbox', name='Path title')
    lesson_title = form.get_by_role('textbox', name='Lesson title')
    body = form.get_by_role('textbox', name='Lesson text')
    note = form.get_by_role('textbox', name='Lesson note')
    question = form.get_by_role('textbox', name='Question', exact=True)
    answer = form.get_by_role('textbox', name='Answer', exact=True)
    read = form.get_by_role('button', name='Preview lessons')
    add = form.get_by_role('button', name='Add documents')
    documents = form.get_by_role('list', name='Training documents')
    outline = form.get_by_role('list', name='Lesson outline').get_by_role('button')

    def choose(*files):
        form.get_by_label('Training document', exact=True).set_input_files([
            {'name': name, 'mimeType': 'text/plain', 'buffer': name.encode()} for name in files
        ])
        expect(form).to_contain_text(re.compile('.*'.join(map(re.escape, files)), re.S))
        expect(read).to_be_enabled()

    choose('Welcome.md', 'Arrival.txt')
    expect(documents.get_by_text('Queued')).to_have_count(2)
    read.press('Enter')
    expect(lesson_title).to_have_value('Welcome')
    expect(form.get_by_role('button', name='2. Arrival')).to_be_visible()
    expect(outline.first).to_have_accessible_description('Welcome.md')
    expect(outline.nth(1)).to_have_accessible_description('Arrival.txt')
    assert names == ['Welcome.md', 'Arrival.txt']
    path_title.fill('Team orientation')
    body.fill('Sign in at reception.')
    note.fill('Practice with a partner.')
    form.get_by_role('checkbox', name='Add recall question').press('Space')
    question.fill(recall['question'])
    answer.fill(recall['answer'])

    # Stop during the second document. Even a late successful response must not append the first.
    add.tap()
    expect(form.get_by_role('textbox', name='Paste text')).to_be_visible()
    expect(form.get_by_role('button', name='Try an example')).to_have_count(0)
    choose('Extra.md', 'Pending.txt', 'Last.md')
    with page.expect_request(lambda req: req.url.endswith('/training/preview') and b'Pending.txt' in req.post_data_buffer):
        read.press('Enter')
    rows = documents.get_by_role('listitem')
    expect(rows.nth(0)).to_contain_text('Ready · 1 lesson')
    expect(rows.nth(1)).to_contain_text('Reading…')
    expect(rows.nth(2)).to_contain_text('Queued')
    form.get_by_role('button', name='Stop preview').tap()
    # The next keyboard command must target the newly focused control.
    expect(read).to_be_focused()
    expect(documents.get_by_text('Queued')).to_have_count(3)
    assert names[-2:] == ['Extra.md', 'Pending.txt']
    route, result = held.pop()
    route.fulfill(json=result)
    form.get_by_role('button', name='Back to lessons').press('Enter')
    expect(form.get_by_role('heading', name='Lessons (2)')).to_be_visible()
    expect(body).to_have_value('Sign in at reception.')

    add.press('Enter')
    choose('Review.md', 'Badges.txt')
    read.press('Enter')
    expect(form.get_by_role('alert')).to_contain_text('Badges.txt')
    expect(rows.nth(0)).to_contain_text('Ready · 1 lesson')
    expect(rows.nth(1)).to_contain_text('Failed')
    assert names[-2:] == ['Review.md', 'Badges.txt']
    expect(read).to_be_enabled()
    read.press('Enter')
    expect(lesson_title).to_be_focused()
    expect(lesson_title).to_have_value('Review')
    expect(path_title).to_have_value('Team orientation')
    expect(form.get_by_role('heading', name='Lessons (4)')).to_be_visible()
    expect(form.get_by_role('button', name='3. Review')).to_have_attribute('aria-current', 'step')
    expect(form.get_by_role('button', name='4. Badges')).to_be_visible()
    expect(outline.nth(2)).to_have_accessible_description('Review.md')
    expect(outline.nth(3)).to_have_accessible_description('Badges.txt')
    form.get_by_role('button', name='1. Welcome').press('Enter')
    expect(body).to_have_value('Sign in at reception.')
    expect(note).to_have_value('Practice with a partner.')
    expect(question).to_have_value(recall['question'])
    expect(answer).to_have_value(recall['answer'])
    assert form.evaluate('el => el.scrollWidth <= el.clientWidth + 1')

    # A local preview must not load embedded material, visit links or write progress.
    markdown = '**Sign in** at [reception](https://example.invalid). [[Desk]]\n\n![badge](https://example.invalid/badge)\n\n((abc12345))'
    body.fill(markdown)
    preview = form.get_by_role('button', name='Preview as learner')
    preview.focus()
    root = page.locator('[data-scroll-root]')
    scroll = root.evaluate('el => el.scrollTop')
    requests = []
    page.on('request', lambda request: requests.append(request.url))
    preview.press('Enter')
    dialog = page.get_by_role('dialog', name='Learner preview')
    expect(dialog.get_by_role('heading', name='Welcome')).to_be_focused()
    expect(dialog.get_by_text('Practice with a partner.')).to_be_visible()
    expect(dialog.locator('strong')).to_have_text('Sign in')
    expect(dialog.locator('a, img, iframe, [role=link]')).to_have_count(0)
    expect(dialog.get_by_text(recall['answer'])).to_have_count(0)
    draft = dialog.get_by_role('textbox', name='Your answer')
    attempt = dialog.get_by_role('button', name='Try question')
    expect(draft).to_have_count(0)
    attempt.press('Enter')
    expect(dialog.get_by_role('heading', name=recall['question'])).to_be_focused()
    expect(dialog.get_by_text('Practice with a partner.')).to_have_count(0)
    expect(dialog.locator('strong')).to_have_count(0)
    draft.fill(private_answer)
    dialog.get_by_role('button', name='Show answer').tap()
    expect(dialog.get_by_text(recall['answer'])).to_be_visible()
    assert dialog.locator('article').evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    dialog.get_by_role('button', name='Read lesson').tap()
    expect(dialog.get_by_role('heading', name='Welcome')).to_be_focused()
    expect(dialog.locator('strong')).to_have_text('Sign in')
    attempt.tap()
    expect(dialog.get_by_text(recall['answer'])).to_have_count(0)
    expect(draft).to_have_value(private_answer)
    dialog.get_by_role('button', name='Next lesson').tap()
    expect(dialog.get_by_role('heading', name='Arrival')).to_be_focused()
    assert dialog.locator('article').evaluate('el => !el.getAnimations().length')  # reduced motion
    dialog.get_by_role('button', name='Previous').press('Enter')
    attempt.press('Enter')
    expect(draft).to_have_value('')
    page.keyboard.press('Escape')
    expect(preview).to_be_focused()
    assert not requests, requests
    assert root.evaluate('el => el.scrollTop') == scroll
    expect(body).to_have_value(markdown)
    expect(answer).to_have_value(recall['answer'])

    # Keep both halves linked to the source after editing, splitting and moving.
    body.fill('First part. Second part.')
    body.evaluate('el => el.setSelectionRange(12, 12)')
    form.get_by_role('button', name='Split at cursor').press('Enter')
    expect(outline.nth(1)).to_have_accessible_description('Welcome.md')
    form.get_by_role('button', name='Move lesson down').press('Enter')
    expect(outline.nth(1)).to_have_accessible_description('Arrival.txt')
    expect(outline.nth(2)).to_have_accessible_description('Welcome.md')
    expect(form.get_by_text('Welcome.md · 2 lessons', exact=True)).to_be_visible()
    form.get_by_role('button', name='Add lesson', exact=True).press('Enter')
    expect(outline.last).to_have_accessible_description('')
    form.get_by_role('button', name='Remove lesson').press('Enter')
    expect(outline).to_have_count(5)
    expect(outline.last).to_have_accessible_description('Badges.txt')
    assert not requests, requests


def extra_practice(page, empty):
    writes = []

    def record_write(request):
        if request.method not in ('GET', 'HEAD', 'OPTIONS'):
            writes.append((request.method, urlparse(request.url).path))

    page.on('request', record_write)
    start = page.get_by_role('button', name=re.compile('^Extra practice'))
    draft = page.get_by_role('textbox', name='Your answer')
    reveal = page.get_by_role('button', name='Show answer')
    done = page.get_by_role('button', name='Got it')
    first = page.get_by_role('heading', name=recall['question'])
    start.tap()
    expect(page.get_by_role('heading', name='Extra practice', level=1)).to_be_visible()
    expect(first).to_be_focused()
    draft.fill(private_answer)
    reveal.tap()
    expect(page.get_by_text(recall['answer'])).to_be_visible()
    page.get_by_role('button', name='Repeat later').tap()

    # Skip the incomplete tour and keep both completed steps that use the same page.
    expect(page.get_by_role('heading', name=materials['question'])).to_be_focused()
    expect(draft).to_have_value('')
    reveal.tap()
    expect(page.get_by_text(materials['answer'])).to_be_visible()
    expect(page.get_by_role('link', name='Review lesson')).to_have_attribute(
        'href', f'/app/space/{space}/page/{lesson}?path={course}&step=2')
    assert page.locator('[data-scroll-root]').evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    done.tap()
    expect(first).to_be_focused()
    expect(draft).to_have_value('')
    draft.fill(private_answer)
    reveal.tap()
    page.get_by_role('button', name='Try again').tap()
    expect(first).to_be_focused()
    expect(draft).to_have_value('')
    reveal.tap()
    done.tap()
    expect(page).to_have_url(f'{app}/practice?path={course}')
    expect(empty.locator('time')).to_have_attribute('datetime', next_review)

    start.tap()
    expect(first).to_be_visible()
    page.get_by_role('button', name='End session').tap()
    expect(empty.locator('time')).to_have_attribute('datetime', next_review)
    page.remove_listener('request', record_write)
    assert not writes, writes


def exercise(browser, role, *, combine=False):
    learner = role == 'viewer'
    mobile = learner or combine
    page = browser.new_page(viewport={'width': 320 if mobile else 1280, 'height': 844},
                            has_touch=mobile, is_mobile=mobile, reduced_motion='reduce', service_workers='block')
    errors, uploads, imports, ratings, pending = [], [], [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.add_init_script("localStorage.setItem('set_token', 'fixture-only')")
    page.route_web_socket('**/*', lambda socket: None)

    enabled = role != 'owner'
    settings_attempts = 0
    delegated = {'trainer': ['training'], 'planner': ['paths']}.get(role)
    trying_example = False
    revisions = []
    drafts, saves = {}, []

    def transport(route):
        nonlocal enabled, settings_attempts
        request = route.request
        url = urlparse(request.url)
        if url.netloc != urlparse(base).netloc:
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.continue_()
        if trying_example:
            errors.append(f'Example triggered {request.method} {url.path} before preview')
        if private_answer.encode() in (request.post_data_buffer or b''):
            errors.append('Local answer sent to the API')
        if request.method == 'PATCH' and url.path == api + '/settings':
            assert role == 'owner' and request.post_data_json == {'settings': {'surfaces': {'paths': True}}}
            settings_attempts += 1
            if settings_attempts == 1:
                pending.append(route)
                return
            enabled = True
            return route.fulfill(json={'ok': True})
        if url.path == api + '/training/drafts':
            assert not learner
            return route.fulfill(json={'drafts': [
                {'requestId': key, 'title': d['title'], 'version': d['version'], 'updatedAt': d['updatedAt'],
                 'lessonCount': len(d['lessons'])} for key, d in drafts.items()
            ]})
        if url.path.startswith(api + '/training/drafts/'):
            key = url.path.rsplit('/', 1)[-1]
            if request.method == 'DELETE':
                assert url.query == 'version=1'
                del drafts[key]
                return route.fulfill(json={'ok': True})
            if request.method == 'PUT':
                body = request.post_data_json
                saves.append((key, body))
                version = body.get('version', 0)
                if version == 2:
                    return route.fulfill(status=409, json={'error': 'Changed'})
                drafts[key] = {**body, 'requestId': key, 'version': version + 1, 'updatedAt': next_review}
                if len(saves) == 1:
                    return route.fulfill(status=503, json={'error': 'Lost reply'})
            return route.fulfill(json={'draft': drafts[key]})
        if url.path == api + '/training/preview' and request.method == 'POST':
            uploads.append(request.post_data_buffer)
            return route.fulfill(json={'title': 'First week', 'lessons': [{'title': 'Arrival', 'markdown': 'Sign in.'}],
                                       'warnings': []})
        if url.path == f'/api/paths/{course}/revision-preview':
            revisions.append(request.method)
            if len(revisions) == 1:
                return route.fulfill(status=503, json={'error': 'Unavailable'})
            return route.fulfill(json=template)
        if url.path == api + '/training/import' and request.method == 'POST':
            imports.append(request.post_data_json)
            if len(imports) == 1:
                return route.fulfill(status=503, json={'error': 'Temporary failure'})
            return route.fulfill(json={'path': {'id': edition if len(imports) > 2 else course,
                                  'space_id': space, 'title': imports[-1]['title'],
                                  'description': '', 'items': [{'pageId': lesson, 'recall': recall}],
                                  'assignees': [], 'due_date': None}})
        if url.path.endswith('/assign'):
            errors.append('Assignment must be a separate action')
        if url.path == f'/api/paths/{course}/practice' and request.method == 'POST':
            ratings.append(request.post_data_json)
            if len(ratings) == 1:
                pending.append(route)
                return
            return route.fulfill(json={'dueAt': next_review})
        reviewed = len(ratings) >= 2
        summary = {'due': int(not reviewed), 'upcoming': int(reviewed), 'nextDueAt': next_review if reviewed else None}
        if url.path == f'/api/paths/{course}':
            return route.fulfill(json={
                'path': {'id': course, 'space_id': space, 'title': card['pathTitle'], 'items': [
                    {'pageId': lesson, 'recall': recall},
                    {'pageId': tour, 'recall': {'question': 'Where does the tour end?', 'answer': 'Outside.'}},
                    {'pageId': lesson, 'recall': materials},
                ]},
                'progress': [{'item_index': 0, 'done': True}, {'item_index': 2, 'done': True}],
            })
        if url.path == api + '/practice':
            if url.query == f'path={course}':
                return route.fulfill(json={**summary, 'cards': [], 'otherDue': 2,
                                           'path': {'id': course, 'title': card['pathTitle']}})
            if url.query:
                return route.fulfill(status=404, json={'error': 'Unknown path'})
            return route.fulfill(json={**summary, 'cards': [] if reviewed else [card]})
        route.fulfill(json={
            'user': {'id': role, 'name': 'Tester', 'email': 'tester@example.invalid',
                     'onboarding': {'welcomed': True}, 'mascot': {'enabled': False}},
            'spaces': [{'id': space, 'name': 'Course', 'kind': 'team',
                        **({'role': 'viewer', 'permissions': delegated} if delegated else {'role': role})}],
            'settings': {'surfaces': {'paths': enabled}}, 'paths': [], 'tasks': [], 'completedToday': 0,
            'practice': summary if learner else None,
            'pages': [{'id': lesson, 'title': 'Arrival'}, {'id': tour, 'title': 'Tour'}] if learner or len(imports) >= 2 else [],
            'members': [{'id': 'viewer', 'name': 'Test learner', 'role': 'viewer'}],
            'activities': [], 'total': 0, 'databases': [], 'notebooks': [], 'subjects': [], 'notifications': [],
            'providers': [], 'presets': [], 'available': False, 'agents': {'set_guide': {'name': 'set_guide'}},
        })

    page.route('**/*', transport)
    page.goto(app + ('/tasks' if role in ('owner', 'viewer') else '/paths'), wait_until='domcontentloaded', timeout=60000)
    if combine:
        combine_documents(page)
        assert not imports and not saves and not revisions
    elif role == 'owner':
        setup = page.get_by_role('link', name='Work surfaces')
        expect(setup).to_be_visible(timeout=60000)
        setup.press('Enter')
        switch = page.get_by_role('switch', name='Learning Paths', exact=True)
        expect(switch).not_to_be_checked()
        guide = page.get_by_role('button', name='Quick guide', exact=True)
        guide.press('Enter')
        dialog = page.get_by_role('dialog')
        dialog.get_by_role('button', name='Set up training').press('Enter')
        steps = page.get_by_role('complementary', name='Step-by-step guide')
        expect(steps).to_contain_text('Step 1 of 2')
        expect(steps.get_by_role('link')).to_have_count(0)
        with page.expect_request(lambda req: req.method == 'PATCH' and req.url.endswith('/settings')):
            switch.press('Space')
        expect(switch).to_be_focused()
        expect(switch).to_be_disabled()
        page.keyboard.press('Space')
        pending.pop().fulfill(status=503, json={'error': 'Try again'})
        expect(switch).to_have_accessible_description(re.compile('confirm the change'))
        expect(switch).not_to_be_checked()
        expect(switch).to_be_focused()
        expect(page.get_by_role('link', name='Open Learning Paths')).to_have_count(0)
        page.keyboard.press('Space')
        expect(switch).to_be_checked()
        expect(page.get_by_text(re.compile('confirm the change'))).to_have_count(0)
        expect(steps).to_contain_text('Learning Paths is on')
        expect(switch).to_be_focused()
        page.keyboard.press('Tab')
        expect(page.get_by_role('link', name='Open Learning Paths')).to_be_focused()
        page.keyboard.press('Enter')
        expect(steps).to_contain_text('Step 2 of 2')
        steps.get_by_role('button', name='Finish guide').press('Enter')
        expect(page.get_by_role('button', name='Import training')).to_be_enabled()
        assert enabled and settings_attempts == 2 and not uploads and not imports
        guide.press('Enter')
        dialog.get_by_role('button', name='Create training').press('Enter')
        form = page.get_by_role('form', name='Import training')
        form.get_by_role('textbox', name='Paste text').fill(source)
        expect(steps).to_contain_text('Drafts are private')
        expect(steps.get_by_role('link')).to_have_count(0)
        form.get_by_role('button', name='Preview lessons').press('Enter')
        form.get_by_role('checkbox', name='Add recall question').check()
        form.get_by_role('textbox', name='Question', exact=True).fill('Where should you sign in?')
        save = form.get_by_role('button', name='Save draft')
        save.press('Enter')
        expect(form.get_by_role('alert')).to_contain_text('Could not confirm')
        expect(steps).to_contain_text('Step 1 of 2')
        save.press('Enter')
        resume = page.get_by_role('link', name='Resume First week')
        expect(resume).to_be_focused()
        expect(steps).to_contain_text('Step 2 of 2')
        expect(steps.get_by_role('link')).to_have_count(0)
        assert saves[0] == saves[1] and not imports
        page.reload(wait_until='domcontentloaded')
        expect(resume).to_be_focused()
        resume.press('Enter')
        expect(steps).to_have_count(0)
        expect(form.get_by_role('textbox', name='Question', exact=True)).to_have_value('Where should you sign in?')
        expect(form.get_by_role('textbox', name='Answer', exact=True)).to_have_value('')
        answer = form.get_by_role('textbox', name='Answer', exact=True)
        answer.fill('At reception.')
        save.press('Enter')
        expect(resume).to_be_focused()
        resume.press('Enter')
        expect(answer).to_have_value('At reception.')
        form.get_by_role('textbox', name='Path title').fill('Second copy')
        save.press('Enter')
        expect(form.get_by_role('alert')).to_contain_text('This draft changed')
        expect(form.get_by_role('button', name='Create path')).to_be_disabled()
        form.get_by_role('button', name='Save as new draft').press('Enter')
        expect(page.get_by_role('link', name='Resume Second copy')).to_be_focused()
        assert len(drafts) == 2 and saves[2][1]['version'] == 1
        assert saves[3][1]['version'] == 2 and 'version' not in saves[4][1]
        page.get_by_role('button', name='Delete Second copy').press('Enter')
        dialog = page.get_by_role('dialog')
        dialog.get_by_role('button', name='Keep draft').press('Enter')
        assert len(drafts) == 2
        page.get_by_role('button', name='Delete Second copy').press('Enter')
        dialog.get_by_role('button', name='Delete draft').press('Enter')
        expect(resume).to_be_focused()
        assert len(drafts) == 1 and not imports
    elif role == 'planner':
        expect(page.get_by_text('Choose New path', exact=False)).to_be_visible()
        expect(page.get_by_text('Import training', exact=False)).to_have_count(0)
        page.get_by_role('button', name='New path').press('Enter')
        expect(page.get_by_label('Path title')).to_be_focused()
        page.get_by_role('button', name='Cancel', exact=True).press('Enter')
        assert not uploads and not imports
    elif role == 'trainer':
        expect(page.get_by_text('Use Import training', exact=False)).to_be_visible()
        expect(page.get_by_text('New path', exact=False)).to_have_count(0)
        page.get_by_role('link', name='My Tasks', exact=True).press('Enter')
        page.get_by_role('link', name='Import training').press('Enter')
        form = page.get_by_role('form', name='Import training')
        form.get_by_role('button', name='Try an example').click()
        form.get_by_role('button', name='Preview lessons').click()
        expect(form.get_by_label('Path title')).to_have_value('First week')
        expect(form.get_by_label('Practice game')).to_have_count(0)
        form.get_by_role('button', name='Create path').press('Enter')
        form.get_by_role('button', name='Retry import').press('Enter')
        expect(page).to_have_url(app + '/paths#' + course)
        expect(page.get_by_role('button', name='Import training')).to_be_enabled()
        expect(page.get_by_role('button', name='Step 1 complete, Arrival')).to_be_enabled()
        expect(page.get_by_role('form', name='Assign First week')).to_have_count(0)
        expect(page.get_by_text('Path created.', exact=True)).to_be_visible()
        assert len(imports) == 2 and imports[0] == imports[1] and 'activity' not in imports[1]
    elif not learner:
        start = page.get_by_role('button', name='Import training')
        expect(start).to_be_enabled(timeout=60000)
        start.press('Enter')
        form = page.get_by_role('form', name='Import training')
        paste = form.get_by_role('textbox', name='Paste text')
        example = form.get_by_role('button', name='Try an example')
        expect(example).to_be_visible()
        trying_example = True
        example.press('Enter')
        expect(paste).to_be_focused()
        expect(paste).to_have_value(re.compile(r'^# Library desk handover\n.*\n1\. .*\n## A complete loan kit\n.*\n- A charging cable$', re.S))
        assert not re.search(r'^[QA]:', paste.input_value(), re.M)
        form.get_by_role('button', name='Clear example').press('Enter')
        expect(paste).to_be_focused()
        expect(paste).to_have_value('')
        example.press('Enter')
        paste.press('x')
        expect(form.get_by_role('button', name=re.compile('example'))).to_have_count(0)
        paste.fill(source)
        trying_example = False
        form.get_by_role('button', name='Preview lessons').press('Enter')
        title = form.get_by_role('textbox', name='Path title')
        expect(title).to_have_value('First week')
        assert len(uploads) == 1 and b'name="files"; filename="Training.md"' in uploads[0]
        # WebKit exposes the multipart headers but omits file bytes in intercepted requests.
        if browser.browser_type.name == 'chromium':
            assert source.encode() in uploads[0].replace(b'\r\n', b'\n')
        assert not imports
        title.fill('Workshop')
        body = form.get_by_role('textbox', name='Lesson text')
        body.fill('Sign in at the reception desk.')
        form.get_by_role('checkbox', name='Add recall question').press('Space')
        form.get_by_role('textbox', name='Question').fill(recall['question'])
        form.get_by_role('textbox', name='Answer').fill(recall['answer'])
        form.get_by_role('button', name='Create path').press('Enter')
        expect(form.get_by_role('alert')).to_contain_text('Could not confirm')
        expect(body).to_have_value('Sign in at the reception desk.')
        assignment = page.get_by_role('form', name='Assign Workshop')
        expect(assignment).to_have_count(0)
        form.get_by_role('button', name='Retry import').press('Enter')
        expect(assignment).to_be_focused()
        member = assignment.get_by_role('checkbox', name='Test learner')
        expect(member).to_be_visible()
        expect(member).not_to_be_checked()
        expect(page).to_have_url(app + '/paths#' + course)
        assert UUID(imports[0]['requestId']).version == 4
        assert imports == [{'activity': 'auto', 'requestId': imports[0]['requestId'], 'title': 'Workshop', 'description': '',
                            'lessons': [{'title': 'Arrival', 'markdown': 'Sign in at the reception desk.',
                                         'recall': recall}]}] * 2, imports
        assignment.get_by_role('button', name='Cancel').click()
        expect(page.get_by_role('button', name='Clone with shared pages')).to_be_visible()
        page.get_by_role('link', name='New revision').press('Enter')
        expect(page.get_by_role('alert')).to_contain_text('Could not prepare')
        page.get_by_role('button', name='Retry').press('Enter')
        revision = page.get_by_role('form', name='New revision')
        expect(revision.get_by_label('Path title')).to_have_value(template['title'])
        expect(revision.get_by_label('Lesson note')).to_have_value('Show the desk log.')
        expect(revision.get_by_role('textbox', name='Answer', exact=True)).to_have_value(recall['answer'])
        expect(revision.get_by_text('Check linked pages.')).to_be_visible()
        revision.get_by_label('Lesson note').fill('Use the new log.')
        revision.get_by_role('button', name='Suggest questions').press('Enter')
        expect(page.get_by_role('heading', name='Review question 1 of 2')).to_be_focused()
        expect(page.get_by_role('textbox', name='Answer', exact=True)).to_have_value(template['lessons'][1]['markdown'])
        prompt = page.get_by_role('textbox', name='Question', exact=True)
        prompt.fill('Eight kits come back. One lacks a cable and another lacks a light. How many are ready to lend?')
        assert prompt.evaluate("el => el.scrollWidth <= el.clientWidth + 1"), 'Review questions must wrap'
        prompt.fill('What are the closing steps?')
        page.get_by_role('button', name='Keep question').press('Enter')
        expect(page.get_by_role('heading', name='Review question 2 of 2')).to_be_focused()
        expect(page.get_by_role('textbox', name='Question', exact=True)).to_have_value('Which color?')
        page.get_by_role('button', name='Skip', exact=True).press('Enter')
        expect(revision.get_by_text('2 of 4 lessons have a recall question')).to_be_focused()
        revision.get_by_role('button', name='Preview as learner').press('Enter')
        preview = page.get_by_role('dialog', name='Learner preview')
        expect(preview.get_by_role('heading', name='Cards')).to_be_focused()
        preview.get_by_role('button', name='Next lesson').press('Enter')
        preview.get_by_role('button', name='Back to draft').press('Enter')
        expect(revision.get_by_role('textbox', name='Lesson title')).to_have_value('Cards')
        assert len(imports) == 2 and revisions == ['GET', 'GET']
        revision.get_by_role('button', name='Create revision').press('Enter')
        expect(page.get_by_role('form', name='Assign Workshop (revision)')).to_be_visible()
        assert imports[-1]['requestId'] != imports[0]['requestId']
        assert imports[-1]['lessons'] == [
            {**template['lessons'][0], 'note': 'Use the new log.'},
            {**template['lessons'][1], 'recall': {'question': 'What are the closing steps?',
                                                'answer': template['lessons'][1]['markdown']}},
            *template['lessons'][2:],
        ]
        assert len(imports) == 3 and len(uploads) == 1
    else:
        link = page.get_by_role('link', name='Practice now')
        expect(link).to_contain_text('1 question ready', timeout=60000)
        expect(link).to_have_attribute('href', f'/app/space/{space}/practice')
        expect(page.get_by_text('Import training')).to_have_count(0)
        link.tap()
        expect(page.get_by_role('heading', name=card['question'])).to_be_focused()
        expect(page.get_by_text(card['answer'])).to_have_count(0)
        page.get_by_role('textbox', name='Your answer').fill(private_answer)
        page.get_by_role('button', name='Show answer').tap()
        expect(page.get_by_text(card['answer'])).to_be_visible()
        expect(page.get_by_role('link', name='Review lesson')).to_have_attribute(
            'href', f'/app/space/{space}/page/{lesson}?path={course}&step=0')
        assert not ratings
        reminder = page.get_by_role('button', name='Download one-time calendar reminder')
        easy = page.get_by_role('button', name=re.compile('easy 3 days', re.I))
        with page.expect_request(f'**/api/paths/{course}/practice'):
            easy.tap()
        expect(page.get_by_text('Saving review…')).to_be_visible()
        expect(reminder).to_have_count(0)
        expect(easy).to_be_disabled()
        pending.pop().fulfill(status=503, json={'error': 'Temporary failure'})
        retry = page.get_by_role('button', name='Retry review')
        expect(retry).to_be_focused()
        expect(reminder).to_have_count(0)
        expect(page.get_by_text(private_answer)).to_be_visible()
        assert page.locator('[data-scroll-root]').evaluate('el => el.scrollWidth <= el.clientWidth + 1')
        retry.tap()
        expect(page.get_by_role('heading', name='You’re caught up')).to_be_visible()
        expect(page.locator('time')).to_have_attribute('datetime', next_review)

        def check_next_review(scope=''):
            with page.expect_download() as download:
                reminder.tap()
            assert download.value.suggested_filename == 'set-practice.ics'
            calendar = download.value.path().read_bytes().decode().replace('\r\n ', '')
            assert f'URL:{app}/practice{scope}\r\n' in calendar
            assert scope or course not in calendar
            assert datetime.fromisoformat(next_review).strftime('DTSTART:%Y%m%dT%H%M%SZ\r\n') in calendar
            assert 'TRIGGER:PT0S\r\n' in calendar and 'RRULE' not in calendar
            assert all(value not in calendar for value in (
                private_answer, card['question'], card['answer'], card['pathTitle'], card['pageTitle'],
                'fixture-only', 'tester@example.invalid', lesson, tour,
            ))
            assert page.locator('[data-scroll-root]').evaluate('el => el.scrollWidth <= el.clientWidth + 1')
            expect(page.get_by_role('link', name='Continue to Tour')).to_have_attribute(
                'href', f'/app/space/{space}/page/{tour}?path={course}&step=1')

        check_next_review()
        expect(page.get_by_text(private_answer)).to_have_count(0)
        assert ratings == [{'index': 0, 'pageId': lesson, 'version': card['version'], 'rating': 'easy'}] * 2, ratings
        page.route(f'**{api}/practice', lambda route: route.fulfill(
            json={'cards': [], 'due': 0, 'upcoming': 0, 'nextDueAt': None}))
        page.reload(wait_until='domcontentloaded')
        expect(page.get_by_text('No questions due', exact=True)).to_be_visible()
        expect(reminder).to_have_count(0)

        # A fresh course visit has no in-memory review history to infer its next lesson from.
        scope = f'?path={course}'
        page.goto(app + '/practice' + scope, wait_until='domcontentloaded')
        queue = page.get_by_role('link', name=re.compile('^All practice'))
        expect(queue).to_have_attribute('href', f'/app/space/{space}/practice')
        expect(queue).to_contain_text('2 due elsewhere')
        empty = page.get_by_role('region', name='No questions due')
        expect(empty.get_by_text(card['pathTitle'], exact=True)).to_be_visible()
        expect(page.get_by_role('button', name='Show answer')).to_have_count(0)
        check_next_review(scope)
        extra_practice(page, empty)
        assert len(ratings) == 2

        page.goto(f'{app}/practice?path={edition}', wait_until='domcontentloaded')
        expect(page.get_by_role('alert')).to_contain_text('Practice is unavailable for this path.')
        expect(reminder).to_have_count(0)
        expect(queue).to_have_attribute('href', f'/app/space/{space}/practice')
        queue.tap()
        expect(page).to_have_url(app + '/practice')
        expect(page.get_by_text('No questions due', exact=True)).to_be_visible()
        expect(queue).to_have_count(0)
    assert not errors, errors
    page.close()


with sync_playwright() as p:
    for engine in [p.chromium, p.webkit]:
        executable = os.environ.get('SET_BROWSER_EXECUTABLE') if engine.name == 'chromium' else None
        browser = engine.launch(executable_path=executable)
        exercise(browser, 'owner')
        exercise(browser, 'editor')
        exercise(browser, 'editor', combine=True)
        exercise(browser, 'planner')
        exercise(browser, 'trainer')
        exercise(browser, 'viewer')
        browser.close()
        print('PASS', engine.name, 'multi-document import, private drafts, revision, recall review, assignment, mobile and extra practice, calendar and retries')

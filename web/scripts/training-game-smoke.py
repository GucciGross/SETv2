"""Exercise import, editor-only game receipts and retry against synthetic endpoints."""
import os
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlparse
from uuid import UUID

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a disposable loopback Vite server')
space = '10000000-0000-4000-8000-000000000001'
course = '20000000-0000-4000-8000-000000000001'
lesson = '30000000-0000-4000-8000-000000000001'
game = '40000000-0000-4000-8000-000000000001'
chunk = '50000000-0000-4000-8000-000000000001'
api = f'/api/spaces/{space}'
root = f'/app/space/{space}'
studio = f'{root}/h5p/{game}?preview=1'
steps = '1. Count the loan kits.\n2. Check the previous shift log.\n3. Record any difference.'
row = {'title': 'Open the desk', 'markdown': steps}
path = {'id': course, 'space_id': space, 'title': 'Library handover', 'description': '',
        'items': [{'pageId': lesson}], 'done_indices': [], 'assignees': [], 'due_date': None}


def exercise(browser, case, mobile):
    page = browser.new_page(viewport={'width': 320 if mobile else 1280, 'height': 844},
                            has_touch=mobile, is_mobile=mobile, reduced_motion='reduce', service_workers='block')
    page.add_init_script("localStorage.setItem('set_token', 'fixture-only')")
    page.route_web_socket('**/*', lambda socket: None)
    editor = case not in ('viewer', 'cards-viewer')
    imports, builds, launches, errors = [], [], [], []
    offline = True
    page.on('pageerror', lambda error: errors.append(str(error)))
    activity = {'id': game, 'spaceId': space, 'title': 'Library handover game', 'canEdit': True,
                'draftRevision': 1, 'publishedRevision': None, 'hasUnpublishedChanges': True,
                'library': {'auto': 'H5P.SortParagraphs 0.11', 'mistake': 'H5P.QuestionSet 1.20'}.get(case, 'H5P.BranchingScenario 1.8')}

    def transport(route):
        req, url = route.request, urlparse(route.request.url)
        if url.netloc != urlparse(base).netloc:
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.continue_()
        if url.path == '/api/notebooks/' + course:
            return route.fulfill(json={'notebook': {'id': course, 'space_id': space, 'title': 'Library'},
                                       'sources': [{'id': lesson, 'name': 'Return desk', 'status': 'ready'}]})
        if case == 'cards-agent' and url.path == api + '/mcp/mine/handoffs':
            assert req.method == 'GET' and parse_qs(url.query) == {'requestId': [game]}
            if offline:
                return route.fulfill(status=503, json={'error': 'Offline'})
            return route.fulfill(json={'items': [
                {'requestId': game, 'state': 'completed', 'backgroundRun': True, 'searchIn': 'workspace',
                 'reply': 'Untrusted reply', 'results': {'tool': 'find_passages', 'hits': [
                     {'kind': 'page', 'id': lesson, 'changed': True},
                     {'kind': 'notebook', 'id': course, 'sourceId': lesson, 'chunkId': chunk,
                      'title': 'Library', 'source': 'Return desk', 'excerpt': 'Untrusted excerpt'},
                 ]}},
            ]})
        if url.path == '/api/sources/' + lesson + '/chunks':
            return route.fulfill(json={'chunks': [dict(id=chunk, idx=0, heading='Returns', content='Use the blue tray.')]})
        if url.path == api + '/h5p/card-source':
            params = parse_qs(url.query)
            if 'chunkId' in params:
                assert editor and params == {'kind': ['notebook'], 'id': [course], 'sourceId': [lesson], 'chunkId': [chunk]}
                return route.fulfill(json={'origin': {'title': 'Return desk', 'chunkId': chunk, 'revision': 'b' * 64},
                                           'cards': [dict(question='Where?', answer='Use the blue tray.')],
                                           'excerpt': 'Use the blue tray.'})
            assert editor and params == {'kind': ['notebook'], 'id': [course], 'sourceId': [lesson]}
            return route.fulfill(json={'origin': {'title': 'Return desk', 'revision': 'a' * 64}, 'excerpt': steps,
                                       'cards': [{'question': 'Where?', 'answer': 'At the desk.'},
                                                 {'question': 'Count the loan _____.', 'answer': 'Count the loan kits.'}]})
        if req.method == 'POST' and editor:
            if url.path == api + '/h5p/from-source':
                builds.append(req.post_data_json)
                if len(builds) == 1:
                    return route.fulfill(status=409, json={'error': 'Repair bundled libraries.'})
                if len(builds) == 2:
                    return route.fulfill(status=503, json={'error': 'Lost response.'})
                return route.fulfill(json={'activity': activity, 'reused': True})
            if url.path == api + '/training/preview':
                # WebKit exposes multipart headers without the File bytes.
                # Verify the actual numbered text in the import body below.
                assert b'filename="Training.md"' in req.post_data_buffer
                return route.fulfill(json={'title': path['title'], 'lessons': [row], 'warnings': []})
            if url.path == api + '/training/import':
                imports.append(req.post_data_json)
                result = {'path': path}
                if case in ('auto', 'roleplay', 'mistake'):
                    result['game'] = {'type': 'sequence' if case == 'auto' else case, 'activity': activity,
                                      'builder': {'name': 'Gemma 4 E2B', 'assisted': False}}
                elif case == 'retry':
                    result['gameError'] = 'A game library is unavailable.'
                return route.fulfill(json=result)
            if url.path == api + '/h5p/from-training':
                builds.append(req.post_data_json)
                if len(builds) == 1:
                    return route.fulfill(status=503, json={'error': 'Lost reply'})
                return route.fulfill(json={'type': 'branching', 'activity': activity, 'reused': True})
            if url.path == f'/api/h5p/activities/{game}/launch':
                launches.append(req.post_data_json)
                return route.fulfill(json={'url': '/api/fixture-frame', 'nonce': 'fixture',
                                           'expiresAt': (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat()})
        if req.method != 'GET':
            errors.append((req.method, url.path))
            return route.fulfill(status=403, json={'error': 'Unexpected write'})
        if url.path == api + '/ai/game-builder/selection':
            assert editor
            return route.fulfill(json={'name': 'Gemma 4 E2B'})
        if url.path == '/api/fixture-frame':
            return route.fulfill(content_type='text/html', body='<html data-set-h5p="true"><body>Preview fixture</body></html>')
        if url.path == f'/api/h5p/activities/{game}' and editor:
            return route.fulfill(json={'activity': activity})
        if url.path == api + '/h5p/activities':
            assert parse_qs(url.query).get('parentId') == [course]
            rows = [activity] if case in ('auto', 'roleplay', 'mistake') else []
            return route.fulfill(json={'canEdit': editor, 'activities': rows, 'total': len(rows)})
        if not editor and '/training/' in url.path:
            errors.append('Viewer requested editor-only content')
        route.fulfill(json={
            'user': {'id': 'tester', 'name': 'Tester', 'email': 'tester@example.invalid',
                     'onboarding': {'welcomed': True}, 'mascot': {'enabled': False}},
            'spaces': [{'id': space, 'name': 'Library', 'kind': 'team', 'role': 'editor' if editor else 'viewer'}],
            'settings': {'surfaces': {'paths': True}}, 'paths': [] if editor else [path],
            'pages': [{'id': lesson, 'title': row['title']}], 'members': [], 'drafts': [], 'tasks': [],
            'activities': [], 'databases': [], 'notebooks': [], 'subjects': [], 'notifications': [],
            'providers': [], 'presets': [], 'available': False, 'agents': {'set_guide': {'name': 'set_guide'}},
        })

    page.route('**/*', transport)
    if case == 'cards-agent':
        page.goto(base + root + '/h5p?fromReply=' + game, wait_until='domcontentloaded', timeout=60000)
        retry = page.get_by_role('alert').filter(has_text='original search').get_by_role('button', name='Retry')
        expect(retry).to_be_visible(timeout=60000)
        offline = False
        retry.click()
        form = page.get_by_role('form', name='Make recall cards')
        picker = form.get_by_role('combobox', name='Source', exact=True)
        expect(picker.get_by_role('option')).to_have_count(2)
        answer = form.get_by_role('textbox', name='Answer 1', exact=True)
        expect(answer).to_have_value('Use the blue tray.')
        picker.select_option('1')
        expect(answer).to_have_value('At the desk.')
        picker.select_option('0')
        expect(answer).to_have_value('Use the blue tray.')
        expect(form).not_to_contain_text('Untrusted')
        form.get_by_role('textbox', name='Answer 1', exact=True).fill('The main desk.')
        back = page.get_by_role('link', name='Back to agent work')
        page.once('dialog', lambda dialog: dialog.dismiss())
        back.press('Enter')
        expect(form.get_by_role('textbox', name='Answer 1', exact=True)).to_have_value('The main desk.')
        expect(back).to_have_attribute('href', root + '/inbox?view=agents&requestId=' + game)
        assert not errors and not builds, (errors, builds)
        page.close()
        return
    if case.startswith('cards'):
        page.goto(base + root + '/notebook/' + course + '?source=' + lesson + '&chunk=' + chunk,
                  wait_until='domcontentloaded', timeout=60000)
        expect(page.get_by_text('Linked passage', exact=True)).to_be_visible(timeout=60000)
        expect(page.get_by_role('dialog')).to_have_count(0)
        specific = page.get_by_role('button', name='Make recall cards from chunk 0', exact=True)
        if editor:
            specific.press('Enter')
            expect(page.get_by_role('heading', name='Cards from this passage')).to_be_focused()
            form = page.get_by_role('form', name='Make recall cards')
            expect(form.get_by_label('Answer 1')).to_have_value('Use the blue tray.')
            form.get_by_role('button', name='Cancel').click()
            expect(specific).to_be_focused()
        else:
            expect(specific).to_have_count(0)
        page.get_by_role('button', name='Interactive', exact=True).press('Enter')
        create = page.get_by_role('button', name='Make recall cards')
        if not editor:
            expect(page.get_by_text('No published activities here yet.')).to_be_visible()
            expect(create).to_have_count(0)
        else:
            create.press('Enter')
            form = page.get_by_role('form', name='Make recall cards')
            front = form.get_by_role('button', name='Show answer', exact=True)
            back = form.get_by_role('button', name='Show question', exact=True)
            expect(front).to_contain_text('Where?')
            front.press('Enter')
            expect(back).to_contain_text('At the desk.')
            form.get_by_role('button', name='Next card').press('Enter')
            expect(front).to_contain_text('Count the loan _____.')
            form.get_by_role('button', name='Remove card 2').click()
            expect(front).to_contain_text('Where?')
            form.get_by_role('button', name='Undo remove').click()
            expect(front).to_contain_text('Count the loan _____.')
            form.get_by_role('button', name='Add card').click()
            expect(form.get_by_label('Question 3')).to_be_focused()
            form.get_by_role('combobox', name='Go to card').select_option('0')
            form.get_by_role('button', name='Finish card 3').click()
            form.get_by_role('button', name='Remove card 3').click()
            form.get_by_role('button', name='Previous card').click()
            answer = form.get_by_role('textbox', name='Answer 1', exact=True)
            answer.fill('Check the log first.')
            expect(back).to_contain_text('Check the log first.')
            page.get_by_role('group', name='Notebook sections').get_by_role('button', name='Sources').click()
            leave = page.get_by_role('dialog', name='Leave this notebook section?')
            expect(leave).to_contain_text('Discard your card edits?')
            expect(leave.get_by_role('button', name='Keep editing')).to_be_focused()
            page.keyboard.press('Enter')
            expect(leave).not_to_be_visible()
            expect(answer).to_have_value('Check the log first.')
            save = form.get_by_role('button', name='Save and preview cards')
            save.click()
            expect(form.get_by_role('alert')).to_contain_text('Repair bundled libraries')
            form.get_by_role('button', name='Refresh excerpt').press('Enter')
            expect(save).to_be_enabled()
            expect(form.locator('blockquote')).to_be_visible()
            expect(answer).to_have_value('Check the log first.')
            save.press('Enter')
            expect(form.get_by_role('alert')).to_contain_text('Retry this save')
            expect(form.get_by_role('alert')).to_be_focused()
            expect(form.get_by_role('alert').get_by_role('button', name='Retry save')).to_be_in_viewport()
            expect(answer).to_be_disabled()
            expect(answer).to_have_value('Check the log first.')
            assert form.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
            form.get_by_role('button', name='Retry save').press('Enter')
            expect(page).to_have_url(base + studio)
            assert len(builds) == 3 and builds[0] == builds[1] == builds[2]
            assert builds[0]['cards'] == [dict(question='Where?', answer='Check the log first.'),
                                          dict(question='Count the loan _____.', answer='Count the loan kits.')]
            assert builds[0]['source'] == {'kind': 'notebook', 'id': course, 'sourceId': lesson}
        assert not errors, errors
        page.close()
        return
    page.goto(base + root + '/paths' + ('' if editor else '?import'), wait_until='domcontentloaded', timeout=60000)
    start = page.get_by_role('button', name='Import training')
    picker = page.get_by_role('combobox', name='Practice game')
    make = page.get_by_role('button', name='Make a game')
    review = page.get_by_role('link', name='Review game')
    card = page.get_by_role('region', name=path['title'], exact=True)
    if not editor:
        expect(card.get_by_text('No published activities here yet.')).to_be_visible(timeout=60000)
        for control in (start, picker, make, review, page.get_by_text(activity['title'])):
            expect(control).to_have_count(0)
        assert not errors, errors
        page.close()
        return

    expect(start).to_be_enabled(timeout=60000)
    start.press('Enter')
    form = page.get_by_role('form', name='Import training')
    form.get_by_role('textbox', name='Paste text').fill('# Library handover\n## Open the desk\n' + steps)
    form.get_by_role('button', name='Preview lessons').press('Enter')
    expect(picker).to_have_value('auto')
    expect(form).to_contain_text('Local model Gemma 4 E2B')
    expect(picker.get_by_role('option')).to_have_text([
        'Choose from the lessons', 'Rebuild the steps', 'Decision trail', 'Role-play a handover', 'Find the mistake', 'Quick quiz',
        'Missing words', 'Recall cards', 'Skip the game',
    ])
    expect(form).to_contain_text('Prepared 1 recall question')
    question = form.get_by_role('textbox', name='Question', exact=True)
    expect(question).to_have_value('For “Open the desk”, list the 3 steps in order.')
    expect(form.get_by_role('textbox', name='Answer', exact=True)).to_have_value(steps)
    edited = 'What are the three steps for opening the desk?'
    question.fill(edited)
    if case == 'skip':
        picker.select_option(label='Skip the game')
        form.get_by_role('checkbox', name='Add recall question').press('Space')
        page.get_by_role('dialog').get_by_role('button', name='Remove question').press('Enter')
        expect(question).to_have_count(0)
    elif case == 'retry':
        picker.select_option(label='Quick quiz')
        expect(picker).to_have_value('quiz')
    elif case in ('roleplay', 'mistake'):
        label = 'Role-play a handover' if case == 'roleplay' else 'Find the mistake'
        picker.select_option(label=label)
        expect(picker).to_have_value(case)
        expect(form).to_contain_text('3–8 numbered steps or at least two recall questions')
    assert form.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    form.get_by_role('button', name='Create path').press('Enter')
    expect(card.get_by_role('link', name='Start Open the desk')).to_be_visible()
    expect(page).to_have_url(base + root + '/paths#' + course)
    assert len(imports) == 1 and UUID(imports[0]['requestId']).version == 4
    if case == 'skip':
        assert 'activity' not in imports[0] and imports[0]['lessons'] == [row]
        expect(review).to_have_count(0)
        expect(make).to_be_enabled()
    else:
        assert imports[0]['activity'] == ('quiz' if case == 'retry' else case)
        assert imports[0]['lessons'] == [{**row, 'recall': {'question': edited, 'answer': steps}}]
        if case in ('auto', 'roleplay', 'mistake'):
            expect(card.get_by_role('status').filter(has_text='Editor draft')).to_contain_text(
                'Rebuild the steps' if case == 'auto' else label)
            expect(card).to_contain_text('SET used the built-in builder')
            expect(review).to_have_attribute('href', studio)
            review.press('Enter')
        else:
            expect(card.get_by_role('alert')).to_contain_text('Your lessons are ready.')
            expect(card.get_by_role('alert')).to_contain_text('A game library is unavailable.')
            expect(review).to_have_count(0)
            make.press('Enter')
            expect(picker.get_by_role('option', name='Skip the game')).to_have_count(0)
            for value in ('roleplay', 'mistake'):
                picker.select_option(value=value)
                expect(picker).to_have_value(value)
                expect(card).to_contain_text('3–8 numbered steps or at least two recall questions')
            picker.select_option(label='Decision trail')
            card.get_by_role('button', name='Create and preview').press('Enter')
            expect(card.get_by_text('Retry here to avoid a duplicate.', exact=False)).to_be_visible()
            card.get_by_role('button', name='Retry game').press('Enter')
        expect(page).to_have_url(base + studio)
        expect(page.get_by_role('button', name='Preview draft')).to_have_attribute('aria-pressed', 'true')
        expect(page.get_by_role('button', name='Publish saved draft')).to_be_enabled()
        expect(page.frame_locator('iframe[title="Play Library handover game"]').get_by_text('Preview fixture')).to_be_visible()
        assert launches and all(body == {'mode': 'preview'} for body in launches)
    if case == 'retry':
        assert len(builds) == 2 and builds[0] == builds[1]
        assert UUID(builds[0]['requestId']).version == 4 and builds[0]['requestId'] != imports[0]['requestId']
        assert builds[0] == {'requestId': builds[0]['requestId'], 'pathId': course, 'type': 'branching'}
    else:
        assert not builds
    assert len(imports) == 1 and not errors, errors
    page.close()


with sync_playwright() as p:
    for engine in [p.chromium, p.webkit]:
        executable = os.environ.get('SET_BROWSER_EXECUTABLE') if engine.name == 'chromium' else None
        browser = engine.launch(executable_path=executable)
        for scenario in ('auto', 'roleplay', 'mistake', 'skip', 'retry', 'viewer', 'cards', 'cards-viewer', 'cards-agent'):
            exercise(browser, scenario, engine.name == 'webkit')
        browser.close()
        print('PASS', engine.name, 'training game chooser, editable automatic recall, draft preview, opt-out, retry and roles')

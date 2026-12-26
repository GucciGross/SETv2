"""Synthetic checklist and agent handoff. No external page or provider."""
import json
import os
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
assert urlparse(base).hostname in {'localhost', '127.0.0.1'}
space = '10000000-0000-4000-8000-000000000001'
root = '/app/space/' + space
api = '/api/spaces/' + space
gears = '20000000-0000-4000-8000-000000000002'
motor = '30000000-0000-4000-8000-000000000003'
book = '40000000-0000-4000-8000-000000000004'
now = datetime.now(timezone.utc).isoformat()


def exercise(browser, width, fixture):
    page = browser.new_page(viewport={'width': width, 'height': 945}, reduced_motion='reduce', service_workers='block')
    page.route_web_socket('**/*', lambda socket: None)
    page.add_init_script("localStorage.setItem('set_token', 'test-only')")
    page.add_init_script("localStorage.setItem('set_theme', '" + ('light' if fixture else 'dark') + "')")
    errors, writes, requests, previews = [], [], [], []
    agents, sent, pins = [], [], []
    pinned = dict(revision=0, sections=[])
    saved_lists = dict(revision=0, lists=[])
    saves = []
    second = '60000000-0000-4000-8000-000000000006'
    page.on('pageerror', lambda error: errors.append(str(error)))
    state = dict(offline=True, ready=0, blocked=False)
    pages = [dict(id=gears, title='Drive train assembly', parent_id=None, updated_at=now),
             dict(id=motor, title='Motor test procedure', parent_id=None, updated_at=now)]
    assignment = dict(id='test', title='Build a rover', nextPageId=gears, nextIndex=1, done=1, total=4)
    notice = dict(id='comment', type='comment', read=False, payload=dict(spaceId=space, pageId=gears,
                  pageTitle=pages[0]['title'], fromName='Sam'), createdAt=now)

    def transport(route):
        req, url = route.request, urlparse(route.request.url)
        if url.netloc != urlparse(base).netloc:
            return route.abort()
        p = url.path
        if not p.startswith('/api/'):
            return route.continue_()
        requests.append(p)
        if p == api + '/mcp/reading-lists':
            assert fixture or state.get('authorized')
            if req.method == 'GET':
                return route.fulfill(json=saved_lists)
            assert req.method == 'PUT'
            data = req.post_data_json
            saves.append(data)
            assert data['revision'] == 0 and set(data) == {'revision', 'list'}
            item = data['list']
            assert set(item) == {'name', 'id', 'refs'} and item['name'] == 'Kit checks'
            assert item['refs'] == [dict(kind='page', id=gears), dict(kind='page', id=motor), dict(kind='notebook', id=book)]
            saved_lists.update(revision=1, lists=[item])
            if len(saves) == 1:
                return route.abort()
            return route.fulfill(json=saved_lists)
        if p == api + '/my-plan':
            if req.method == 'GET':
                return route.fulfill(json=pinned)
            assert req.method == 'PUT'
            pins.append(req.post_data_json)
            if len(pins) <= 2:
                assert pins[-1] == dict(revision=0, sections=['learning', 'tasks'])
                pinned.update(revision=1, sections=['learning', 'tasks'])
                if len(pins) == 1:
                    return route.abort()
                return route.fulfill(json=pinned)
            assert pins[-1] == dict(revision=1, sections=[])
            pinned.update(revision=2, sections=['tasks'])
            return route.fulfill(status=409)
        if p == api + '/mcp/mine/handoffs' and parse_qs(url.query).get('filter') == ['unread']:
            assert fixture and req.method == 'GET'
            return route.fulfill(json=dict(items=[dict(requestId=second, agentName='Desk agent',
                summary='Scan the kit', unread=True)], more=False))
        if p == '/api/v1/spaces/' + space + '/tools/create_handoff':
            assert req.method == 'POST' and fixture
            args = req.post_data_json['arguments']
            sent.append(args)
            assert args['agentId'] == second and args['recipientId'] == 'tester' and args['requireMcpReply']
            assert {s['id'] for s in args['questionSources']} == {gears, motor, book}
            assert all(set(s) == {'kind', 'id'} for s in args['questionSources'])
            assert 'Bench test notes' not in str(args) and 'Drive train assembly' not in str(args)
            assert 'Reply in this SET handoff' in args['instructions']
            if len(sent) == 1:
                assert args['pickupId'] == space
                return route.fulfill(status=403)
            assert 'pickupId' not in args
            if len(sent) == 2:
                return route.fulfill(status=503)
            return route.fulfill(json={'result': dict(id='demo', state='pending')})
        if p == api + '/mcp/mine/' + second + '/handoffs':
            assert req.method == 'GET' and parse_qs(url.query) == {'requestId': [sent[-1]['requestId']]}
            if len(sent) < 3:
                return route.fulfill(json=dict(items=[], more=False))
            job = dict(sent[-1], id='demo', version=1, request='Check the handoff.')
            if state.get('answered'):
                job.update(state='completed', reply='Inspect the bearings first.')
            else:
                job.update(state='pending')
            return route.fulfill(json=dict(items=[job], more=False))
        if p == api + '/mcp/practice':
            assert req.method == 'POST' and fixture and not url.query
            assert req.post_data_json == dict(sources=[dict(kind='page', id=gears),
                dict(kind='page', id=motor), dict(kind='notebook', id=book)])
            return route.fulfill(json=dict(cards=[dict(before='Measure the ', word='length', after=' of the axle.',
                source=dict(kind='page', id=motor, title='Assembly', edition=root + '/paths?path=' + gears + '&edition=' + book))]))
        if req.method != 'GET':
            writes.append((req.method, p))
        if p == api + '/inbox':
            if state['offline']:
                return route.fulfill(status=503)
            return route.fulfill(json=dict(notifications=[notice], next=None))
        if p == api + '/mytasks':
            return route.fulfill(json=dict(tasks=[
                dict(pageId=motor, pageTitle=pages[1]['title'], index=1, text='Check wheel alignment'),
                dict(pageId=gears, pageTitle=pages[0]['title'], index=1, text='Measure the axle length')],
                paths=[assignment], completedToday=0))
        if p == api + '/mcp/reading-list':
            refs = parse_qs(url.query)
            previews.append(refs)
            assert list(refs) == ['refs']
            if state['blocked']:
                return route.fulfill(status=403)
            checked = []
            for ref in refs['refs'][0].split(','):
                kind, source = ref.split(':')
                assert source in {gears, motor, book}
                if kind == 'page':
                    checked.append(dict(kind=kind, id=source, approved=source == motor))
                else:
                    checked.append(dict(kind=kind, id=source, readySources=state['ready']))
            return route.fulfill(json=dict(copilot='workspace', clients=['Lab assistant'], assignees=agents, mcp='enabled',
                sources=checked, practice=True, localSearch=dict(canConnect=True, agents=[])))
        return route.fulfill(json=dict(user=dict(id='member', name='Casey', email='member@example.invalid',
            onboarding=dict(welcomed=True)), spaces=[dict(id=space, name='Robotics lab', role='viewer', kind='team',
            permissions=['mcpUse'] if state.get('authorized') else [])], settings=dict(surfaces=dict(paths=True)), pages=pages,
            notebooks=[dict(id=book, title='Bench test notes', source_count=2, chunk_count=1)],
            tasks=[], paths=[], subjects=[], activities=[], notifications=[], databases=[], providers=[], presets=[],
            available=False, agents=dict(set_guide={})))

    def shot(name):
        assert main.evaluate('e => e.scrollWidth <= e.clientWidth + 1')
        if folder := os.environ.get('SET_DESIGN_SCREENSHOTS'):
            Path(folder).mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(Path(folder) / (name + '-' + str(width) + '.png')), animations='disabled')

    page.route('**/*', transport)
    path = '/scripts/fixtures/copilot-controls.html?workflows' if fixture else root + '/workflows'
    page.goto(base + path, wait_until='domcontentloaded')
    main = page.locator('main')
    button = lambda name: main.get_by_role('button', name=name, exact=True)
    expect(button('Run plan')).to_be_visible(timeout=45000)
    if not fixture:
        expect(button('Ask across sources')).to_have_count(0)
        expect(main.get_by_text('Knowledge health')).to_have_count(0)
    button('Run plan').click()
    expect(main.get_by_role('alert')).to_contain_text('Unread updates')
    expect(button('Copy checklist')).to_have_count(0)
    state['offline'] = False
    button('Retry').click()
    expect(main).to_contain_text('Sam commented on')
    expect(main).to_contain_text('Build a rover')
    main.get_by_role('checkbox', name='Measure the axle length', exact=False).uncheck()
    shot('checklist')
    with page.expect_download() as saved:
        button('Download text').click()
    result = saved.value.path().read_text(encoding='utf-8')
    assert 'Measure the axle length' not in result and 'Check wheel alignment' in result
    assert 'test-only' not in result and root + '/page/' + gears + '?path=test&step=1' in result
    if width < 1024:
        expect(button('Edit sources')).to_have_attribute('aria-expanded', 'false')
        button('Edit sources').press('Enter')
    if fixture:
        assert not pins
        main.get_by_role('checkbox', name='Unread agent updates').check()
        button('Run plan').click()
        expect(main.get_by_role('link', name='Open Scan the kit')).to_have_attribute(
            'href', root + '/inbox?view=agents&requestId=' + second)
        main.get_by_role('checkbox', name='Measure the axle length', exact=False).uncheck()
        assert not page.evaluate('controlsFixture.calls.length')
        button('Ask about 2 pages').click()
        expect(main).to_contain_text('2 of 5 selected')
        assert not previews
        button('Notebooks').click()
        button('Bench test notes').click()
        expect(button('Check sources and access')).to_be_disabled()
        main.get_by_role('textbox', name='What should the agent look for?', exact=False).fill('Which checks changed before the next build?')
        button('My plan').click()
        expect(main.get_by_role('checkbox', name='Measure the axle length', exact=False)).not_to_be_checked()
        button('Ask across sources').click()
        expect(main.get_by_role('textbox', name='What should the agent look for?', exact=False)).to_have_value(
            'Which checks changed before the next build?')
        expect(main).to_contain_text('3 of 5 selected')
        assert not previews
        button('Save list').press('Enter')
        form = page.get_by_role('dialog', name='Save list')
        form.get_by_role('textbox', name='List name').fill('Kit checks')
        form.get_by_role('button', name='Save list').click()
        expect(form).to_contain_text('Couldn’t confirm the change.')
        form.get_by_role('button', name='Save list').press('Enter')
        expect(main).to_contain_text('List saved.')
        assert len(saves) == 2 and saves[0] == saves[1]
        button('Remove Bench test notes').click()
        expect(main).to_contain_text('2 of 5 selected')
        button('Saved lists').press('Enter')
        shelf = page.get_by_role('dialog', name='Saved lists')
        expect(shelf).to_contain_text('Bench test notes')
        shot('saved-lists')
        shelf.get_by_role('button', name='Use Kit checks').press('Enter')
        expect(main.get_by_role('heading', name='Your question')).to_be_focused()
        expect(main).to_contain_text('3 of 5 selected')
        expect(button('Quiz me')).to_be_in_viewport()
        assert not previews and not sent and not page.evaluate('controlsFixture.calls.length')
        button('Check sources and access').click()
        expect(main).to_contain_text('no indexed sources')
        expect(button('Copy question')).to_have_count(0)
        state['ready'] = 2
        state['blocked'] = True
        button('Retry').click()
        expect(main).to_contain_text('Check your agent access')
        expect(button('Send to workspace Copilot')).to_have_count(0)
        state['blocked'] = False
        button('Retry').click()
        expect(main).to_contain_text('Lab assistant')
        button('Search text').click()
        field = main.get_by_role('searchbox', name='Search selected sources')
        field.fill('wheel alignment')
        button('Watch matches').press('Enter')
        expect(button('Connect and watch')).to_be_enabled()
        button('Remove Bench test notes').click()
        expect(button('Run once')).to_have_attribute('aria-pressed', 'true')
        expect(field).to_have_value('wheel alignment')
        button('Bench test notes').click()
        expect(main).to_contain_text('3 of 5 selected')
        expect(button('Connect and find')).to_be_enabled()
        expect(field).to_have_value('wheel alignment')
        assert not sent and not writes and 'wheel' not in page.url
        button('Quiz me').click()
        expect(main.get_by_role('searchbox', name='Keywords')).to_have_value('')
        button('Start practice').press('Enter')
        game = page.get_by_role('dialog', name='Quick practice')
        game.get_by_role('button', name='Show word').click()
        expect(game.get_by_role('link', name='Open source Assembly')).to_have_attribute(
            'href', root + '/paths?path=' + gears + '&edition=' + book)
        game.get_by_role('button', name='Finish').click()
        game.get_by_role('button', name='Done').click()
        assert not sent and not page.evaluate('controlsFixture.calls.length')
        button('Ask a question').click()
        expect(main.get_by_role('textbox', name='What should the agent look for?', exact=False)).to_have_value(
            'Which checks changed before the next build?')
        # The changed selection invalidated the earlier source check.
        button('Check sources and access').press('Enter')
        expect(main).to_contain_text('Lab assistant')
        shot('ask')
        main.get_by_text('Preview prompt', exact=True).click()
        prompt = main.locator('code').inner_text()
        assert 'search_knowledge' in prompt and 'approved edition' in prompt and prompt.count('read_page') == 2
        assert 'Check wheel' not in prompt and 'Bench test notes' not in prompt and 'test-only' not in prompt
        assert not page.evaluate('controlsFixture.calls.length')
        expect(button('Assign to agent')).to_have_count(0)
        agents.extend([dict(id='50000000-0000-4000-8000-000000000005', name='Lab assistant'),
                       dict(id=second, name='Lab assistant', pickup=dict(id=space, listening=True))])
        button('Recheck access').click()
        receiver = main.get_by_role('combobox', name='Agent', exact=True)
        expect(receiver).to_have_value('')
        expect(button('Assign to agent')).to_be_disabled()
        receiver.select_option(second)
        use_pickup = main.get_by_role('checkbox', name='Use automatic pickup')
        expect(use_pickup).to_be_checked()
        expect(main).to_contain_text('source text to its model')
        shot('choose-agent')
        assert not sent
        button('Assign to agent').click()
        expect(main).to_contain_text('Agent access changed')
        use_pickup.uncheck()
        button('Assign to agent').click()
        expect(main).to_contain_text('Couldn’t confirm delivery')
        button('Retry assignment').click()
        expect(main).to_contain_text('Waiting for agent')
        assert len(sent) == 3 and sent[1] == sent[2]
        expect(button('Copy agent prompt')).to_be_visible()
        expect(button('Copy question')).to_have_count(0)
        button('Cancel assignment').click()
        page.get_by_role('dialog').get_by_role('button', name='Keep assignment').click()
        state['answered'] = True
        button('Refresh reply').click()
        expect(main).to_contain_text('Inspect the bearings first.')
        expect(button('Cancel assignment')).to_have_count(0)
        expect(main.get_by_role('link', name='View in Inbox')).to_have_attribute(
            'href', root + '/inbox?view=agents&requestId=' + sent[-1]['requestId'])
        shot('answer')
        button('New assignment').click()
        assert not page.evaluate('controlsFixture.calls.length')
        button('Send to workspace Copilot').click()
        page.wait_for_function('controlsFixture.calls.length === 1')
        assert page.evaluate('controlsFixture.calls[0].messages.at(-1).content') == prompt
        context = page.evaluate('controlsFixture.calls[0].context')
        screens = [json.loads(c['value']) for c in context if c['description'] == 'The screen the user is currently viewing in SET']
        assert [s['view'] for s in screens] == ['Workflows / Ask across sources']
        assert screens[0]['route'] == root + '/workflows'
    else:
        main.get_by_role('checkbox', name='Unread updates').uncheck()
        button('Save choices').click()
        page.reload(wait_until='domcontentloaded')
        expect(main.get_by_role('checkbox', name='Unread updates')).not_to_be_checked(timeout=30000)
        assert not any('reading-list' in p or 'knowledge-health' in p for p in requests)
        expect(main.get_by_role('checkbox', name='Unread agent updates')).to_have_count(0)
        button('Run plan').press('Enter')
        button('Pin to Home').press('Enter')
        expect(main.get_by_role('alert')).to_contain_text('Couldn’t confirm')
        button('Pin to Home').press('Enter')
        expect(button('Unpin')).to_be_visible()
        expect(main.get_by_role('link', name='Open Home')).to_have_attribute('href', root)
        page.reload(wait_until='domcontentloaded')
        expect(main).to_contain_text('Build a rover')
        expect(button('Edit sources')).to_have_attribute('aria-expanded', 'false')
        expect(main).not_to_contain_text('Sam commented on')
        button('Unpin').press('Enter')
        expect(main.get_by_role('alert')).to_contain_text('another device')
        button('Load latest').press('Enter')
        expect(main).to_contain_text('Check wheel alignment')
        expect(main).not_to_contain_text('Build a rover')
        assert len(pins) == 3
        shot('pinned-plan')

        # A late workspace setting changes plan options while the member
        # is already editing a source question. Preserve the independent form.
        state['authorized'] = True
        waiting = []
        page.route('**' + api + '/settings', lambda route: waiting.append(route))
        page.goto(base + root + '/workflows?view=agent', wait_until='domcontentloaded')
        button('Drive train assembly').click()
        topic = main.get_by_role('textbox', name='What should the agent look for?', exact=False)
        topic.fill('Check the axle length')
        button('Saved lists').press('Enter')
        shelf = page.get_by_role('dialog', name='Saved lists')
        expect(shelf).to_contain_text('No saved lists')
        assert waiting
        page.unroute('**' + api + '/settings')
        for route in waiting:
            route.fulfill(json=dict(settings=dict(surfaces=dict(paths=True))))
        expect(page.locator('a[href="' + root + '/paths"]').first).to_be_attached()
        expect(shelf).to_be_visible()
        page.keyboard.press('Escape')
        expect(topic).to_have_value('Check the axle length')
        expect(main).to_contain_text('1 of 5 selected')
        assert not previews and not sent
    assert not errors, errors
    assert not writes, writes
    page.close()


with sync_playwright() as pw:
    for engine, width, fixture in [('chromium', 1360, True), ('webkit', 320, True), ('webkit', 390, False)]:
        client = getattr(pw, engine).launch()
        exercise(client, width, fixture)
        client.close()
        print('PASS', engine, 'workflows, private plan, handoff role, retry and explicit send')

"""Exercise the quick guide, personal bot and optional setup without provider calls."""
import base64
import os
from pathlib import Path
import re
from urllib.parse import urlparse
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a disposable loopback Vite server')
space = '10000000-0000-4000-8000-000000000001'
seed = f'/api/spaces/{space}/onboarding/seed'
starters = f'/api/spaces/{space}/onboarding/starters'
opened = 'a8c4efb3-c932-44e7-9b65-0d49c18ca00b'
providers = f'/api/spaces/{space}/providers'
scan = f'/api/spaces/{space}/ai/detect-local'
builder = f'/api/spaces/{space}/ai/game-builder'
welcome = '/api/users/onboarding'
mascot = '/api/users/mascot'
verification = 'https://auth.openai.com/codex/device'


def exercise(browser, role, *, flow='skip', available=True, mobile=False, kind='team'):
    page = browser.new_page(viewport={'width': 320 if mobile else 1280, 'height': 680},
                            is_mobile=mobile, has_touch=mobile, reduced_motion='reduce', service_workers='block')
    page.add_init_script("localStorage.setItem('set_token', 'fixture-only')")
    page.route_web_socket('**/*', lambda socket: None)
    errors, writes, reads = [], [], []
    fail_preview = flow == 'team'
    page.on('pageerror', lambda error: errors.append(str(error)))
    user = {'id': 'tester', 'name': 'Tester', 'email': 'tester@example.invalid',
            'onboarding': {'welcomed': False}, 'mascot': {'enabled': False}}
    spaces = [{'id': space, 'name': 'Library', 'kind': kind, 'role': role}]
    if flow == 'guide':
        spaces.insert(0, {'id': 'personal', 'name': 'My notes', 'kind': 'personal', 'role': 'owner'})
        user['onboarding']['checklistHidden'] = True
    if flow in ('bot', 'assign'):
        user['mascot'] = None
    if flow == 'chat-only':
        spaces[0]['permissions'] = ['aiUse']
    if flow == 'manager':
        spaces[0]['procedureManager'] = True
    if flow == 'delegated':
        spaces[0]['permissions'] = ['onboarding']
    if flow == 'writer':
        spaces[0]['permissions'] = ['pages']
    account = {'connected': False, 'selected': False, 'busy': False, 'account': None,
               'login': None, 'error': None, 'selectedModel': None, 'selectedEffort': None}
    saved = []
    game = {'access': 'ready', 'active': None, 'job': None,
            'models': [{'id': 'sample', 'name': 'Sample', 'size': '1 GB', 'installed': False}]}

    def transport(route):
        req, url = route.request, urlparse(route.request.url)
        if url.netloc != urlparse(base).netloc:
            return route.abort()
        path = url.path
        if path.startswith('/.well-known/'):
            return route.fulfill(status=503)
        if not path.startswith('/api/'):
            return route.continue_()
        if req.method != 'GET':
            body = req.post_data_json
            writes.append((req.method, path, body))
            if path == '/api/pages' and flow == 'writer':
                return route.fulfill(json={'page': {'id': opened}})
            if path == mascot and flow == 'bot':
                if sum(url == mascot for _, url, _ in writes) == 1:
                    return route.fulfill(status=503, json={'error': 'Retry bot save'})
                user['mascot'] = body
                return route.fulfill(json={'mascot': body})
            if path == welcome:
                if flow == 'team' and sum(url == welcome for _, url, _ in writes) == 1:
                    return route.fulfill(status=503, json={'error': 'Retry after seeding'})
                user['onboarding'].update(body)
                return route.fulfill(json={'onboarding': user['onboarding']})
            if path == seed:
                user['onboarding'].update(persona=body['persona'], seededSpaces=[space])
                if flow == 'team' and sum(url == seed for _, url, _ in writes) == 1:
                    return route.fulfill(status=503, json={'error': 'Lost reply'})
                return route.fulfill(json={'seeded': False, 'alreadySeeded': True, 'pageId': opened})
            if path == '/api/codex/login':
                account['login'] = {'userCode': 'TEST-1234', 'verificationUrl': verification}
                return route.fulfill(json=account)
            if path == '/api/codex/login/cancel':
                account['login'] = None
                return route.fulfill(json=account)
            if path == builder and flow == 'game':
                game['job'] = {'model': body['model'], 'status': 'downloading', 'percent': 20}
                return route.fulfill(json=game)
            if path == '/api/codex/selection':
                account['selected'] = body['enabled']
                return route.fulfill(json={'selected': account['selected']})
            if path == providers and flow == 'local':
                # The first write fails. The second succeeds but its reply gets lost.
                if len(writes) == 2:
                    saved.append({'name': body['name'], 'base_url': body['baseUrl'], 'chat_model': body['chatModel']})
                return route.fulfill(status=503, json={'error': 'Could not confirm save'})
            return route.fulfill(status=403, json={'error': 'Unexpected write'})
        reads.append(path)
        if path == starters:
            if fail_preview:
                return route.fulfill(status=503, json={'error': 'Preview unavailable'})
            def sample(title):
                return dict(title=title, markdown='The proof belongs in the blue folder.')
            return route.fulfill(json={'taskSamples': {
                'team': ['Review the first copy', 'Check the issue date'],
                'study': ['Review the recall process', 'Find the reservation slip'],
            }, 'starters': {
                'team': {'pages': [sample('Team Home'), sample('Onboarding Path'), sample('Team handbook')],
                         'table': {'name': 'Team Tasks', 'columns': [{'name': 'Name'}],
                                   'rows': [{'Name': 'Check the proof'}, {'Name': 'Print newsletter'}]}},
                'study': {'pages': [sample('Study Home'), sample('How I Study'), sample('Learning Log')],
                          'notebook': {'title': 'Sample Notebook', 'text': 'Sort the returns by call number.'}},
            }})
        if any(write == seed for _, write, _ in writes):
            if path == f'/api/spaces/{space}/pages':
                return route.fulfill(json={'pages': [
                    dict(id=f'starter-{n}', title=f'Starter {n}', parent_id=None) for n in range(5)
                ]})
            if path == f'/api/spaces/{space}/databases':
                return route.fulfill(json={'databases': [dict(id='starter-db', name='Planning', row_count=1)]})
        if path == f'/api/spaces/{space}/alignment':
            return route.fulfill(json=dict(procedures=[], canReport=True, canAssign=False))
        if path == f'/api/spaces/{space}/intelligence':
            return route.fulfill(json=dict(owner=True, enabled=False, state=dict(status='disabled')))
        if path == f'/api/spaces/{space}/intelligence/models':
            return route.fulfill(json=dict(providers=[], local=dict(cpu=2, recommendation='both',
                models=dict(embedding='local-embed', reranking='local-rank'))))
        if path == builder:
            return route.fulfill(json=game)
        if path == scan:
            return route.fulfill(json={'servers': [
                {'kind': 'ollama', 'baseUrl': 'http://ollama:11434', 'models': ['sample', 'sample', 'sample:cloud', 'embed']},
                {'kind': 'lmstudio', 'baseUrl': 'http://localhost:1234', 'models': ['chat-local']},
            ]})
        if path == f'/api/spaces/{space}/mcp/mine':
            # The SET path must not select a read-only MCP app, and vice versa.
            connected = [dict(id='app', name='External reader', mcpScope='mcp:read')] if flow == 'assign' else []
            return route.fulfill(json=dict(mcpEnabled=True, connections=connected, background=dict(canUseAI=False)))
        if path == '/api/codex/capabilities':
            return route.fulfill(json={'available': available, 'personalOnly': True, 'deploymentMode': 'self-hosted'})
        if path == '/api/codex/account':
            return route.fulfill(json=account)
        if path == '/api/codex/models':
            return route.fulfill(json={'models': [], 'selectedModel': None})
        route.fulfill(json={
            'user': user, 'spaces': spaces,
            'settings': {'surfaces': {'paths': flow not in ('bot', 'writer', 'reader', 'delegated')}},
            'paths': [], 'tasks': [], 'completedToday': 0,
            'page': dict(id=opened, space_id=space, title='Untitled' if flow == 'writer' else 'Team handbook', updated_at='2026-01-01T12:00:00Z',
                         content={'type': 'doc', 'content': []}, markdown='', is_template=False, lessons=[]),
            'backlinks': [], 'outgoing': [], 'mentions': [], 'comments': [], 'checkpoints': [],
            'pages': [], 'members': [], 'activities': [], 'databases': [], 'notebooks': [], 'subjects': [],
            'notifications': [], 'providers': saved, 'gatewayEnabled': True, 'presets': [], 'available': False,
            'agents': {'set_guide': {'name': 'set_guide'}},
        })

    page.context.route('**/*', transport)
    page.goto(f'{base}/app/space/{spaces[0]["id"]}', wait_until='domcontentloaded', timeout=60000)
    dialog = page.get_by_role('dialog')
    expect(dialog).to_be_visible(timeout=60000)

    def button(name):
        return dialog.get_by_role('button', name=name, exact=True)

    def choose(name):
        target = button(name)
        target.tap() if mobile else target.press('Enter')

    def fits():
        assert dialog.evaluate('el => el.scrollWidth <= el.clientWidth + 1 && el.clientWidth <= innerWidth')

    expect(dialog.get_by_role('heading', name='Welcome to SET')).to_be_focused()
    expect(button('Customize bot')).to_have_count(1)
    expect(button('Take the tour')).to_be_visible()
    expect(button('Starter pages')).to_have_count(int(role != 'viewer' or flow in ('guide', 'delegated')))
    expect(button('AI setup')).to_be_visible()
    assert not writes and '/api/codex/capabilities' not in reads
    fits()

    def check_first_page():
        choose('Skip for now')
        expect(dialog).to_have_count(0)
        main = page.locator('[data-scroll-root]')
        expect(main.get_by_role('link', name='Pages 0', exact=True)).to_be_visible()
        if flow == 'reader':
            expect(main.get_by_role('heading', name='Recent pages')).to_be_visible()
        elif flow == 'writer':
            expect(main.get_by_text('Everyone in Library can read the page as you write.')).to_be_visible()
        else:
            expect(main.get_by_role('button', name='Preview starter pages')).to_be_in_viewport()
        expect(main.get_by_role('button', name='New page', exact=True)).to_have_count(int(flow == 'writer'))
        expect(main.get_by_role('button', name='Preview starter pages')).to_have_count(int(flow == 'delegated'))
        assert writes == [('PUT', welcome, {'welcomed': True})] and not errors

    if flow in ('writer', 'reader'):
        expect(dialog).not_to_contain_text('Personal ·')
        check_first_page()
        main = page.locator('[data-scroll-root]')
        create = main.get_by_role('button', name='New page', exact=True)
        visibility = 'Everyone in Library can read new pages as you write.'
        if flow == 'writer':
            expect(create).to_have_accessible_description(re.compile('Everyone in Library can read the page as you write'))
            page.get_by_role('button', name='Open quick guide').tap()
            dialog.get_by_role('checkbox', name='Show steps as I go').uncheck()
            choose('Write a page')
            expect(main.get_by_text(visibility, exact=True)).to_be_in_viewport()
            expect(page.get_by_role('complementary', name='Step-by-step guide')).to_have_count(0)
        page.goto(f'{base}/app/space/{space}/pages')
        expect(main.get_by_role('heading', name='Pages', exact=True)).to_be_visible()
        assert writes == [('PUT', welcome, {'welcomed': True})]
        if flow == 'writer':
            expect(create).to_have_accessible_description(visibility)
            create.tap()
            title = main.get_by_role('textbox', name='Page title')
            expect(title).to_be_focused()
            expect(title).to_have_accessible_description('Visible to everyone in Library')
            assert len(writes) == 2 and writes[1][:2] == ('POST', '/api/pages')
        else:
            expect(create).to_have_count(0)
            expect(main.get_by_text(visibility)).to_have_count(0)
        assert not errors
        page.close()
        return
    if flow in ('guide', 'bot', 'manager', 'assign'):
        if flow == 'guide':
            expect(dialog.get_by_text('Write a page', exact=True)).to_be_visible()
            expect(button('Use the SET agent')).to_be_visible()
            if mobile:
                page.set_viewport_size({'width': 375, 'height': 667})
                expect(button('Starter pages')).to_be_in_viewport(ratio=1)
                expect(button('AI setup')).to_be_in_viewport(ratio=1)
                page.set_viewport_size({'width': 320, 'height': 680})
            choose('Make default on this device')
            expect(dialog.get_by_role('status')).to_have_text('Default on this device')
            dialog.get_by_label('Choose workspace').select_option(space)
            expect(button('Use the SET agent')).to_have_count(0)
            expect(dialog.get_by_text('Read a page', exact=True)).to_be_visible()
            expect(dialog.get_by_text('Write a page', exact=True)).to_have_count(0)
            expect(dialog.get_by_text('Create training', exact=True)).to_have_count(0)
            expect(button('Connect an MCP app')).to_be_in_viewport()
            expect(button('Set up an API key')).to_be_in_viewport()
            expect(button('AI setup')).to_be_in_viewport(ratio=1)
            expect(button('Search help')).to_be_in_viewport(ratio=1)
            expect(dialog.get_by_text('My Tasks → Inbox → Home', exact=True)).to_have_count(0)
            if folder := os.environ.get('SET_DESIGN_SCREENSHOTS'):
                Path(folder).mkdir(parents=True, exist_ok=True)
                page.screenshot(path=str(Path(folder) / ('goals-' + str(page.viewport_size['width']) + '.png')), animations='disabled')
            choose('Take the tour')
            check_tour(page, mobile, writes)
            page.goto(base + '/app', wait_until='domcontentloaded')
            expect(page).to_have_url(f'{base}/app/space/{space}', timeout=30000)
            expect(dialog).to_have_count(0)
            page.get_by_role('button', name='Open quick guide').click()
            # A returning member does not get the first-run auto-open when
            # switching teams replaces the chat and the shell underneath it.
            picker = dialog.get_by_label('Choose workspace')
            picker.select_option('personal')
            expect(dialog.get_by_text('Write a page', exact=True)).to_be_visible()
            picker.select_option(space)
            expect(dialog.get_by_text('Read a page', exact=True)).to_be_visible()
            expect(button('Replay tour')).to_be_visible()
            dialog.get_by_text('Find my work', exact=True).click()
            expect(page).to_have_url(f'{base}/app/space/{space}/tasks')
            steps = page.get_by_role('complementary', name='Step-by-step guide')
            expect(steps).to_contain_text('Step 1 of 3')
            expect(page.get_by_role('heading', name='Page tasks')).to_be_visible()
            if folder:
                page.screenshot(path=str(Path(folder) / ('steps-' + str(page.viewport_size['width']) + '.png')), animations='disabled')
            steps.get_by_role('link', name='Next · Inbox').click()
            expect(steps).to_contain_text('Step 2 of 3')
            page.reload(wait_until='domcontentloaded')
            expect(steps).to_contain_text('Step 2 of 3', timeout=30000)
            expand = steps.get_by_role('button', name='Find my work', exact=False)
            expand.click()
            expect(steps.get_by_role('link', name='Next · Home')).to_be_hidden()
            expand.click()
            steps.get_by_role('link', name='Next · Home').click()
            steps.get_by_role('button', name='Finish guide').click()
            expect(steps).to_have_count(0)
            page.get_by_role('button', name='Open quick guide').click()
            dialog.get_by_label('Show steps as I go').uncheck()
            dialog.get_by_text('Find my work', exact=True).click()
            expect(page).to_have_url(f'{base}/app/space/{space}/tasks')
            expect(steps).to_have_count(0)
            assert len(writes) == 2
        elif flow == 'assign':
            expect(button('Use the SET agent')).to_be_in_viewport()
            if folder := os.environ.get('SET_DESIGN_SCREENSHOTS'):
                Path(folder).mkdir(parents=True, exist_ok=True)
                page.screenshot(path=str(Path(folder) / 'assign-guide.png'), animations='disabled')
            choose('Use the SET agent')
            expect(page).to_have_url(f'{base}/app/space/{space}/inbox?view=agents&new=1&setup=set')
            steps = page.get_by_role('complementary', name='Step-by-step guide')
            expect(steps).to_contain_text('Inbox updates')
            expect(steps.get_by_role('link')).to_have_count(0)
            expect(page.get_by_role('region', name='SET agent', exact=True)).to_be_visible()
            expect(page.get_by_role('button', name='Connect SET agent', exact=True)).to_be_visible()
            expect(page.get_by_text('External reader', exact=True)).to_have_count(0)
            expect(page.get_by_role('button', name='Copy setup request')).to_have_count(0)
            page.get_by_role('link', name='All agents', exact=True).click()
            expect(steps).to_have_count(0)
            expect(page.get_by_text('External reader', exact=True).first).to_be_visible()
            assert writes == [('PUT', welcome, {'welcomed': True})]
        elif flow == 'manager':
            expect(dialog.get_by_text('Write a page', exact=True)).to_have_count(0)
            dialog.get_by_text('Team follow-up', exact=True).click()
            expect(page).to_have_url(f'{base}/app/space/{space}/paths?alignment')
            expect(page.get_by_role('heading', name='Team follow-up')).to_be_visible()
            expect(page.get_by_text('Counts include active learners', exact=False)).to_be_visible()
            expect(page.get_by_role('link', name='Manage groups')).to_have_count(0)
        else:
            expect(dialog.get_by_text('Set up training', exact=True)).to_be_visible()
            choose('Skip for now')
            expect(dialog).to_have_count(0)
            preview = page.get_by_role('button', name='Preview starter pages')
            preview.press('Enter')
            expect(dialog.get_by_role('heading', name='Starter pages')).to_be_focused()
            expect(dialog.get_by_role('button', name='Add set and open this page')).to_be_visible()
            fits()
            page.keyboard.press('Escape')
            expect(dialog).to_have_count(0)
            expect(preview).to_be_focused()
            check_bot(page, user, writes)
        assert not any(path == seed for _, path, _ in writes)
        assert scan not in reads and '/api/codex/account' not in reads, reads
        assert not errors, errors
        page.close()
        return
    if flow == 'agent':
        dialog.get_by_label('Show steps as I go').uncheck()
        choose('AI setup')
        choose('Back')
        expect(dialog.get_by_label('Show steps as I go')).not_to_be_checked()
    if flow in ('team', 'delegated'):
        choose('Starter pages')
        expect(dialog.get_by_role('heading', name='Starter pages')).to_be_focused()
        if flow == 'team':
            expect(dialog.get_by_role('alert')).to_contain_text('Nothing was added')
            expect(button('Add set and open this page')).to_have_count(0)
            fail_preview = False
            choose('Retry preview')
        expect(dialog.get_by_role('heading', name='Team Home')).to_be_visible()
        expect(dialog).to_contain_text('Everyone in Library')
        expect(dialog).to_contain_text('5 pages, including 2 database rows')
        sample = dialog.get_by_role('checkbox', name='Include 2 sample tasks')
        if flow == 'team':
            expect(sample).not_to_be_checked()
            sample.check()
            expect(dialog.get_by_role('list', name='Sample tasks')).to_contain_text('Check the issue date')
            expect(dialog).to_contain_text('everyone’s My Tasks')
        else:
            expect(sample).to_have_count(0)
        choose('Study & research')
        if flow == 'team':
            expect(sample).not_to_be_checked()
            expect(dialog.get_by_role('list', name='Sample tasks')).to_have_count(0)
        expect(dialog.get_by_role('heading', name='Study Home')).to_be_visible()
        expect(dialog).to_contain_text('3 pages and the notebook')
        dialog.locator('summary').click()
        expect(dialog.get_by_text('Sort the returns by call number.')).to_be_visible()
        choose('Next page')
        expect(dialog.get_by_role('heading', name='How I Study')).to_be_visible()
        fits()
        assert not writes and '/api/codex/capabilities' not in reads
        if flow == 'delegated':
            page.keyboard.press('Escape')
            expect(dialog.get_by_role('heading', name='Welcome to SET')).to_be_focused()
            assert not writes
            check_first_page()
            page.close()
            return
        choose('Team onboarding')
        expect(button('Team onboarding')).to_have_attribute('aria-pressed', 'true')
        choose('Previous page')
        expect(dialog.get_by_role('heading', name='Team handbook')).to_be_visible()
        dialog.locator('summary').click()
        expect(dialog.get_by_text('Print newsletter')).to_be_visible()
        assert not writes
        choose('Add set and open this page')
        expect(dialog.get_by_role('alert')).to_contain_text('Couldn’t confirm')
        expect(button('Try again')).to_be_focused()
        choose('Try again')
        expect(dialog.get_by_role('alert')).to_contain_text('Your pages are saved')
        choose('Try again')
        expect(dialog).to_be_hidden()
        expect(page).to_have_url(f'{base}/app/space/{space}/page/{opened}')
        expect(page.get_by_label('Page title', exact=True)).to_have_value('Team handbook')
        if mobile:
            page.get_by_role('button', name='Open navigation').tap()
        expect(page.get_by_role('button', name='Simple', exact=True)).to_have_attribute('aria-pressed', 'true')
        page.get_by_role('link', name='Home', exact=True).filter(visible=True).first.click()
        expect(page.get_by_role('link', name='Pages 5', exact=True)).to_be_visible()
        expect(page.get_by_role('link', name='Databases 1', exact=True)).to_be_visible()
        assert writes == [('POST', seed, {'persona': 'team', 'openPage': 2})] * 2 + [('PUT', welcome, {'welcomed': True})] * 2
        assert user['onboarding']['persona'] == 'team' and user['onboarding']['welcomed']
        assert '/api/codex/capabilities' not in reads and scan not in reads and not errors, errors
        page.close()
        return
    choose('AI setup')
    expect(dialog.get_by_role('heading', name='AI setup')).to_be_focused()
    expect(dialog.get_by_text('Checking ChatGPT availability…')).to_be_hidden()
    expect(button('Continue without AI')).to_be_visible()
    expect(button('Connect an MCP app')).to_have_count(int(flow != 'chat-only'))
    expect(button('Use the SET agent')).to_have_count(int(role != 'viewer'))
    expect(button('Sign in with ChatGPT')).to_have_count(int(available))
    expect(button('Use a local model')).to_have_count(int(role != 'viewer'))
    expect(dialog.get_by_role('button', name=re.compile(r'SET Cloud|API key|install', re.I))).to_have_count(0)
    expect(dialog.locator('input')).to_have_count(0)
    fits()
    assert not writes and scan not in reads and '/api/codex/account' not in reads, (writes, reads)
    assert f'/api/spaces/{space}/intelligence/models' not in reads

    if flow == 'agent':
        expect(button('Connect an MCP app')).to_have_accessible_description(re.compile('Codex CLI.*MCP'))
        if folder := os.environ.get('SET_DESIGN_SCREENSHOTS'):
            Path(folder).mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(Path(folder) / 'ai-options-320.png'), animations='disabled')
        choose('Connect an MCP app')
        page.wait_for_url(f'**/app/space/{space}/settings?tab=mcp&setup=app')
        expect(page.get_by_role('region', name='Connect an agent')).to_be_visible()
        expect(page.get_by_role('complementary', name='Step-by-step guide')).to_have_count(0)
    elif flow == 'cancel':
        choose('Sign in with ChatGPT')
        choose('Sign in with ChatGPT')
        expect(dialog.get_by_text('TEST-1234', exact=True)).to_be_visible()
        page.keyboard.press('Escape')
        expect(button('Continue without AI')).to_be_visible()
        assert writes == [('POST', '/api/codex/login', {}), ('POST', '/api/codex/login/cancel', {})], writes
        writes.clear()
        choose('Continue without AI')
    elif flow == 'game':
        expect(button('Continue without AI')).to_be_in_viewport()
        choose('Use a local model')
        expect(button('Enable SET Local')).to_be_visible()
        expect(button('Install & use Sample')).to_be_visible()
        assert scan not in reads and not writes, (reads, writes)
        choose('Install & use Sample')
        expect(dialog.get_by_role('progressbar')).to_have_attribute('aria-valuenow', '20')
        assert writes == [('POST', builder, {'model': 'sample'})], writes
        writes.clear()
        fits()
        choose('Continue to SET')
    elif flow == 'codex':
        choose('Sign in with ChatGPT')
        expect(dialog.get_by_role('heading', name='Codex in SET Copilot')).to_be_visible()
        assert not writes, writes
        choose('Sign in with ChatGPT')
        expect(dialog.get_by_text('TEST-1234', exact=True)).to_be_visible()
        expect(dialog.get_by_role('link', name='Continue with ChatGPT')).to_have_attribute('href', verification)
        fits()
        # Simulate authorizing on the provider site. Never open the verification link.
        account.update(connected=True, login=None, account={'email': user['email'], 'planType': 'test'})
        selection = dialog.get_by_role('checkbox', name='Use Codex for my Copilot')
        expect(selection).to_be_visible(timeout=10000)
        expect(selection).not_to_be_checked()
        expect(button('Continue to SET')).to_have_count(0)
        selection.check()
        expect(selection).to_be_enabled()
        expect(selection).to_be_checked()
        assert writes == [('POST', '/api/codex/login', {}), ('PUT', '/api/codex/selection', {'enabled': True})], writes
        writes.clear()
        fits()
        choose('Continue to SET')
    elif flow == 'local':
        choose('Use a local model')
        chat = dialog.get_by_role('region', name='Workspace chat')
        expect(button('Find local models')).to_be_visible()
        assert scan not in reads and not writes, (reads, writes)
        choose('Find local models')
        choices = chat.get_by_role('combobox', name='Chat model')
        expect(choices.locator('option')).to_have_text(['Ollama · sample', 'LM Studio · chat-local'])
        choices.select_option(label='LM Studio · chat-local')
        save = button('Use for workspace chat')
        expect(save).to_have_accessible_description(re.compile('everyone in this workspace.*LM Studio'))
        assert not writes, writes
        save.press('Enter')
        expect(chat.get_by_role('alert')).to_contain_text('Try again')
        request = ('POST', providers, {'name': 'LM Studio (local)', 'baseUrl': 'http://localhost:1234/v1',
                                       'chatModel': 'chat-local', 'embedModel': None, 'isDefault': False})
        assert writes == [request] and not saved, writes
        save.press('Enter')
        expect(chat.get_by_role('status')).to_contain_text('Saved chat-local for workspace chat.')
        expect(save).to_have_count(0)
        assert writes == [request, request] and len(saved) == 1, writes
        writes.clear()
        choose('Continue to SET')
    else:
        choose('Continue without AI')

    expect(dialog).to_be_hidden()
    assert user['onboarding'].get('persona') is None
    assert user['onboarding']['welcomed'] is True
    assert writes == [('PUT', welcome, {'welcomed': True})], writes
    assert starters not in reads and '/api/codex/capabilities' in reads
    assert reads.count(scan) == int(flow == 'local') and (builder in reads) == (flow == 'game'), reads
    assert ('/api/codex/account' in reads) == (flow in ('cancel', 'codex')), reads
    assert '/api/codex/models' not in reads
    assert not errors, errors
    page.close()


def check_tour(page, mobile, writes):
    tip = page.locator('.set-tour-popover')
    sidebar = page.locator('[data-tour-sidebar]')
    expect(tip).to_be_visible()
    expect(tip.get_by_role('button', name='Next')).to_be_focused()
    page.keyboard.press('Enter')
    expect(tip).to_contain_text('Choose your tools')
    tip.get_by_role('button', name='Back').click()
    expect(tip).to_contain_text('Check your workspace')
    page.keyboard.press('Escape')
    expect(tip).to_have_count(0)
    assert writes == [('PUT', welcome, {'welcomed': True})]
    if mobile:
        expect(sidebar).to_be_hidden()
    else:
        sidebar.get_by_role('button', name='Collapse', exact=True).click()
    page.get_by_role('button', name='Open quick guide').click()
    page.get_by_role('button', name='Replay tour', exact=True).click()
    stops = ['space-switcher', 'mode', 'home', 'inbox', 'tasks', 'pages', 'paths', 'connections', 'guide']
    for index, key in enumerate(stops, 1):
        expect(tip).to_contain_text(f'{index} of {len(stops)}')
        expect(sidebar.locator('.driver-active-element')).to_have_attribute('data-tour', key)
        expect(sidebar.locator('.driver-active-element')).to_be_in_viewport(ratio=0.95)
        expect(tip).to_be_in_viewport(ratio=0.99)
        if key == 'pages':
            expect(tip).to_contain_text('Read shared pages')
        tip.get_by_role('button', name='Done' if key == 'guide' else 'Next').click()
    expect(tip).to_have_count(0)
    if mobile:
        expect(sidebar).to_be_hidden()
    else:
        expect(sidebar.get_by_role('button', name='Expand', exact=True)).to_be_visible()
    assert writes == [('PUT', welcome, {'welcomed': True}), ('PUT', welcome, {'tourDone': True})]


def check_bot(page, user, writes):
    home = page.locator('main').get_by_role('button', name='Customize bot', exact=True)
    editor = page.get_by_role('dialog', name='Customize bot')
    home.press('Enter')
    expect(editor).to_be_visible()
    assert editor.evaluate('e => e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 1')
    name = editor.get_by_role('textbox', name='Name')
    name.fill('  ')
    save = editor.get_by_role('button', name='Save bot')
    expect(save).to_be_disabled()
    name.fill('')
    name.press_sequentially('Clover')
    expect(name).to_have_value('Clover')
    tabs = editor.get_by_role('tablist')
    celebrations = editor.get_by_role('checkbox', name='Celebrate progress and suggest my next task')
    expect(celebrations).to_be_checked()
    celebrations.uncheck()
    tabs.get_by_role('tab', name='Looks').focus()
    page.keyboard.press('ArrowRight')
    expect(tabs.get_by_role('tab', name='Character')).to_have_attribute('aria-selected', 'true')
    editor.get_by_role('button', name='Fox', exact=True).click()
    editor.get_by_role('button', name='Lock for randomize').click()
    editor.get_by_role('button', name='Randomize', exact=True).click()
    expect(editor.get_by_role('img', name='Clover the fox')).to_be_visible()
    editor.get_by_role('button', name='Undo', exact=True).click()
    tabs.get_by_role('tab', name='Colors').click()
    editor.get_by_role('button', name='Honey', exact=True).click()
    tabs.get_by_role('tab', name='Face').click()
    editor.get_by_role('button', name='Happy').click()
    editor.get_by_role('button', name='Round', exact=True).click()
    tabs.get_by_role('tab', name='Gear').click()
    editor.get_by_role('button', name='Beanie').click()
    editor.get_by_role('button', name='Scarf', exact=True).click()
    expect(editor.get_by_role('button', name='Scarf', exact=True)).to_be_in_viewport(ratio=0.98)
    tabs.get_by_role('tab', name='Scene').click()
    scenes = editor.get_by_role('group', name='Portrait backgrounds')
    expect(scenes.get_by_role('button')).to_have_count(8)
    for scene in ('Bay', 'Orbit', 'Arcade', 'Lookout'):
        choice = scenes.get_by_role('button', name=scene, exact=True)
        choice.click()
        expect(choice).to_have_attribute('aria-pressed', 'true')
        expect(editor.locator('.bot-stage image')).to_have_count(1)
    if directory := os.environ.get('SET_DESIGN_SCREENSHOTS'):
        Path(directory).mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(Path(directory) / 'bot-scenes-phone.png'), animations='disabled')
        original = page.viewport_size
        page.set_viewport_size({'width': 1330, 'height': 920})
        page.screenshot(path=str(Path(directory) / 'bot-scenes.png'), animations='disabled')
        page.set_viewport_size(original)
    editor.get_by_role('button', name='Keep look').click()
    tabs.get_by_role('tab', name='Chat').click()
    editor.get_by_role('button', name='Coach', exact=True).click()
    editor.get_by_label('Teach me with').select_option('practice')
    editor.get_by_label('Answer length').select_option('detailed')
    expect(editor.get_by_text('Start small.', exact=False)).to_contain_text('Without looking')
    assert tabs.evaluate('e => e.scrollWidth <= e.clientWidth + 1')
    if directory := os.environ.get('SET_DESIGN_SCREENSHOTS'):
        Path(directory).mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(Path(directory) / 'bot-personality.png'), animations='disabled')
        original = page.viewport_size
        page.set_viewport_size({'width': 1330, 'height': 920})
        page.screenshot(path=str(Path(directory) / 'bot-personality-desktop.png'), animations='disabled')
        page.set_viewport_size(original)
    tabs.get_by_role('tab', name='Looks').click()
    editor.get_by_role('group', name='Starter looks').get_by_role('button', name='Pond').click()
    expect(name).to_have_value('Pond')
    editor.get_by_role('group', name='My looks').get_by_role('button', name='Clover').click()
    editor.get_by_role('button', name='Download bot').click()
    download = page.get_by_role('dialog', name='Download bot')
    # A valid PNG alone can still be a floating bot with its scene missing.
    with page.expect_download() as portrait:
        download.get_by_role('button', name='Portrait').click()
    encoded = base64.b64encode(portrait.value.path().read_bytes()).decode()
    assert page.evaluate("""async png => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + png;
      await image.decode();
      const context = document.createElement('canvas').getContext('2d');
      context.drawImage(image, 0, 0, 16, 16);
      return image.width === 1024 && image.height === 1024 &&
        context.getImageData(1, 1, 1, 1).data[3] === 255;
    }""", encoded)
    with page.expect_download() as pack:
        download.get_by_role('button', name='Sticker pack').click()
    with ZipFile(pack.value.path()) as archive:
        assert len(archive.namelist()) == 4
        for mood in ('idle', 'thinking', 'talking', 'celebrating'):
            image = archive.read(f'Clover-{mood}.png')
            assert image.startswith(b'\x89PNG') and image[16:24] == (1024).to_bytes(4, 'big') * 2
    page.keyboard.press('Escape')
    expect(download).to_have_count(0)
    expect(editor.get_by_role('img', name='Clover the fox')).to_be_visible()
    assert len(writes) == 1  # Only the welcome preference, no bot writes before Save.
    save.click()
    expect(editor.get_by_role('alert')).to_contain_text('still here')
    expect(name).to_have_value('Clover')
    editor.get_by_role('button', name='Try again').click()
    expect(editor).to_have_count(0)
    expect(home).to_be_focused()
    assert writes[-1] == writes[-2] == ('PUT', mascot, user['mascot'])
    assert user['mascot']['scene'] == user['mascot']['looks'][0]['scene'] == 'lookout'
    assert user['mascot']['bodyColor'] == '#ffc659'
    assert user['mascot']['accessory'] == 'beanie' and user['mascot']['outfit'] == 'scarf'
    assert user['mascot']['glasses'] == 'round' and len(user['mascot']['looks']) == 1
    assert user['mascot']['milestones'] is False and 'milestones' not in user['mascot']['looks'][0]
    assert user['mascot']['assistant'] == {'teaching': 'practice', 'tone': 'coach', 'length': 'detailed'}
    assert 'assistant' not in user['mascot']['looks'][0]
    page.reload(wait_until='domcontentloaded')
    expect(home.locator('svg[role=img]')).to_have_attribute('aria-label', 'Clover the fox', timeout=30000)
    home.click()
    expect(editor.get_by_role('group', name='My looks').get_by_role('button', name='Clover')).to_be_visible()
    expect(celebrations).not_to_be_checked()
    tabs.get_by_role('tab', name='Chat').click()
    expect(editor.get_by_role('button', name='Coach', exact=True)).to_have_attribute('aria-pressed', 'true')
    editor.get_by_role('button', name='Reset chat style').click()
    expect(editor.get_by_label('Teach me with')).to_have_value('auto')
    editor.get_by_role('button', name='Randomize').click()
    page.keyboard.press('Escape')
    assert len(writes) == 3
    home.click()
    expect(name).to_have_value('Clover')
    editor.get_by_role('checkbox', name='Show bot').uncheck()
    save.click()
    expect(home).to_have_count(0)
    page.get_by_role('button', name='Open quick guide').click()
    guide = page.get_by_role('dialog', name='Quick guide')
    guide.get_by_role('button', name='Customize bot').click()
    expect(name).to_have_value('Clover')
    editor.get_by_role('checkbox', name='Show bot').check()
    editor.get_by_role('button', name='Reset appearance').click()
    expect(name).to_have_value('Pixel')
    expect(editor.get_by_role('group', name='My looks').get_by_role('button', name='Clover')).to_be_visible()
    save.click()
    expect(editor).to_have_count(0)
    expect(guide).to_be_visible()
    page.keyboard.press('Escape')
    expect(guide).to_have_count(0)
    expect(home.locator('svg[role=img]')).to_have_attribute('aria-label', 'Pixel the bot')
    assert user['onboarding']['welcomed'] and len(writes) == 5

    # Mobile normally dismisses Copilot on an outside tap. Editing its bot
    # must leave the same conversation open, including on cancel.
    page.get_by_role('button', name='Open Copilot', exact=True).tap()
    chat = page.locator('[data-copilot-popup]')
    expect(chat.get_by_role('button', name='Quiz me')).to_be_visible()
    expect(chat).to_contain_text('Let’s take the next step')
    if directory := os.environ.get('SET_DESIGN_SCREENSHOTS'):
        page.screenshot(path=str(Path(directory) / 'bot-welcome.png'), animations='disabled')
    chat.get_by_role('button', name='Customize bot').tap()
    editor.get_by_role('button', name='Randomize').tap()
    editor.get_by_role('button', name='Close bot editor').tap()
    chat.get_by_role('button', name='Show me around SET').tap()
    expect(page.locator('.set-tour-popover')).to_contain_text('Check your workspace')
    expect(chat).to_have_count(0)
    page.keyboard.press('Escape')
    assert len(writes) == 5


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    exercise(browser, 'viewer', flow='guide')
    exercise(browser, 'viewer', flow='guide', mobile=True)
    exercise(browser, 'viewer', flow='manager')
    exercise(browser, 'editor', flow='assign', mobile=True)
    exercise(browser, 'owner', flow='bot', mobile=True)
    exercise(browser, 'owner', flow='team')
    exercise(browser, 'owner', flow='team', mobile=True)
    exercise(browser, 'viewer', flow='writer', mobile=True)
    # The first Vault keeps its kind after other members get access.
    exercise(browser, 'viewer', flow='writer', kind='personal', mobile=True)
    exercise(browser, 'viewer', flow='reader')
    exercise(browser, 'viewer', flow='delegated', mobile=True)
    exercise(browser, 'owner', mobile=True, flow='codex')
    exercise(browser, 'editor', flow='local')
    exercise(browser, 'owner', mobile=True, flow='game')
    exercise(browser, 'viewer', flow='cancel')
    exercise(browser, 'viewer', mobile=True, flow='agent')
    exercise(browser, 'viewer', flow='chat-only')
    exercise(browser, 'viewer', mobile=True, available=False)
    exercise(browser, 'viewer', mobile=True)
    browser.close()
    print('PASS guide, replay, workspace switching, bot customization, retries and optional AI setup across roles')

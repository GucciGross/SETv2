"""Connections UI, synthetic registration metadata and API keys. No external requests."""
import os
from pathlib import Path
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

base = os.getenv('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
assert urlsplit(base).hostname in {'127.0.0.1', 'localhost'}
space = '10000000-0000-4000-8000-000000000001'
installation = '10000000-0000-4000-8000-000000000002'
mine = f'/api/spaces/{space}/mcp/mine'
root = f'/api/v1/spaces/{space}'
token = 'fixture-key-only'
expires = (datetime.now(timezone.utc) + timedelta(minutes=15)).isoformat()


def test(browser):
    page = browser.new_page(viewport={'width': 1340, 'height': 960}, reduced_motion='reduce', service_workers='block')
    page.add_init_script("""Object.defineProperty(navigator, 'clipboard', {value: {
        writeText: async value => { if (window.blockCopy) throw Error(); window.copied = value; }
    }})""")
    errors, grants, checked, revoked, discoveries = [], [], [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    checks = [503, 403, 200, 401]
    state = {'active': False, 'offline': False}
    agents, assignments, sent = [], [], []
    portraits = []
    state.update(assignments_offline=False, pickup_unavailable=True)
    generation = '7640fb90-614c-4fa9-b5fa-387aafe111bf'

    source = dict(id='source-a', name='Workshop notes', provider='obsidian', mode='obsidian', mine=True,
                  manage=False, managed=False, agents=False, count=5, issues=[], syncedAt=expires)
    source_changes = []
    guide = 'ceaa0284-cb98-41cf-a03a-dda895841127'
    alternatives = []
    previews = []
    inputs = [dict(id=guide, title='Returning a book', parent_id=None)]

    def route(r):
        req = r.request
        if not req.url.startswith(base + '/'):
            return r.abort()
        path = urlsplit(req.url).path
        if path == '/.well-known/oauth-protected-resource/api/mcp':
            discoveries.append(req.headers.get('authorization'))
            if len(discoveries) == 1:
                return r.fulfill(status=503)
            return r.fulfill(json={'resource': base + '/api/mcp', 'authorization_servers': [base], 'scopes_supported': ['mcp:read', 'mcp:reply']})
        if path == '/.well-known/oauth-authorization-server':
            return r.fulfill(json={'issuer': base, 'authorization_endpoint': base + '/api/oauth/authorize',
                                   'token_endpoint': base + '/api/oauth/token', 'registration_endpoint': base + '/api/oauth/register',
                                   'scopes_supported': ['mcp:read', 'mcp:reply'], 'code_challenge_methods_supported': ['S256']})
        if not path.startswith('/api/'):
            return r.continue_()
        if path == '/api/mcp':
            assert 'authorization' not in req.headers and req.post_data_json['method'] == 'initialize'
            return r.fulfill(status=401, headers={'WWW-Authenticate': f'Bearer resource_metadata="{base}/.well-known/oauth-protected-resource"'})
        if path == f'/api/spaces/{space}/memory-links':
            assert req.method == 'GET'
            if state.get('sources_offline'):
                return r.fulfill(status=503)
            return r.fulfill(json=dict(links=[source] if state.get('sources') else []))
        if path == f'/api/spaces/{space}/memory-links/source-a':
            assert req.method == 'PATCH'
            source_changes.append(req.post_data_json)
            if len(source_changes) == 1:
                return r.fulfill(status=503, json={'error': 'Could not change agent recall.'})
            source.update(req.post_data_json)
            return r.fulfill(json={'ok': True})
        if path == f'/api/spaces/{space}/mcp/reading-list':
            assert guide in req.url and req.method == 'GET'
            return r.fulfill(json=dict(mcp='enabled', copilot='denied', clients=['Shelf assistant'],
                sources=[dict(kind='page', id=guide, approved=False)], assignees=alternatives))
        if path == mine:
            if state['offline']:
                return r.fulfill(status=503)
            entry = {'id': installation, 'name': 'Personal script', 'installedAt': expires, 'apiExpiresAt': expires,
                     'apiScopes': ['tools:call'], 'apiTools': ['get_agent_permissions'], 'policy': 'granted'}
            return r.fulfill(json={'mcpEnabled': True, 'connections': agents + ([entry] if state['active'] else []),
                                   'background': state.get('background')})
        if path.startswith(mine + '/') and path.endswith('/portrait'):
            assert req.method == 'PUT' and path == mine + '/' + agents[1]['id'] + '/portrait'
            body = req.post_data_json
            assert set(body) == {'revision', 'look'}
            assert not body['look'] or not {'assistant', 'looks', 'enabled', 'milestones', 'animate'} & body['look'].keys()
            portraits.append(body)
            if len(portraits) == 1:
                assert body['revision'] == 0
                return r.fulfill(status=503)
            saved = agents[1].get('portrait')
            if body['revision'] != (saved or {}).get('revision', 0):
                return r.fulfill(status=409)
            agents[1]['portrait'] = dict(look=body['look'], revision=body['revision'] + 1)
            return r.fulfill(json=agents[1]['portrait'])
        if path == f'/api/spaces/{space}/mcp/preview-first':
            assert req.method == 'POST' and not urlsplit(req.url).query
            body = req.post_data_json
            previews.append(body)
            if len(previews) == 1:
                return r.fulfill(status=503)
            if body == {'tool': 'prepare_my_tasks'}:
                return r.fulfill(json={'items': [dict(title='Check returns', subtitle='First shift',
                    reference=dict(title='Shelf check', excerpt='Look for the orange sheet.'))]})
            if body == {'tool': 'list_my_tasks'}:
                return r.fulfill(json={'items': []})
            assert body == dict(tool='find_passages', keywords='holds')
            return r.fulfill(json={'items': [dict(title='Desk notes', excerpt='Sort holds before lunch.')]})
        if path == mine + '/background':
            assert req.method == 'POST' and state['background']
            if 'first' in req.post_data_json:
                first = req.post_data_json['first']
                assert list(req.post_data_json) == ['first'] and first['requestId']
                assert first == dict(tool='find_passages', requestId=first['requestId'], keywords='holds', watch=True, pinHome=True)
                state.setdefault('first_attempts', []).append(first['requestId'])
                return r.fulfill(status=409, json={'error': 'Access changed. Refresh connections.'})
            assert req.post_data_json == {'providerConfirmation': state['background']['provider']['id']}
            if not agents:
                agents.append(dict(agent(7), name='SET agent', native=True, mcpScope=None, permissionCheck=None,
                                   usage=dict(limit=5, watching=2, queued=1),
                                   canAssign=True, canPickUp=True, canBrief=True, questionKinds=['page'],
                                   pickup=dict(mode='set', listening=False, id=generation, provider='model.example')))
                return r.abort()  # Connection was saved. No second installation should be created.
            return r.fulfill(json=dict(id=agents[0]['id']))
        if path.startswith(mine + '/') and path.endswith('/pickup'):
            assert req.method == 'POST' and path == mine + '/' + agents[0]['id'] + '/pickup'
            if agents[0].get('native'):
                assert req.post_data_json == dict(enabled=False, mode='client', previous=generation)
                agents[0].update(pickup=None, canAssign=False)
                return r.fulfill(json=dict(pickup=None))
            assert list(req.post_data_json) == ['enabled']
            if state['pickup_unavailable']:
                return r.fulfill(status=503)
            agents[0]['pickup'] = dict(id=generation, listening=False) if req.post_data_json['enabled'] else None
            return r.fulfill(json={'pickup': agents[0]['pickup']})
        if path.endswith('/handoffs') and path.startswith(mine + '/'):
            assert path == mine + '/' + agents[0]['id'] + '/handoffs'
            if state['assignments_offline']:
                return r.fulfill(status=503)
            return r.fulfill(json={'items': assignments, 'more': False})
        if path == root + '/tools/create_handoff':
            data = req.post_data_json['arguments']
            assert agents[0]['canAssign'] and data['requireMcpReply'] and data['recipientId'] == 'tester'
            if agents[0].get('native'):
                assert data['agentId'] == agents[0]['id'] and data['pickupId'] == generation
                if data.get('watch'):
                    assert data['watch'] is True and data['pinHome'] is True and 'privateDraft' not in data and data['instructions'].startswith('List up to three')
                    state.setdefault('watched', []).append(data['requestId'])
                    return r.fulfill(status=409, json={'error': 'Already watching this request.'})
                assert data['summary'] == 'Find pages' and 'top-level pages' in data['instructions'] and 'watch' not in data and 'pinHome' not in data
                sent.append(data)
                assignments.append(dict(data, state='completed', id='server-job', version=3, native=True,
                                        pickup='picked', backgroundRun=True, reply='Returning a book', request=''))
                return r.fulfill(json={'result': {'id': 'server-job', 'state': 'pending'}})
            assert data['agentId'] == agents[0]['id'] and data['instructions'] == 'Find the page for new volunteers.'
            sent.append(data)
            if len(sent) == 1:
                return r.abort()
            assert data == sent[0]
            assignments.append(dict(data, state='pending', id='handoff-test', version=1, request='Review handoff-test in SET.'))
            return r.fulfill(json={'result': {'id': 'handoff-test', 'state': 'pending'}})
        if path == root + '/tools/cancel_handoff':
            assert req.post_data_json['arguments']['version'] == 1
            assignments[0].update(state='completed', version=3, reply='See the volunteer handbook. <b>Text only</b>')
            return r.fulfill(status=409, json={'error': 'Review the latest version.'})
        if path == root + '/grants':
            grants.append(req.post_data_json)
            state['active'] = True
            if len(grants) == 1:  # The server committed the grant, but the browser lost its response.
                return r.abort()
            return r.fulfill(json={'token': token, 'installationId': installation, 'expiresAt': expires})
        if path == root + '/tools/get_agent_permissions':
            checked.append((req.headers.get('authorization'), req.post_data_json))
            status = checks.pop(0)
            return r.fulfill(status=status, json={'result': {'id': installation}})
        if path == mine + '/' + installation + '/revoke':
            revoked.append(req.method)
            state['active'] = False
            return r.fulfill(json={'ok': True})
        assert 'Bearer ' + token != req.headers.get('authorization')
        return r.fulfill(json=dict(settings={}, pages=inputs, notebooks=[], databases=[], members=[], subjects=[],
                                   notifications=[], presets=[], providers=[], links=[], collections=[]))

    page.route('**/*', route)
    page.goto(base + '/scripts/fixtures/copilot-controls.html?settings&viewer', wait_until='domcontentloaded')
    page.get_by_role('button', name='Connections & MCP', exact=True).click(timeout=55000)
    nav = page.get_by_role('navigation', name='Connection options')
    expect(nav.get_by_text('Manage')).to_have_count(0)

    def button(label):
        return page.get_by_role('button', name=label, exact=True)

    def open_tab(label):
        nav.get_by_role('link', name=label, exact=True).click()

    panel = page.get_by_role('region', name='Agent check')
    setup = page.get_by_role('region', name='Connect an agent')

    def capture(label, region=panel):
        region.evaluate("el => el.scrollIntoView({block:'center'})")
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert region.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        if folder := os.getenv('SET_DESIGN_SCREENSHOTS'):
            Path(folder).mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(Path(folder) / (label + '.png')))

    expect(setup.get_by_role('alert')).to_contain_text('Couldn’t load SET’s sign-in settings')
    diagnosis = setup.get_by_text('OAuth discovery failed.', exact=False)
    expect(diagnosis).to_be_hidden()
    expect(setup.get_by_role('button', name='Copy setup request')).to_have_count(0)
    capture('setup-failed', setup)
    setup.get_by_text('Server details', exact=True).press('Enter')
    expect(diagnosis).to_be_visible()
    expect(diagnosis).to_contain_text('/.well-known/oauth-protected-resource/api/mcp returned HTTP 503.')
    button('Try again').click()
    expect(setup).to_contain_text('Sign-in address verified')
    expect(setup.get_by_text('Server details')).to_have_count(0)
    assert not any(discoveries)
    capture('setup', setup)
    button('Copy setup request').click()
    request = page.evaluate('window.copied')
    assert base + '/api/mcp' in request and 'mcp:read only' in request and 'list_my_tasks' not in request
    assert space in request and 'Robotics lab' not in request and 'Bearer' not in request
    expect(panel).to_contain_text('Waiting for sign-in')
    expect(setup.get_by_label('First task').locator('option[value="replies"]')).to_have_count(0)
    setup.get_by_label('First task').select_option('tasks')
    expect(button('Copy setup request')).to_contain_text('Copy setup request')
    page.evaluate('window.blockCopy = true')
    button('Copy setup request').click()
    expect(setup).to_contain_text('Copy the selected request')
    assert 'list_my_tasks' in page.evaluate("String(window.getSelection())")
    page.evaluate('window.blockCopy = false')
    button('Copy setup request').click()
    assert 'list_my_tasks' in page.evaluate('window.copied')
    method = setup.get_by_label('Setup method')
    method.select_option('chatgpt')
    expect(setup).to_contain_text('cannot connect directly')
    expect(button('Copy MCP address')).to_have_count(0)
    method.select_option('any')
    button('Copy MCP address').click()
    assert page.evaluate('window.copied') == base + '/api/mcp'
    method.select_option('codex')
    button('Copy setup').click()
    expect(button('Copy setup')).to_contain_text('Copied')
    assert page.evaluate('window.copied') == f'codex mcp add set --url "{base}/api/mcp"'
    expect(setup.get_by_role('combobox', name='Access', exact=True)).to_have_count(0)
    capture('setup-codex', setup)
    page.set_viewport_size({'width': 390, 'height': 844})
    method.select_option('ask')
    capture('setup-phone', setup)

    # Two installations with identical display names and old successful checks.
    def agent(number):
        return dict(id=f'0f3e29d{number}-2156-4d7d-a059-41ba468c0010', name='Study partner',
                    mcpScope='mcp:read', policy='granted', canCheck=True,
                    tasks=[dict(name='set/my-tasks', tool='list_my_tasks', title='Prioritize my tasks',
                                description='Show up to three open tasks or assignments, with due dates.',
                                request='Call only list_my_tasks.'),
                           dict(name='set/find-pages', tool='list_pages', title='Browse pages',
                                description='List up to five page titles and links without reading page contents.',
                                request='Call only list_pages.')],
                    permissionCheck=dict(at='2026-06-01T09:15:00Z', ok=True))
    first, second = agent(1), agent(2)
    agents.extend([first, second])
    button('Refresh connections').click()
    expect(button('Copy task request')).to_have_count(0)
    panel.get_by_label('Check installation').select_option(second['id'])
    edit = button('Edit portrait for Study partner · ' + second['id'][:8])
    edit.press('Enter')
    portrait = page.get_by_role('dialog', name='Agent portrait')
    expect(portrait.get_by_role('heading', name='Agent portrait')).to_be_focused()
    expect(portrait.get_by_role('tab', name='Chat')).to_have_count(0)
    expect(button('Save portrait')).to_be_disabled()
    expect(portrait.get_by_label('Match my bot')).to_be_checked()
    button('Nova').press('Enter')
    expect(portrait.get_by_label('Match my bot')).not_to_be_checked()
    name = portrait.get_by_label('Portrait name')
    expect(name).to_have_value('Nova')
    button('Undo').click()
    expect(name).not_to_have_value('Nova')
    button('Redo').click()
    capture('agent-portrait-phone', portrait)
    button('Save portrait').press('Enter')
    expect(portrait.get_by_role('alert')).to_contain_text('confirm')
    button('Try again').press('Enter')
    expect(edit).to_be_focused()
    assert portraits[0] == portraits[1] and 'portrait' not in first
    expect(panel.get_by_role('heading', name='Study partner · Nova')).to_be_visible()
    expect(panel.get_by_label('Check installation')).to_have_value(second['id'])
    # Loading a newer version is a separate, explicit decision.
    edit.click()
    button('Maple').click()
    second['portrait'] = dict(look={**portraits[0]['look'], 'name': 'Mira'}, revision=2)
    button('Save portrait').click()
    expect(portrait.get_by_role('alert')).to_contain_text('Another device')
    expect(name).to_have_value('Maple')
    button('Load latest').click()
    expect(name).to_have_value('Mira')
    page.keyboard.press('Escape')
    expect(edit).to_be_focused()
    assert len(portraits) == 3
    expect(button('Set up replies')).to_have_count(0)
    button('Check again').click()
    expect(panel).to_contain_text('Waiting for a new check')
    button('Copy test prompt').click()
    assert 'get_agent_permissions' in page.evaluate('window.copied')
    capture('access-phone')
    first['permissionCheck']['at'] = '2026-06-01T09:16:00Z'
    button('Refresh connections').click()
    expect(button('Refresh connections')).to_be_enabled()
    expect(panel).not_to_contain_text('Permission check passed')
    second['policy'] = 'paused'
    button('Refresh connections').click()
    expect(panel).to_contain_text('Paused.')
    expect(button('Copy test prompt')).to_have_count(0)
    expect(button('Copy task request')).to_have_count(0)
    second.update(policy='granted', permissionCheck=dict(at='2026-06-01T09:17:00Z', ok=False))
    button('Refresh connections').click()
    expect(panel).to_contain_text('Permission check failed')
    state['offline'] = True
    button('Refresh connections').click()
    expect(panel).to_contain_text('Couldn’t confirm your connections')
    expect(button('Copy task request')).to_have_count(0)
    state['offline'] = False
    second['permissionCheck'] = dict(at='2026-06-01T09:18:00Z', ok=True)
    button('Refresh connections').click()
    expect(panel).to_contain_text('Permission check passed')
    capture('tasks-phone')
    panel.get_by_label('Agent task').select_option('set/find-pages')
    button('Copy task request').click()
    copied = page.evaluate('window.copied')
    assert second['id'] in copied and first['id'] not in copied and 'only list_pages' in copied
    assert 'Mira' not in copied and 'Nova' not in copied
    first['lastTask'] = dict(tool='list_pages', at='2026-06-01T09:19:00Z', ok=True)
    second['lastTask'] = dict(tool='list_my_tasks', at='2026-06-01T09:19:01Z', ok=True)
    button('Refresh connections').click()
    expect(button('Refresh connections')).to_be_enabled()
    expect(panel).to_contain_text('Waiting for a matching tool call')
    expect(panel).not_to_contain_text('Succeeded')
    second['lastTask'] = dict(tool='list_pages', at='2026-06-01T09:19:02Z', ok=False)
    button('Refresh connections').click()
    expect(panel).to_contain_text('Review the error in your agent')
    capture('task-failed-phone')
    button('Copy task request').click()
    expect(panel).not_to_contain_text('Failed')
    second['lastTask'] = dict(tool='list_pages', at='2026-06-01T09:19:03Z', ok=True)
    page.evaluate("window.dispatchEvent(new Event('focus'))")
    expect(panel).to_contain_text('Succeeded')
    page.set_viewport_size({'width': 1340, 'height': 960})
    capture('tasks')
    panel.get_by_label('Agent task').select_option('set/my-tasks')
    expect(panel).not_to_contain_text('Succeeded')
    agents.pop()
    page.evaluate("window.dispatchEvent(new Event('focus'))")
    expect(panel).to_contain_text('no longer connected')
    expect(panel).not_to_contain_text('Permission check passed')
    agents.clear()
    button('Refresh connections').click()
    expect(setup).to_be_visible()
    open_tab('API')
    assert not grants
    capture('api', page.get_by_role('region', name='Connect a script'))
    button('Create read-only key').click()
    expect(page.get_by_text('Couldn’t confirm key creation', exact=False)).to_be_visible()
    assert len(grants) == 1
    state['offline'] = True
    open_tab('My access')
    expect(page.get_by_text('Couldn’t confirm your connections', exact=False)).to_be_visible()
    expect(page.get_by_text('No connected apps or keys')).to_have_count(0)
    state['offline'] = False
    button('Refresh').click()
    expect(page.get_by_text(installation)).to_be_visible()
    button('Disconnect').click()
    page.get_by_role('dialog').get_by_role('button', name='Cancel').click()
    assert not revoked
    button('Disconnect').click()
    page.get_by_role('dialog').get_by_role('button', name='Disconnect').click()
    expect(page.get_by_text('No connected apps or keys')).to_be_visible()
    capture('access-empty', page.get_by_role('region', name='My access'))
    assert revoked == ['POST']
    open_tab('API')
    button('Create read-only key').click()
    page.locator('summary').filter(has_text='Example request').click()
    for language in ['Python', 'JavaScript', 'curl', 'PowerShell']:
        page.get_by_label('Example language').select_option(language)
        button('Copy example').click()
        sample = page.evaluate('window.copied')
        assert 'SET_API_KEY' in sample and token not in sample
    page.locator('summary').filter(has_text='Example request').click()
    for message in ['Couldn’t verify the key', 'Access denied', 'Key verified for Robotics lab']:
        button('Test key').click()
        expect(page.get_by_text(message, exact=False)).to_be_visible()
    capture('api-verified', page.get_by_role('region', name='Connect a script'))
    assert grants == [{'scopes': ['tools:call'], 'toolNames': ['get_agent_permissions']}] * 2
    page.set_viewport_size({'width': 320, 'height': 680})
    page.evaluate('window.blockCopy = true')
    button('Copy key').click()
    expect(page.get_by_text('Clipboard access is blocked', exact=False)).to_be_visible()
    assert token not in page.content() and token not in page.evaluate('JSON.stringify([localStorage, sessionStorage])')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    button('Test key').click()
    expect(page.get_by_text('This key expired or was revoked.')).to_be_visible()
    expect(button('Create read-only key')).to_be_enabled()
    expect(page.get_by_role('option', name='Voice memo actions')).to_have_count(0)
    expect(page.get_by_role('option', name='Workspace setup')).to_have_count(0)
    expect(page.get_by_role('option', name='Agent handoffs')).to_have_count(0)
    expect(page.get_by_role('option', name='Voice memos and tasks')).to_have_count(0)
    assert checked == [('Bearer ' + token, {'arguments': {}})] * 4
    assert not errors, errors
    expect(button('Assign work')).to_have_count(0)
    expect(panel.get_by_role('link', name='Ask about sources')).to_have_count(0)
    open_tab('Sources')
    sources = page.get_by_role('region', name='Synced notes')
    expect(sources).to_contain_text('No notes shared with you yet.')
    expect(button('Connect a source')).to_have_count(0)
    capture('sources-empty', sources)
    agents.append(dict(agent(3), name='Shelf assistant'))
    page.set_viewport_size({'width': 1340, 'height': 960})
    page.goto(base + '/scripts/fixtures/copilot-controls.html?settings', wait_until='domcontentloaded')
    button('Connections & MCP').click(timeout=50000)
    button('Set up replies').click()
    expect(setup.get_by_label('First task')).to_have_value('replies')
    expect(setup).to_contain_text('Read and reply')
    button('Copy setup request').click()
    reply_request = page.evaluate('window.copied')
    assert 'mcp:read mcp:reply only' in reply_request and 'canReceiveHandoffs' in reply_request
    assert space in reply_request and 'mcp:write' not in reply_request
    assert 'assignmentUrl' in reply_request and 'Do not open it' in reply_request
    capture('reply-setup', setup)
    page.set_viewport_size({'width': 360, 'height': 780})
    capture('reply-setup-phone', setup)
    method.select_option('codex')
    grant = setup.get_by_role('combobox', name='Access', exact=True)
    expect(grant).to_have_value('replies')
    button('Copy sign-in command').click()
    assert page.evaluate('window.copied') == 'codex mcp login set --scopes "mcp:read,mcp:reply"'
    capture('reply-codex-phone', setup)
    grant.select_option('check')
    button('Copy sign-in command').click()
    assert page.evaluate('window.copied') == 'codex mcp login set --scopes mcp:read'
    method.select_option('any')
    expect(grant).to_have_value('check')
    grant.select_option('replies')
    expect(setup).to_contain_text('mcp:read mcp:reply')
    method.select_option('ask')
    expect(setup.get_by_label('First task')).to_have_value('replies')
    button('Back to my agents').click()
    button('Set up replies').click()
    expect(setup.get_by_label('First task')).to_have_value('replies')
    expect(panel.get_by_role('region', name='Automatic pickup')).to_have_count(0)
    agents[0] = dict(agent(4), name='Shelf assistant', mcpScope='mcp:read mcp:reply', canAssign=True, canPickUp=True, questionKinds=['page'])
    button('Refresh connections').click()
    page.set_viewport_size({'width': 1340, 'height': 960})
    expect(button('Quick task')).to_have_attribute('aria-pressed', 'true')
    expect(panel).to_contain_text('Read and reply')
    expect(button('Set up replies')).to_have_count(0)
    button('Assign work').click()
    expect(button('Copy task request')).to_have_count(0)
    work = page.get_by_role('region', name='Assigned work')
    expect(work).to_contain_text('No assignments yet.')
    field = work.get_by_label('Instructions for Shelf assistant')
    field.fill('Find the page for new volunteers.')
    capture('assign', work)
    pickup = panel.get_by_role('region', name='Automatic pickup')
    toggle = pickup.get_by_role('button', name='Automatic pickup')
    toggle.focus()
    page.keyboard.press('Enter')
    expect(pickup).to_contain_text('Usage limits')
    button('Turn on pickup').click()
    expect(pickup.get_by_role('alert')).to_contain_text('Refresh connections')
    expect(work.get_by_role('checkbox')).to_have_count(0)
    capture('pickup-unavailable', pickup)
    state.update(pickup_unavailable=False)
    button('Refresh connections').click()
    button('Turn on pickup').click()
    expect(pickup).to_contain_text('Waiting for listener')
    expect(pickup.get_by_role('link', name='Download listener')).to_have_attribute('href', '/set-pickup.mjs')
    button('Copy start command').click()
    assert page.evaluate('window.copied') == 'node set-pickup.mjs --agent ' + agents[0]['id']
    expect(field).to_have_value('Find the page for new volunteers.')
    capture('pickup-setup', pickup)
    agents[0]['pickup'].update(listening=True)
    button('Refresh connections').click()
    expect(pickup).to_contain_text('Listening')
    expect(pickup.locator('svg.set-station')).to_have_attribute('data-live', 'true')
    toggle.click()
    capture('pickup-ready', panel)
    page.set_viewport_size({'width': 390, 'height': 844})
    capture('pickup-ready-phone', pickup)
    use = work.get_by_role('checkbox', name='Use automatic pickup')
    expect(use).to_be_checked()
    use.uncheck()
    use.check()
    button('Assign to agent').click()
    expect(work).to_contain_text('Couldn’t confirm the assignment')
    expect(field).to_have_value('Find the page for new volunteers.')
    button('Retry assignment').click()
    expect(work).to_contain_text('Waiting for agent')
    expect(field).to_have_count(0)
    expect(button('New assignment')).to_be_visible()
    assert len(sent) == 2 and sent[0] == sent[1] and sent[0]['pickupId'] == generation
    assignments[0].update(pickup='queued')
    button('Refresh assignments').click()
    expect(work).to_contain_text('Queued for automatic pickup')
    expect(button('Copy agent prompt')).not_to_be_visible()
    work.get_by_text('Pick up manually', exact=True).click()
    button('Copy agent prompt').click()
    assert page.evaluate('window.copied') == assignments[0]['request']
    state['assignments_offline'] = True
    button('Refresh assignments').click()
    expect(work).to_contain_text('Couldn’t load assignments')
    state['assignments_offline'] = False
    button('Refresh assignments').click()
    page.set_viewport_size({'width': 320, 'height': 760})
    capture('assign-pending-phone', work)
    work.get_by_role('button', name='Cancel assignment').click()
    page.get_by_role('dialog').get_by_role('button', name='Cancel assignment').click()
    expect(work).to_contain_text('Couldn’t confirm cancellation')
    expect(work).to_contain_text('Completed')
    expect(work).to_contain_text('<b>Text only</b>')
    expect(work.locator('b')).to_have_count(0)
    expect(button('Cancel assignment')).to_have_count(0)
    capture('assign-complete-phone', work)
    toggle.click()
    button('Turn off pickup').click()
    expect(pickup).to_contain_text('Set up')
    expect(work.get_by_role('checkbox')).to_have_count(0)

    state.update(sources_offline=True, sources=True)
    page.get_by_text('Use SET as agent memory', exact=True).click()
    page.get_by_role('link', name='Manage sources and agent recall').click()
    expect(sources.get_by_role('alert')).to_contain_text('Couldn’t refresh sources')
    state.update(sources_offline=False)
    sources.get_by_role('button', name='Retry').click()
    recall = sources.get_by_role('checkbox', name='Agent recall for Workshop notes')
    expect(recall).not_to_be_checked()
    recall.click()
    expect(sources.get_by_role('alert')).to_be_visible()
    expect(recall).not_to_be_checked()
    capture('sources-failed-phone', sources)
    recall.click()
    expect(sources).to_contain_text('Agent recall on.')
    expect(recall).to_be_checked()
    page.set_viewport_size({'width': 1280, 'height': 960})
    capture('sources-enabled', sources)
    open_tab('Agents')
    open_tab('Sources')
    expect(recall).to_be_checked()
    recall.click()
    expect(sources).to_contain_text('Agent recall off.')
    expect(recall).not_to_be_checked()
    assert source_changes == [{'agents': True}, {'agents': True}, {'agents': False}]
    assert not source['managed'] and not source['agents']
    button('Connect a source').click()
    expect(page.get_by_role('heading', name='Connect a source')).to_be_focused()
    page.get_by_role('combobox', name='Source', exact=True).select_option('notion')
    page.get_by_label('Connection name', exact=True).fill('Workbench')
    page.get_by_label('Notion page links or IDs').fill('missing-id')
    page.get_by_label('Notion integration secret').fill('fixture-only')
    button('Connect Notion').click()
    expect(page.get_by_role('alert')).to_contain_text('Enter a Notion page link')
    button('All connections').click()
    expect(sources.get_by_role('heading', name='Synced notes')).to_be_focused()
    expect(page.get_by_label('Notion integration secret')).to_have_count(0)

    # The originating installation wins over an equally named eligible one.
    requested = dict(id=agents[0]['id'], name=agents[0]['name'])
    alternatives.extend([dict(requested, id=agent(6)['id']), requested])
    page.goto(base + '/scripts/fixtures/copilot-controls.html?settings&dashboard', wait_until='domcontentloaded')
    button('Connections & MCP').click(timeout=50000)
    shortcut = panel.get_by_role('link', name='Ask about sources')
    expect(shortcut).to_have_attribute('href', f'/app/space/{space}/workflows?view=agent')
    capture('source-shortcut')
    shortcut.click()
    expect(button('Notebooks')).to_have_count(0)
    button('Returning a book').click()
    receiver = page.get_by_role('combobox', name='Agent', exact=True)
    expect(receiver).to_have_value(requested['id'])
    expect(button('Summarize')).to_have_attribute('aria-pressed', 'true')
    expect(button('Check sources and access')).to_have_count(0)
    form = page.get_by_role('form', name='Assign question')
    expect(button('Copy question')).to_have_count(0)
    capture('source-selected', form)
    page.get_by_text('Other ways to ask', exact=True).click()
    expect(button('Copy question')).to_be_visible()
    page.get_by_text('Other ways to ask', exact=True).click()
    # An eligible replacement must never silently become the destination.
    alternatives.pop()
    button('Recheck access').click()
    expect(receiver).to_have_value('')
    expect(form).to_contain_text('Choose another agent')
    expect(button('Assign to agent')).to_be_disabled()
    page.set_viewport_size({'width': 360, 'height': 765})
    capture('source-access-changed', form)
    receiver.select_option(alternatives[0]['id'])
    expect(button('Assign to Shelf assistant')).to_be_enabled()
    assert len(sent) == 2 and not page.evaluate('controlsFixture.calls.length')

    # One-time background setup, including an uncertain response. No prompts,
    # credentials or permission checks in a second app.
    page.set_viewport_size({'width': 1340, 'height': 960})
    agents.clear()
    assignments.clear()
    state.update(background=dict(provider=dict(id='b' * 64, label='model.example')), active=False)
    page.goto(base + '/scripts/fixtures/copilot-controls.html?settings', wait_until='domcontentloaded')
    button('Connections & MCP').click(timeout=50000)
    connect_set = button('Connect SET agent')
    expect(connect_set).to_be_visible()
    expect(button('Copy setup request')).to_have_count(0)
    button('Connect an MCP app').click()
    expect(setup).to_be_visible()
    button('Back to SET agent').click()
    choice = page.get_by_role('checkbox', name='Use model.example')
    expect(choice).not_to_be_checked()
    # A first task and ongoing updates each require an explicit choice.
    page.set_viewport_size({'width': 360, 'height': 765})
    button('Find passages').press('Enter')
    expect(button('Connect and run')).to_be_disabled()
    search = page.get_by_role('searchbox', name='Search pages and notebooks')
    search.fill('!')
    expect(search).to_have_attribute('aria-invalid', 'true')
    search.fill(' holds ')
    assert not previews
    search.press('Enter')
    preview = page.get_by_role('region', name='First task preview')
    expect(preview.get_by_role('alert')).to_contain_text('Couldn’t load the preview')
    button('Retry preview').press('Enter')
    expect(preview).to_contain_text('Sort holds before lunch.')
    assert not agents and not state.get('first_attempts') and len(previews) == 2
    search.fill('desk')
    expect(preview).to_have_count(0)
    search.fill(' holds ')
    assert len(previews) == 2
    watch = page.get_by_role('checkbox', name='Send Inbox updates')
    pin = page.get_by_role('checkbox', name='Pin watch to Home')
    expect(watch).not_to_be_checked()
    expect(pin).to_have_count(0)
    watch.press('Space')
    expect(pin).not_to_be_checked()
    pin.press('Space')
    watch.press('Space')
    expect(pin).to_have_count(0)
    watch.press('Space')
    expect(pin).not_to_be_checked()
    pin.press('Space')
    capture('first-task', page.get_by_role('region', name='SET agent', exact=True))
    for attempt in range(2):
        with page.expect_response('**' + mine + '/background') as response:
            button('Connect and watch').press('Enter')
        assert response.value.status == 409
        expect(page.get_by_role('alert')).to_contain_text('Access changed')
        expect(search).to_have_value(' holds ')
        expect(pin).to_be_checked()
    assert len(state['first_attempts']) == 2 and len(set(state['first_attempts'])) == 1
    assert not agents and not page.evaluate('window.copied')
    button('Check access').press('Enter')
    expect(watch).to_have_count(0)
    expect(pin).to_have_count(0)
    button('Prioritize my tasks').press('Enter')
    expect(watch).not_to_be_checked()
    include = page.get_by_role('region', name='SET agent').get_by_role('checkbox', name='Include references from pages and notebooks')
    expect(include).not_to_be_checked()
    button('Preview results').press('Enter')
    expect(preview).to_contain_text('No open tasks')
    include.press('Space')
    expect(preview).to_have_count(0)
    button('Preview results').press('Enter')
    preview.locator('summary').press('Enter')
    expect(preview.get_by_text('Look for the orange sheet.')).to_be_visible()
    assert len(previews) == 4 and len(state['first_attempts']) == 2 and not agents
    button('Prioritize my tasks').press('Enter')
    button('Prioritize my tasks').press('Enter')
    expect(include).not_to_be_checked()
    button('Prioritize my tasks').press('Enter')
    expect(connect_set).to_be_enabled()
    expect(button('Find passages')).to_be_visible()
    page.set_viewport_size({'width': 1340, 'height': 960})
    choice.press('Space')
    connect_set.press('Enter')
    expect(page.get_by_role('alert')).to_contain_text('Couldn’t confirm the connection')
    button('Refresh connections').click()
    expect(panel).to_contain_text('Runs in SET')
    expect(button('Copy test prompt')).to_have_count(0)
    expect(panel.get_by_role('link', name='Download listener')).to_have_count(0)
    expect(panel.locator('.set-brief-action')).to_contain_text('Prepare my tasks')
    capture('background-tasks')
    page.set_viewport_size({'width': 360, 'height': 765})
    capture('background-tasks-phone')
    instructions = panel.get_by_role('textbox', name='Instructions for SET agent')
    expect(button('Run once')).to_have_attribute('aria-pressed', 'true')
    button('Watch for changes').press('Enter')
    expect(button('Watch for changes')).to_have_attribute('aria-pressed', 'true')
    expect(instructions).to_have_count(0)
    expect(button('Find pages')).to_have_count(0)
    expect(button('Check access')).to_have_count(0)
    expect(button('Assign to agent')).to_have_count(0)
    watches = '/app/space/' + space + '/inbox?view=agents&filter=watching&forAgent=' + agents[0]['id']
    expect(panel.get_by_role('link', name='3 of 5 watches · 1 queued')).to_have_attribute('href', watches)
    expect(panel.get_by_role('link', name='Manage watches')).to_have_attribute('href', watches)
    expect(panel.locator('.set-brief-action')).to_contain_text('Watch task brief')
    expect(pin).not_to_be_checked()
    pin.press('Space')
    button('Watch priorities').press('Enter')
    expect(panel).to_contain_text('Already watching this request.')
    expect(panel.get_by_role('alert').filter(has_text='Already watching')).to_be_in_viewport()
    expect(panel.get_by_role('link', name='Open Watching')).to_have_attribute('href', watches)
    assert len(state['watched']) == 1 and not assignments
    button('Run once').press('Enter')
    expect(pin).to_have_count(0)
    expect(panel).not_to_contain_text('Already watching this request.')
    personal = panel.get_by_role('checkbox', name='Save reply as a private draft')
    expect(personal).to_have_count(0)
    instructions.fill('Prepare a desk note')
    expect(personal).not_to_be_checked()
    personal.press('Space')
    expect(panel).to_contain_text('Nothing is published.')
    instructions.fill('')
    expect(personal).to_have_count(0)
    button('Find pages').press('Enter')
    expect(panel.get_by_text('Returning a book', exact=True)).to_be_visible()
    assert len(sent) == 3 and len(agents) == 1 and not page.evaluate('window.copied')
    assert 'privateDraft' not in sent[-1]
    toggle.click()
    button('Turn off pickup').click()
    expect(panel.get_by_text('Off', exact=True)).to_be_visible()
    expect(button('New assignment')).to_have_count(0)
    expect(button('Set up replies')).to_have_count(0)
    # A read-only MCP app can stay connected while the member sets up SET.
    agents[:] = [dict(agent(3), name='Shelf assistant')]
    button('Refresh connections').click()
    button('Set up replies').click()
    expect(connect_set).to_be_visible()
    button('Connect an MCP app').click()
    expect(setup.get_by_label('First task')).to_have_value('replies')
    assert agents[0]['mcpScope'] == 'mcp:read'
    assert not errors, errors
    page.close()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    test(browser)
    browser.close()
    print('PASS agent discovery, private portraits, client setup, API scopes, lost replies, revocation, expiry and retries')

"""Exercise first-run AI choices with synthetic SET accounts and no provider calls."""
import os
from pathlib import Path
import re
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a disposable loopback Vite server')
space = '10000000-0000-4000-8000-000000000001'
seed = f'/api/spaces/{space}/onboarding/seed'
providers = f'/api/spaces/{space}/providers'
scan = f'/api/spaces/{space}/ai/detect-local'
builder = f'/api/spaces/{space}/ai/game-builder'
welcome = '/api/users/onboarding'
verification = 'https://auth.openai.com/codex/device'


def exercise(browser, role, *, flow='skip', available=True, mobile=False):
    page = browser.new_page(viewport={'width': 320 if mobile else 1280, 'height': 680},
                            is_mobile=mobile, has_touch=mobile, reduced_motion='reduce', service_workers='block')
    page.add_init_script("localStorage.setItem('set_token', 'fixture-only')")
    page.route_web_socket('**/*', lambda socket: None)
    errors, writes, reads = [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    user = {'id': 'tester', 'name': 'Tester', 'email': 'tester@example.invalid',
            'onboarding': {'welcomed': False}, 'mascot': {'enabled': False}}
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
        if not path.startswith('/api/'):
            return route.continue_()
        if req.method != 'GET':
            body = req.post_data_json
            # The dashboard requests workspace counts on every visit.
            if path == '/api/terminal/exec' and body == {'spaceId': space, 'command': 'stat'}:
                seeded = any(url == seed for _, url, _ in writes)
                counts = 'pages: 5 notebooks: 0 databases: 1' if seeded else 'pages: 0 notebooks: 0 databases: 0'
                return route.fulfill(json={'output': counts})
            writes.append((req.method, path, body))
            if path == welcome:
                if flow == 'team' and sum(url == welcome for _, url, _ in writes) == 1:
                    return route.fulfill(status=503, json={'error': 'Retry after seeding'})
                user['onboarding'].update(body)
                return route.fulfill(json={'onboarding': user['onboarding']})
            if path == seed:
                return route.fulfill(json={'seeded': True})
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
        if path == builder:
            return route.fulfill(json=game)
        if path == scan:
            return route.fulfill(json={'servers': [
                {'kind': 'ollama', 'baseUrl': 'http://ollama:11434', 'models': ['sample', 'sample', 'sample:cloud', 'embed']},
                {'kind': 'lmstudio', 'baseUrl': 'http://localhost:1234', 'models': ['chat-local']},
            ]})
        if path == '/api/codex/capabilities':
            return route.fulfill(json={'available': available, 'personalOnly': True, 'deploymentMode': 'self-hosted'})
        if path == '/api/codex/account':
            return route.fulfill(json=account)
        if path == '/api/codex/models':
            return route.fulfill(json={'models': [], 'selectedModel': None})
        route.fulfill(json={
            'user': user, 'spaces': [{'id': space, 'name': 'Library', 'kind': 'team', 'role': role}],
            'settings': {'surfaces': {'paths': True}}, 'paths': [], 'tasks': [], 'completedToday': 0,
            'pages': [], 'members': [], 'activities': [], 'databases': [], 'notebooks': [], 'subjects': [],
            'notifications': [], 'providers': saved, 'gatewayEnabled': True, 'presets': [], 'available': False,
            'agents': {'set_guide': {'name': 'set_guide'}},
        })

    page.context.route('**/*', transport)
    page.goto(f'{base}/app/space/{space}', wait_until='domcontentloaded', timeout=60000)
    dialog = page.get_by_role('dialog')
    expect(dialog).to_be_visible(timeout=60000)

    def button(name):
        return dialog.get_by_role('button', name=name, exact=True)

    def choose(name):
        target = button(name)
        target.tap() if mobile else target.press('Enter')

    def fits():
        assert dialog.evaluate('el => el.scrollWidth <= el.clientWidth + 1 && el.clientWidth <= innerWidth')

    def snapshot():
        dialogs = page.get_by_role('dialog')
        return (f'dialogs: {dialogs.count()}\n' + '\n'.join(t[:1500] for t in dialogs.all_inner_texts())
                + '\n--- body ---\n' + page.locator('body').inner_text()[:2500])

    if flow == 'team':
        team = dialog.get_by_role('button', name='Team enablement')
        before = snapshot()
        try:
            expect(button('Set up my workspace')).to_be_disabled()
            team.press('Enter')
        except Exception:
            # Record what the dialogs showed before and at the failure.
            out = Path('/tmp/copilot-controls'); out.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(out / 'onboarding-team-failure.png'), full_page=True)
            (out / 'onboarding-team-failure.txt').write_text(f'--- before ---\n{before}\n\n--- at failure ---\n' + snapshot())
            raise
        expect(team).to_have_attribute('aria-pressed', 'true')
        choose('Set up my workspace')
    elif role != 'viewer':
        choose('Skip setup')
    expect(dialog.get_by_role('heading', name='Choose how to use AI')).to_be_focused()
    expect(dialog.get_by_text('Checking ChatGPT availability…')).to_be_hidden()
    expect(button('Continue without AI')).to_be_visible()
    expect(button('Sign in with ChatGPT')).to_have_count(int(available))
    expect(button('Use a local model')).to_have_count(int(role != 'viewer'))
    expect(dialog.get_by_role('button', name=re.compile(r'SET Cloud|API key|install', re.I))).to_have_count(0)
    expect(dialog.locator('input')).to_have_count(0)
    fits()
    assert not writes and scan not in reads and '/api/codex/account' not in reads, (writes, reads)

    if flow == 'cancel':
        choose('Sign in with ChatGPT')
        choose('Sign in with ChatGPT')
        expect(dialog.get_by_text('TEST-1234', exact=True)).to_be_visible()
        page.keyboard.press('Escape')
        expect(button('Continue without AI')).to_be_visible()
        assert writes == [('POST', '/api/codex/login', {}), ('POST', '/api/codex/login/cancel', {})], writes
        writes.clear()
        choose('Continue without AI')
    elif flow == 'game':
        choose('Use a local model')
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
        expect(dialog.get_by_role('heading', name='Codex · Sign in with ChatGPT')).to_be_visible()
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
        if flow == 'team':
            expect(dialog.get_by_role('alert')).to_contain_text('Couldn’t save your setup')
            choose('Try again')

    expect(dialog).to_be_hidden()
    if flow == 'team':
        expect(page.get_by_role('link', name='Pages 5', exact=True)).to_be_visible()
        expect(page.get_by_role('link', name='Databases 1', exact=True)).to_be_visible()
    assert user['onboarding'].get('persona') == ('team' if flow == 'team' else None)
    assert user['onboarding']['welcomed'] is True
    assert [method for method, path, _ in writes if path == welcome] == ['PUT'] * (2 if flow == 'team' else 1), writes
    expected = [('POST', seed, {'persona': 'team'})] if flow == 'team' else []
    assert [entry for entry in writes if entry[1] != welcome] == expected, writes
    assert '/api/codex/capabilities' in reads
    assert reads.count(scan) == int(flow == 'local') and (builder in reads) == (flow == 'game'), reads
    assert ('/api/codex/account' in reads) == (flow in ('cancel', 'codex')), reads
    assert '/api/codex/models' not in reads
    assert not errors, errors
    page.close()


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    exercise(browser, 'owner', flow='team')
    exercise(browser, 'owner', mobile=True, flow='codex')
    exercise(browser, 'editor', flow='local')
    exercise(browser, 'owner', mobile=True, flow='game')
    exercise(browser, 'viewer', flow='cancel')
    exercise(browser, 'viewer', mobile=True, available=False)
    exercise(browser, 'viewer', mobile=True)
    browser.close()
    print('PASS: workspace retry, opt-out, ChatGPT sign-in and cancellation, local chat retry, game setup and mobile roles')

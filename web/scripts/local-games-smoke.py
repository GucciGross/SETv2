"""Check local game model setup with a synthetic owner, catalog and install job."""
import os
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright
from training_fixture import serve_training_read
from settings_navigation import open_ai_providers

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a disposable loopback Vite server')
space = '10000000-0000-4000-8000-000000000001'
root = f'{base}/app/space/{space}'
endpoint = f'/api/spaces/{space}/ai/game-builder'
gemma, inkling, qwen = 'gemma4:e2b', 'inkling-2-mini:26b-a5b', 'qwen4:35b-a3b'


def exercise(browser, mobile, role):
    page = browser.new_page(viewport={'width': 320 if mobile else 1280, 'height': 844},
                            is_mobile=mobile, has_touch=mobile, reduced_motion='reduce', service_workers='block')
    page.add_init_script("localStorage.setItem('set_token', 'fixture-only')")
    page.route_web_socket('**/*', lambda socket: None)
    errors, writes, reads = [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    state = {'access': 'disabled', 'active': None, 'job': None, 'models': [
        {'id': gemma, 'name': 'Gemma 4 E2B', 'size': '4.6–7.5 GB', 'installed': False},
        {'id': inkling, 'name': 'Inkling 2 Mini', 'size': '19–20 GB', 'installed': True},
        {'id': qwen, 'name': 'Qwen 4', 'size': '36–37 GB', 'installed': False},
    ]}

    def transport(route):
        req, url = route.request, urlparse(route.request.url)
        if url.netloc != urlparse(base).netloc:
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.continue_()
        if serve_training_read(route, url, space):
            return
        if url.path == endpoint and req.method == 'GET':
            reads.append(state['access'])
            return route.fulfill(json=state)
        if req.method != 'GET':
            if role != 'owner' or req.method != 'POST' or url.path not in (endpoint, endpoint + '/cancel'):
                errors.append((req.method, url.path))
                return route.fulfill(status=403, json={'error': 'Unexpected write'})
            body = req.post_data_json
            writes.append((url.path, body))
            if url.path.endswith('/cancel'):
                state['job'] = None
            elif body['model'] is None:
                state.update(active=None, job=None)
            elif body['model'] == inkling:
                state.update(active=inkling, job=None)
                return route.fulfill(status=503, json={'error': 'Lost reply'})
            else:
                state['job'] = {'model': body['model'], 'status': 'downloading', 'percent': 27 if body['model'] == gemma else None}
            return route.fulfill(json={'ok': True})
        route.fulfill(json={
            'user': {'id': 'tester', 'name': 'Tester', 'email': 'tester@example.invalid',
                     'onboarding': {'welcomed': True}, 'mascot': {'enabled': False}},
            'spaces': [{'id': space, 'name': 'Library', 'kind': 'team', 'role': role}],
            'settings': {'surfaces': {'paths': True}}, 'paths': [], 'tasks': [], 'completedToday': 0,
            'pages': [], 'members': [], 'activities': [], 'databases': [], 'notebooks': [], 'subjects': [],
            'notifications': [], 'providers': [], 'presets': [], 'available': False, 'agents': {'set_guide': {'name': 'set_guide'}},
        })

    page.route('**/*', transport)
    page.goto(root + ('/tasks' if role == 'owner' else '/settings?tab=providers'),
              wait_until='domcontentloaded', timeout=60000)
    if role == 'owner':
        if mobile:
            page.get_by_role('button', name='Open navigation').tap(timeout=60000)
        settings = page.get_by_role('button', name='Settings', exact=True)
        expect(settings).to_be_visible(timeout=60000)
        settings.tap() if mobile else settings.press('Enter')
        open_ai_providers(page)
    expect(page.get_by_role('heading', name='Workspace providers')).to_be_visible(timeout=60000)
    builder = page.get_by_role('region', name='Local game builder')
    if role != 'owner':
        expect(builder).to_have_count(0)
        assert not reads and not writes and not errors, (reads, writes, errors)
        page.close()
        return

    def button(name):
        return builder.get_by_role('button', name=name, exact=True)

    def fits():
        assert builder.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
        assert page.locator('[data-scroll-root]').evaluate('el => el.scrollWidth <= el.clientWidth + 1')

    setup = builder.get_by_text('Set up local models', exact=True)
    expect(setup).to_be_visible()
    instructions = builder.get_by_text('SET_LOCAL_GAME_SPACES=' + space, exact=False)
    expect(instructions).to_be_hidden()
    setup.tap() if mobile else setup.press('Enter')
    expect(instructions).to_be_visible()
    expect(instructions).to_contain_text('docker compose --profile ollama up -d')
    fits()
    state['access'] = 'offline'
    button('Check again').press('Enter')
    expect(builder).to_contain_text('Ollama is offline')
    state['access'] = 'ready'
    button('Check again').press('Enter')
    expect(builder).to_contain_text('Built-in active')
    expect(builder).to_contain_text('Chat settings stay the same')
    assert not writes
    fits()

    install = button('Install & use Gemma 4 E2B')
    switch = button('Use model Inkling 2 Mini')
    install.tap() if mobile else install.press('Enter')
    expect(builder.get_by_role('progressbar', name='Gemma 4 E2B current layer')).to_have_attribute('aria-valuenow', '27')
    expect(builder).to_contain_text('27% of current layer')
    expect(switch).to_be_disabled()
    fits()
    state['job'].update(status='testing', percent=None)
    expect(builder).to_contain_text('Verifying model…')
    expect(builder).to_contain_text('Built-in active')
    state['job'].update(status='failed', error='Model verification failed. Check available memory.')
    expect(builder.get_by_role('alert')).to_contain_text('Check available memory')
    button('Retry Gemma 4 E2B').press('Enter')
    expect(builder.get_by_role('progressbar')).to_be_visible()
    state['models'][0]['installed'] = True
    state.update(active=gemma, job=None)
    expect(builder).to_contain_text('Gemma 4 E2B active')
    expect(builder.get_by_role('alert')).to_have_count(0)
    switch.press('Enter')
    expect(builder).to_contain_text('Inkling 2 Mini active')
    expect(builder.get_by_role('alert')).to_have_count(0)

    button('Install & use Qwen 4').press('Enter')
    stop = button('Stop installing Qwen 4')
    expect(stop).to_be_enabled()
    expect(builder.get_by_role('progressbar')).to_have_count(0)
    state['access'] = 'offline'
    expect(builder).to_contain_text('Ollama is offline')
    state['access'] = 'ready'
    stop.tap() if mobile else stop.press('Enter')
    expect(stop).to_have_count(0)
    expect(builder).to_contain_text('Inkling 2 Mini active')
    button('Install & use Qwen 4').press('Enter')
    expect(stop).to_be_enabled()
    button('Use built-in').press('Enter')
    expect(builder).to_contain_text('Built-in active')
    expect(stop).to_have_count(0)
    assert writes == [(endpoint, {'model': gemma}), (endpoint, {'model': gemma}),
                      (endpoint, {'model': inkling}), (endpoint, {'model': qwen}),
                      (endpoint + '/cancel', {}), (endpoint, {'model': qwen}), (endpoint, {'model': None})], writes
    assert not errors, errors
    page.close()


with sync_playwright() as p:
    for engine in [p.chromium, p.webkit]:
        executable = os.environ.get('SET_BROWSER_EXECUTABLE') if engine.name == 'chromium' else None
        browser = engine.launch(executable_path=executable)
        for role in ('owner', 'editor', 'viewer'):
            exercise(browser, engine.name == 'webkit', role)
        browser.close()
        print('PASS', engine.name, 'local game setup, progress, verification, retry, stop, switching and owner access')

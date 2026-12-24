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
    agents = []

    def route(r):
        req = r.request
        if not req.url.startswith(base + '/'):
            return r.abort()
        path = urlsplit(req.url).path
        if path == '/.well-known/oauth-protected-resource/api/mcp':
            discoveries.append(req.headers.get('authorization'))
            if len(discoveries) == 1:
                return r.fulfill(status=503)
            return r.fulfill(json={'resource': base + '/api/mcp', 'authorization_servers': [base]})
        if path == '/.well-known/oauth-authorization-server':
            return r.fulfill(json={'issuer': base, 'authorization_endpoint': base + '/api/oauth/authorize',
                                   'token_endpoint': base + '/api/oauth/token', 'registration_endpoint': base + '/api/oauth/register',
                                   'scopes_supported': ['mcp:read'], 'code_challenge_methods_supported': ['S256']})
        if not path.startswith('/api/'):
            return r.continue_()
        if path == '/api/mcp':
            assert 'authorization' not in req.headers and req.post_data_json['method'] == 'initialize'
            return r.fulfill(status=401, headers={'WWW-Authenticate': f'Bearer resource_metadata="{base}/.well-known/oauth-protected-resource"'})
        if path == mine:
            if state['offline']:
                return r.fulfill(status=503)
            entry = {'id': installation, 'name': 'Personal script', 'installedAt': expires, 'apiExpiresAt': expires,
                     'apiScopes': ['tools:call'], 'apiTools': ['get_agent_permissions'], 'policy': 'granted'}
            return r.fulfill(json={'mcpEnabled': True, 'connections': agents + ([entry] if state['active'] else [])})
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
        return r.fulfill(json=dict(settings={}, pages=[], notebooks=[], databases=[], members=[], subjects=[],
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

    button('Try again').click()
    button('Check endpoint').click()
    expect(page.get_by_text('Discovery and sign-in challenge verified', exact=False)).to_be_visible()
    assert not any(discoveries)
    page.get_by_label('1. Choose your app').select_option('codex')
    button('Copy setup').click()
    expect(button('Copy setup')).to_contain_text('Copied')
    assert page.evaluate('window.copied') == f'codex mcp add set --url "{base}/api/mcp"'
    wizard = page.get_by_role('region', name='Guided agent setup')

    def capture(label):
        wizard.evaluate("el => el.scrollIntoView({block:'start'})")
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        if folder := os.getenv('SET_DESIGN_SCREENSHOTS'):
            Path(folder).mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(Path(folder) / ('wizard-' + label + '.png')))

    button('Guided setup').click()
    client = wizard.get_by_label('MCP client')
    client.select_option('chatgpt')
    expect(wizard).to_contain_text('cannot connect directly')
    expect(button('Continue to sign-in')).to_be_disabled()
    client.select_option('codex')
    expect(button('Continue to sign-in')).to_be_enabled()
    capture('choose')
    button('Continue to sign-in').click()
    expect(wizard).to_contain_text('Waiting for sign-in')
    expect(wizard).to_contain_text('codex mcp add set')
    capture('setup')
    # Two installations, both with a successful check from a previous session.
    def agent(number):
        return dict(id=f'0f3e29df-2156-4d7d-a059-41ba468c008{number}', name='Study partner',
                    mcpScope='mcp:read', policy='granted', canCheck=True,
                    permissionCheck=dict(at='2026-06-01T09:15:00Z', ok=True))
    first, second = agent(1), agent(2)
    agents.extend([first, second])
    button('Refresh connections').click()
    page.set_viewport_size({'width': 390, 'height': 844})
    wizard.get_by_role('button').filter(has_text=second['id']).click()
    expect(wizard).to_contain_text('Waiting for a new check')
    button('Copy test prompt').click()
    assert 'get_agent_permissions' in page.evaluate('window.copied')
    capture('check')
    first['permissionCheck']['at'] = '2026-06-01T09:16:00Z'
    button('Refresh connections').click()
    expect(button('Refresh connections')).to_be_enabled()
    expect(wizard).not_to_contain_text('Connection verified')
    second['policy'] = 'paused'
    button('Refresh connections').click()
    expect(wizard).to_contain_text('This agent is paused')
    expect(button('Copy test prompt')).to_have_count(0)
    second.update(policy='granted', permissionCheck=dict(at='2026-06-01T09:17:00Z', ok=False))
    button('Refresh connections').click()
    expect(wizard).to_contain_text('Permission check failed')
    state['offline'] = True
    button('Refresh connections').click()
    expect(wizard).to_contain_text('Couldn’t confirm your connections')
    state['offline'] = False
    second['permissionCheck'] = dict(at='2026-06-01T09:18:00Z', ok=True)
    button('Refresh connections').click()
    expect(wizard).to_contain_text('Connection verified')
    expect(wizard).to_contain_text(second['id'])
    capture('verified')
    agents.pop()
    page.evaluate("window.dispatchEvent(new Event('focus'))")
    expect(wizard).to_contain_text('no longer connected')
    expect(wizard).not_to_contain_text('Connection verified')
    agents.clear()
    button('Exit guide').click()
    page.set_viewport_size({'width': 1340, 'height': 960})
    open_tab('API')
    assert not grants
    button('Create read-only key').click()
    expect(page.get_by_text('Couldn’t confirm key creation', exact=False)).to_be_visible()
    assert len(grants) == 1
    state['offline'] = True
    open_tab('My access')
    expect(page.get_by_text('Couldn’t confirm your connections', exact=False)).to_be_visible()
    expect(page.get_by_text('No current connections')).to_have_count(0)
    state['offline'] = False
    button('Refresh').click()
    expect(page.get_by_text(installation)).to_be_visible()
    button('Disconnect').click()
    page.get_by_role('dialog').get_by_role('button', name='Cancel').click()
    assert not revoked
    button('Disconnect').click()
    page.get_by_role('dialog').get_by_role('button', name='Disconnect').click()
    expect(page.get_by_text('No current connections')).to_be_visible()
    assert revoked == ['POST']
    open_tab('API')
    button('Create read-only key').click()
    for message in ['Couldn’t verify the key', 'Access denied', 'Key verified for Robotics lab']:
        button('Test key').click()
        expect(page.get_by_text(message, exact=False)).to_be_visible()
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
    assert checked == [('Bearer ' + token, {'arguments': {}})] * 4
    assert not errors, errors
    page.close()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    test(browser)
    browser.close()
    print('PASS agent discovery, client setup, API scopes, lost replies, revocation, expiry and retries')

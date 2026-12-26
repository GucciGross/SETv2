"""Return to a shared link after sign-in, using only fictional local HTTP responses."""
import os
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
assert urlparse(base).hostname in {'localhost', '127.0.0.1'}
personal = '10000000-0000-4000-8000-000000000001'
team = '20000000-0000-4000-8000-000000000002'
removed = '30000000-0000-4000-8000-000000000003'
user = dict(id='reader', name='Robin', email='reader@example.invalid', onboarding=dict(welcomed=True, checklistHidden=True))
spaces = [dict(id=personal, name='My notes', kind='personal', role='owner'),
          dict(id=team, name='Library', kind='team', role='viewer')]
root = base + '/app/space/'
destination = root + team + '/tasks'
requests = []
attempts = 0
receipt = '40000000-0000-4000-8000-000000000004'


def transport(route):
    global attempts
    req = route.request
    url = urlparse(req.url)
    if url.netloc != urlparse(base).netloc:
        return route.abort()
    path = url.path
    if not path.startswith('/api/'):
        return route.continue_()
    requests.append(path)
    if path == '/api/spaces/' + personal + '/mcp/mine/handoffs' and 'requestId=' in url.query:
        assert req.method == 'GET' and parse_qs(url.query) == {'requestId': [receipt]}
        return route.fulfill(json=dict(items=[dict(id='one', requestId=receipt, version=3, agentName='Library agent',
            summary='Find the return shelf', instructions='Check the returns page.', agentId=team,
            updatedAt='2026-01-01T12:00:00Z', state='completed', pickup='picked', reply='Shelf six.')], more=False))
    if path == '/api/meta':
        return route.fulfill(json=dict(registrationOpen=False, sso=dict(enabled=True, name='Demo SSO')))
    if path == '/api/auth/login':
        attempts += 1
        if attempts == 1:
            return route.fulfill(status=401, json=dict(error='Please try again.'))
        return route.fulfill(json=dict(user=user, token='fixture'))
    if path == '/api/auth/oidc/finish':
        return route.fulfill(json=dict(token='fixture'))
    if path == '/api/auth/me' and req.headers.get('authorization') == 'Bearer expired':
        return route.fulfill(status=401, json=dict(error='Expired'))
    return route.fulfill(json=dict(user=user, spaces=spaces, settings=dict(surfaces=dict(paths=True)), pages=[],
                                   notebooks=[], databases=[], subjects=[], tasks=[], paths=[], members=[], providers=[],
                                   notifications=[], presets=[], available=False, activities=[], connections=[],
                                   agents={'set_guide': {'name': 'set_guide', 'description': 'Guide'}}, version='1.0'))


def login(page, retry=False):
    expect(page.get_by_text('Sign in to open your workspace link.')).to_be_visible(timeout=30000)
    page.locator('#email').fill(user['email'])
    page.locator('#password').fill('synthetic-user-only')
    page.locator('button[type=submit]').click()
    if retry:
        expect(page.get_by_text('Please try again.')).to_be_visible()
        page.locator('button[type=submit]').click()
    expect(page).to_have_url(destination, timeout=30000)
    expect(page.locator('main').get_by_role('heading', level=1)).to_be_visible(timeout=30000)


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    page = browser.new_page(service_workers='block', viewport=dict(width=390, height=820))
    page.route('**/*', transport)
    page.route_web_socket('**/*', lambda socket: None)
    errors = []
    page.on('pageerror', lambda e: errors.append(e.name))
    page.goto(destination + '?ignored=omit', wait_until='domcontentloaded')
    login(page, retry=True)
    # Direct links never replace the saved starting workspace.
    page.goto(base + '/app', wait_until='domcontentloaded')
    expect(page).to_have_url(root + personal)
    page.get_by_role('link', name='Open Library').click()
    expect(page).to_have_url(root + team)
    page.goto(base + '/app', wait_until='domcontentloaded')
    expect(page).to_have_url(root + team)
    page.goto(root + removed + '/tasks', wait_until='domcontentloaded')
    expect(page.get_by_role('heading', name='Workspace unavailable')).to_be_visible()
    assert not any(removed in path for path in requests)
    page.get_by_role('link', name='Open my workspace').click()
    expect(page).to_have_url(root + team)
    page.evaluate("localStorage.setItem('set_token','expired')")
    page.goto(destination, wait_until='domcontentloaded')
    login(page)
    assert page.evaluate("sessionStorage.getItem('set_workspace_return')") is None
    # Simulate an SSO round trip with no real provider or provider cookie.
    page.evaluate("localStorage.removeItem('set_token')")
    page.route('**/api/auth/oidc/login**', lambda r: r.fulfill(status=302, headers={'Location': '/login?oidc=complete'}))
    page.goto(destination, wait_until='domcontentloaded')
    page.get_by_role('link', name='Continue with Demo SSO').click()
    expect(page).to_have_url(destination)
    assert page.evaluate("sessionStorage.getItem('set_workspace_return')") is None
    # Setup targets are blank forms. Ignore tasks, prompts and pairing actions.
    page.evaluate("localStorage.removeItem('set_token')")
    destination = root + personal + '/settings?tab=mcp&setup=app'
    page.goto(destination + '&approve=1&token=ignored', wait_until='domcontentloaded')
    login(page)
    expect(page.get_by_role('region', name='Connect an agent')).to_be_visible()
    page.evaluate("localStorage.removeItem('set_token')")
    destination = root + personal + '/inbox?view=agents&new=1&setup=set'
    page.goto(destination + '&keywords=private&watch=1', wait_until='domcontentloaded')
    page.get_by_role('link', name='Continue with Demo SSO').click()
    expect(page).to_have_url(destination)
    expect(page.get_by_role('region', name='New agent assignment')).to_be_visible()
    assert not any(path.endswith('/background') or path.endswith('/source-watch') for path in requests)
    # Restore only the blank editor or the member's reply. No prompt, action
    # or installation key can travel with the sign-in redirect.
    page.evaluate("localStorage.removeItem('set_token')")
    destination = root + personal + '/inbox?view=agents&new=1'
    page.goto(destination + '&instructions=private&send=1', wait_until='domcontentloaded')
    login(page)
    expect(page.get_by_role('region', name='New agent assignment')).to_be_visible()
    page.evaluate("localStorage.setItem('set_token','expired')")
    destination = root + personal + '/inbox?view=agents&requestId=' + receipt
    page.goto(destination + '&token=ignored', wait_until='domcontentloaded')
    login(page)
    expect(page.get_by_text('Shelf six.', exact=True)).to_be_visible()
    page.evaluate("localStorage.removeItem('set_token')")
    page.goto(destination + '&pickupId=' + team, wait_until='domcontentloaded')
    page.get_by_role('link', name='Continue with Demo SSO').click()
    expect(page).to_have_url(destination)
    expect(page.get_by_text('Shelf six.', exact=True)).to_be_visible()
    assert page.evaluate("sessionStorage.getItem('set_workspace_return')") is None
    assert not any('/tools/' in path for path in requests)
    assert not errors, errors
    browser.close()
print('PASS workspace choice, password retry, expired session, SSO, agent links and removed workspace')

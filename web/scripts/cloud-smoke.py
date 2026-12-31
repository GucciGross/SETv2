"""Exercise two pre-seeded synthetic SET Cloud accounts on disposable loopback HTTPS only."""
import json
import os
from pathlib import Path
from urllib.parse import urlparse
from uuid import UUID

from playwright.sync_api import expect, sync_playwright

port = os.environ.get('SET_TEST_PORT', '')
if os.environ.get('SET_DISPOSABLE_TEST') != '1' or not port.isdigit() or not 1 <= int(port) <= 65535:
    raise RuntimeError('Set SET_DISPOSABLE_TEST=1 and SET_TEST_PORT for a disposable local Cloud instance.')
base = 'https://127.0.0.1:' + str(int(port))
fixture = json.loads(os.environ['SET_CLOUD_FIXTURE'])
locked_id, active_id, target_id, pending_id = (
    str(UUID(fixture[key])) for key in ('lockedId', 'activeId', 'targetId', 'pendingId'))
assert len({locked_id, active_id, target_id, pending_id}) == 4
locked = base + '/app/space/' + locked_id
active = base + '/app/space/' + active_id
target = base + '/app/space/' + target_id
pending = base + '/app/space/' + pending_id
screens = os.environ.get('SET_CLOUD_SCREENSHOTS')


def capture(page, name):
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth && scrollX === 0'), name
    if screens:
        directory = Path(screens)
        directory.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(directory / (name + '.png')), full_page=True)


def button(page, label):
    return page.get_by_role('button', name=label, exact=True)


def heading(page, label):
    return page.get_by_role('heading', name=label, exact=True)


def expect_workspace_home(page, workspace):
    expect(page).to_have_url(workspace)
    expect(heading(page, 'Workspace subscription required')).to_have_count(0)
    shortcuts = page.get_by_role('navigation', name='Workspace shortcuts', exact=True)
    pages = shortcuts.get_by_role('link', name='Pages')
    expect(pages).to_be_visible()
    expect(pages).to_have_attribute('href', urlparse(workspace).path + '/pages')


def exercise(browser, role, width, meta):
    owner = role == 'owner'
    context = browser.new_context(ignore_https_errors=True, service_workers='block', reduced_motion='reduce',
                                  viewport={'width': width, 'height': 800}, has_touch=width < 600)
    # Seed the synthetic session exactly once. A sign-out must really clear it.
    context.add_init_script("""
        if (location.origin === %s && !sessionStorage.getItem('seeded')) {
            sessionStorage.setItem('seeded', '1');
            localStorage.setItem('set_token', %s);
            localStorage.setItem('set_shell_mode', 'studio');
        }
    """ % (json.dumps(base), json.dumps(fixture[role]['token'])))
    errors = []
    sockets = []
    registrations = []
    locked_api = '/api/spaces/' + locked_id + '/'

    def intercept(route):
        url = urlparse(route.request.url)
        if url.scheme != 'https' or url.netloc != urlparse(base).netloc:
            return route.abort()
        path = url.path
        if path == '/api/auth/register':
            # Verify the email-only request and receipt without sending mail.
            registrations.append(route.request.post_data_json)
            return route.fulfill(json={'checkEmail': True})
        if path.endswith(('/checkout', '/portal')) or path == '/api/auth/forgot':
            errors.append('unexpected payment or mail request')
            return route.abort()
        if path.startswith(locked_api) and path != locked_api + 'subscription':
            errors.append('locked workspace requested protected content')
            return route.abort()
        route.continue_()

    context.route('**/*', intercept)
    context.route_web_socket('**/*', lambda socket: sockets.append(urlparse(socket.url).path))
    page = context.new_page()
    page.on('pageerror', lambda exc: errors.append(type(exc).__name__))
    page.goto(locked + '?subscription=success', wait_until='domcontentloaded')
    gate = heading(page, 'Workspace subscription required')
    expect(gate).to_be_visible()
    expect(page.get_by_text(fixture['lockedName'], exact=True)).to_be_visible()
    expect(page.get_by_role('dialog')).to_have_count(0)
    expect(page.get_by_text('Payment received', exact=False)).to_have_count(0)
    expect(button(page, 'Sign out')).to_be_visible()
    review = button(page, 'Review subscription on Stripe')
    manage = button(page, 'Manage subscription')
    if owner:
        expect(review).to_be_enabled()
        expect(manage).to_be_enabled()
        expect(page.get_by_text('Review the price', exact=False)).to_be_visible()
        expect(page.get_by_role('radio', name='Team')).to_be_checked()
        multi = page.get_by_role('radio', name='Multi-workspace')
        multi.check()
        # Observe the plan choice, then simulate failed Checkout without leaving SET.
        requests = []

        def fail_checkout(route):
            requests.append(route.request.post_data_json)
            route.fulfill(status=503, json={'error': 'Offline'})

        page.route(base + locked_api + 'subscription/checkout', fail_checkout, times=1)
        review.click()
        expect(page.get_by_role('alert')).to_be_visible()
        assert requests == [{'plan': 'multi'}]
        expect(multi).to_be_checked()
        expect(review).to_be_enabled()
    else:
        expect(review).to_have_count(0)
        expect(manage).to_have_count(0)
        expect(page.get_by_role('radio')).to_have_count(0)
        expect(page.get_by_text('Ask the workspace owner', exact=False)).to_be_visible()

    button(page, 'Refresh access').press('Enter')
    expect(page.get_by_text('Access is still paused.', exact=False)).to_be_visible()
    expect(gate).to_be_visible()
    assert not sockets, 'Protected socket opened before access was granted'
    assert not errors, errors
    capture(page, role + '-locked')
    switch = page.get_by_role('link', name=fixture['activeName'], exact=True)
    if owner:
        switch.press('Enter')
    else:
        switch.tap()
    expect_workspace_home(page, active)
    expect(page.get_by_role('link', name='Deep Research', exact=True)).to_have_count(0)
    if width < 600:
        sidebar = page.locator('#workspace-sidebar')
        button(page, 'Open navigation').tap()
        for mode in ('Simple', 'Studio'):
            button(sidebar, mode).tap()
            expect(button(sidebar, mode)).to_have_attribute('aria-pressed', 'true')
        capture(page, 'phone-navigation')
        sidebar.get_by_role('link', name='Notebooks', exact=True).tap()
        expect(heading(page, 'Notebooks')).to_be_visible()
        for surface, title in [('Notes', 'My notes'), ('Work', 'All issues'), ('SET', 'Notebooks')]:
            button(page, 'Open navigation').tap()
            sidebar.get_by_role('link', name=surface, exact=True).tap()
            expect(heading(page, title)).to_be_visible()
            capture(page, 'phone-' + surface.lower())
    billing = active + '/settings?tab=billing'
    page.goto(billing, wait_until='domcontentloaded')
    subscription = heading(page, 'SET Cloud subscription')
    expect(subscription).to_be_visible()
    # The active workspace has no credit history and the gateway is disabled.
    expect(heading(page, 'Prepaid AI credit')).to_have_count(0)
    expect(review).to_have_count(0)
    expect(button(page, 'Grant')).to_have_count(0)
    workspaces = heading(page, 'Workspaces on this plan')
    if owner:
        expect(manage).to_be_enabled()
        expect(workspaces).to_be_visible()
        expect(page.get_by_text('1 of 2 workspaces')).to_be_visible()
        primary = page.get_by_role('listitem').filter(has_text='Primary workspace')
        expect(primary).to_contain_text(fixture['activeName'])
        expect(primary.get_by_role('button')).to_have_count(0)
        select = page.get_by_role('combobox', name='Workspace to add')
        expect(select.locator('option')).to_have_count(2)  # Placeholder and the one eligible workspace.
        expect(button(page, 'Add workspace')).to_be_disabled()
        select.select_option(value=target_id)
        expect(button(page, 'Add workspace')).to_be_enabled()
        button(page, 'Add workspace').click()
        expect(page.get_by_text('2 of 2 workspaces')).to_be_visible()
        expect(select).to_have_count(0)
        capture(page, 'owner-full-plan')
        button(page, 'Remove ' + fixture['targetName']).click()
        button(page.get_by_role('dialog'), 'Remove workspace').click()
        expect(page.get_by_text('1 of 2 workspaces')).to_be_visible()
        expect(select).to_be_enabled()
    else:
        expect(workspaces).to_have_count(0)
        expect(manage).to_have_count(0)
        expect(page.get_by_text('The workspace owner manages billing.', exact=False)).to_be_visible()
        expect(page.locator('button').filter(has_text='Buy $')).to_have_count(0)
    capture(page, role + '-billing')
    if width < 600:
        button(page, 'Billing').tap()
    expect(button(page, 'Members')).to_be_visible()
    expect(button(page, 'Channels')).to_have_count(0)
    expect(button(page, 'Deep Research')).to_have_count(0)

    if owner:
        # Simulate expiry during a read followed by a temporary outage. A manual
        # refresh must recheck the real server before reopening the original page.
        scope = base + '/api/spaces/' + active_id
        page.route(scope + '/pages', lambda route: route.fulfill(status=402, json={'error': 'Paused'}), times=1)
        page.route(scope + '/subscription', lambda route: route.fulfill(status=503, json={'error': 'Offline'}), times=1)
        page.reload(wait_until='domcontentloaded')
        expect(gate).to_be_visible()
        expect(subscription).to_have_count(0)
        expect(page.get_by_role('alert')).to_be_visible()
        button(page, 'Refresh access').click()
        expect(subscription).to_be_visible()
        expect(gate).to_have_count(0)
        page.goto(active + '/research', wait_until='domcontentloaded')
        expect(page).to_have_url(active + '/notebooks')
        expect(heading(page, 'Notebooks')).to_be_visible()
        page.goto(pending, wait_until='domcontentloaded')
        expect(page.get_by_text('Team checkout', exact=True)).to_be_visible()
        expect(page.get_by_role('radio')).to_have_count(0)
        button(page, 'Change plan').click()
        expect(page.get_by_role('radio', name='Multi-workspace')).to_be_enabled()
        page.goto(target, wait_until='domcontentloaded')
        expect(gate).to_be_visible()
        button(page, 'Use plan from ' + fixture['activeName']).click()
        expect_workspace_home(page, target)

    # The invited viewer can read the covered workspace without any billing controls.
    page.goto(target + '/settings?tab=billing', wait_until='domcontentloaded')
    expect(subscription).to_be_visible()
    expect(page.get_by_text('Covered by a Multi-workspace plan.', exact=False)).to_be_visible()
    expect(review).to_have_count(0)
    expect(manage).to_have_count(0)
    payer = page.get_by_role('link', name='Manage plan in ' + fixture['activeName'])
    if owner:
        expect(payer).to_be_visible()
    else:
        expect(payer).to_have_count(0)
    capture(page, role + '-covered')

    page.goto(locked, wait_until='domcontentloaded')
    expect(gate).to_be_visible()
    button(page, 'Sign out').click()
    expect(page).to_have_url(base + '/login')
    assert page.evaluate("localStorage.getItem('set_token')") is None
    if meta['registrationOpen'] and not meta.get('privatePreview'):
        page.goto(base + '/', wait_until='domcontentloaded')
        for plan in ('Team', 'Multi-workspace'):
            expect(heading(page, plan)).to_be_visible()
        for line in ('USD 9.99 per month', 'USD 24.99 per month', 'Up to 2 workspaces'):
            expect(page.get_by_text(line, exact=True)).to_be_visible()
        expect(page.get_by_role('link', name='Self-host SET Community for free')).to_be_visible()
        capture(page, role + '-home')
    if owner and not meta.get('privatePreview'):
        if meta['registrationOpen']:
            page.get_by_role('link', name='Create account').click()
            expect(page.locator('#email')).to_be_visible()
            expect(page.locator('#password')).to_have_count(0)
            email = 'cloud-form@example.test'
            page.locator('#email').fill(email)
            page.locator('button[type="submit"]').click()
            expect(heading(page, 'Check your email')).to_be_visible()
            assert registrations == [{'email': email}]
            assert page.evaluate("localStorage.getItem('set_token')") is None
        else:
            expect(button(page, 'Create account')).to_have_count(0)
            expect(page.get_by_text('Registration is closed.', exact=False)).to_be_visible()
    assert not errors, errors
    context.close()
    print('PASS', role, width, 'locked return, refresh, workspace switch, plan coverage, billing controls and sign out')


def exercise_company(browser):
    # Route both test addresses to the same disposable HTTPS listener. Do not
    # inject a Host header or stub the API. Nginx must preserve the address.
    company = 'https://north.set.localhost:' + port
    unknown = 'https://unclaimed.set.localhost:' + port
    workspace = company + '/app/space/' + str(UUID(fixture['companyId']))
    context = browser.new_context(ignore_https_errors=True, service_workers='block',
                                  viewport={'width': 375, 'height': 800}, reduced_motion='reduce')
    context.route('**/*', lambda route: route.continue_() if route.request.url.startswith(
        (company + '/', unknown + '/')) else route.abort())
    # Keep sockets local to Playwright. Closing inside this synchronous
    # callback can block the browser while it reads the workspace response.
    socket_hosts = []
    context.route_web_socket('**/*', lambda socket: socket_hosts.append(urlparse(socket.url).netloc))
    try:
        page = context.new_page()
        assert page.goto(unknown + '/api/meta').status == 404
        meta = page.goto(company + '/api/meta')
        assert 'no-store' in meta.headers['cache-control']
        assert meta.json()['companyAddress'] and not meta.json()['registrationOpen']
        page.goto(company + '/login', wait_until='domcontentloaded')
        page.locator('#email').fill(fixture['owner']['email'])
        page.locator('#password').fill(fixture['owner']['password'])
        with page.expect_response(company + '/api/spaces') as response:
            button(page, 'Sign in').click()
        spaces = response.value.json()['spaces']
        assert [space['id'] for space in spaces] == [fixture['companyId']]
        cloud = spaces[0]['cloud']
        assert cloud['active'] and cloud['plan'] == 'enterprise' and not cloud['checkoutEnabled']
        expect_workspace_home(page, workspace)
        page.goto(workspace + '/settings?tab=billing', wait_until='domcontentloaded')
        expect(heading(page, 'Enterprise')).to_be_visible()
        expect(page.get_by_role('link', name='north.set.localhost')).to_have_attribute('href', 'https://north.set.localhost')
        expect(button(page, 'Manage subscription')).to_have_count(0)
        assert set(socket_hosts) <= {urlparse(company).netloc}, 'Socket left the company host'
        capture(page, 'company-billing')
        print('PASS HTTPS company address, unknown host rejection, scoped sign-in and enterprise billing')
    finally:
        context.close()


if __name__ == '__main__':
    with sync_playwright() as playwright:
        client = playwright.request.new_context(ignore_https_errors=True)
        assert client.get(base + '/api/ready', max_redirects=0).json()['ok']
        deployment = client.get(base + '/api/meta', max_redirects=0).json()
        assert deployment['deployment']['edition'] == 'cloud'
        client.dispose()
        chromium = playwright.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'),
                                               args=['--host-resolver-rules=MAP *.set.localhost 127.0.0.1', '--no-proxy-server'])
        try:
            exercise(chromium, 'owner', 1440, deployment)
            exercise(chromium, 'member', 320, deployment)
            exercise_company(chromium)
        finally:
            chromium.close()

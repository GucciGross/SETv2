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
locked_id, active_id = (str(UUID(fixture[key])) for key in ('lockedId', 'activeId'))
assert locked_id != active_id
locked = base + '/app/space/' + locked_id
active = base + '/app/space/' + active_id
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
    else:
        expect(review).to_have_count(0)
        expect(manage).to_have_count(0)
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
    expect(page).to_have_url(active)
    expect(heading(page, 'Recent pages')).to_be_visible()
    expect(gate).to_have_count(0)
    expect(page.get_by_role('link', name='Deep Research', exact=True)).to_have_count(0)
    billing = active + '/settings?tab=billing'
    page.goto(billing, wait_until='domcontentloaded')
    subscription = heading(page, 'SET Cloud subscription')
    expect(subscription).to_be_visible()
    # The active workspace has no credit history and the gateway is disabled.
    expect(heading(page, 'Prepaid AI credit')).to_have_count(0)
    expect(review).to_have_count(0)
    expect(button(page, 'Grant')).to_have_count(0)
    if owner:
        expect(manage).to_be_enabled()
    else:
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

    page.goto(locked, wait_until='domcontentloaded')
    expect(gate).to_be_visible()
    button(page, 'Sign out').click()
    expect(page).to_have_url(base + '/login')
    assert page.evaluate("localStorage.getItem('set_token')") is None
    if meta['registrationOpen'] and not meta.get('privatePreview'):
        page.goto(base + '/', wait_until='domcontentloaded')
        expect(heading(page, 'USD 9.99 per workspace per month')).to_be_visible()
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
    print('PASS', role, width, 'locked return, refresh, workspace switch, billing controls and sign out')


if __name__ == '__main__':
    with sync_playwright() as playwright:
        client = playwright.request.new_context(ignore_https_errors=True)
        assert client.get(base + '/api/ready', max_redirects=0).json()['ok']
        deployment = client.get(base + '/api/meta', max_redirects=0).json()
        assert deployment['deployment']['edition'] == 'cloud'
        client.dispose()
        chromium = playwright.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
        try:
            exercise(chromium, 'owner', 1440, deployment)
            exercise(chromium, 'member', 320, deployment)
        finally:
            chromium.close()

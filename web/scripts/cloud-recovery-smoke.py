"""Exercise the real access screen with synthetic API replies on loopback Vite."""
import os
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a disposable loopback Vite server')


def exercise(browser, role, width):
    owner = role == 'owner'
    page = browser.new_page(viewport={'width': width, 'height': 820}, service_workers='block',
                            reduced_motion='reduce', color_scheme='light' if owner else 'dark')
    page.add_init_script("localStorage.setItem('set_token', 'synthetic-session')")
    errors = []
    page.on('pageerror', lambda exc: errors.append(exc.name))
    page.route_web_socket('**/*', lambda socket: errors.append('protected socket')
                          if urlparse(socket.url).path == '/ws' else None)
    # Even an older server advertising an open checkout cannot offer a purchase.
    cloud = dict(active=False, status='pending', canManage=owner, hasCustomer=True,
                 checkoutEnabled=True, checkoutPlan='team', canLink=False, covered=False,
                 plan=None, paidThrough=None, cancelAtPeriodEnd=False, workspaceLimit=1, used=1)
    workspace = dict(id='library', name='Library operations', kind='team', role=role, cloud=cloud)
    status = '/api/spaces/library/subscription'
    replies = {
        '/api/meta': {'deployment': {'edition': 'cloud'}, 'registrationOpen': False},
        '/api/auth/me': {'user': {'id': role, 'name': 'Avery', 'email': 'avery@example.test'}},
        '/api/auth/identities': {'linked': [], 'providers': []},
        '/api/relay': {'available': True, 'links': []},
        '/api/spaces': {'spaces': [workspace]},
        status: {'cloud': cloud},
    }
    offline = True

    def intercept(route):
        url = urlparse(route.request.url)
        if url.netloc != urlparse(base).netloc:
            errors.append('external request')
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.continue_()
        if route.request.method == 'GET' and url.path in replies:
            if url.path == status and offline:
                return route.fulfill(status=503, json={'error': 'Offline'})
            return route.fulfill(json=replies[url.path])
        errors.append(url.path)
        return route.abort()

    page.route('**/*', intercept)
    page.goto(base + '/app/space/library?subscription=success')
    gate = page.get_by_role('heading', name='Workspace access', exact=True)
    expect(gate).to_be_visible()
    refresh = page.get_by_role('button', name='Refresh access')
    if not owner:
        refresh.press('Enter')  # Only the owner automatically checks a portal return.
    expect(page.get_by_role('alert')).to_contain_text('Couldn’t check access')
    offline = False
    refresh.press('Enter')
    expect(page.get_by_text('Access is still paused.', exact=False)).to_be_visible()
    expect(gate).to_be_visible()
    expect(page.get_by_role('button', name='Open billing portal')).to_have_count(int(owner))
    expect(page.get_by_role('radio')).to_have_count(0)
    expect(page.get_by_text('Payment received', exact=False)).to_have_count(0)
    expect(page.get_by_text('checkout', exact=False)).to_have_count(0)
    expect(page.get_by_role('button', name='Review subscription on Stripe')).to_have_count(0)
    expect(page.get_by_role('button', name='Change plan')).to_have_count(0)
    page.locator('summary', has_text='Account security').press('Enter')
    expect(page.get_by_label('Account action')).to_be_visible()
    page.locator('summary', has_text='Account security').press('Enter')
    page.locator('summary', has_text='SET Cloud Relay').press('Enter')
    expect(page.get_by_role('button', name='Create pairing code')).to_be_enabled()
    page.locator('summary', has_text='What does Relay store?').press('Enter')
    expect(page.get_by_text('no offline copy', exact=False)).to_be_visible()
    expect(page.get_by_text('terminates TLS', exact=False)).to_contain_text('end to end')
    expect(page.get_by_role('button', name='Sign out', exact=True)).to_be_visible()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    if folder := os.environ.get('SET_DESIGN_SCREENSHOTS'):
        Path(folder).mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(Path(folder) / f'recovery-{role}.png'), full_page=True, animations='disabled')
    if owner:
        # A stale checkout link cannot substitute for the existing customer's portal.
        page.route(base + status + '/portal', lambda route: route.fulfill(
            json={'url': 'https://checkout.stripe.com/invalid-fixture'}), times=1)
        page.get_by_role('button', name='Open billing portal').press('Enter')
        expect(page.get_by_role('alert')).to_contain_text('Couldn’t open Stripe')
        expect(gate).to_be_visible()
        cloud.update(status='unsubscribed', hasCustomer=False, canLink=True, checkoutPlan=None)
        page.goto(base + '/app/space/library?subscription=cancel')
        expect(page.get_by_text('New hosted subscriptions are closed.')).to_be_visible()
        expect(page.get_by_role('link', name='Self-host SET')).to_have_attribute('href', '/self-host')
        expect(page.get_by_role('button', name='Open billing portal')).to_have_count(0)
        expect(page.get_by_role('button', name='Manage subscription')).to_have_count(0)
        expect(page.get_by_text('checkout', exact=False)).to_have_count(0)
        expect(page.get_by_role('radio')).to_have_count(0)
    assert not errors, errors
    page.close()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    try:
        for role, width in [('owner', 1280), ('viewer', 320)]:
            exercise(browser, role, width)
            print('PASS', role, width, 'stale return, retry, portal visibility, account and Relay access')
    finally:
        browser.close()

"""Test the public site and local registration with synthetic API replies on loopback."""
import os
from pathlib import Path
import re
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a disposable loopback Vite server')


def exercise(browser, cloud):
    page = browser.new_page(viewport={'width': 375, 'height': 820}, service_workers='block',
                            color_scheme='dark', reduced_motion='reduce')
    page.route_web_socket('**/*', lambda socket: None)
    errors, requests, resets = [], [], []
    meta = {'registrationOpen': True, 'privatePreview': False,
            'deployment': {'edition': 'cloud' if cloud else 'self-hosted'}}

    def capture(state):
        page.evaluate('document.fonts.ready')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        if folder := os.environ.get('SET_DESIGN_SCREENSHOTS'):
            Path(folder).mkdir(exist_ok=True, parents=True)
            name = browser.browser_type.name + '-' + state + '.png'
            page.screenshot(path=str(Path(folder) / name), animations='disabled')

    def intercept(route):
        url = urlparse(route.request.url)
        if url.netloc != urlparse(base).netloc:
            errors.append('external request')
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.continue_()
        if url.path == '/api/meta':
            return route.fulfill(json=meta) if meta else route.abort()
        if not cloud and url.path == '/api/auth/register':
            requests.append(route.request.post_data_json)
            if len(requests) == 1:
                return route.fulfill(status=400, json={'field': 'email', 'error': 'Enter your full email address.'})
            return route.abort()
        if url.path == '/api/auth/forgot':
            resets.append(route.request.post_data_json)
            if len(resets) == 1:
                return route.abort()
            return route.fulfill(json={'ok': True})
        errors.append(url.path)
        return route.abort()

    page.on('pageerror', lambda exc: errors.append(exc.name))
    page.route('**/*', intercept)
    email, password = page.locator('#email'), page.locator('#password')
    submit = page.locator('button[type=submit]')
    create = page.get_by_role('link', name='Create account', exact=True)
    sign_in = page.get_by_role('link', name='Sign in', exact=True)
    entry = page.locator('a[href^="/login"], a[href^="/private/login"], a[href="/app"]')
    address = 'avery+crew@north.training-shop.example.test'
    if not cloud:
        page.set_viewport_size({'width': 320, 'height': 740})
        meta['privatePreview'] = True
        page.goto(base)
        expect(page.get_by_role('link', name='Self-host SET', exact=True).first).to_be_visible()
        expect(entry).to_have_count(0)
        meta['privatePreview'] = False
        meta['registrationOpen'] = False
        page.reload()
        expect(sign_in).to_be_visible()
        expect(create).to_have_count(0)
        sign_in.press('Enter')
        expect(password).to_have_attribute('autocomplete', 'current-password')
        expect(page.get_by_role('group', name='Account access')).to_have_count(0)
        page.evaluate("localStorage.setItem('set_token','test-session')")
        page.goto(base)
        expect(page.get_by_role('link', name='Open workspace')).to_have_attribute('href', '/app')
        expect(create).to_have_count(0)
        page.evaluate("localStorage.removeItem('set_token')")
        meta['registrationOpen'] = True
        saved = meta.copy()
        meta.clear()
        page.reload()
        expect(page.get_by_role('alert')).to_contain_text('Couldn’t load')
        expect(entry).to_have_count(0)
        meta.update(saved)
        page.get_by_role('button', name='Try again').press('Enter')
        expect(sign_in).to_be_visible()
        capture('community')
        create.press('Enter')
        expect(password).to_have_attribute('autocomplete', 'new-password')
        expect(password).to_have_attribute('minlength', '8')
        page.locator('#name').fill('Avery')
        password.fill('local-fixture')
        email.fill('learner@training-shop')
        submit.click()
        expect(page.get_by_role('alert')).to_contain_text('full domain')
        expect(email).to_be_focused()
        expect(email).to_have_attribute('aria-invalid', 'true')
        assert not requests
        email.fill('learner@shop.x')
        submit.click()
        expect(page.get_by_role('alert')).to_contain_text('full email address')
        expect(email).to_be_focused()
        email.fill(address)
        submit.press('Enter')
        expect(page.get_by_role('alert')).to_contain_text('Couldn’t confirm account creation')
        expect(email).to_have_value(address)
        expect(submit).to_be_enabled()
        assert requests[-1] == {'name': 'Avery', 'email': address, 'password': 'local-fixture'}
    else:
        # Check both the real closed setting and stale metadata from an older server.
        for stale, width in [(False, 1440), (True, 375)]:
            meta['registrationOpen'] = stale
            page.set_viewport_size({'width': width, 'height': 860})
            page.emulate_media(color_scheme='light' if width > 600 else 'dark')
            page.goto(base + '/?checkout=1&plan=team')
            expect(sign_in).to_have_attribute('href', '/login')
            expect(create).to_have_count(0)
            expect(page.get_by_role('heading', level=1)).to_contain_text('on your server')
            expect(page.get_by_role('link', name='Self-host SET', exact=True)).to_have_attribute('href', '/self-host')
            expect(page.locator('body')).not_to_contain_text(re.compile('checkout|per month|pricing|stripe|subscribe now', re.I))
            expect(page.locator('a[href*="signup"],a[href*="checkout"],a[href*="stripe"]')).to_have_count(0)
            capture('home-' + str(width))
            page.get_by_role('link', name='explore SET Cloud Relay').press('Enter')
            relay = page.get_by_role('region', name='SET Cloud Relay')
            relay.locator('summary').press('Enter')
            expect(relay.get_by_text('The operator terminates TLS', exact=False)).to_be_visible()
            expect(relay).to_contain_text('end to end')
            relay.evaluate('e => e.scrollIntoView()')
            capture('relay-' + str(width))
            page.goto(base + '/login?signup=1&plan=multi')
            expect(submit).to_have_text('Sign in')
            expect(page.locator('#name')).to_have_count(0)
            expect(page.get_by_role('group', name='Account access')).to_have_count(0)
            expect(password).to_have_attribute('autocomplete', 'current-password')
            expect(page.get_by_text('Registration is closed.', exact=False)).to_be_visible()
            capture('existing-login-' + str(width))
        page.get_by_role('link', name='Forgot password?').press('Enter')
        email.fill(address)
        submit.click()
        expect(page.get_by_role('alert')).to_contain_text('Check your inbox')
        expect(email).to_have_value(address)
        submit.click()
        expect(page.get_by_role('status')).to_contain_text('If that account exists')
        expect(page.get_by_role('status')).to_contain_text('one hour')
        assert resets == [{'email': address}] * 2
        email.fill('other@example.test')
        expect(page.get_by_role('status')).to_have_count(0)
        page.goto(base + '/self-host')
        expect(page.get_by_role('heading', name='Optional remote access')).to_be_visible()
        capture('self-host')
    assert not errors, errors
    page.close()


with sync_playwright() as p:
    for engine in (p.chromium, p.webkit):
        browser = engine.launch()
        for cloud in (True, False):
            exercise(browser, cloud)
        browser.close()
        print('PASS', engine.name, 'local signup, preview, retries, closed hosted entry, Relay and recovery')

"""Verify signup validation on a local Vite build, without creating accounts or sending email."""
import os
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a disposable loopback Vite server')


def exercise(browser, cloud):
    page = browser.new_page(viewport={'width': 375, 'height': 820}, service_workers='block',
                            color_scheme='dark', reduced_motion='reduce')
    page.route_web_socket('**/*', lambda socket: None)
    requests, errors, held, resets = [], [], [], []

    def capture(state):
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        if folder := os.environ.get('SET_DESIGN_SCREENSHOTS'):
            Path(folder).mkdir(exist_ok=True, parents=True)
            page.screenshot(path=str(Path(folder) / ('account-' + state + '.png')), animations='disabled')
    page.on('pageerror', lambda exc: errors.append(exc.name))

    def intercept(route):
        url = urlparse(route.request.url)
        if url.netloc != urlparse(base).netloc:
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.continue_()
        if url.path == '/api/meta':
            return route.fulfill(json={'registrationOpen': True, 'privatePreview': False,
                                       'deployment': {'edition': 'cloud' if cloud else 'selfhost'}})
        if url.path == '/api/auth/register':
            body = route.request.post_data_json
            requests.append(body)
            if body['email'] == 'learner@shop.x':
                return route.fulfill(status=400, json={'field': 'email', 'error': 'Enter your full email address.'})
            if len(requests) == 2:
                held.append(route)
                return
            return route.fulfill(json={'checkEmail': True})
        if url.path == '/api/auth/forgot':
            resets.append(route.request.post_data_json)
            if len(resets) == 1:
                return route.abort()
            return route.fulfill(json={'ok': True})
        return route.fulfill(json={})

    page.route('**/*', intercept)
    page.goto(base + '/login?signup=1', wait_until='domcontentloaded')
    email, password = page.locator('#email'), page.locator('#password')
    submit = page.locator('button[type=submit]')
    if not cloud:
        page.get_by_role('group', name='Account access').get_by_text('Create account', exact=True).first.click()
        expect(password).to_be_visible()
        expect(password).to_have_attribute('autocomplete', 'new-password')
        expect(password).to_have_attribute('minlength', '8')
        page.close()
        return

    expect(submit).to_have_text('Email me a setup link')
    expect(password).to_have_count(0)
    page.locator('#name').fill('Avery')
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
    address = 'avery+crew@north.training-shop.technology'
    email.fill(address)
    expect(page.get_by_role('alert')).to_have_count(0)
    submit.click()
    expect(submit).to_be_disabled()
    expect(submit).to_have_text('Sending setup link…')
    capture('sending')
    assert len(held) == 1
    held.pop().abort()
    expect(page.get_by_role('alert')).to_contain_text('Check your inbox')
    expect(email).to_have_value(address)
    expect(page.locator('#name')).to_have_value('Avery')
    expect(submit).to_be_enabled()
    capture('interrupted')
    submit.click()
    expect(page.get_by_role('heading', name='Check your email')).to_be_visible()
    capture('check-email')
    expect(page.locator('strong')).to_have_text(address)
    assert len(requests) == 3 and requests[-2] == requests[-1] == {'name': 'Avery', 'email': address}
    assert not page.evaluate("localStorage.getItem('set_token')")
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.get_by_role('button', name='Back to sign in').click()
    expect(password).to_be_visible()
    expect(email).to_have_value(address)
    page.get_by_role('link', name='Forgot password?').click()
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
    assert not errors
    page.close()


with sync_playwright() as p:
    for engine in (p.chromium, p.webkit):
        browser = engine.launch()
        for cloud in (True, False):
            exercise(browser, cloud)
        browser.close()
        print('PASS', engine.name, 'Cloud signup feedback, custom domain, email setup and Community password')

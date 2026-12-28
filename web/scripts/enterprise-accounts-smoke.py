"""Exercise operator navigation and uncertain delivery with isolated API responses."""
from datetime import datetime, timezone
import os
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173')
assert urlparse(base).hostname in {'localhost', '127.0.0.1'}
now = datetime.now(timezone.utc).isoformat()
account = dict(id='studio', name='North Studio', ownerEmail='owner@example.invalid', slug='north-studio',
               url='https://north-studio.example.test', invoiceRef='office', workspaces=1, createdAt=now)
report = dict(account={**account, 'generatedAt': now}, month=now[:7], activity=[], models=[], resources=[],
              spaces=[dict(id='one', name='Training')])
with sync_playwright() as p:
    for engine, width in [(p.chromium, 1280), (p.webkit, 320)]:
        browser = engine.launch()
        page = browser.new_page(viewport={'width': width, 'height': 715}, reduced_motion='reduce')
        page.add_init_script("localStorage.setItem('set_token','local-fixture')")
        attempts, emails, viewed = [], [], []
        companies = []
        operator = True

        def reply(route):
            req = route.request
            path = urlparse(req.url).path.removeprefix('/api')
            if path == '/auth/me':
                return route.fulfill(json={'user': {'id': 'owner', 'enterpriseOperator': operator}})
            if path == '/spaces':
                return route.fulfill(json={'spaces': [], 'permissionCatalog': []})
            if path.startswith('/enterprise/'):
                viewed.append(path)
            if path == '/enterprise/accounts' and req.method == 'GET':
                return route.fulfill(json={'accounts': companies, 'domain': 'example.test', 'mail': True})
            if path == '/enterprise/accounts':
                if req.post_data_json['slug'] == 'admin':
                    return route.fulfill(status=400, json={'field': 'slug', 'error': 'Choose another address.'})
                attempts.append(req.post_data_json)
                if len(attempts) == 1:
                    return route.abort()
                return route.fulfill(json={'account': account, 'replayed': True})
            if path.startswith('/enterprise/accounts/') and path.endswith('/usage'):
                return route.fulfill(json=report)
            if path == '/enterprise/accounts/studio/setup':
                emails.append(path)
                return route.fulfill(json={'sent': True})
            return route.fulfill(json={})

        page.route('**/api/**', reply)
        page.goto(base + '/app', wait_until='domcontentloaded')
        expect(page.get_by_role('heading', name='Enterprise accounts')).to_be_visible(timeout=60000)
        page.get_by_label('Company name').fill(account['name'])
        expect(page.locator('input[name=slug]')).to_have_value('north-studio')
        page.get_by_label('Primary owner’s email').fill(account['ownerEmail'])
        page.get_by_label('Invoice reference').fill('office')
        page.locator('input[name=slug]').fill('admin')
        page.get_by_role('button', name='Create account').click()
        expect(page.locator('input[name=slug]')).to_be_focused()
        page.locator('input[name=slug]').fill('north-studio')
        page.get_by_role('button', name='Create account').click()
        expect(page.get_by_role('alert')).to_contain_text('Try again')
        page.get_by_role('button', name='Create account').click()
        expect(page.get_by_text('Account already created.')).to_be_visible()
        assert attempts[0] == attempts[1] and attempts[0]['requestId'] and not emails
        page.get_by_role('button', name='Send setup email').click()
        expect(page.get_by_text('Setup email sent.', exact=False)).to_be_visible()
        expect(page.get_by_text('Account already created.')).to_have_count(0)
        assert len(emails) == 1
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        companies.extend([{**account, 'id': str(i), 'name': 'Other ' + str(i), 'invoiceRef': 'other-' + str(i)}
                          for i in range(5)] + [account])
        page.reload(wait_until='domcontentloaded')
        search = page.get_by_label('Find a company')
        search.fill('office')
        expect(page.get_by_role('button', name='Send setup email')).to_have_count(0)
        search.press('Enter')
        expect(page.get_by_role('heading', name=account['name'])).to_be_attached()
        expect(page.get_by_role('button', name='Export all workspaces (CSV)')).to_be_visible()
        search.fill('no such company')
        expect(page.get_by_role('button', name='Export all workspaces (CSV)')).to_have_count(0)
        expect(page.get_by_role('button', name='Send setup email')).to_have_count(0)
        operator = False
        previous = list(viewed)
        page.reload(wait_until='domcontentloaded')
        expect(page).to_have_url(base + '/app')
        assert viewed == previous
        browser.close()
        print('PASS', engine.name, 'operator access, stable retry and explicit email')

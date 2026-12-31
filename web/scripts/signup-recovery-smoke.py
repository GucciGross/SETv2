"""Two runs, one per fresh loopback project with server/test/signup-compose.yml."""
import os
import re
import subprocess
from urllib.parse import urlparse
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

project = os.getenv('SET_TEST_PROJECT', '')
port = os.getenv('SET_TEST_PORT', '')
if (not __debug__ or os.getenv('SET_DISPOSABLE_TEST') != '1' or not re.fullmatch(r'set-training-test-[a-z0-9-]+', project)
        or not port.isdigit() or not 1 <= int(port) <= 65535):
    raise RuntimeError('Requires an isolated signup test project and its loopback TLS port')
origin = 'https://127.0.0.1:' + port
server = project + '-server-1'
domain = '@north.training.example.invalid'


def docker(*args, data=None, required=True):
    result = subprocess.run(['docker', *args], input=data, text=True, capture_output=True, check=False)
    if required and result.returncode:
        raise RuntimeError('Check the isolated test stack and signup fixture')
    return result.stdout.strip()


assert docker('port', project + '-web-1', '443/tcp') == '127.0.0.1:' + port
docker('exec', server, 'node', '-e',
       'if (process.env.SET_DISPOSABLE_TEST!=="1" || process.env.APP_URL!==process.argv[1] || '
       '!require("fs").existsSync("/app/signup-mail.mjs")) process.exit(1)', origin)


def delivered(address, expected=True):
    value = docker('exec', server, 'cat', '/tmp/' + address, required=expected)
    assert bool(re.fullmatch('[0-9a-f]{64}', value)) == expected
    return value


def expire(address):
    # Only affect this test's randomly generated address, never the system clock.
    assert re.fullmatch(r'[a-f0-9-]+@north\.training\.example\.invalid', address)
    result = docker('exec', '-i', project + '-db-1', 'psql', '-U', 'set', '-d', 'set', '-v', 'ON_ERROR_STOP=1',
                    '-v', 'recipient=' + address, data="""UPDATE password_resets SET expires_at=now() - interval '1 second'
                    WHERE NOT used AND user_id=(SELECT id FROM users WHERE email=:'recipient');""")
    assert result == 'UPDATE 1'


def existing_account(address, password):
    # An existing user can still recover access. Never open public signup to seed a test.
    assert re.fullmatch(r'(retry-)?[a-f0-9-]+@north\.training\.example\.invalid', address)
    docker('exec', '-i', server, 'node', '--input-type=module', '-e', """
        import { readFileSync } from 'node:fs';
        import bcrypt from 'bcryptjs';
        import { pool } from './dist/db.js';
        if (process.env.SET_DISPOSABLE_TEST !== '1' || process.env.SET_DEPLOYMENT_MODE !== 'cloud'
            || new URL(process.env.DATABASE_URL).hostname !== 'db') process.exit(1);
        const [email, password] = readFileSync(0, 'utf8').trim().split(' ');
        await pool.query("INSERT INTO users(email,name,password_hash) VALUES ($1,'Reader',$2)",
                         [email, await bcrypt.hash(password, 10)]);
        await pool.end();
    """, data=address + ' ' + password)


with sync_playwright() as p:
    browser = p.chromium.launch()
    context = browser.new_context(ignore_https_errors=True, service_workers='block')
    context.route('**/*', lambda r: r.continue_() if urlparse(r.request.url).netloc == urlparse(origin).netloc else r.abort())
    tab = context.new_page()
    tab.set_default_timeout(10000)

    def request(path, data=None, expected=200):
        res = context.request.fetch(origin + '/api/' + path, method='POST' if data else 'GET',
                                    data=data, max_redirects=0)
        assert res.status == expected, (path, res.status)
        return res.json()

    def reset(token, password):
        # Keep links out of assertion messages and browser logs.
        try:
            tab.goto(origin + '/reset?token=' + token)
            tab.locator('#password').fill(password)
            tab.get_by_label('Confirm new password').fill(password)
            assert tab.url == origin + '/reset'
            tab.get_by_role('button', name='Set password').click()
            tab.wait_for_url(origin + '/login?changed=1')
        except Exception:
            raise RuntimeError('Local password form failed') from None

    def login(address, password):
        tab.goto(origin + '/login')
        tab.locator('#email').fill(address)
        tab.locator('#password').fill(password)
        with tab.expect_response('**/api/auth/login') as response:
            tab.locator('button[type=submit]').click()
        assert response.value.status == 200
        tab.wait_for_function('!!localStorage.getItem("set_token")')
        tab.evaluate('localStorage.clear()')

    assert request('ready')['ok']
    cloud = request('meta')['deployment']['edition'] == 'cloud'
    first = str(uuid4()) + domain
    password = str(uuid4())
    tab.goto(origin + '/login?signup=1')
    submit = tab.locator('button[type=submit]')
    if cloud:
        assert request('meta')['registrationOpen'] is False
        expect(submit).to_have_text('Sign in')
        expect(tab.locator('#password')).to_have_attribute('autocomplete', 'current-password')
        expect(tab.get_by_role('group', name='Account access')).to_have_count(0)
        request('auth/register', {'email': first, 'password': password}, 403)
        delivered(first, False)
        existing_account(first, password)
    else:
        tab.get_by_role('group', name='Account access').get_by_text('Create account', exact=True).first.click()
        tab.locator('#password').fill('short')
        tab.locator('#email').fill(first)
        submit.click()
        assert not tab.locator('#password').evaluate('el => el.validity.valid')
        assert request('auth/register', {'email': first, 'password': 'short'}, 400)['field'] == 'password'
        tab.locator('#password').fill(password)
        tab.locator('#email').fill('reader@north')
        submit.click()
        expect(tab.get_by_role('alert')).to_contain_text('full domain')
        expect(tab.locator('#email')).to_be_focused()
        tab.locator('#email').fill(first)
        with tab.expect_response('**/api/auth/register') as registered:
            submit.click()
        assert registered.value.status == 200
        tab.wait_for_function('!!localStorage.getItem("set_token")')
        tab.evaluate('localStorage.clear()')
        delivered(first, False)
    login(first, password)
    unknown = request('auth/forgot', {'email': str(uuid4()) + domain})
    assert request('auth/forgot', {'email': first}) == unknown == {'ok': True}
    old = delivered(first)
    expire(first)
    request('auth/reset', {'token': old, 'password': password}, 400)
    request('auth/forgot', {'email': first})
    link = delivered(first)
    assert link != old
    replacement = str(uuid4())
    reset(link, replacement)
    request('auth/reset', {'token': link, 'password': password}, 400)
    request('auth/login', {'email': first, 'password': password}, 401)
    login(first, replacement)
    retry = 'retry-' + str(uuid4()) + domain
    if cloud:
        existing_account(retry, password)
    else:
        request('auth/register', {'email': retry, 'password': password})
    assert request('auth/forgot', {'email': retry}) == unknown
    delivered(retry, False)
    tab.goto(origin + '/reset')
    tab.locator('#email').fill(retry)
    tab.get_by_role('button', name='Send reset link').click()
    expect(tab.get_by_role('status')).to_contain_text('If that account exists')
    token = delivered(retry)
    reset(token, replacement)
    login(retry, replacement)
    for service in [server, project + '-web-1']:
        log = subprocess.run(['docker', 'logs', service], capture_output=True, text=True, check=True)
        assert not re.search(r'/reset\?token=[a-f0-9]{64}', log.stdout + log.stderr)
    browser.close()
    print('PASS', 'Cloud' if cloud else 'Community', 'custom domain, form, sign-in, expiry, one-time links, outage and safe retry')

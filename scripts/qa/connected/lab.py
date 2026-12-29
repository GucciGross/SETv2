"""Synthetic integration fixtures for an isolated, locally registered test installation."""
from __future__ import annotations

import json
import os
import time
import uuid
from urllib.error import HTTPError
from urllib.request import Request, build_opener, ProxyHandler, HTTPRedirectHandler

if not __debug__ or os.environ.get('SET_DISPOSABLE_TEST') != '1' or not os.environ.get('SET_TEST_PORT', '').isdigit():
    raise SystemExit('Use a disposable instance. Set SET_DISPOSABLE_TEST=1 and SET_TEST_PORT to its loopback port.')
port = int(os.environ['SET_TEST_PORT'])
if not 0 < port < 65536:
    raise SystemExit('Invalid port')
origin = f'http://127.0.0.1:{port}'


class LocalOnly(HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise AssertionError('Unexpected redirect')


http = build_opener(ProxyHandler({}), LocalOnly())


def uid():
    return str(uuid.uuid4())


class Client:
    def __init__(self, token='', user=None, installation=None):
        self.token = token
        self.user = user
        self.installation = installation

    def request(self, path, method='GET', body=None, status=200, raw=False, *, wait_for_registration=False):
        assert path.startswith('/') and not path.startswith('//')
        headers = {'Content-Type': 'application/json'}
        if self.token:
            headers['Authorization'] = 'Bearer ' + self.token
        req = Request(origin + '/api' + path, method=method, headers=headers,
                      data=json.dumps(body).encode() if body is not None else None)
        try:
            response = http.open(req, timeout=30)
        except HTTPError as e:
            response = e
        # The full suite creates more than ten independent actors. Respect
        # the normal registration window. Never replay ambiguous writes.
        if wait_for_registration and path == '/auth/register' and response.status == 429:
            response.close()
            print('Registration window full. Waiting one minute before retrying once.', flush=True)
            time.sleep(61)
            return self.request(path, method, body, status, raw)
        with response:
            data = response.read()
            assert response.status == status, (method, path.split('?')[0], response.status, status)
            if raw:
                return data
            return json.loads(data) if data else {}

    def post(self, path, body, status=200):
        return self.request(path, 'POST', body, status)

    def patch(self, path, body, status=200):
        return self.request(path, 'PATCH', body, status)

    def put(self, path, body, status=200):
        return self.request(path, 'PUT', body, status)

    def tool(self, space, name, args=None, status=200):
        response = self.post('/v1/spaces/' + space + '/tools/' + name, {'arguments': args or {}}, status)
        return response['result'] if status == 200 else response

    def grant(self, space, names, rotate=None):
        body = {'scopes': ['tools:call'], 'toolNames': names}
        if rotate:
            body['installationId'] = rotate.installation
        result = self.post('/v1/spaces/' + space + '/grants', body)
        return Client(result['token'], self.user, result['installationId'])

    def invite(self, space, member, role):
        self.post('/spaces/' + space + '/invite', {'email': member.user['email'], 'role': role})

    def workspace(self):
        return self.request('/spaces')['spaces'][0]['id']


def register(name):
    assert Client().request('/ready')['ok']
    account = Client().request('/auth/register', 'POST', {
        'name': name, 'email': uid() + '@example.test', 'password': uid(),
    }, wait_for_registration=True)
    return Client(account['token'], account['user'])


def browser_user(browser, actor, width=1366, height=880):
    context = browser.new_context(viewport={'width': width, 'height': height}, service_workers='block')
    page = context.new_page()
    page.set_default_timeout(12000)
    page.goto(origin + '/login')
    page.evaluate("x => localStorage.setItem('set_token', x)", actor.token)
    page.goto(origin + '/app')
    page.wait_for_selector('main')
    return page


def skip_guide(page):
    # The preference must finish saving before a full navigation can cancel the PUT.
    page.get_by_role('button', name='Skip for now', exact=True).click()
    page.locator('#welcome-heading').wait_for(state='detached')


def assert_width(page):
    assert page.evaluate("""() => ['html','main','[data-scroll-root]'].every(sel=>{
      const e = document.querySelector(sel);
      return e && e.scrollWidth <= e.clientWidth + 2;
    })"""), 'Horizontal overflow'

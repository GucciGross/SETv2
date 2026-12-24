"""Workspace inbox with synthetic accounts, a lost write response and unavailable services."""
import os
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
assert urlparse(base).hostname in {'localhost', '127.0.0.1'}
space = '10000000-0000-4000-8000-000000000001'
other = '10000000-0000-4000-8000-000000000002'
notice_id = '30000000-0000-4000-8000-000000000001'
root = '/app/space/' + space
api = '/api/spaces/' + space
now = datetime.now(timezone.utc)


def exercise(browser, width, owner):
    page = browser.new_page(viewport={'width': width, 'height': 895}, reduced_motion='reduce', service_workers='block')
    page.route_web_socket('**/*', lambda socket: None)
    page.add_init_script("localStorage.setItem('set_token', 'test-only')")
    page.add_init_script("localStorage.setItem('set_theme', '" + ('light' if owner else 'dark') + "')")
    errors, writes, requests = [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    user = dict(id='reader', name='Casey', email='casey@example.invalid', onboarding=dict(welcomed=True))
    spaces = [dict(id=space, name='Robotics lab', role='owner' if owner else 'viewer', kind='team', permissions=[]),
              dict(id=other, name='Independent team', role='viewer', kind='team', permissions=[])]
    path = dict(id='lesson', title='First week in the lab', due_date=(date.today() + timedelta(days=1)).isoformat(),
                done=1, total=3, nextPageId='materials', nextPageTitle='Safety and supplies', nextIndex=1)
    notices = [
        dict(id=notice_id, type='mention', read=False, payload=dict(pageId='testing', spaceId=space,
             pageTitle='Prototype checklist', fromName='Robin'), createdAt=(now - timedelta(minutes=12)).isoformat()),
        dict(id='assigned', type='assigned', read=False, payload=dict(spaceId=space, pathId='lesson',
             title=path['title'], fromName='Morgan'), createdAt=(now - timedelta(hours=2)).isoformat()),
        dict(id='comment', type='comment', read=True, payload=dict(pageId='parts', spaceId=space,
             pageTitle='Workshop schedule', fromName='Sam'), createdAt=(now - timedelta(days=1)).isoformat()),
    ]
    state = dict(fail=False, tasks=True, empty=False)

    def transport(route):
        req = route.request
        url = urlparse(req.url)
        if url.netloc != urlparse(base).netloc:
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.continue_()
        p = url.path
        requests.append(p)
        if req.method == 'PUT':
            writes.append((p, req.post_data_json))
            if len(writes) == 1:
                return route.fulfill(status=503, json=dict(error='Try again'))
            notices[0]['read'] = req.post_data_json['read']
            return route.fulfill(json=dict(read=notices[0]['read']))
        if req.method != 'GET':
            writes.append((req.method, p))
        if p == api + '/mytasks':
            if not state['tasks']:
                return route.fulfill(status=503)
            return route.fulfill(json=dict(tasks=[], paths=[] if state['empty'] else [path], completedToday=0))
        if p == api + '/agent/receipts':
            assert owner
            action = dict(callId='a', runId='run', tool='create_notebook', status='pending', execution='waiting',
                          requestedAt=int(now.timestamp() * 1000), expiresAt=int(now.timestamp() * 1000) + 60000)
            return route.fulfill(json=dict(receipts=[] if state['empty'] else [action, dict(action, callId='b',
                tool='update_page', status='approved', execution='uncertain')]))
        if p == '/api/notifications':
            return route.fulfill(json=dict(notifications=notices, unread=sum(not n['read'] for n in notices)))
        if p == api + '/inbox':
            if state['fail']:
                return route.fulfill(status=503)
            if 'before=' in url.query:
                return route.fulfill(json=dict(notifications=[dict(notices[2], payload=dict(spaceId=space,
                    pageId='past', pageTitle='Last term', fromName='Avery'))], next=None))
            items = [n for n in notices if 'unread=1' not in url.query or not n['read']]
            return route.fulfill(json=dict(notifications=[] if state['empty'] else items,
                                           next=None if state['empty'] or 'unread=1' in url.query else notice_id))
        library = p.startswith(api + '/')
        return route.fulfill(json=dict(user=user, spaces=spaces, settings=dict(surfaces=dict(paths=library)),
            pages=[dict(id='quick', title='Inbox', parent_id=None)] if library else [], activities=[], tasks=[], notifications=[],
            notebooks=[], subjects=[], databases=[], providers=[], presets=[], available=False, agents=dict(set_guide={})))

    page.route('**/*', transport)
    page.goto(base + root + '/inbox', wait_until='domcontentloaded')
    main = page.locator('main')

    def button(name):
        return main.get_by_role('button', name=name, exact=True)

    def shot(suffix):
        assert main.evaluate('e => e.scrollWidth <= e.clientWidth + 1')
        if folder := os.environ.get('SET_DESIGN_SCREENSHOTS'):
            Path(folder).mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(Path(folder) / ('inbox-' + suffix + '-' + str(width) + '.png')), animations='disabled')

    expect(main.get_by_text('First week in the lab', exact=False)).to_have_count(1, timeout=45000)
    expect(main.get_by_role('link', name='Quick captures')).to_have_attribute('href', root + '/page/quick')
    expect(main.get_by_text('Prototype checklist', exact=False)).to_be_visible()
    expect(main.get_by_role('link').filter(has_text='Safety and supplies')).to_have_attribute('href',
        root + '/page/materials?path=lesson&step=1')
    if owner:
        expect(main).to_contain_text('lost confirmation')
        expect(main).to_contain_text('Return to the tab or device')
        expect(button('Approve')).to_have_count(0)
    else:
        expect(button('Approvals')).to_have_count(0)
        assert not any(p.endswith('/agent/receipts') for p in requests)
    shot('all')
    assert not writes, writes
    button('Unread').click()
    expect(main.get_by_text('Workshop schedule', exact=False)).to_have_count(0)
    mark = button('Mark read').first
    mark.click()
    expect(main.get_by_role('alert')).to_contain_text('Save failed')
    mark.click()
    expect(main.get_by_text('Prototype checklist', exact=False)).to_have_count(0)
    button('All').click()
    expect(main.get_by_text('Workshop schedule', exact=False)).to_be_visible()
    button('Mark unread').first.click()
    expect(button('Mark read')).to_have_count(2)
    assert writes == [(api + '/inbox/' + notice_id, {'read': value}) for value in (True, True, False)], writes
    button('Older updates').click()
    expect(main).to_contain_text('Last term')
    expect(main).not_to_contain_text('First week')
    button('Back to latest updates').click()
    expect(main).to_contain_text('First week')
    state['tasks'] = False
    button('Refresh').click()
    expect(main).to_contain_text('Couldn’t check assignments')
    expect(main).to_contain_text('Workshop schedule')
    expect(main).not_to_contain_text('You’re caught up')
    state['tasks'] = True
    button('Retry').click()
    expect(main).to_contain_text('Safety and supplies')
    state.update(fail=True, empty=True)
    button('Refresh').click()
    expect(main).to_contain_text('Couldn’t check updates')
    expect(main).not_to_contain_text('You’re caught up')
    state['fail'] = False
    button('Retry').click()
    expect(main).to_contain_text('You’re caught up')
    page.get_by_role('button', name='Notifications', exact=True).click()
    expect(page.get_by_role('link', name='Open workspace inbox')).to_have_attribute('href', root + '/inbox')
    page.goto(base + '/app/space/' + other + '/inbox', wait_until='domcontentloaded')
    expect(main).to_contain_text('You’re caught up', timeout=30000)
    expect(main).not_to_contain_text('Prototype checklist')
    expect(button('Learning')).to_have_count(0)
    expect(button('Approvals')).to_have_count(0)
    assert not errors, errors
    page.close()


with sync_playwright() as pw:
    for engine, width, owner in [('chromium', 1340, True), ('webkit', 390, False)]:
        client = getattr(pw, engine).launch()
        exercise(client, width, owner)
        client.close()
        print('PASS', engine, 'inbox filters, scope, read retries, deduplication and partial failures')

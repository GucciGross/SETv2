"""Check notification recovery, read state and cross-workspace links with synthetic API responses."""
import os
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173')
assert urlparse(base).hostname in {'localhost', '127.0.0.1'}, 'Disposable loopback only'
fixture = base + '/scripts/fixtures/copilot-controls.html?tasks=1&viewer=1'
home = '10000000-0000-4000-8000-000000000001'
away = '10000000-0000-4000-8000-000000000002'
notices = [
    {'id': 'assigned', 'type': 'assigned', 'spaceName': 'Workshop', 'read': False,
     'payload': {'spaceId': away, 'pathId': 'intro', 'title': 'Workshop orientation', 'fromName': 'Test editor',
                 'dueDate': '2025-12-01'}},
    {'id': 'due-review', 'type': 'due_soon', 'spaceName': 'Robotics lab', 'read': True,
     'payload': {'spaceId': home, 'pathId': 'review', 'title': 'Lab review', 'dueDate': '2026-02-01', 'done': 1, 'total': 2}},
]


def check_panel(panel):
    assert panel.evaluate("""el => {
        const {left, top, right, bottom} = el.getBoundingClientRect();
        return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight &&
            el.scrollWidth <= el.clientWidth + 1 &&
            [left + 12, right - 12].every(x => [top + 12, bottom - 12].every(y =>
                el.contains(document.elementFromPoint(x, y))));
    }"""), 'Notification panel is clipped or covered'


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    for width in (1280, 320):
        page = browser.new_page(viewport={'width': width, 'height': 720}, reduced_motion='reduce')
        errors, pending, saves = [], {}, []
        page.on('pageerror', lambda error: errors.append(str(error)))

        def transport(route):
            path = urlparse(route.request.url).path
            if path == '/api/notifications' and route.request.method == 'GET':
                if 'list' not in pending:
                    pending['list'] = route
                    return
                route.fulfill(json={'notifications': notices, 'unread': 1})
            elif path == '/api/notifications/read' and route.request.method == 'POST':
                saves.append(route)
                if len(saves) > 1:
                    route.fulfill(json={'ok': True})
            elif path.endswith('/paths'):
                paths = [{'space_id': n['payload']['spaceId'], 'id': n['payload']['pathId'], 'title': n['payload']['title'],
                          'items': [], 'assignees': ['tester'], 'done_indices': [], 'can_edit_steps': False}
                         for n in notices if path == f"/api/spaces/{n['payload']['spaceId']}/paths"]
                route.fulfill(json={'paths': paths})
            else:
                completed = {'id': 'review', 'title': 'Lab review', 'done': 2, 'total': 2, 'due_date': '2026-02-01'}
                route.fulfill(json={'settings': {'surfaces': {'paths': True}}, 'pages': [], 'paths': [completed], 'tasks': [],
                                    'completedToday': 0, 'activities': [], 'total': 0, 'notebooks': [], 'databases': [],
                                    'subjects': [], 'providers': [], 'presets': [], 'available': False})

        page.route('**/api/**', transport)
        with page.expect_request('**/api/notifications', timeout=60000):
            page.goto(fixture, wait_until='domcontentloaded')
        trigger = page.get_by_role('button', name='Notifications', exact=True)
        panel = page.get_by_role('region', name='Notifications')
        trigger.press('Enter')
        expect(panel.get_by_role('status')).to_contain_text('Loading notifications')
        pending['list'].fulfill(status=503, json={'error': 'Unavailable'})
        expect(panel.get_by_role('alert')).to_contain_text('Could not load')
        panel.get_by_role('button', name='Retry').click()
        mark = panel.get_by_role('button', name='Mark all read')
        expect(mark).to_be_visible()
        expect(panel.get_by_role('link', name='Notification settings')).to_have_attribute(
            'href', f'/app/space/{home}/settings?tab=notifications')
        expect(panel.get_by_role('button', name='Test editor assigned you')).not_to_contain_text('Overdue')
        check_panel(panel)
        if width == 320:
            # A transformed progress fill under the panel must not paint over a notice.
            fill = page.get_by_role('region', name='Assignments').locator('[style*="scaleX"]')
            rect = fill.bounding_box()
            box = panel.bounding_box()
            under = bool(rect and box and rect['x'] < box['x'] + box['width'] and rect['x'] + rect['width'] > box['x']
                         and rect['y'] < box['y'] + box['height'] and rect['y'] + rect['height'] > box['y'])
            out = Path('/tmp/copilot-controls'); out.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(out / 'notifications-320.png'))
            (out / 'notifications-320.txt').write_text(f'panel: {box}\nfill: {rect}\nunder: {under}\n')
            if under:  # nothing to paint over when the fill sits outside the panel
                assert panel.evaluate("""(el, r) =>
                    el.contains(document.elementFromPoint(r.x + 2, r.y + r.height / 2))""", rect)
        mark.press('Escape')
        expect(panel).to_have_count(0)
        expect(trigger).to_be_focused()
        expect(trigger).to_have_attribute('aria-expanded', 'false')

        trigger.click()
        with page.expect_request('**/notifications/read'):
            mark.click()
        expect(panel.get_by_role('button', name='Saving…')).to_be_disabled()
        saves[0].fulfill(status=503, json={'error': 'Unavailable'})
        expect(panel.get_by_role('alert')).to_contain_text('Could not mark')
        expect(trigger).to_have_text('1')
        expect(panel.get_by_text('Unread', exact=True)).to_have_count(1)
        check_panel(panel)
        mark.click()
        expect(mark).to_have_count(0)
        expect(panel.get_by_role('alert')).to_have_count(0)
        expect(trigger).to_have_text('')
        expect(panel.get_by_text('Unread', exact=True)).to_have_count(0)
        assert len(saves) == 2

        # Each response contains only that space's path. Focus requires the matching URL hash.
        for space, label, title in [(away, 'Test editor assigned you', 'Workshop orientation'),
                                    (home, 'Lab review · 1/2 complete', 'Lab review')]:
            if space == home:
                trigger.click()
            with page.expect_request(f'**/api/spaces/{space}/paths'):
                panel.get_by_role('button', name=label).click()
            expect(panel).to_have_count(0)
            expect(page.get_by_role('region', name=title)).to_be_focused()
        assert not errors, errors
        page.close()
    # No real device permissions, background worker or subscription.
    for width, mode in [(1280, 'granted'), (390, 'granted'), (360, 'denied'), (320, 'unsupported')]:
        page = browser.new_page(viewport={'width': width, 'height': 840}, reduced_motion='reduce',
                                timezone_id='UTC', service_workers='block')
        errors, changes, posts = [], [], []
        prefs = {'briefEnabled': True, 'briefHour': 8, 'briefTz': 'UTC'}
        state = {'offline': True}
        alert_setting = dict(device='30000000-0000-4000-8000-000000000003', mode='off', revision=0)
        alerts = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        if mode == 'unsupported':
            page.add_init_script("delete window.Notification")
        else:
            page.add_init_script("""
              window.pushRequests = 0;
              Object.defineProperty(window, 'Notification', {value: {
                permission: '%s', requestPermission: async () => { window.pushRequests++; return 'granted'; }
              }});
              const sub = {endpoint:'https://push.example.invalid/fixture',
                toJSON(){return {endpoint:this.endpoint,keys:{}}}, unsubscribe:async()=>true};
              let active = null;
              const registration = {pushManager:{getSubscription: async()=>active, subscribe:async()=>active=sub}};
              Object.defineProperty(navigator, 'serviceWorker', {value: {
                getRegistration: async()=>registration, register:async()=>registration, ready: Promise.resolve(registration),
                addEventListener(){}, removeEventListener(){}
              }});
            """ % mode)

        def settings_route(route):
            req = route.request
            path = urlparse(req.url).path
            if path == '/api/users/preferences':
                if state['offline']:
                    return route.fulfill(status=503, json={})
                if req.method == 'PUT':
                    changes.append(req.post_data_json)
                    if len(changes) == 1:
                        return route.fulfill(status=503, json={})
                    prefs.update(changes[-1])
                return route.fulfill(json={'preferences': prefs})
            if path == '/api/push/vapid-key':
                return route.fulfill(json={'publicKey': 'AQID'})
            if path.endswith('/push/agent-alerts'):
                assert not urlparse(req.url).query
                if req.method == 'POST':
                    assert req.post_data_json == {'endpoint': 'https://push.example.invalid/fixture'}
                    return route.fulfill(json={'allowed': True, 'current': alert_setting})
                assert req.method == 'PUT'
                body = req.post_data_json
                assert body == dict(alert_setting, mode=body['mode'])
                alerts.append(body['mode'])
                alert_setting.update(mode=body['mode'], revision=alert_setting['revision'] + 1)
                if len(alerts) == 1:
                    return route.abort()
                return route.fulfill(json=alert_setting)
            if path == '/api/push/subscribe':
                assert not urlparse(req.url).query
                if req.method == 'DELETE':
                    assert req.post_data_json == {'endpoint': 'https://push.example.invalid/fixture'}
                posts.append(req.method)
                return route.fulfill(json={'ok': True})
            if path.endswith('/brief/deliver'):
                return route.fulfill(json={'delivered': 0, 'results': [{'skipped': 'empty'}]})
            return route.fulfill(json={'notifications': [], 'unread': 0, 'subjects': [], 'pages': [],
                                       'databases': [], 'providers': [], 'settings': {}, 'notebooks': [], 'tasks': [], 'paths': []})
        page.route('**/api/**', settings_route)
        page.goto(fixture.split('?')[0], wait_until='domcontentloaded')
        page.locator('button[aria-label="Notifications"][aria-expanded]').click()
        page.get_by_role('link', name='Notification settings').click()
        push = page.get_by_role('region', name='Push notifications')
        brief = page.get_by_role('region', name='Daily brief')
        expect(brief.get_by_role('alert')).to_contain_text('Couldn’t load your schedule')
        expect(brief.get_by_role('button', name='Turn on')).to_have_count(0)
        state['offline'] = False
        brief.get_by_role('button', name='Try again').click()
        time = brief.get_by_role('combobox', name='Delivery time')
        expect(time).to_have_value('8')
        time.select_option('13')
        save = brief.get_by_role('button', name='Save time')
        save.click()
        expect(brief.get_by_role('alert')).to_contain_text('Couldn’t confirm the schedule')
        expect(time).to_have_value('13')
        expect(brief.get_by_text('Scheduled for 08:00 UTC')).to_be_visible()
        if os.environ.get('SET_DESIGN_SCREENSHOTS'):
            shots = Path(os.environ['SET_DESIGN_SCREENSHOTS'])
            shots.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=shots / f'brief-retry-{width}.png')
        save.click()
        expect(brief.get_by_text('Scheduled for 13:00 UTC')).to_be_visible()
        assert changes == [{'briefEnabled': True, 'briefHour': 13, 'briefTz': 'UTC'}] * 2
        assert not posts
        if mode == 'granted':
            assert page.evaluate('window.pushRequests') == 0
            push.get_by_role('button', name='Enable push').click()
            expect(push.get_by_text('Push is on for this device.')).to_be_visible()
            menu = push.get_by_role('combobox', name='Agent alerts')
            expect(menu).to_have_value('off')
            assert posts == ['POST'] and page.evaluate('window.pushRequests') == 1 and not alerts
            menu.select_option('watches')
            send = push.get_by_role('button', name='Save alerts')
            send.press('Enter')
            expect(push.get_by_role('alert')).to_contain_text('Couldn’t confirm agent alerts')
            push.get_by_role('button', name='Refresh alerts').click()
            expect(menu).to_have_value('watches')
            assert alerts == ['watches']
            menu.select_option('all')
            send.click()
            expect(push.get_by_text('Agent alerts saved.')).to_be_visible()
            assert push.evaluate('node => node.scrollWidth <= node.clientWidth + 1')
            menu.select_option('off')
            send.click()
            expect(push.get_by_text('Agent alerts are off.')).to_be_visible()
            assert alerts == ['watches', 'all', 'off']
            push.get_by_role('button', name='Disable push').click()
            expect(menu).to_have_count(0)
            assert posts == ['POST', 'DELETE']
        elif mode == 'denied':
            expect(push.get_by_role('alert')).to_contain_text('browser’s site settings')
            assert page.evaluate('window.pushRequests') == 0
        else:
            expect(push.get_by_role('status')).to_contain_text('Push is unavailable')
        if os.environ.get('SET_DESIGN_SCREENSHOTS'):
            page.screenshot(path=shots / f'brief-saved-{width}.png')
        brief.get_by_role('button', name='Deliver here now').click()
        expect(brief.get_by_text('Nothing to include in today’s brief.')).to_be_visible()
        brief.get_by_role('button', name='Turn off').click()
        expect(brief.get_by_text('Scheduling is off.')).to_be_visible()
        assert changes[-1] == {'briefEnabled': False}
        assert brief.evaluate('node => node.scrollWidth <= node.clientWidth + 1')
        assert not errors, errors
        page.close()
    browser.close()
    print('PASS fake push permissions, schedule recovery and delivery')
    print('PASS notifications on phone and desktop, retry, unread state, Escape and workspace path links')

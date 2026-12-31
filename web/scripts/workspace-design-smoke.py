"""Full workspace and learning dashboard. All network data is synthetic."""
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
assert urlparse(base).hostname in {'localhost', '127.0.0.1'}
space = '10000000-0000-4000-8000-000000000001'
root = f'{base}/app/space/{space}'
now = datetime.now(timezone.utc)
pages = [{'id': f'page-{i}', 'space_id': space, 'title': title,
          'updated_at': (now - timedelta(hours=2 + i * 4)).isoformat()}
         for i, title in enumerate(['Shift handover', 'Returns policy', 'Opening checklist', 'Team directory'])]
assignment = {'id': 'welcome', 'title': 'Your first week on the team',
              'done': 2, 'total': 5, 'nextPageId': 'page-0', 'nextPageTitle': 'Shift handover',
              'nextIndex': 2, 'due_date': (now + timedelta(days=2)).date().isoformat()}
output = os.environ.get('SET_DESIGN_SCREENSHOTS')


def capture(page, name):
    if output:
        page.evaluate('document.fonts.ready')
        page.screenshot(path=str(Path(output) / f'SET-redesign-{name}.png'), animations='disabled')


def check_scenery(page, main, theme):
    # The visual marker follows confirmed lessons. A theme, scene or motion
    # preference must never change the destination of the lesson link.
    hero = main.locator('.set-scenery')
    vehicle = hero.locator('.set-voyager')
    resume = hero.get_by_role('link', name='Resume Shift handover')
    expect(resume).to_be_visible()
    progress_position = vehicle.evaluate('e => parseFloat(e.style.left)')
    assert 40 < progress_position < 43  # two of five lessons
    assert vehicle.evaluate('e => getComputedStyle(e).animationName === "none"') == (theme == 'light')
    trigger = main.get_by_role('button', name='Scene · Lookout')
    trigger.click()
    scene = main.get_by_role('radio', name='Lookout')
    expect(scene).to_be_checked()
    scene.press('ArrowRight')
    expect(main.get_by_role('radio', name='Bay')).to_be_checked()
    expect(hero).to_have_attribute('data-scene', 'bay')
    assert main.evaluate('e => e.scrollWidth <= e.clientWidth + 1')
    capture(page, 'choose-scene-' + theme)
    main.get_by_text('Off', exact=True).click()
    expect(main.get_by_role('radio', name='Off')).to_be_checked()
    expect(vehicle).to_have_count(0)
    expect(resume).to_have_attribute('href', f'/app/space/{space}/page/page-0?path=welcome&step=2')
    main.get_by_text('Orbit', exact=True).click()
    page.keyboard.press('Escape')
    expect(main.get_by_role('button', name='Scene · Orbit')).to_be_focused()
    expect(main.get_by_role('radio')).to_have_count(0)
    expect(hero).to_have_attribute('data-scene', 'orbit')
    capture(page, 'orbit-' + theme)


def transport(route):
    url = urlparse(route.request.url)
    if url.netloc != urlparse(base).netloc:
        return route.abort()
    if not url.path.startswith('/api/'):
        return route.continue_()
    if url.path.endswith('/mytasks') and fail:
        return route.fulfill(status=503, json={'error': 'Unavailable'})
    data = {
        'user': {'id': 'demo', 'name': 'Alex Morgan', 'email': 'alex@example.invalid',
                 'onboarding': {'welcomed': True}, 'mascot': {'enabled': False}},
        'spaces': [{'id': space, 'name': 'Field Guide', 'kind': 'team', 'role': role}],
        'settings': {'surfaces': {'paths': True}}, 'pages': pages, 'notifications': [],
        'presets': [], 'providers': [], 'available': False, 'notebooks': [], 'databases': [], 'subjects': [],
        'agents': {'set_guide': {'name': 'set_guide', 'description': 'Guide'}}, 'version': '1.0',
        'output': 'pages: 16 notebooks: 3 databases: 2',
    }
    if url.path.endswith('/mytasks'):
        data = {'paths': [assignment], 'started': [], 'completedToday': 1,
                'tasks': [{'pageTitle': 'Opening checklist', 'index': 0, 'pageId': 'page-2', 'text': 'Review the shift schedule'},
                          {'pageTitle': 'Team directory', 'index': 1, 'pageId': 'page-3', 'text': 'Find your training partner'}],
                'practice': {'due': 3, 'upcoming': 5, 'nextDueAt': None}}
    if url.path.endswith('/graph'):
        data = {'nodes': pages, 'edges': [{'source': 'page-0', 'target': 'page-1'}]}
    if url.path.endswith('/activity/heatmap'):
        data = {'days': [{'date': now.date().isoformat(), 'events': 17}], 'currentStreak': 1, 'longestStreak': 3}
    if url.path.endswith('/connect'):
        data = {'pending': False, 'online': False, 'server': {'local': '', 'remote': '', 'relay': ''}, 'devices': []}
    if url.path.endswith('/brief'):
        data = {'brief': {'next': [{'pageId': 'page-1', 'title': 'Handling a return', 'reason': 'Customer care'},
                                  {'pageId': 'page-2', 'title': 'Before opening', 'reason': 'Daily routine'}]}}
    route.fulfill(json=data)


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    for role, theme in [('viewer', 'light'), ('editor', 'dark')]:
        errors = []
        fail = role == 'viewer'
        page = browser.new_page(viewport={'width': 1440, 'height': 960}, service_workers='block',
                                reduced_motion='reduce' if fail else 'no-preference')
        page.on('pageerror', lambda error: errors.append(str(error)))
        sockets, reads = [], []
        page.route_web_socket('**/*', lambda socket: sockets.append(socket) if '/ws?' in socket.url else None)
        page.on('request', lambda request: reads.append(urlparse(request.url).path))
        page.route('**/*', transport)
        page.add_init_script(f"""localStorage.setItem('set_token','fixture-only');
            localStorage.setItem('set_theme','{theme}');""")
        page.goto(root, wait_until='domcontentloaded', timeout=60000)
        main = page.locator('[data-scroll-root]')
        sidebar = page.locator('#workspace-sidebar')
        expect(main.get_by_role('heading', level=1)).to_be_visible(timeout=60000)
        page.keyboard.press('Tab')
        skip = page.get_by_role('button', name='Skip to content')
        expect(skip).to_be_focused()
        expect(skip).to_be_in_viewport()
        page.keyboard.press('Enter')
        expect(page.get_by_text('Workspace content', exact=True)).to_be_focused()
        expect(page).to_have_url(root)
        page.keyboard.press('Tab')
        expect(main.locator(':focus')).to_have_count(1)
        if fail:
            retry = main.get_by_role('button', name='Retry', exact=True)
            try:
                expect(retry).to_be_visible()
            except AssertionError:
                out = Path('/tmp/copilot-controls'); out.mkdir(parents=True, exist_ok=True)
                page.screenshot(path=str(out / 'workspace-design-retry-failure.png'), full_page=True)
                (out / 'workspace-design-retry-failure.txt').write_text(
                    f'url: {page.url}\npageerrors: {errors}\n\n' + page.locator('body').inner_text(timeout=2000)[:4000])
                raise
            expect(main.get_by_text('Browse paths')).to_have_count(0)
            fail = False
            retry.click()
        lesson = main.get_by_role('link', name='Resume Shift handover')
        expect(lesson).to_have_attribute('href', f'/app/space/{space}/page/page-0?path=welcome&step=2')
        expect(main.get_by_role('link', name='Import training')).to_have_count(int(role == 'editor'))
        expect(main.get_by_role('link', name='Alignment overview')).to_have_count(int(role == 'editor'))
        # Multiple tabs for one person must not inflate the teammate count.
        users = [{'userId': 'demo', 'name': 'Alex'}, {'userId': 'second', 'name': 'Robin'}]
        sockets[-1].send(json.dumps({'type': 'event', 'event': {'type': 'presence', 'payload': {'users': users * 2}}}))
        expect(sidebar.get_by_text('Robin online', exact=True)).to_be_visible()
        reads.clear()
        with page.expect_request('**/api/spaces/*/mytasks'):
            sockets[-1].send(json.dumps({'type': 'event', 'event': {'type': 'training_changed', 'payload': {}}}))
        expect(lesson).to_be_visible()
        assert not any(path.endswith(('/notebooks', '/databases', '/subjects')) for path in reads)
        activity = main.locator('summary', has_text='Workspace activity')
        assert not any(path.endswith(('/activity/heatmap', '/mcp/stats')) for path in reads)
        activity.press('Enter')
        expect(main.get_by_text('17', exact=True)).to_be_visible()
        assert not any(path.endswith('/mcp/stats') for path in reads)
        activity.press('Space')
        shortcuts = main.get_by_role('navigation', name='Workspace shortcuts')
        expect(shortcuts.get_by_role('link', name='Pages 4', exact=True)).to_be_visible()
        expect(main.locator(f'a[href="/app/space/{space}/pages"]')).to_have_count(1)
        expect(sidebar.get_by_role('link', name='Home', exact=True)).to_have_attribute('aria-current', 'page')
        expect(sidebar.get_by_role('link', name='Learning Paths')).to_be_visible()
        expect(main.get_by_text('Before opening')).to_be_visible()
        capture(page, theme)
        sidebar.get_by_role('button', name='Collapse', exact=True).click()
        # The collapsed rail keeps the same order and names as the open sidebar.
        sidebar.get_by_role('link', name='Home', exact=True).press('Tab')
        inbox = sidebar.get_by_role('link', name='Inbox', exact=True)
        expect(inbox).to_be_focused()
        expect(page.get_by_role('tooltip')).to_have_text('Inbox')
        inbox.press('Tab')
        expect(sidebar.get_by_role('link', name='Pages', exact=True)).to_be_focused()
        expect(page.get_by_role('tooltip')).to_have_text('Pages')
        page.keyboard.press('Escape')
        expect(page.get_by_role('tooltip')).to_have_count(0)
        assert sidebar.evaluate('e => e.scrollWidth <= e.clientWidth + 1')
        sidebar.get_by_role('button', name='Expand', exact=True).click()
        palette = page.get_by_role('button', name='Open command palette')
        palette.click()
        expect(page.get_by_role('dialog', name='Command palette')).to_be_visible()
        page.keyboard.press('Escape')
        expect(palette).to_be_focused()
        main.get_by_role('heading', level=1).click()
        for width in (1024, 768, 390, 320):
            page.set_viewport_size({'width': width, 'height': 844})
            assert main.evaluate('e => e.scrollWidth <= e.clientWidth + 1'), width
            if width >= 768:
                continue
            expect(sidebar).to_be_hidden()
            if width == 390:
                capture(page, f'phone-{theme}')
            menu = page.get_by_role('button', name='Open navigation')
            menu.click()
            expect(sidebar.get_by_role('button', name='Close navigation')).to_be_focused()
            search = sidebar.get_by_label('Search workspace', exact=True)
            search.fill('shift')
            search.press('Escape')
            expect(search).to_have_value('')
            expect(sidebar).to_be_visible()
            search.press('Escape')
            expect(menu).to_be_focused()
        check_scenery(page, main, theme)
        page.route('**/api/spaces/*/mytasks', lambda r: r.fulfill(json={'tasks': [], 'paths': []}))
        page.reload(wait_until='domcontentloaded')
        action = 'Browse paths' if role == 'viewer' else 'Import training'
        target = '/paths' if role == 'viewer' else '/paths?import'
        expect(main.get_by_role('link', name=action).first).to_have_attribute(
            'href', f'/app/space/{space}{target}', timeout=30000)
        expect(main.locator('.set-scenery')).to_have_attribute('data-scene', 'orbit')
        if role == 'viewer':
            # Page task editing and training imports can be delegated independently.
            for grant in ('tasks', 'training'):
                page.route('**/api/spaces', lambda r: r.fulfill(json={'spaces': [
                    {'id': space, 'kind': 'team', 'name': 'Field Guide', 'role': role, 'permissions': [grant]}
                ]}))
                page.goto(root, wait_until='domcontentloaded')
                expect(main.get_by_role('link', name='Import training' if grant == 'training' else 'Browse paths')).to_be_visible()
                page.goto(root + '/tasks', wait_until='domcontentloaded')
                expect(main.get_by_text('No open page tasks in this workspace.')).to_be_visible()
                expect(main.get_by_role('link', name='Import training')).to_have_count(int(grant == 'training'))
                page.unroute('**/api/spaces')
            # A shared workspace can have pages but no paths or notebooks.
            page.route('**/api/spaces/*/settings', lambda r: r.fulfill(json={'settings': {'surfaces': {'paths': False}}}))
            page.goto(root, wait_until='domcontentloaded')
            recent = main.locator('.set-scenery')
            expect(recent.get_by_role('link', name='Shift handover')).to_have_attribute('href', f'/app/space/{space}/page/page-0')
            expect(main.get_by_role('heading', name='Recent pages')).to_have_count(1)
            expect(main.get_by_role('link', name='Open notebooks')).to_have_count(0)
            page.unroute('**/api/spaces/*/settings')
        page.goto(root + '/settings?tab=mcp', wait_until='domcontentloaded')
        memory = main.get_by_role('region', name='Workspace memory')
        memory.locator('summary').click(timeout=30000)
        copy = memory.get_by_role('button', name='Copy agent instructions')
        expect(copy).to_be_visible(timeout=30000)
        guide = memory.get_by_role('link', name='Download full agent guide (.md)')
        with page.expect_download() as download:
            guide.click()
        assert download.value.suggested_filename == 'SET-AGENT.md'
        assert download.value.path().read_bytes() == (Path(__file__).resolve().parents[1] / 'public' / 'SET-AGENT.md').read_bytes()
        setup_request = 'Enable SET Cloud Relay and set up Slack approvals'
        guide_text = download.value.path().read_text(encoding='utf-8')
        assert setup_request in guide_text and 'hermes plugins enable hermes-set' in guide_text
        assert memory.evaluate('e => e.scrollWidth <= e.clientWidth + 1')
        # Never touch the system clipboard. A denied copy still leaves selectable text.
        page.evaluate("""() => Object.defineProperty(navigator, 'clipboard', {value: {
            writeText: async text => { if (window.deny) throw Error(); window.copied = text; }
        }})""")
        page.evaluate('window.deny = true')
        copy.click()
        expect(memory.get_by_role('status')).to_contain_text('manually')
        page.evaluate('window.deny = false')
        copy.click()
        expect(memory.get_by_role('button', name='Instructions copied')).to_be_visible()
        instructions = page.evaluate('window.copied')
        assert instructions == memory.locator('blockquote').inner_text()
        assert 'recall_memory' in instructions and 'read_page' in instructions
        assert all(field in instructions for field in ('releaseId', 'superseded', 'review_workspace_action'))
        assert all(action in guide_text for action in ('procedure_update', 'alignment', 'procedure_review',
                                                       'procedure_repair', 'procedure_tasks'))
        assert setup_request in instructions and '/SET-AGENT.md' in instructions
        # A private operator provides its own pairing code, including during a
        # hosted outage. The guide stays readable on the smallest phone width.
        if role == 'editor':
            role = 'owner'
        owner = role == 'owner'
        page.route('**/api/spaces/*/relay', lambda r: r.fulfill(json={
            'owner': owner, 'enabled': True, 'standalone': True, 'cloud': 'https://relay.example.test',
            'devices': [], 'events': [], 'link': None,
        }))
        page.goto(root + '/settings?tab=relay', wait_until='domcontentloaded')
        setup = main.get_by_text('Run your own relay or switch operators', exact=True)
        if owner:
            expect(main.get_by_text('https://relay.example.test', exact=True)).to_be_visible()
            expect(main.get_by_role('link', name='your Cloud account')).to_have_count(0)
            setup.click()
            page.evaluate("""() => Object.defineProperty(navigator, 'clipboard', {value: {
                writeText: async text => { window.copied = text; }
            }})""")
            main.get_by_role('button', name='Copy relay startup command').click()
            assert page.evaluate('window.copied') == 'node scripts/ops/relay.mjs host up relay.example.org'
            assert main.evaluate('e => e.scrollWidth <= e.clientWidth + 1')
        else:
            expect(main.get_by_text('A workspace owner can pair', exact=False)).to_be_visible()
            expect(setup).to_have_count(0)
        # No external Relay, Cloud or OAuth requests. An operator grants access separately.
        relay_origin = 'https://' + 'a' * 32 + '.relay.example.test'
        relay_status = dict(owner=owner, enabled=True, manage=owner, browser=owner, mcp=True,
                            write=owner, events=[], devices=[], mobile=False,
                            link=dict(url=relay_origin, state='Online', features=dict(mcp=True, browser=True)))
        relay_calls = []
        relay_mocks = {'failed': True}

        def connected_relay(r):
            assert r.request.method == 'GET'
            if relay_mocks['failed']:
                return r.fulfill(status=503)
            return r.fulfill(json=relay_status)

        def device_key(r):
            relay_calls.append(r.request.post_data_json)
            return r.fulfill(json={'key': 'synthetic-device-only'})

        page.route('**/api/spaces/*/relay', connected_relay)
        page.route('**/api/spaces/*/relay/devices', device_key)
        page.goto(root + '/settings?tab=relay', wait_until='domcontentloaded')
        relay = main.get_by_role('region', name='Remote access', exact=True)
        expect(relay.get_by_role('alert')).to_contain_text('Couldn’t check the Relay connection.')
        expect(relay.get_by_role('button', name='Create MCP key')).to_have_count(0)
        relay_mocks['failed'] = False
        relay.get_by_role('button', name='Try again').click()
        expect(relay.get_by_text('Online', exact=True)).to_be_visible()
        page.evaluate("""() => Object.defineProperty(navigator, 'clipboard', {value: {
            writeText: async text => { window.copied = text; }
        }})""")
        if owner:
            expect(relay.get_by_role('button', name='Create browser code')).to_be_disabled()
            relay.get_by_role('button', name='Disconnect workspace', exact=True).click()
            confirmation = page.get_by_role('dialog', name='Disconnect this workspace', exact=False)
            expect(confirmation).to_contain_text('Local access stays available')
            expect(confirmation).to_contain_text('remove the old route')
            confirmation.get_by_role('button', name='Cancel').click()
            relay.get_by_role('button', name='MCP agent').click()
        else:
            expect(relay.get_by_role('button', name='Disconnect workspace')).to_have_count(0)
            expect(relay.get_by_role('button', name='MCP agent')).to_have_count(0)
            expect(relay.get_by_text('Workspace channels', exact=True)).to_have_count(0)
        relay.get_by_role('button', name='Copy remote MCP address').click()
        assert page.evaluate('window.copied') == relay_origin + '/api/mcp'
        request_button = relay.get_by_role('button', name='Copy remote setup request')
        if owner:
            request_button.click()
            request = page.evaluate('window.copied')
            assert relay_origin + '/api/mcp' in request and space in request
            assert 'mcp:read only' in request and 'mcp:write' not in request and 'Bearer' not in request
            expect(relay.get_by_role('button', name='Create MCP key')).to_have_count(0)
            page.set_viewport_size({'width': 1280, 'height': 900})
            relay.get_by_text('Connect a device', exact=True).evaluate("e=>e.scrollIntoView({block:'center'})")
            capture(page, 'remote-setup')
            relay.get_by_text('Use a bearer key instead', exact=True).click()
        else:
            expect(request_button).to_have_count(0)
        writes = relay.get_by_role('checkbox', name='Allow MCP writes within my permissions')
        expect(writes).to_have_count(int(owner))
        if owner:
            expect(writes).not_to_be_checked()
        assert not relay_calls
        page.set_viewport_size({'width': 320, 'height': 822})
        name = relay.get_by_role('textbox', name='Device or client name')
        name.fill(' Kit ')
        name.evaluate("e=>e.scrollIntoView({block:'center'})")
        assert relay.evaluate('el=>el.scrollWidth<=el.clientWidth+1')
        capture(page, 'remote-device-' + role)
        relay.get_by_role('button', name='Create MCP key').click()
        expect(relay.get_by_label('MCP bearer key · 30 days')).to_have_value('synthetic-device-only')
        assert relay_calls == [dict(kind='mcp', label='Kit', write=False)]
        relay.get_by_role('button', name='Hide', exact=True).click()
        expect(relay.get_by_label('MCP bearer key · 30 days')).to_have_count(0)
        assert 'synthetic-device-only' not in page.evaluate('JSON.stringify([localStorage, sessionStorage, window.copied])')
        relay_mocks['failed'] = True
        relay.get_by_role('button', name='Refresh status').click()
        expect(relay.get_by_role('alert')).to_be_visible()
        expect(relay.get_by_text('Online', exact=True)).to_have_count(0)
        relay_mocks['failed'] = False
        relay_status['link']['state'] = 'Connecting'
        relay.get_by_role('button', name='Try again').click()
        expect(relay.get_by_text('Connecting', exact=True)).to_be_visible()
        expect(request_button).to_have_count(0)
        assert len(relay_calls) == 1
        # Workspace settings must reflect grants and preserve the typed confirmation.
        account_deletes, exports = [], []
        page.on('request', lambda r: account_deletes.append(r) if r.method == 'DELETE' and r.url.endswith('/users/me') else None)
        page.on('download', lambda d: exports.append(d.suggested_filename))
        page.route('**/api/spaces', lambda r: r.fulfill(json={
            'spaces': [{'id': space, 'name': 'Field Guide', 'kind': 'team', 'role': role, 'permissions': []}]}))
        page.route('**/api/spaces/*/templates', lambda r: r.fulfill(json={'templates': [{'id': 'daily', 'title': 'Handover'}]}))
        page.route('**/api/spaces/*/templates/export', lambda r: r.fulfill(status=503, json={'error': 'Offline'}))
        def markdown(route):
            assert route.request.headers.get('authorization') == 'Bearer fixture-only'
            route.fulfill(content_type='text/markdown', body='# Example page')
        page.route('**/api/spaces/*/export.md', markdown)
        page.set_viewport_size({'width': 1280 if owner else 360, 'height': 880})
        page.goto(root + '/settings?tab=workspace', wait_until='domcontentloaded')
        controls = main.get_by_role('region', name='Workspace', exact=True)
        approvals = controls.get_by_role('checkbox', name='Require approval before Copilot')
        expect(approvals).to_be_visible()
        download = controls.get_by_role('button', name='All pages as Markdown')
        if owner:
            expect(approvals).to_be_enabled()
            expect(controls.get_by_label('Template for daily notes')).to_be_visible()
            controls.get_by_role('button', name='Export template kit').click()
            expect(controls.get_by_role('alert')).to_contain_text('Couldn’t download')
            with page.expect_download() as exported:
                download.click()
            assert exported.value.suggested_filename.endswith('.md')
            assert exported.value.path().read_bytes() == b'# Example page' and len(exports) == 1
            expect(controls.get_by_role('alert')).to_have_count(0)
        else:
            expect(approvals).to_be_disabled()
            expect(download).to_have_count(0)
            expect(controls.get_by_role('button', name='Save template')).to_have_count(0)
        capture(page, 'workspace-' + role)
        controls.get_by_role('button', name='Delete account…').click()
        confirm = page.get_by_role('dialog', name='Delete your account?')
        remove = confirm.get_by_role('button', name='Delete account', exact=True)
        phrase = confirm.get_by_label('Type DELETE to confirm')
        phrase.fill('delete')
        expect(remove).to_be_disabled()
        capture(page, 'delete-dialog-' + role)
        phrase.fill('DELETE')
        expect(remove).to_be_enabled()
        phrase.press('Escape')
        expect(confirm).to_have_count(0)
        controls.get_by_role('button', name='Delete account…').click()
        expect(phrase).to_have_value('')
        expect(remove).to_be_disabled()
        confirm.get_by_role('button', name='Cancel').click()
        assert not account_deletes
        assert not errors, errors
        page.close()
    # Use browser touch input. A canvas pan must never pull the surrounding
    # screen, and a cancelled pull must release it without reloading data.
    role = 'viewer'
    page = browser.new_page(viewport={'width': 390, 'height': 844}, is_mobile=True,
                            has_touch=True, service_workers='block')
    page.add_init_script("localStorage.setItem('set_token', 'fixture-only')")
    page.route_web_socket('**/*', lambda socket: None)
    page.route('**/*', transport)
    session = page.context.new_cdp_session(page)

    def pull(x, y, cancel=False):
        for i in range(12):
            session.send('Input.dispatchTouchEvent', {
                'type': 'touchMove' if i else 'touchStart',
                'touchPoints': [{'x': x, 'y': y + 16 * i}],
            })
        page.evaluate('() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
        moved = target.bounding_box()['y'] - before
        session.send('Input.dispatchTouchEvent', {'type': 'touchCancel' if cancel else 'touchEnd', 'touchPoints': []})
        return moved

    page.goto(root + '/graph', wait_until='domcontentloaded', timeout=60000)
    target = page.locator('canvas.cursor-grab')
    expect(target).to_be_visible(timeout=30000)
    before = target.bounding_box()['y']
    assert abs(pull(150, 310)) < 1, 'Graph pan moved the enclosing page'
    page.goto(root, wait_until='domcontentloaded')
    target = page.locator('[data-scroll-root]').get_by_role('heading', level=1)
    expect(target).to_be_visible()
    expect(page.get_by_role('link', name='Resume Shift handover')).to_be_visible()
    page.evaluate('document.fonts.ready')
    before = target.bounding_box()['y']
    requests = []
    page.on('request', lambda req: requests.append(req.url) if urlparse(req.url).path.endswith('/mytasks') else None)
    assert 0 < pull(165, before + 10, cancel=True) < 50
    page.wait_for_function('([el,y]) => Math.abs(el.getBoundingClientRect().top - y) < 1',
                           arg=[target.element_handle(), before])
    assert not requests, 'Cancelled pull refreshed the dashboard'
    with page.expect_request('**/api/spaces/*/mytasks'):
        pull(165, before + 10)
    assert len(requests) == 1
    page.close()
    browser.close()
    print('PASS workspace themes, assignment retry, roles, rail, palette, focus, phone layouts, agent memory setup and touch gestures')

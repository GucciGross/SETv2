"""Personal bot scope, a lost write response, two devices and account fallback."""
import os
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
assert urlparse(base).hostname in {'localhost', '127.0.0.1'}
room = '10000000-0000-4000-8000-000000000001'
other = '10000000-0000-4000-8000-000000000002'
root = base + '/app/space/'


def exercise(browser, width):
    tab = browser.new_page(viewport=dict(width=width, height=900 if width > 600 else 730),
                           reduced_motion='reduce', service_workers='block')
    tab.route_web_socket('**/*', lambda socket: None)
    tab.add_init_script("localStorage.setItem('set_token','test-only')")
    tab.add_init_script("localStorage.setItem('set_theme','" + ('dark' if width > 600 else 'light') + "')")
    errors, writes = [], []
    tab.on('pageerror', lambda err: errors.append(str(err)))
    user = dict(id='learner', name='Casey', email='user@example.invalid', onboarding=dict(welcomed=True))
    rooms = [dict(id=room, name='Robotics lab', kind='team', role='viewer', permissions=[]),
             dict(id=other, name='Personal', kind='personal', role='owner')]
    url = '/api/spaces/' + room + '/my-bot'

    def transport(route):
        req = route.request
        u = urlparse(req.url)
        if u.netloc != urlparse(base).netloc:
            return route.abort()
        if not u.path.startswith('/api/'):
            return route.continue_()
        if req.method != 'GET':
            assert req.method == 'PUT' and u.path == url, (req.method, u.path)
            draft = req.post_data_json
            writes.append(draft)
            previous = rooms[0].get('personalBot')
            if previous and previous['profile'] != draft['profile'] and draft['revision'] != previous['revision']:
                return route.fulfill(status=409, json=dict(error='Changed'))
            if not previous or previous['profile'] != draft['profile']:
                rooms[0]['personalBot'] = dict(profile=draft['profile'], revision=draft['revision'] + 1)
            if len(writes) == 1:
                return route.fulfill(status=503)
            return route.fulfill(json=rooms[0]['personalBot'])
        route.fulfill(json=dict(user=user, spaces=rooms, settings=dict(surfaces=dict(paths=True, terminal=False)), paths=[],
            pages=[dict(id='intro', title='Introduction', parent_id=None), dict(id='sample', title='Template', is_template=True)],
            notebooks=[dict(id='notes', title='Results', source_count=2)], activities=[], tasks=[], databases=[],
            providers=[], presets=[], notifications=[], subjects=[],
            available=False, agents=dict(set_guide={})))

    def shot(suffix):
        assert editor.evaluate('e => e.scrollWidth <= e.clientWidth + 1')
        if folder := os.environ.get('SET_DESIGN_SCREENSHOTS'):
            Path(folder).mkdir(parents=True, exist_ok=True)
            tab.screenshot(path=str(Path(folder) / ('workspace-bot-' + suffix + '-' + str(width) + '.png')), animations='disabled')

    tab.route('**/*', transport)
    tab.goto(root + room, wait_until='domcontentloaded')
    home = tab.locator('main').get_by_role('button', name='Customize bot', exact=True)
    img = home.locator('svg[role=img]')
    editor = tab.get_by_role('dialog', name='Customize bot')
    button = lambda label: editor.get_by_role('button', name=label, exact=True)
    name = editor.get_by_role('textbox', name='Name')
    expect(img).to_have_attribute('aria-label', 'Pixel the bot', timeout=45000)
    for label in ['Pages 1', 'Notebooks 1', 'Databases 0']:
        expect(tab.locator('main').get_by_role('link', name=label, exact=True)).to_be_visible()
    home.click()
    editor.get_by_role('checkbox', name='Only in Robotics lab').check()
    editor.get_by_role('tab', name='Character').click()
    button('Owl').click()
    name.fill('Orbit')
    editor.get_by_role('tab', name='Gear').click()
    button('Headphones').click()
    button('Keep look').click()
    editor.get_by_role('tab', name='Chat').click()
    expect(editor).not_to_contain_text('across your workspaces')
    button('Coach').click()
    editor.get_by_label('Teach me with').select_option('steps')
    shot('custom')
    button('Save bot').click()
    expect(editor.get_by_role('alert')).to_contain_text('still here')
    button('Try again').click()
    expect(img).to_have_attribute('aria-label', 'Orbit the owl')
    assert len(writes) == 2 and writes[0] == writes[1] and writes[0]['revision'] == 0
    assert writes[0]['profile']['assistant']['tone'] == 'coach'
    assert 'revision' not in writes[0]['profile']
    tab.goto(root + other, wait_until='domcontentloaded')
    expect(img).to_have_attribute('aria-label', 'Pixel the bot', timeout=30000)
    tab.goto(root + room, wait_until='domcontentloaded')
    expect(img).to_have_attribute('aria-label', 'Orbit the owl', timeout=30000)
    home.click()
    expect(editor.get_by_role('group', name='My looks').get_by_role('button', name='Orbit')).to_be_visible()
    shot('saved')
    rooms[0]['personalBot']['revision'] = 2
    rooms[0]['personalBot']['profile']['name'] = 'Echo'
    name.fill('Older tab')
    button('Save bot').click()
    expect(editor.get_by_role('alert')).to_contain_text('Another device')
    button('Load latest').click()
    expect(name).to_have_value('Echo')
    button('Use my default').click()
    reset = tab.get_by_role('dialog', name='Use your account bot?')
    reset.get_by_role('button', name='Keep editing').click()
    expect(name).to_have_value('Echo')
    assert len(writes) == 3
    button('Use my default').click()
    reset.get_by_role('button', name='Use account bot').click()
    expect(img).to_have_attribute('aria-label', 'Pixel the bot')
    assert writes[-1] == dict(revision=2, profile=None)
    assert not errors, errors
    tab.close()


with sync_playwright() as pw:
    for engine, width in [('chromium', 1330), ('webkit', 360)]:
        client = getattr(pw, engine).launch()
        exercise(client, width)
        client.close()
        print('PASS', engine, 'personal workspace bot, switching, retries, conflict, reset and account fallback')

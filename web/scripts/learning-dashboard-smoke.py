"""Personal dashboard. Only synthetic requests, including deliberately partial failures."""
import os
from datetime import date, timedelta
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
assert urlparse(base).hostname in {'localhost', '127.0.0.1'}
room = '10000000-0000-4000-8000-000000000001'
other = '10000000-0000-4000-8000-000000000002'
root = '/app/space/' + room
api = '/api/spaces/' + room


def exercise(browser, width, owner):
    page = browser.new_page(viewport={'width': width, 'height': 905}, reduced_motion='reduce', service_workers='block')
    page.route_web_socket('**/*', lambda socket: None)
    page.add_init_script("localStorage.setItem('set_token', 'test-only')")
    page.add_init_script("localStorage.setItem('set_theme', '" + ('light' if owner else 'dark') + "')")
    errors, writes, requests = [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    user = dict(id='student', name='Casey', email='casey@example.invalid', onboarding=dict(welcomed=True))
    spaces = [dict(id=room, name='Robotics lab', role='owner' if owner else 'viewer', kind='team', permissions=[]),
              dict(id=other, name='Study group', role='viewer', kind='team', permissions=[])]
    path = dict(id='lesson', title='Building a rover', due_date=(date.today() + timedelta(days=1)).isoformat(),
                done=2, total=5, nextPageId='gears', nextPageTitle='Gear ratios', nextIndex=2)
    days = [dict(day=(date.today() - timedelta(days=6-i)).isoformat(), lessons=n, submissions=int(i in (1, 4)))
            for i, n in enumerate([0, 3, 0, 1, 2, 0, 0])]
    pages = [dict(id=key, title=title, parent_id=None) for key, title in [
        ('mount', 'Mounting the motor'), ('wires', 'Wiring the controller'), ('lab', 'Lab access'),
        ('tools', 'Workshop tools'), ('old', 'Earlier edition')]]
    evidence = dict(
        mount=dict(source='quizzes', state='decaying', signals=dict(quizzes=dict(graded=1, bestRatio=0.4))),
        wires=dict(source='paths', state='learning', signals=dict(paths=dict(done=1))),
        lab=dict(source='procedure', state='learning', signals=dict(procedure=dict(assigned=True, releaseId='new',
                 number=2, acknowledged=True, assessed=True, immediate=dict(correct=4, total=5)))),
        tools=dict(source='checkpoints', state='mastered', signals=dict(checkpoints=dict(passed=2, total=2))),
        old=dict(source='procedure', state='untested', history=dict(mastered=1), signals=dict(procedure=dict(assigned=False))))
    state = dict(fail=False)

    def transport(route):
        req, url = route.request, urlparse(route.request.url)
        if url.netloc != urlparse(base).netloc:
            return route.abort()
        p = url.path
        if not p.startswith('/api/'):
            return route.continue_()
        requests.append(p)
        if req.method != 'GET':
            writes.append((req.method, p))
        if state['fail'] and p in {api + '/procedure-tasks', api + '/mastery', api + '/learning-week'}:
            return route.fulfill(status=503)
        if p == api + '/mytasks':
            return route.fulfill(json=dict(tasks=[], paths=[path], completedToday=0))
        if p == api + '/mastery':
            return route.fulfill(json=dict(mastery=evidence))
        if p == api + '/learning-week':
            assert 'zone=' in url.query
            return route.fulfill(json=dict(days=days))
        library = p.startswith(api + '/')
        return route.fulfill(json=dict(user=user, spaces=spaces, settings=dict(surfaces=dict(paths=library)),
            pages=pages if library else [], activities=[], tasks=[], notifications=[], notebooks=[], subjects=[],
            databases=[], providers=[], presets=[], available=False, agents=dict(set_guide={})))

    page.route('**/*', transport)
    page.goto(base + root + '/learning', wait_until='domcontentloaded')
    main = page.locator('main')
    expect(main.get_by_role('link', name='Resume Gear ratios')).to_have_attribute('href',
        root + '/page/gears?path=lesson&step=2', timeout=45000)
    expect(main.get_by_role('link').filter(has_text='Lab access')).to_have_attribute('href', root + '/tasks?release=new')
    expect(main).not_to_contain_text('Earlier edition')
    expect(main).to_contain_text('6 lessons · 2 submissions')
    goal = main.get_by_label('Study goal on this device')
    goal.select_option('3')
    expect(main).to_contain_text('Goal met')
    assert main.evaluate('e => e.scrollWidth <= e.clientWidth + 1')
    if folder := os.environ.get('SET_DESIGN_SCREENSHOTS'):
        Path(folder).mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(Path(folder) / ('study-' + str(width) + '.png')), animations='disabled')
    main.get_by_role('group', name='Lessons and submissions by day').get_by_role('button').nth(1).click()
    expect(main).to_contain_text('3 lessons · 1 submission')
    main.get_by_role('button', name='Needs review 1').click()
    expect(main).to_contain_text('Mounting the motor')
    expect(main).not_to_contain_text('Lab access')
    main.get_by_role('button', name='Mastered 1').click()
    expect(main).to_contain_text('Workshop tools')
    expect(main).not_to_contain_text('Mounting the motor')
    page.reload(wait_until='domcontentloaded')
    expect(goal).to_have_value('3', timeout=30000)
    state['fail'] = True
    page.reload(wait_until='domcontentloaded')
    expect(main.get_by_role('alert')).to_have_count(3, timeout=30000)
    expect(main).not_to_contain_text('All caught up')
    expect(main).not_to_contain_text('No assigned work')
    state['fail'] = False
    for _ in range(3):
        main.get_by_role('button', name='Retry', exact=True).first.click()
    expect(main).to_contain_text('Goal met')
    expect(main).to_contain_text('Workshop tools')
    expect(main).to_contain_text('Resume Gear ratios')
    user['id'] = 'another-student'
    page.reload(wait_until='domcontentloaded')
    expect(goal).to_have_value('0', timeout=30000)
    page.goto(base + '/app/space/' + other + '/learning', wait_until='domcontentloaded')
    expect(main).to_contain_text('Learning Paths is off', timeout=30000)
    expect(main).not_to_contain_text('Lab access')
    assert not any(other in p and p.endswith(('/learning-week', '/mastery', '/mytasks')) for p in requests)
    assert not writes, writes
    assert not errors, errors
    page.close()


with sync_playwright() as pw:
    for engine, width, owner in [('chromium', 1340, True), ('webkit', 390, False)]:
        client = getattr(pw, engine).launch()
        exercise(client, width, owner)
        client.close()
        print('PASS', engine, 'My learning, exact links, goal isolation, retries and disabled paths')

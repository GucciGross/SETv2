"""Exercise the review plan and ten-minute retry with synthetic responses."""
import os
import re
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qsl, urlparse

from playwright.sync_api import expect, sync_playwright
from training_fixture import serve_training_read

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a disposable loopback Vite server')
space = '10000000-0000-4000-8000-000000000001'
course = '20000000-0000-4000-8000-000000000001'
other = '20000000-0000-4000-8000-000000000002'
desk = '30000000-0000-4000-8000-000000000001'
root = f'/app/space/{space}'
endpoint = f'/api/spaces/{space}/practice/plan'
private = 'LearnerDraftStaysInThisTab'
now = datetime.now(timezone.utc)
items = [{
    'pathId': course if i < 3 else other, 'pathTitle': 'Reception' if i < 3 else 'Filing',
    'index': i if i < 3 else i - 3, 'pageId': desk if i in (0, 2) else f'30000000-0000-4000-8000-{i + 1:012}',
    'pageTitle': 'Front desk' if i in (0, 2) else f'Station {i}',
    'question': f'Where do you file form {i}?', 'answer': f'Reference answer for form {i}.',
    'dueAt': (now + timedelta(hours=i - 1.5)).isoformat(timespec='milliseconds'), 'ready': i < 2,
    'lastRating': 'again' if i == 2 else 'good' if i else None,
} for i in range(21)]


def exercise(browser, mobile):
    page = browser.new_page(viewport={'width': 320 if mobile else 1200, 'height': 840},
                            is_mobile=mobile, has_touch=mobile, service_workers='block', reduced_motion='reduce')
    page.add_init_script("localStorage.setItem('set_token', 'fixture-only')")
    page.route_web_socket('**/*', lambda socket: None)
    errors, requests = [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    offline = True

    def transport(route):
        req, url = route.request, urlparse(route.request.url)
        if private in req.url or private.encode() in (req.post_data_buffer or b''):
            errors.append('A private answer left the session')
        if url.netloc != urlparse(base).netloc:
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.continue_()
        if serve_training_read(route, url, space):
            return
        if req.method != 'GET':
            errors.append((req.method, url.path))
        if url.path == endpoint:
            query = dict(parse_qsl(url.query))
            requests.append(query)
            if offline:
                return route.fulfill(status=503, json={'error': 'Temporarily unavailable'})
            rows = [item for item in items if not query.get('path') or item['pathId'] == query['path']]
            again = [item for item in rows if item['lastRating'] == 'again']
            offset = (int(query.get('page', '1')) - 1) * 20
            visible = again if query.get('filter') == 'again' else rows
            result = {'total': len(rows), 'again': len(again), 'due': sum(item['ready'] for item in rows),
                      'items': visible[offset:offset + 20]}
            if query.get('path') == course:
                result['path'] = {'id': course, 'title': 'Reception'}
            return route.fulfill(json=result)
        route.fulfill(json={
            'user': {'id': 'learner', 'name': 'Learner', 'email': 'learner@example.invalid',
                     'onboarding': {'welcomed': True}, 'mascot': {'enabled': False}},
            'spaces': [{'id': space, 'name': 'Workshop', 'kind': 'team', 'role': 'viewer'}],
            'settings': {'surfaces': {'paths': True}}, 'paths': [], 'tasks': [], 'completedToday': 0,
            'practice': {'due': 2, 'upcoming': 19, 'nextDueAt': items[2]['dueAt']},
            'pages': [], 'activities': [], 'databases': [], 'notebooks': [], 'subjects': [], 'notifications': [],
            'providers': [], 'presets': [], 'available': False, 'agents': {'set_guide': {'name': 'set_guide'}},
        })

    page.route('**/*', transport)
    page.goto(base + root + '/tasks', wait_until='domcontentloaded', timeout=60000)
    plan = page.get_by_role('link', name='Review plan')
    expect(plan).to_have_attribute('href', root + '/practice?view=plan', timeout=60000)
    plan.press('Enter')
    retry = page.get_by_role('button', name='Retry', exact=True)
    expect(retry).to_be_visible()
    offline = False
    retry.press('Enter')
    expect(page.get_by_role('heading', name='Review plan')).to_be_visible()
    schedule = page.get_by_role('button', name=re.compile('^Schedule'))
    again = page.get_by_role('button', name=re.compile('^Rated Again'))
    expect(schedule).to_contain_text('21')
    expect(again).to_contain_text('1')
    expect(page.get_by_role('button', name='Rehearse 20 questions')).to_be_visible()
    expect(page.get_by_text('Reference answer', exact=False)).to_have_count(0)
    page.get_by_role('button', name='Next page').press('Enter')
    expect(page.get_by_text(items[-1]['question'])).to_be_visible()
    assert requests[-1].get('page') == '2'
    page.get_by_role('button', name='Previous page').press('Enter')
    expect(page.get_by_text(items[0]['question'])).to_be_visible()

    page.goto(base + root + f'/practice?path={course}&view=plan', wait_until='domcontentloaded', timeout=60000)
    expect(schedule).to_contain_text('3', timeout=60000)
    expect(page.get_by_role('link', name='Practice now')).to_have_attribute('href', root + f'/practice?path={course}')
    for step in (0, 2):
        link = page.locator(f'a[href="{root}/page/{desk}?path={course}&step={step}"]')
        expect(link).to_contain_text('Front desk')
    assert page.locator('[data-scroll-root]').evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    again.tap() if mobile else again.press('Space')
    rehearse = page.get_by_role('button', name='Rehearse 1 question', exact=True)
    expect(rehearse).to_be_enabled()
    expect(again).to_have_attribute('aria-pressed', 'true')
    assert requests[-1].get('path') == course and requests[-1].get('filter') == 'again'
    expect(page.get_by_text(items[0]['question'])).to_have_count(0)
    rehearse.press('Enter')
    expect(page.get_by_role('heading', name=items[2]['question'])).to_be_focused()
    expect(page.get_by_text(items[2]['answer'])).to_have_count(0)
    page.get_by_role('textbox', name='Your answer').fill(private)
    page.get_by_role('button', name='Show answer').press('Enter')
    expect(page.get_by_text(items[2]['answer'])).to_be_visible()
    assert private not in page.evaluate('JSON.stringify([localStorage, sessionStorage])')
    with page.expect_response(lambda res: urlparse(res.url).path == endpoint):
        page.get_by_role('button', name='End session').press('Enter')
    expect(rehearse).to_be_enabled()
    expect(rehearse).to_be_focused()
    assert requests[-1].get('path') == course and requests[-1].get('filter') == 'again'
    expect(page.get_by_text(private)).to_have_count(0)
    expect(page.get_by_text('Reference answer', exact=False)).to_have_count(0)
    assert not errors, errors

    # Only the scheduled queue accepts ratings. Two steps share one page, and
    # the one rated Again comes back with a new version ten minutes later.
    saved = []
    due = now + timedelta(minutes=10)
    tomorrow = now + timedelta(days=1)

    def rate(route):
        saved.append(route.request.post_data_json)
        when = due if saved[-1]['rating'] == 'again' else tomorrow
        route.fulfill(json={'dueAt': when.isoformat()})

    def queue(route):
        if not saved:
            rows = [(0, 'a'), (2, 'b')]
        elif len(saved) == 2 and page.evaluate('Date.now()') >= due.timestamp() * 1000:
            rows = [(0, 'c')]
        else:
            rows = []
        when = due if len(saved) == 2 else tomorrow
        route.fulfill(json={
            'path': {'id': course, 'title': 'Reception'}, 'due': len(rows),
            'upcoming': 2 - len(rows), 'nextDueAt': when.isoformat() if saved else None,
            'cards': [{**items[i], 'version': version, 'intervals': {'again': 10, 'good': 1440, 'easy': 4320}}
                      for i, version in rows],
        })

    page.clock.install(time=now)
    page.route(f'**/api/paths/{course}/practice', rate)
    page.route(f'**/api/spaces/{space}/practice?path={course}', queue)
    page.route(f'**/api/paths/{course}', lambda route: route.fulfill(status=404, json={}))
    page.get_by_role('link', name='Practice now').press('Enter')
    for i, choice in [(0, 'again'), (2, 'easy'), (0, 'good')]:
        expect(page.get_by_role('heading', name=items[i]['question'])).to_be_focused()
        page.get_by_role('button', name='Show answer').press('Enter')
        page.get_by_role('button', name=re.compile('^' + choice, re.I)).press('Enter')
        if choice == 'again':
            receipt = page.get_by_role('status').filter(has_text='Review saved')
            expect(receipt).to_contain_text('Front desk (step 1)')
            expect(receipt.locator('time')).to_have_attribute('datetime', due.isoformat())
            expect(receipt).to_be_visible()
            expect(page.get_by_text(items[0]['answer'])).to_have_count(0)
            assert page.locator('[data-scroll-root]').evaluate('el => el.scrollWidth <= el.clientWidth + 1')
        if choice == 'easy':
            revisit = page.get_by_role('link', name='Revisit questions rated Again')
            expect(revisit).to_have_attribute('href', root + f'/practice?path={course}&view=plan&filter=again')
            expect(page.locator('dd')).to_have_text(['1', '0', '1'])
            page.clock.fast_forward(601_000)

    expect(page.get_by_role('link', name='Review plan')).to_have_attribute('href', root + f'/practice?path={course}&view=plan')
    expect(revisit).to_have_count(0)
    expect(page.locator('dd')).to_have_text(['0', '1', '1'])
    expect(page.get_by_text('2 reviewed · 0 due')).to_be_visible()
    # Re-reviewing step 1 replaces its earlier review time, even when two steps share a page.
    summary = page.get_by_text('Review times for this session')
    summary.press('Enter')
    recap = page.get_by_role('region', name='You’re caught up on this path').get_by_role('listitem')
    expect(recap).to_have_count(2)
    for step in (1, 3):
        entry = recap.filter(has_text=f'Step {step} · Front desk')
        expect(entry.locator('time')).to_have_attribute('datetime', tomorrow.isoformat())
        expect(entry).to_be_visible()
    assert [(row['index'], row['version'], row['rating']) for row in saved] == [
        (0, 'a', 'again'), (2, 'b', 'easy'), (0, 'c', 'good')]
    assert not errors, errors
    page.close()


with sync_playwright() as p:
    for engine in [p.chromium, p.webkit]:
        executable = os.environ.get('SET_BROWSER_EXECUTABLE') if engine == p.chromium else None
        browser = engine.launch(executable_path=executable)
        exercise(browser, engine == p.webkit)
        browser.close()
        print('PASS', engine.name, 'review plan, retry, pagination, scoped rehearsal and local answers')

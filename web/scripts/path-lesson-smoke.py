"""Exercise PageView on real lesson URLs. Only synthetic API and socket traffic is allowed."""
import os
import re
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a disposable loopback Vite server')
space = '10000000-0000-4000-8000-000000000001'
course = '20000000-0000-4000-8000-000000000001'
intro = '30000000-0000-4000-8000-000000000001'
lab = '30000000-0000-4000-8000-000000000002'
missing = '30000000-0000-4000-8000-000000000003'
pages = [{'id': intro, 'title': 'Orientation'}, {'id': lab, 'title': 'Lab checklist'}]
path = {
    'id': course, 'space_id': space, 'title': 'First week',
    'items': [{'pageId': intro, 'note': 'Read before your first shift.',
               'recall': {'question': 'When?', 'answer': 'Before your first shift.'}}, {'pageId': missing},
              {'pageId': lab}, {'pageId': intro, 'note': 'Review the introduction.'}],
}
plain = f'{base}/app/space/{space}/page/{intro}'
start = f'{plain}?path={course}&step=0'
edition = '40000000-0000-4000-8000-000000000001'
approved = f'/app/space/{space}/paths?path={course}&edition={edition}'


def exercise(browser, role, width):
    page = browser.new_page(viewport={'width': width, 'height': 844}, reduced_motion='reduce', service_workers='block')
    errors, writes, waiting, progress = [], [], [], []
    task_reads = []
    tasks_offline = True
    unavailable = True
    opening = True
    steps = (0, 3) if role == 'viewer' else (0,)
    detail = path
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.add_init_script("localStorage.setItem('set_token', 'fixture-only')")
    page.route_web_socket('**/*', lambda socket: None)

    def transport(route):
        request = route.request
        url = urlparse(request.url)
        if url.netloc != urlparse(base).netloc:
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.continue_()
        if opening and request.method not in ('GET', 'HEAD', 'OPTIONS'):
            errors.append(f'Opening a lesson triggered {request.method} {url.path}')
        if url.path == f'/api/spaces/{space}/mytasks':
            assert request.method == 'GET'
            task_reads.append(url.path)
            if tasks_offline:
                return route.fulfill(status=503, json={'error': 'Offline'})
            return route.fulfill(json={'tasks': [], 'paths': [
                dict(id='next', title='Check stock', done=0, total=1, nextPageId=lab, nextPageTitle='Lab checklist', nextIndex=0)]})
        if url.path == f'/api/spaces/{space}/procedure-tasks':
            assert request.method == 'GET'
            return route.fulfill(json={'tasks': []})
        if url.path == f'/api/paths/{course}/progress':
            assert request.method == 'POST'
            writes.append(request.post_data_json)
            waiting.append(route)
            return
        if url.path == f'/api/paths/{course}':
            if unavailable:
                return route.fulfill(status=503, json={'error': 'Offline'})
            return route.fulfill(json={'path': detail, 'progress': progress})
        if url.path.endswith('/editions/' + edition):
            return route.fulfill(json={'edition': dict(id=edition, number=1, procedureState='current', assignment=None,
                receipts=[], snapshot=dict(title='Approved edition', lessons=[dict(title='Lab', markdown='Use cart A.')]))})
        if url.path.endswith('/checkpoints/0/run'):
            # The first occurrence of this page is already complete.
            progress.append({'item_index': 3, 'done': True})
            return route.fulfill(json={'run': {'passed': True, 'logs': []}, 'allPassed': True, 'pathsTicked': [course]})
        for item in pages:
            if url.path == '/api/pages/' + item['id']:
                data = {**item, 'space_id': space, 'markdown': 'Prepare for your first shift.', 'updated_at': '2026-01-12'}
                if item['id'] == lab:
                    data.update(dict(workingCopy=True, editionUrl=approved) if role == 'viewer' else dict(superseded=True))
                if item['id'] == intro:
                    data['lessons'] = [{'pathId': course, 'title': path['title'], 'index': i, 'total': 4,
                                        'assigned': role == 'viewer', 'done': False} for i in steps]
                return route.fulfill(json={'page': data})
        route.fulfill(json={
            'user': {'id': 'reader', 'name': 'Reader', 'email': 'reader@example.invalid',
                     'onboarding': {'welcomed': True}, 'mascot': None if role == 'viewer' else {'enabled': False}},
            'spaces': [{'id': space, 'name': 'Course', 'kind': 'team', 'role': role}],
            'pages': pages, 'settings': {'surfaces': {'paths': True}}, 'activities': [], 'total': 0,
            'checkpoints': [{'index': 0, 'title': 'Review', 'passed': False, 'attempts': 0, 'code': 'true', 'expect': 'true'}],
            'backlinks': [], 'outgoing': [], 'mentions': [], 'comments': [], 'notebooks': [], 'databases': [],
            'subjects': [], 'notifications': [], 'providers': [], 'presets': [], 'members': [], 'available': False,
            'agents': {'set_guide': {'name': 'set_guide', 'description': 'Guide'}}, 'version': '1.0',
        })

    page.route('**/*', transport)
    content = page.get_by_text('Prepare for your first shift.', exact=True)
    choices = page.locator('details > summary').filter(has_text='Choose a lesson')
    links = page.get_by_role('link', name=re.compile('Open lesson'))
    page.goto(f'{base}/app/space/{space}/page/{lab}', wait_until='domcontentloaded', timeout=60000)
    expect(content).to_be_visible(timeout=60000)
    expect(choices).to_have_count(0)
    expect(links).to_have_count(0)
    notice = page.get_by_role('link', name='Open approved edition')
    if role == 'viewer':
        expect(page.get_by_text('This working copy differs', exact=False)).to_be_visible()
        expect(notice).to_have_attribute('href', approved)
        notice.click()
        expect(page.get_by_role('article')).to_contain_text('Use cart A.')
        expect(page.get_by_role('button', name='Acknowledge lesson 1')).to_have_count(0)
    else:
        expect(page.get_by_text('This page is superseded.', exact=False)).to_be_visible()
        expect(notice).to_have_count(0)

    page.goto(plain, wait_until='domcontentloaded')
    expect(content).to_be_visible()
    expect(notice).to_have_count(0)
    if len(steps) > 1:
        expect(choices).to_have_text('Choose a lesson (2)')
        choices.press('Enter')
    else:
        expect(choices).to_have_count(0)
    expect(links).to_have_count(len(steps))
    for position, i in enumerate(steps):
        link = links.nth(position)
        expect(link).to_have_accessible_name(re.compile(rf'First week Step {i + 1} of 4'))
        expect(link).to_have_attribute('href', f'/app/space/{space}/page/{intro}?path={course}&step={i}')
    assert page.locator('[data-scroll-root]').evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    links.first.press('Enter')
    expect(page).to_have_url(start)
    retry = page.get_by_role('button', name='Retry', exact=True)
    expect(retry).to_be_visible(timeout=60000)
    expect(page.locator('[data-copilot-popup]')).to_have_count(0)
    unavailable = False
    retry.press('Enter')
    bar = page.get_by_role('region', name='Learning path', exact=True)
    expect(bar.get_by_text('Step 1 of 4')).to_be_visible()
    expect(bar.get_by_text('Read before your first shift.')).to_be_visible()
    expect(content).to_be_visible()
    expect(links).to_have_count(0)
    expect(page.get_by_role('textbox', name='Page title')).to_have_count(1 if role == 'editor' else 0)
    comments = page.get_by_role('button', name='Comments')
    comments.click()
    expect(page.get_by_text('No comments yet.')).to_be_visible()
    expect(page.get_by_role('textbox', name='Add a comment')).to_have_count(1 if role == 'editor' else 0)
    comments.click()
    assert bar.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    back = bar.get_by_role('link', name='Back to First week')
    expect(back).to_have_attribute('href', f'/app/space/{space}/paths#{course}')
    back.press('Tab')
    mark = bar.get_by_role('button', name='Mark complete')
    expect(mark).to_be_focused()
    meter = bar.get_by_role('progressbar', name='First week')
    expect(meter).to_have_attribute('aria-valuemax', '4')
    expect(meter).to_have_attribute('aria-valuenow', '0')

    # A repeated page is a separate lesson. The map may navigate only to
    # available pages, without writing progress or treating the first as done.
    toggle_map = bar.get_by_role('button', name=re.compile('Lesson map'))
    trail = bar.get_by_role('navigation', name='Lesson map')
    toggle_map.press('Enter')
    expect(trail).to_be_visible()
    stops = trail.get_by_role('listitem')
    expect(stops).to_have_count(4)
    expect(stops.nth(0).locator('[aria-current="step"]')).to_be_visible()
    expect(stops.nth(1)).to_contain_text('Page unavailable')
    expect(stops.nth(1).get_by_role('link')).to_have_count(0)
    expect(stops.nth(3).get_by_role('link')).to_have_attribute('href', f'/app/space/{space}/page/{intro}?path={course}&step=3')
    assert trail.get_by_role('img').count() == 0
    assert bar.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    if role == 'viewer':
        trail.get_by_role('button', name='Later steps').click()
        expect(stops.nth(3)).to_be_in_viewport(ratio=0.95)
        trail.get_by_role('button', name='Current step').click()
        expect(stops.first).to_be_in_viewport(ratio=0.95)
    else:
        expect(trail.locator('svg[role="img"]')).to_have_count(0)
    stops.nth(2).get_by_role('link').press('Escape')
    expect(trail).to_have_count(0)
    expect(toggle_map).to_be_focused()

    toggle_map.press('Enter')
    stops.nth(3).get_by_role('link').click()
    expect(bar.get_by_text('Review the introduction.')).to_be_visible()
    expect(toggle_map).to_have_attribute('aria-expanded', 'false')
    toggle_map.click()
    expect(stops.nth(3).locator('[aria-current="step"]')).to_be_in_viewport(ratio=0.95)
    stops.first.get_by_role('link').click()
    expect(page).to_have_url(start)
    expect(bar.get_by_text('Read before your first shift.')).to_be_visible()
    expect(meter).to_have_attribute('aria-valuenow', '0')
    # Keep the POST open. No optimistic progress or automatic navigation.
    assert not writes and not errors, errors
    opening = False
    before = mark.bounding_box()
    with page.expect_request('**/progress'):
        mark.press('Enter')
    expect(mark).to_be_disabled()
    expect(bar.get_by_role('status')).to_have_text('Saving progress…')
    next_link = bar.get_by_role('link', name='Next lesson Lab checklist')
    practice = bar.get_by_role('link', name='Practice this path', exact=True)
    expect(practice).to_have_count(0)
    expect(next_link).to_have_count(0)
    expect(meter).to_have_attribute('aria-valuenow', '0')
    waiting.pop().fulfill(status=503, json={'error': 'Offline'})
    expect(bar.get_by_role('alert')).to_contain_text('Could not confirm progress')
    milestone = page.get_by_role('complementary', name='Learning milestone')
    expect(milestone).to_have_count(0)
    expect(meter).to_have_attribute('aria-valuenow', '0')
    assert retry.bounding_box() == before, 'Retry moved away from the original action'
    with page.expect_request('**/progress'):
        retry.click()
    assert writes == [{'itemIndex': 0, 'pageId': intro, 'done': True}] * 2, writes
    progress.append({'item_index': 0, 'done': True})
    waiting.pop().fulfill(json={'ok': True})
    expect(bar.get_by_role('status')).to_have_text('Step complete')
    expect(page).to_have_url(start)
    expect(meter).to_have_attribute('aria-valuenow', '1')
    assert meter.evaluate("el => !el.getAnimations({subtree: true}).length")
    expect(next_link).to_have_attribute('href', f'/app/space/{space}/page/{lab}?path={course}&step=2')
    expect(practice).to_have_attribute('href', f'/app/space/{space}/practice?path={course}')
    expect(next_link.locator('svg[role=img]')).to_have_count(1 if role == 'viewer' else 0)
    assert not task_reads, 'Do not refresh all assignments for an intermediate step'

    with page.expect_request('**/progress'):
        bar.get_by_role('button', name='Undo completion').click()
    assert writes[-1] == {'itemIndex': 0, 'pageId': intro, 'done': False}
    waiting.pop().fulfill(status=409, json={'error': 'Step changed'})
    refresh = page.get_by_role('button', name='Refresh path')
    expect(refresh).to_be_visible()
    if role == 'editor':
        # A different path, workspace or page at this index must never expose a progress action.
        for detail in [{**path, 'space_id': 'other'}, {**path, 'id': 'other'}, {**path, 'items': [{'pageId': lab}]}]:
            with page.expect_response(f'**/api/paths/{course}'):
                page.reload(wait_until='domcontentloaded')
            expect(page.get_by_text('Loading lesson progress…')).to_have_count(0)
            expect(bar).to_have_count(0)
        assert len(writes) == 3
    else:
        # Reload picks up the missing page's completion from another session.
        progress.append({'item_index': 1, 'done': True})
        refresh.click()
        next_link.click()
        expect(bar.get_by_text('Step 3 of 4')).to_be_visible()
        with page.expect_request('**/progress'):
            mark.click()
        assert writes[-1] == {'itemIndex': 2, 'pageId': lab, 'done': True}
        progress.append({'item_index': 2, 'done': True})
        waiting.pop().fulfill(json={'ok': True})
        bar.get_by_role('link', name='Next lesson Orientation').click()
        expect(bar.get_by_text('Step 4 of 4')).to_be_visible()
        expect(bar.get_by_text('Review the introduction.')).to_be_visible()
        expect(mark).to_be_visible()
        page.locator('#page-checkpoints summary').click()
        page.locator('#page-checkpoints').get_by_role('button', name='run').click()
        expect(bar.get_by_role('status')).to_have_text('Path complete')
        expect(meter).to_have_attribute('aria-valuenow', '4')
        assert len(writes) == 4, 'Checkpoint completion must not cause a second write'
        expect(milestone).to_contain_text('You passed every checkpoint')
        expect(milestone).to_contain_text('Couldn’t check your tasks')
        tasks_offline = False
        milestone.get_by_role('button', name='Try again').click()
        expect(milestone.get_by_role('link')).to_have_attribute('href', f'/app/space/{space}/page/{lab}?path=next&step=0')
        milestone.get_by_role('button', name='Dismiss milestone').click()
        expect(milestone).to_have_count(0)
        assert len(writes) == 4 and len(task_reads) >= 2
        page.reload(wait_until='domcontentloaded')
        expect(bar.get_by_role('status')).to_have_text('Path complete')
        expect(milestone).to_have_count(0)
    assert not errors, errors
    page.close()


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    exercise(browser, 'viewer', 375)
    exercise(browser, 'editor', 1280)
    browser.close()
    print('PASS direct page lessons, lesson navigation, roles, retries, stale links and checkpoint completion')

"""Run the real My Tasks screen with synthetic page revisions and assignments."""
import os
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173')
assert urlparse(base).hostname in {'localhost', '127.0.0.1'}, 'Disposable loopback only'
fixture = base + '/scripts/fixtures/copilot-controls.html?tasks=1'
space = '10000000-0000-4000-8000-000000000001'
page_id = '20000000-0000-4000-8000-000000000002'
workspace = f'/app/space/{space}'
assignment = {'id': 'course', 'title': 'First week', 'due_date': None, 'done': 1, 'total': 2,
              'nextPageId': page_id, 'nextPageTitle': 'Lab notes', 'nextIndex': 1}
started = {'id': 'writing', 'title': 'Report writing', 'due_date': None, 'done': 2, 'total': 4,
           'nextPageId': 'report', 'nextPageTitle': 'First report', 'nextIndex': 2}
task = {'pageId': page_id, 'pageTitle': 'Lab notes', 'text': 'Check supplies', 'index': 1, 'revision': 'a' * 32}
other = {**task, 'text': 'Log readings', 'index': 2}

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    pending, writes, errors = {}, [], []

    def transport(route):
        path = urlparse(route.request.url).path
        if path == f'/api/spaces/{space}/mytasks':
            if 'list' not in pending:
                pending['list'] = route
                return
            tasks = [task, other] if len(writes) < 3 else [{**task, 'text': 'Restock supplies', 'revision': 'c' * 32}]
            route.fulfill(json={'paths': [assignment], 'tasks': tasks, 'completedToday': 1})
        elif path == f'/api/spaces/{space}/mytasks/toggle' and route.request.method == 'POST':
            writes.append(route.request.post_data_json)
            if len(writes) == 1:
                pending['toggle'] = route
                return
            if len(writes) == 2:
                route.fulfill(json={'ok': True, 'revision': task['revision']})
            else:
                route.fulfill(status=409, json={'error': 'Page changed'})
        elif path == f'/api/spaces/{space}/mytasks/checklists':
            assert route.request.method == 'GET'
            if 'checklists' not in pending:
                pending['checklists'] = True
                return route.fulfill(status=503)
            if 'offset=5' in route.request.url:
                return route.fulfill(json=dict(items=[dict(requestId='older', summary='Pack kits', total=2, done=2)], more=False))
            route.fulfill(json=dict(items=[dict(requestId='first', summary='Order supplies', total=4, done=2)], more=True))
        elif path.endswith('/paths'):
            route.fulfill(json={'paths': [{**assignment, 'space_id': space, 'items': [{'pageId': 'intro'}, {'pageId': page_id}],
                                          'assignees': ['tester'], 'done_indices': [0], 'can_edit_steps': False}]})
        else:
            route.fulfill(json={'pages': [{'id': page_id, 'title': 'Lab notes'}], 'settings': {'surfaces': {'paths': True}},
                                'activities': [], 'total': 0, 'notebooks': [], 'databases': [], 'subjects': [],
                                'notifications': [], 'providers': [], 'presets': [], 'available': False})

    def session(width):
        page = browser.new_page(viewport={'width': width, 'height': 844}, reduced_motion='reduce')
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.route_web_socket('**/*', lambda socket: None)
        page.route('**/*', lambda route: route.continue_() if urlparse(route.request.url).netloc == urlparse(base).netloc
                   else route.abort())
        page.route('**/api/**', transport)
        return page

    editor = session(1280)
    with editor.expect_request('**/api/spaces/*/mytasks', timeout=60000):
        editor.goto(fixture, wait_until='domcontentloaded')
    expect(editor.get_by_text('Loading tasks…')).to_be_visible()
    pending['list'].fulfill(status=503, json={'error': 'Unavailable'})
    expect(editor.get_by_role('alert')).to_contain_text('Could not load tasks')
    editor.get_by_role('button', name='Retry', exact=True).click()
    tasks = editor.get_by_role('region', name='Page tasks')
    private = editor.get_by_role('region', name='Private checklists')
    expect(private).to_contain_text('Couldn’t load checklists.')
    private.get_by_role('button', name='Retry').press('Enter')
    expect(private.get_by_role('link', name='Order supplies 2 of 4 done')).to_have_attribute(
        'href', workspace + '/inbox?view=agents&requestId=first')
    private.get_by_role('button', name='More checklists').press('Enter')
    expect(private.get_by_role('link')).to_contain_text('Pack kits')
    private.get_by_role('button', name='Previous checklists').press('Enter')
    expect(private.get_by_role('link')).to_contain_text('Order supplies')
    search = tasks.get_by_role('searchbox', name='Filter by task or page')
    search.fill('nothing matches')
    expect(tasks.get_by_text('No tasks match this filter.')).to_be_visible()
    tasks.get_by_role('button', name='Clear filter').click()
    expect(search).to_be_focused()
    expect(search).to_have_value('')
    page_links = tasks.locator(f'a[href^="{workspace}/page/{page_id}"]')
    work_links = tasks.locator(f'a[href="{workspace}/work/new"]')
    expect(page_links).to_have_count(2)
    expect(work_links).to_have_count(2)
    expect(editor.get_by_role('region', name='Continue learning')).to_have_count(0)
    search.fill(' SuPplies ')
    expect(page_links).to_have_count(1)
    expect(work_links).to_have_count(1)
    expect(work_links).to_have_accessible_name('Track in Work · Check supplies')
    search.fill('lab notes')
    expect(page_links).to_have_count(2)
    expect(work_links).to_have_count(2)

    # An explicit task action may ask for guidance. It may never mark a
    # checkbox or send a custom plan when local search was selected.
    first, plans = [], []
    def connections(route):
        if not first:
            first.append(route)
            return
        route.fulfill(json=dict(mcpEnabled=True, connections=[dict(
            name='SET agent', id=page_id, native=True, canAssign=True, canPickUp=True,
            pickup=dict(id=space, mode='set', listening=False, provider='Study model'),
            questionKinds=['page'], searchIn='workspace')]))
    editor.route('**/api/spaces/*/mcp/mine', connections)
    ask = tasks.get_by_role('button', name='Ask about Check supplies')
    with editor.expect_request('**/api/spaces/*/mcp/mine'):
        ask.press('Enter')
    help_box = editor.get_by_role('dialog', name='Ask about this task')
    expect(help_box).to_contain_text('Checking connections…')
    first[0].fulfill(status=503)
    expect(help_box).to_contain_text('Couldn’t check your connections.')
    help_box.get_by_role('button', name='Retry', exact=True).press('Enter')
    terms = help_box.get_by_role('searchbox', name='Search pages and notebooks')
    expect(terms).to_have_value('supplies')
    terms.fill('lab supplies')
    help_box.get_by_role('button', name='Request a plan').click()
    expect(help_box).to_contain_text('Study model. Charges may apply.')
    help_box.get_by_role('textbox', name='Focus on').fill('Quantity')
    expect(help_box).to_contain_text('Keep the task open.')
    help_box.get_by_role('button', name='Find guidance').click()
    expect(terms).to_have_value('lab supplies')
    assert not writes and not plans
    def changed(route):
        plans.append(route.request.post_data_json['arguments'])
        route.fulfill(status=409, json=dict(error='Task changed'))
    editor.route('**/api/v1/spaces/*/tools/create_handoff', changed)
    help_box.get_by_role('button', name='Find passages').click()
    expect(help_box).to_contain_text('The task or connection changed.')
    assert len(plans) == 1 and plans[0]['instructions'] == 'lab supplies' and plans[0]['searchIn'] == 'workspace'
    assert 'questionSources' not in plans[0] and plans[0]['expectedTask'] == dict(pageId=page_id, revision='a' * 32, index=1)
    editor.route('**/api/spaces/*/mytasks', lambda route: pending.update(refresh=route), times=1)
    with editor.expect_request('**/api/spaces/*/mytasks'):
        help_box.get_by_role('button', name='Refresh My Tasks').click()
    expect(help_box).to_have_count(0)
    expect(ask).to_be_disabled()
    pending['refresh'].fulfill(json={'paths': [assignment], 'tasks': [task, other], 'completedToday': 1})
    expect(ask).to_be_enabled()
    expect(ask).to_be_focused()
    assert not writes
    editor.keyboard.press('Enter')
    expect(terms).to_have_value('supplies')
    editor.keyboard.press('Escape')
    expect(ask).to_be_focused()

    brief_path = f'**/api/v1/spaces/{space}/tools/prepare_my_tasks'
    def preview_brief(route):
        assert route.request.post_data_json == {'arguments': {}}
        if 'brief' not in pending:
            pending['brief'] = route
            return
        source = dict(kind='page', id=page_id, title='Supplies')
        lesson = 'Leave the labels behind the desk.'
        route.fulfill(json={'result': {'myTasksUrl': workspace + '/tasks', 'practiceKey': '1' * 64, 'practice': [
            dict(before='Leave the ', word='labels', after=' behind the desk.', source=source)], 'priorities': [
            dict(kind='page', title=task['text'], page=task['pageTitle'], due=None,
                 reference=dict(**source, url=f'{workspace}/page/{page_id}', excerpt=lesson),
                 url=f'{workspace}/page/{page_id}#task-1-' + task['revision'])]}})
    editor.route(brief_path, preview_brief)
    show_brief = editor.get_by_role('button', name='Task brief', exact=True)
    with editor.expect_request(brief_path):
        show_brief.press('Enter')
    brief = editor.get_by_role('dialog', name='Task brief')
    expect(brief).to_contain_text('Finding your next tasks')
    pending['brief'].fulfill(status=503)
    expect(brief.get_by_role('alert')).to_contain_text('Couldn’t load your task brief.')
    expect(brief.get_by_role('button', name='Watch task brief')).to_have_count(0)
    brief.get_by_role('button', name='Retry brief').press('Enter')
    expect(brief.get_by_role('link', name='Check supplies')).to_have_attribute(
        'href', f'{workspace}/page/{page_id}#task-1-' + task['revision'])
    expect(brief.get_by_role('link', name='Check agent access')).to_be_visible()
    expect(brief.get_by_role('button', name='Connect and watch')).to_have_count(0)
    editor.keyboard.press('Escape')
    expect(show_brief).to_be_focused()
    # The brief shortcut also works on My Tasks without a page reload.
    def open_shortcut(t):
        t.keyboard.press('Control+k')
        field = t.get_by_role('combobox', name='Search or run a command')
        field.fill('Task brief')
        field.press('Enter')
        panel = t.get_by_role('dialog', name='Task brief')
        expect(panel.get_by_role('link', name='Check supplies')).to_be_visible()
        return panel

    open_shortcut(editor).get_by_role('button', name='Close task brief').press('Enter')
    expect(brief).to_have_count(0)
    expect(show_brief).to_be_focused()
    assert not writes and len(plans) == 1
    complete = tasks.get_by_role('button', name='Complete Check supplies on Lab notes')
    undo = tasks.get_by_role('button', name='Undo')
    with editor.expect_request('**/mytasks/toggle'):
        complete.click()
    expect(complete).to_be_disabled()
    expect(undo).to_have_count(0)
    expect(tasks.get_by_text('2 open · 1 completed')).to_be_visible()
    pending['toggle'].fulfill(json={'ok': True, 'revision': 'b' * 32})
    expect(undo).to_be_focused()
    expect(tasks.get_by_text('1 open · 2 completed')).to_be_visible()
    undo.click()
    expect(complete).to_be_focused()
    expect(tasks.get_by_text('2 open · 1 completed')).to_be_visible()
    toggle = {'pageId': page_id, 'index': 1, 'checked': True, 'revision': task['revision']}
    assert writes == [toggle, {**toggle, 'checked': False, 'revision': 'b' * 32}], writes
    complete.click()
    expect(tasks.get_by_role('alert')).to_contain_text('The page changed')
    expect(complete).to_be_visible()
    tasks.get_by_role('button', name='Refresh').click()
    expect(tasks.get_by_role('link', name='Restock supplies Lab notes', exact=True)).to_have_attribute(
        'href', f'{workspace}/page/{page_id}#task-1-' + 'c' * 32)
    expect(complete).to_have_count(0)
    resume = editor.get_by_role('link', name='Resume Lab notes')
    expect(resume).to_have_attribute('href', f'{workspace}/page/{page_id}?path=course&step=1')
    meter = editor.get_by_role('progressbar', name=assignment['title'])
    expect(meter).to_have_attribute('aria-valuetext', '1 of 2 lessons complete')
    resume.click()
    expect(editor.locator('[data-fixture-route]')).to_contain_text(f'/page/{page_id}')
    editor.evaluate("window.controlsFixture.nextRun = 'my-tasks'")
    editor.evaluate("window.dispatchEvent(new CustomEvent('set:ask-copilot', {detail:'What should I do next?'}))")
    preview = editor.locator('[data-copilot-popup]').get_by_role('region', name='My Tasks')
    expect(preview).to_contain_text('1 assignment · 38 open tasks')
    expect(preview.get_by_role('link', name='Practice 2 questions')).to_have_attribute('href', f'{workspace}/practice')
    expect(preview.get_by_role('link', name='Review plan')).to_have_attribute('href', f'{workspace}/practice?view=plan')
    expect(preview.get_by_role('link', name='Resume Lab notes')).to_have_attribute(
        'href', f'{workspace}/page/{page_id}?path=30000000-0000-4000-8000-000000000003&step=1')
    expect(preview.get_by_role('heading', name='Continue learning')).to_be_visible()
    expect(preview.get_by_role('link', name='Resume Catalog basics')).to_have_attribute(
        'href', f'{workspace}/page/{page_id}?path=47777777-7777-4777-8777-777777777777&step=2')
    expect(preview.get_by_role('link', name='Restock supplies')).to_have_attribute('href', f'{workspace}/page/{page_id}')
    preview.get_by_role('link', name='Open My Tasks').click()
    expect(tasks.get_by_role('link', name='Restock supplies Lab notes', exact=True)).to_be_visible()
    editor.close()

    viewer = session(320)
    viewer.route('**/mytasks', lambda route: route.fulfill(json={
        'paths': [{**assignment, 'due_date': '2026-01-12'}], 'started': [started],
        'tasks': [{**task, 'text': 'Restock supplies'}], 'completedToday': 1,
    }))
    steps = dict(title='Opening the desk', version=space, checked=[], listed=False, revision=6,
                 previous=dict(total=3, done=2, listed=True), steps=['Read the sheet.', 'Check the slips.'],
                 before='## Before the shift\nFind the blue folder.', after='If it is missing, ask for a copy.')
    def step_changes(route):
        if 'steps' not in pending:
            pending['steps'] = route
            return
        if route.request.method == 'PUT':
            data = route.request.post_data_json
            assert data == dict(revision=6, version=space, listed=True, restart=True)
            steps.update(listed=True, revision=7)
            steps.pop('previous')
        route.fulfill(json=steps)
    viewer.route('**/mytasks/checklists?*', lambda route: route.fulfill(json=dict(items=[
        dict(pageId=page_id, summary=steps['title'], total=3, done=2, changed=True)], more=False)))
    viewer.route('**/mytasks/checklists/' + page_id, step_changes)
    saved = dict(revision=2, left=2)
    resumed, saves = [], []
    def saved_round(route):
        if route.request.method == 'GET':
            return route.fulfill(json=saved)
        assert route.request.method == 'PUT'
        saves.append(route.request.post_data_json)
        assert saves[-1] == dict(revision=2, remaining=[0])
        if len(saves) == 1:
            return route.abort()
        saved.update(revision=3, left=1)
        route.fulfill(json=saved)
    def resume_round(route):
        assert route.request.method == 'POST'
        resumed.append(route.request.post_data_json)
        if len(resumed) == 1:
            return route.fulfill(status=503)
        if resumed[-1] == dict(revision=3):
            return route.fulfill(status=409)
        assert resumed[-1] == dict(revision=2)
        source = dict(kind='page', id=page_id, title='Lab notes')
        route.fulfill(json=dict(remaining=[1, 0], sources=[source], cards=[
            dict(before='Collect the ', word='samples', after=' in the morning.', source=source),
            dict(before='Store the ', word='labels', after=' at the desk.', source=source),
        ]))
    viewer.route('**/mcp/practice/saved', saved_round)
    viewer.route('**/mcp/practice/resume', resume_round)
    viewer.goto(fixture + '&viewer=1', wait_until='domcontentloaded')
    readonly = viewer.get_by_role('region', name='Page tasks')
    expect(readonly.locator(f'a[href="{workspace}/work/new"]')).to_have_count(0)
    expect(readonly).to_be_visible()
    viewer.route(brief_path, preview_brief)
    reader_brief = open_shortcut(viewer)
    expect(reader_brief.get_by_role('button', name='Connect and watch')).to_have_count(0)
    expect(reader_brief.get_by_role('link', name='Check agent access')).to_have_count(0)
    start_round = reader_brief.get_by_role('button', name='Practice this brief 1 card · Ungraded')
    start_round.press('Enter')
    quick = viewer.get_by_role('dialog', name='Quick practice')
    expect(quick).to_contain_text('Leave the')
    quick.get_by_role('button', name='Show word').press('Enter')
    expect(quick.get_by_role('link', name='Open source Supplies')).to_have_attribute('href', workspace + '/page/' + page_id)
    viewer.keyboard.press('Escape')
    expect(start_round).to_be_focused()
    assert not saves and not resumed
    viewer.keyboard.press('Escape')
    expect(viewer.get_by_role('button', name='Task brief', exact=True)).to_be_focused()
    expect(readonly.get_by_role('link', name='Restock supplies')).to_have_attribute(
        'href', f'{workspace}/page/{page_id}#task-1-' + task['revision'])
    expect(readonly.get_by_role('button')).to_have_count(0)
    saved_area = viewer.get_by_role('region', name='Saved practice')
    resume_button = saved_area.get_by_role('button', name='Quick practice 2 cards left Resume')
    expect(resume_button).to_be_visible()
    assert saved_area.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    resume_button.press('Enter')
    practice = viewer.get_by_role('dialog', name='Quick practice')
    practice.get_by_role('button', name='Retry').press('Enter')
    expect(practice).to_contain_text('Store the')
    practice.get_by_role('textbox').fill('local guess')
    practice.get_by_role('button', name='Check word').press('Enter')
    practice.get_by_role('button', name='Next card').press('Enter')
    expect(practice).to_contain_text('Collect the')
    practice.get_by_role('button', name='Save and exit').press('Enter')
    expect(practice).to_contain_text('Couldn’t confirm the save')
    practice.get_by_role('button', name='Retry').press('Enter')
    expect(practice).to_have_count(0)
    saved_area.get_by_role('button', name='Quick practice 1 card left Resume').press('Enter')
    expect(practice.get_by_role('alert')).to_contain_text('A source changed')
    expect(practice.get_by_role('textbox')).to_have_count(0)
    viewer.keyboard.press('Escape')
    assert len(saves) == 2 and len(resumed) == 3
    personal = viewer.get_by_role('region', name='Private checklists')
    entry = personal.get_by_role('button', name='Opening the desk Page changed')
    with viewer.expect_request('**/mytasks/checklists/' + page_id):
        entry.press('Enter')
    modal = viewer.get_by_role('dialog', name='Page checklist')
    expect(modal).to_contain_text('Opening checklist…')
    pending['steps'].fulfill(status=503)
    modal.get_by_role('button', name='Retry').press('Enter')
    expect(modal).to_contain_text('Starting over replaces those marks.')
    expect(modal).to_contain_text('You finished 2 of 3 steps')
    expect(modal).to_contain_text('Find the blue folder.')
    expect(modal).to_contain_text(steps['after'])
    expect(modal.get_by_role('checkbox')).to_have_count(0)
    modal.get_by_role('button', name='Start over').press('Enter')
    expect(modal.get_by_role('checkbox').first).to_be_focused()
    expect(modal).to_contain_text(steps['after'])
    expect(modal).to_contain_text('0 of 2 done')
    assert modal.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    viewer.keyboard.press('Escape')
    expect(modal).to_have_count(0)
    expect(entry).to_be_focused()
    assigned = viewer.get_by_role('region', name='Assignments')
    expect(assigned.locator('time')).to_have_attribute('datetime', '2026-01-12')
    expect(assigned.get_by_role('link', name='Report writing')).to_have_count(0)
    learning = viewer.get_by_role('region', name='Continue learning')
    expect(learning.get_by_role('link', name='Report writing')).to_have_attribute('href', f'{workspace}/paths#writing')
    expect(learning.get_by_text('2/4 complete')).to_be_visible()
    expect(learning.locator('time')).to_have_count(0)
    expect(learning.get_by_role('link', name='Resume First report')).to_have_attribute(
        'href', f'{workspace}/page/report?path=writing&step=2')
    assert learning.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    outline = assigned.get_by_role('link', name='First week')
    expect(outline).to_have_attribute('href', f'{workspace}/paths#course')
    outline.click()
    expect(viewer.get_by_role('region', name='First week')).to_be_focused()
    viewer.evaluate("window.controlsFixture.nextRun = 'my-tasks-upcoming'")
    viewer.evaluate("window.dispatchEvent(new CustomEvent('set:ask-copilot', {detail:'What is my review schedule?'}))")
    preview = viewer.locator('[data-copilot-popup]').get_by_role('region', name='My Tasks')
    expect(preview.get_by_role('link', name='Next practice')).to_have_attribute('href', f'{workspace}/practice')
    expect(preview.get_by_role('link', name='Review plan')).to_have_attribute('href', f'{workspace}/practice?view=plan')
    assert preview.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    viewer.close()

    # An editor studying independently should land on the next lesson, without an empty-state import prompt.
    personal = session(375)
    personal.route('**/mytasks', lambda route: route.fulfill(json={
        'paths': [], 'started': [started], 'tasks': [], 'completedToday': 0,
    }))
    personal.goto(fixture, wait_until='domcontentloaded')
    resume = personal.get_by_role('link', name='Resume First report')
    expect(resume).to_be_visible()
    expect(personal.get_by_role('region', name='Assignments')).to_have_count(0)
    expect(personal.get_by_role('link', name='Import training')).to_have_count(0)
    resume.press('Enter')
    expect(personal.locator('[data-fixture-route]')).to_have_text(f'{workspace}/page/report')
    personal.close()

    # A short dashboard preview retains direct lesson links and a route to the full list.
    dashboard = session(390)
    def assignments(route):
        completed = [{**assignment, 'id': f'course-{i}', 'title': f'Workshop {i}', 'done': 2,
                      'nextPageId': None, 'nextPageTitle': None, 'nextIndex': None} for i in range(4)]
        route.fulfill(json={'paths': [assignment, *completed], 'tasks': [], 'completedToday': 0})
    dashboard.route('**/mytasks', assignments)
    dashboard.route('**/brief', lambda route: route.fulfill(json={'brief': {'reviews': {'dueNow': 0}, 'next': [
        {'pageId': 'lesson', 'title': 'First step', 'pathId': 'path', 'index': 0, 'reason': 'next in path'},
        {'pageId': 'page', 'title': 'Just a page', 'reason': 'backlog'},
    ]}}))
    dashboard.goto(fixture.replace('tasks=1', 'dashboard=1&viewer=1'), wait_until='domcontentloaded')
    expect(dashboard.get_by_role('link', name='First step')).to_have_attribute(
        'href', f'{workspace}/page/lesson?path=path&step=0')
    expect(dashboard.get_by_role('link', name='Just a page')).to_have_attribute('href', f'{workspace}/page/page')
    expect(dashboard.get_by_role('button', name='Write to today’s note')).to_have_count(0)
    expect(dashboard.get_by_role('link', name='Resume Lab notes')).to_have_attribute(
        'href', f'{workspace}/page/{page_id}?path=course&step=1')
    expect(dashboard.get_by_role('link', name='Workshop 3')).to_have_count(0)
    dashboard.get_by_role('button', name='View all 5 assignments').click()
    expect(dashboard.locator('[data-fixture-route]')).to_have_text(workspace + '/tasks')
    dashboard.route('**/mytasks', lambda route: route.fulfill(json={
        'paths': [{**assignment, 'done': 2, 'nextPageId': None, 'nextIndex': None, 'nextPageTitle': None}],
        'tasks': [], 'completedToday': 0}))
    dashboard.route('**/procedure-tasks', lambda r: r.fulfill(status=503, json={'error': 'Unavailable'}))
    dashboard.goto(fixture.replace('tasks=1', 'dashboard=1&viewer=1'), wait_until='domcontentloaded')
    completed_work = dashboard.get_by_role('link', name='View completed assignments')
    expect(dashboard.get_by_text('Some required work may be missing.', exact=False)).to_be_visible()
    expect(dashboard.get_by_role('heading', name='Required work complete')).to_have_count(0)
    expect(completed_work).to_have_count(0)
    dashboard.route('**/procedure-tasks', lambda r: r.fulfill(json={'tasks': []}))
    dashboard.get_by_role('button', name='Retry', exact=True).click()
    expect(completed_work).to_have_attribute('href', workspace + '/tasks')
    completed_work.click()
    expect(dashboard.locator('[data-fixture-route]')).to_have_text(workspace + '/tasks')
    dashboard.close()
    assert len(writes) == 3 and writes[-1] == toggle, writes
    assert not errors, errors
    browser.close()
    print('PASS My Tasks filtering, updates, retries, permissions, assignments, independent learning and brief links')

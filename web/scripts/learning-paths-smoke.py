"""Exercise the real paths UI with isolated learner and editor sessions and synthetic API responses."""
import os
import re
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173')
assert urlparse(base).hostname in {'localhost', '127.0.0.1'}, 'Disposable loopback only'
fixture = base + '/scripts/fixtures/copilot-controls.html?paths=1'
space = '10000000-0000-4000-8000-000000000001'
pages = [{'id': 'intro', 'title': 'Orientation'}, {'id': 'lab', 'title': 'Lab checklist'}]
assigned = {
    'id': 'course', 'space_id': space, 'title': 'First week', 'description': 'Introduction to the lab',
    'items': [{'pageId': 'intro'}, {'pageId': 'lab', 'recall': {'question': 'Where?', 'answer': 'Lab'}}], 'assignees': ['tester'],
    'due_date': '2025-01-02', 'done_indices': [0], 'can_edit_steps': False, 'has_activities': False,
}
other = {**assigned, 'id': 'other', 'title': 'Workshop', 'assignees': [], 'done_indices': []}
members = [
    {'id': 'tester', 'name': 'Test author', 'email': 'author@example.test', 'role': 'editor'},
    {'id': '20000000-0000-4000-8000-000000000001', 'name': 'Riley Learner', 'email': 'riley@example.test', 'role': 'viewer'},
    {'id': '20000000-0000-4000-8000-000000000002', 'name': 'Pat Learner', 'email': 'pat@example.test', 'role': 'viewer'},
]
workshop = {**other, 'assignees': [members[1]['id']],
            'items': [{'pageId': 'intro'}, {'pageId': 'gone'}, {'pageId': 'intro'}]}


def check_width(page):
    assert page.locator('[data-scroll-root]').evaluate('el => el.scrollWidth <= el.clientWidth + 1'), 'Clipped paths UI'


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    errors, pending, progress, creations, edits, reads = [], {}, [], [], [], []
    assignments = []
    progress_failures = []

    def transport(route):
        request = route.request
        path = urlparse(request.url).path
        if request.method == 'GET':
            reads.append(path)
            if path.endswith('/paths'):
                if reads.count(path) == 1:
                    pending['list'] = route
                    return
                route.fulfill(json={'paths': [assigned, workshop]})
            elif path == f'/api/spaces/{space}/members':
                if reads.count(path) == 1:
                    pending['members'] = route
                    return
                route.fulfill(json={'members': members})
            elif path == '/api/paths/course/progress/all':
                if progress_failures:
                    return route.fulfill(status=progress_failures.pop(0), json={'error': 'Unavailable'})
                roster = assignments[-1]['assignees'] if len(assignments) >= 2 else assigned['assignees']
                result = {'members': [
                    {'userId': m['id'], 'name': m['name'], 'done': 2 if m['name'].startswith('Pat') else int(m['id'] == 'tester'), 'total': 2}
                    for m in members if m['id'] in roster
                ]}
                if len(roster) == 2:  # The first response exercises older servers.
                    result['lessonCompletions'] = [1, 1]
                route.fulfill(json=result)
            elif path == '/api/paths/other/progress/all':
                route.fulfill(json={'members': [{'userId': members[1]['id'], 'name': members[1]['name'], 'done': 1, 'total': 3}],
                                    'lessonCompletions': [1, 0] if reads.count(path) == 1 else [1, 0, 0]})
            else:
                route.fulfill(json={'pages': pages, 'settings': {'surfaces': {'paths': True}}, 'activities': [], 'canEdit': True,
                                    'total': 0, 'databases': [], 'notebooks': [], 'subjects': [], 'notifications': [],
                                    'providers': [], 'presets': [], 'members': [], 'available': False})
        elif path == '/api/paths/course/assign' and request.method == 'PATCH':
            assignments.append(request.post_data_json)
            if len(assignments) == 3:
                return route.fulfill(status=409, json={'error': 'Changed'})
            if len(assignments) == 1:
                pending['assignment'] = route
                return
            route.fulfill(json={'ok': True})
        elif path == '/api/paths/course/progress' and request.method == 'POST':
            progress.append(request.post_data_json)
            if len(progress) == 1:
                pending['step'] = route
                return
            route.fulfill(json={'ok': True})
        elif path == f'/api/spaces/{space}/paths' and request.method == 'POST':
            creations.append(request.post_data_json)
            if len(creations) == 1:
                route.fulfill(status=503, json={'error': 'Unavailable'})
            else:
                route.fulfill(json={'path': {**other, **creations[-1], 'id': 'created'}})
        elif path == '/api/paths/created' and request.method == 'PATCH':
            edits.append(request.post_data_json)
            if len(edits) == 1:
                route.fulfill(json={'ok': True})
            else:
                route.fulfill(status=409, json={'error': 'Path has been assigned'})
        else:
            route.fulfill(json={})

    def session(width):
        page = browser.new_page(viewport={'width': width, 'height': 844}, reduced_motion='reduce')
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.route_web_socket('**/*', lambda socket: None)
        page.route('**/api/**', transport)
        return page

    learner = session(375)
    with learner.expect_request('**/api/spaces/*/paths', timeout=60000):
        learner.goto(fixture + '&viewer=1#course', wait_until='domcontentloaded')
    expect(learner.get_by_text('Loading learning paths…')).to_be_visible()
    expect(learner.get_by_text('No learning paths yet.')).to_have_count(0)
    pending['list'].fulfill(status=503, json={'error': 'Unavailable'})
    expect(learner.get_by_role('alert')).to_contain_text('Could not load')
    learner.get_by_role('button', name='Retry', exact=True).click()
    course = learner.get_by_role('region', name='First week')
    expect(course).to_be_focused()
    expect(course.get_by_role('progressbar')).to_have_attribute('aria-valuenow', '1')
    expect(learner.get_by_role('button', name=re.compile('^(Assign($| )|New path|Gradebook|Edit steps|Clone)'))).to_have_count(0)
    expect(learner.get_by_role('region', name='Workshop')).to_be_visible()
    expect(learner.get_by_role('region', name='Workshop')).not_to_contain_text('Overdue')
    expect(course).to_contain_text('Overdue')
    path_filter = learner.get_by_role('searchbox', name='Filter by path or lesson')
    path_filter.fill(' workshop ')
    expect(course).to_have_count(0)
    expect(learner.get_by_role('region', name='Workshop')).to_be_visible()
    learner.get_by_role('button', name='Assigned to me').click()
    expect(learner.get_by_text('No paths match this filter.')).to_be_visible()
    path_filter.fill('LAB CHECKLIST')
    expect(course).to_be_visible()
    expect(learner.get_by_role('region', name='Workshop')).to_have_count(0)
    assert not any(url.endswith('/h5p/activities') for url in reads), reads
    check_width(learner)

    # A rejected write must leave the resume target and confirmed progress unchanged.
    step = course.get_by_role('button', name='Step 2 complete, Lab checklist')
    current = course.locator('a[aria-current=step]')
    expect(current).to_have_text('Lab checklist')
    expect(course.get_by_role('listitem').first).to_have_attribute('data-connected', 'true')
    with learner.expect_request('**/paths/course/progress'):
        step.click()
    expect(step).to_be_disabled()
    expect(course.get_by_role('progressbar')).to_have_attribute('aria-valuenow', '1')
    expect(current).to_have_text('Lab checklist')
    expect(step).to_have_attribute('aria-pressed', 'false')
    pending['step'].fulfill(status=503, json={'error': 'Try again'})
    expect(course.get_by_role('alert')).to_contain_text('Could not confirm progress')
    practice = course.get_by_role('link', name='Practice this path', exact=True)
    expect(practice).to_have_count(0)
    resume = course.get_by_role('link', name='Resume Lab checklist')
    expect(resume).to_have_attribute('href', f'/app/space/{space}/page/lab?path=course&step=1')
    step.click()
    expect(course.get_by_role('progressbar')).to_have_attribute('aria-valuenow', '2')
    expect(current).to_have_count(0)
    expect(step).to_have_attribute('aria-pressed', 'true')
    expect(course).not_to_contain_text('Overdue')
    expect(course.get_by_role('alert')).to_have_count(0)
    expect(resume).to_have_count(0)
    expect(practice).to_have_attribute('href', f'/app/space/{space}/practice?path=course')
    assert progress == [{'itemIndex': 1, 'pageId': 'lab', 'done': True}] * 2, progress
    assert not any(path.endswith(('/members', '/progress/all', '/paths/course', '/paths/other')) for path in reads), reads
    course.get_by_role('link', name='Lab checklist').click()
    expect(learner.locator('[data-fixture-route]')).to_contain_text('/page/lab')
    learner.close()

    editor = session(1280)
    editor.goto(fixture, wait_until='domcontentloaded')
    expect(editor.get_by_role('heading', name='Learning Paths')).to_be_visible()
    locked = editor.get_by_role('region', name='First week')
    expect(locked.get_by_role('button', name='Clone')).to_be_visible()
    editor.keyboard.press('Control+k')
    palette = editor.get_by_role('dialog', name='Command palette')
    expect(palette.get_by_role('option', name='Learning Paths')).to_have_count(1)
    editor.keyboard.press('Escape')
    expect(locked.get_by_role('button', name='Edit steps')).to_have_count(0)
    with editor.expect_request('**/h5p/activities?kind=path&parentId=course*'):
        locked.get_by_role('button', name='Activities').click()
    expect(locked.get_by_role('button', name='Create activity')).to_be_visible()
    editor.get_by_role('searchbox', name='Filter by path or lesson').fill('week')
    editor.get_by_role('button', name='New path').click()
    form = editor.get_by_role('form', name='New path')
    form.get_by_label('Path title').fill('Lab tour')
    create = form.get_by_role('button', name='Create path')
    expect(create).to_be_enabled()  # A path may contain only interactive activities.
    search = form.get_by_label('Search pages')
    search.fill('lab')
    expect(form.get_by_role('button', name='Add Lab checklist')).to_be_visible()
    search.press('Enter')
    search.press('Enter')
    search.fill('')
    form.get_by_role('button', name='Add Orientation').click()
    form.get_by_label('Note for Orientation').fill('Read first')
    form.get_by_role('button', name='Move Orientation up').press('Enter')
    expect(form.get_by_role('button', name='Move Orientation down')).to_be_focused()
    editor.set_viewport_size({'width': 375, 'height': 844})
    check_width(editor)
    create.click()
    expect(form.get_by_role('alert')).to_contain_text('Could not save')
    expect(form.get_by_label('Note for Orientation')).to_have_value('Read first')
    create.click()
    created = editor.get_by_role('region', name='Lab tour')
    expect(created).to_be_focused()
    items = [{'pageId': 'intro', 'note': 'Read first'}, {'pageId': 'lab'}]
    assert creations == [{'title': 'Lab tour', 'description': '', 'items': items}] * 2, creations
    created.get_by_role('button', name='Edit steps').click()
    edit = editor.get_by_role('form', name='Edit path')
    edit.get_by_role('button', name='Move Orientation down').click()
    edit.get_by_role('button', name='Save changes').click()
    expect(created.get_by_role('link', name='Start Lab checklist')).to_be_visible()
    assert edits[0]['items'] == items[::-1], edits
    created.get_by_role('button', name='Edit steps').click()
    edit.get_by_role('button', name='Remove Orientation').click()
    edit.get_by_role('button', name='Save changes').click()
    expect(edit.get_by_role('alert')).to_contain_text('Clone')
    expect(created.get_by_role('link', name='Orientation')).to_be_visible()
    edit.get_by_role('button', name='Cancel').click()

    # The path and team progress must continue to show the saved roster until PATCH succeeds.
    editor.set_viewport_size({'width': 320, 'height': 844})
    assign = locked.get_by_role('button', name='Assign (1)')
    # Checking the saved roster should not open the editor or read the directory.
    expect(locked.get_by_role('status')).to_contain_text('You · ')
    locked.get_by_role('button', name='Team progress', exact=True).press('Enter')
    report = locked.get_by_role('region', name='Team progress for First week')
    expect(report).to_be_focused()
    expect(report.get_by_role('heading', name='Team progress')).to_be_in_viewport()
    expect(report.get_by_role('button', name='Close')).to_be_in_viewport()
    expect(locked.get_by_role('button', name='Clone')).to_have_count(0)
    expect(report.get_by_role('list', name='Learner progress')).to_contain_text('Test author')
    assert not any(path.endswith('/members') for path in reads)
    report.get_by_role('button', name='Close').press('Enter')
    expect(locked).to_be_focused()
    report_reads = reads.count('/api/paths/course/progress/all')
    with editor.expect_request('**/spaces/*/members'):
        assign.click()
    panel = locked.get_by_role('form', name='Assign First week')
    save = panel.get_by_role('button', name='Save assignment')
    expect(panel.get_by_text('Loading members…')).to_be_visible()
    expect(save).to_be_disabled()
    pending['members'].fulfill(status=503, json={'error': 'Unavailable'})
    expect(panel.get_by_role('alert')).to_contain_text('Could not load members')
    panel.get_by_role('button', name='Retry').click()
    author = panel.get_by_role('checkbox', name='Test author')
    expect(author).to_be_checked()
    add = panel.get_by_role('button', name='Add by email')
    add.press('Enter')
    bulk = panel.get_by_role('region', name='Add by email')
    pasted = bulk.get_by_role('textbox', name='Email list')
    expect(pasted).to_be_focused()
    pasted.fill('name,email,email\nRiley,riley@example.test,pat@example.test')
    bulk.get_by_role('button', name='Review matches').press('Enter')
    expect(bulk.get_by_role('alert')).to_contain_text('one Email')
    bulk.get_by_role('button', name='Cancel').click()
    expect(add).to_be_focused()
    expect(panel.get_by_text('1 selected')).to_be_visible()
    add.click()
    expect(pasted).to_have_value('')
    csv = ('name,email\nA,author@example.test\n"Learner, Riley",RILEY@example.test\n'
           'Duplicate,riley@example.test\nMissing,outside@example.test\nInvalid,no-address')
    bulk.get_by_label('Roster file').set_input_files(
        {'name': 'class.csv', 'mimeType': 'text/csv', 'buffer': csv.encode()})
    expect(pasted).to_have_value(csv)
    bulk.get_by_role('button', name='Review matches').click()
    expect(bulk.get_by_text('1 to add · 1 already selected')).to_be_focused()
    expect(bulk).to_contain_text('outside@example.test')
    expect(bulk).to_contain_text('1 duplicate')
    expect(bulk).to_contain_text('1 invalid')
    check_width(editor)
    bulk.get_by_role('button', name='Edit list').click()
    expect(pasted).to_have_value(csv)
    bulk.get_by_role('button', name='Review matches').click()
    bulk.get_by_role('button', name='Add 1 to selection').click()
    expect(add).to_be_focused()
    assert not assignments
    expect(panel.get_by_text('2 selected')).to_be_visible()
    author.uncheck()
    expect(panel.get_by_text('1 selected')).to_be_visible()
    find_member = panel.get_by_role('searchbox', name='Find a member')
    find_member.fill('RILEY@')
    find_member.press('Enter')
    expect(find_member).to_be_focused()
    expect(save).to_be_enabled()
    assert not assignments and reads.count('/api/paths/course/progress/all') == report_reads
    expect(panel.get_by_role('checkbox', name='Riley Learner')).to_be_checked()
    expect(panel.get_by_role('checkbox', name='Pat Learner')).to_have_count(0)
    find_member.fill(' LearNER ')
    expect(author).to_have_count(0)
    for member in members[1:]:
        panel.get_by_role('checkbox', name=member['name']).check()
    due = panel.get_by_label('Due date')
    due.fill('2027-04-08')
    panel.get_by_text('Team progress (1)').click()
    roster = panel.locator('details')
    expect(roster).to_contain_text('Test author')
    expect(roster).to_contain_text('1/2 complete')
    expect(roster.get_by_role('button', name='By lesson')).to_have_count(0)
    with editor.expect_request('**/paths/course/assign'):
        save.click()
    expect(panel.get_by_role('button', name='Saving…')).to_be_disabled()
    expect(locked.locator('time')).to_have_attribute('datetime', assigned['due_date'])
    pending['assignment'].fulfill(status=503, json={'error': 'Unavailable'})
    expect(panel.get_by_role('alert')).to_contain_text('Could not confirm the assignment')
    expect(assign).to_be_visible()
    expect(panel.get_by_text('2 selected')).to_be_visible()
    expect(find_member).to_have_value(' LearNER ')
    expect(due).to_have_value('2027-04-08')
    expect(roster).to_contain_text('Test author')
    check_width(editor)
    save.click()
    expect(panel).to_have_count(0)
    expect(locked).to_be_focused()
    expect(locked.locator('time')).to_have_attribute('datetime', '2027-04-08')
    assert assignments == [{'assignees': [m['id'] for m in members[1:]], 'dueDate': '2027-04-08',
                            'expected': {'assignees': ['tester'], 'dueDate': assigned['due_date']}}] * 2, assignments
    locked.get_by_role('button', name='Assign (2)').click()
    panel.get_by_text('Team progress (2)').click()
    expect(author).not_to_be_checked()
    for member in members[1:]:
        expect(roster).to_contain_text(member['name'])
    expect(roster.get_by_text('0/2 complete')).to_have_count(1)
    roster.get_by_role('button', name='Finished (1)').press('Enter')
    expect(roster).not_to_contain_text('Riley Learner')
    expect(roster).to_contain_text('Pat Learner')
    roster.get_by_role('button', name='No lessons completed (1)').click()
    expect(roster).to_contain_text('Riley Learner')
    expect(roster).not_to_contain_text('Pat Learner')
    check_width(editor)
    author.check()
    # Even with a third learner selected and a filter active, the saved group has two assignees.
    by_lesson = roster.get_by_role('button', name='By lesson')
    by_lesson.press('Enter')
    expect(by_lesson).to_have_attribute('aria-pressed', 'true')
    expect(roster.get_by_role('group', name='Filter team progress')).to_have_count(0)
    expect(roster).not_to_contain_text('Riley Learner')
    lessons = roster.get_by_role('list', name='Lesson progress')
    expect(lessons.get_by_role('listitem')).to_have_text(['Step 1 · Orientation 1 of 2', 'Step 2 · Lab checklist 1 of 2'],
                                                       use_inner_text=True)
    check_width(editor)
    roster.get_by_role('button', name='By learner').press('Space')
    expect(roster.get_by_role('button', name='No lessons completed (1)')).to_have_attribute('aria-pressed', 'true')
    expect(roster).not_to_contain_text('Pat Learner')
    assert len(assignments) == 2
    refresh = roster.get_by_role('button', name='Refresh team progress')
    progress_failures.append(503)
    refresh.press('Enter')
    expect(roster.get_by_role('alert')).to_contain_text('Could not refresh')
    expect(roster).to_contain_text('Riley Learner')
    refresh.click()
    expect(roster.get_by_role('alert')).to_have_count(0)
    expect(roster.get_by_role('button', name='No lessons completed (1)')).to_have_attribute('aria-pressed', 'true')
    expect(author).to_be_checked()
    # A second editor changed the roster while this form was open. Background
    # updates must never change which version the unsaved selection was based on.
    editor.evaluate("window.dispatchEvent(new Event('set:training-changed'))")
    expect(assign).to_be_visible()
    expect(locked.locator('time')).to_have_attribute('datetime', assigned['due_date'])
    expect(due).to_have_value('2027-04-08')
    expect(panel.get_by_text('3 selected')).to_be_visible()
    save.click()
    expect(panel.get_by_role('alert')).to_contain_text('This assignment changed')
    expect(save).to_be_disabled()
    expect(assign).to_be_visible()
    assert assignments[2]['expected'] == {'assignees': [m['id'] for m in members[1:]], 'dueDate': '2027-04-08'}
    panel.get_by_role('button', name='Discard and reload').click()
    expect(panel).to_have_count(0)
    expect(assign).to_be_visible()
    expect(locked).to_be_focused()
    assign.click()
    panel.get_by_text(re.compile('Team progress')).click()
    expect(roster.get_by_role('list', name='Learner progress')).to_be_visible()
    progress_failures.append(403)
    refresh.click()
    expect(panel.get_by_role('alert')).to_contain_text('Could not load team progress')
    expect(panel.get_by_role('list', name='Learner progress')).to_have_count(0)
    panel.get_by_role('button', name='Cancel').click()
    expect(locked).to_be_focused()

    # Positions, including repeats and missing pages, must stay aligned.
    editor.set_viewport_size({'width': 1280, 'height': 844})
    editor.get_by_role('searchbox', name='Filter by path or lesson').fill('')
    tour = editor.get_by_role('region', name='Workshop')
    open_tour = tour.get_by_role('button', name='Assign (1)')
    open_tour.click()
    tour.get_by_text('Team progress (1)').click()
    expect(tour).to_contain_text('Lesson counts unavailable')
    expect(tour.get_by_role('button', name='By lesson')).to_have_count(0)
    expect(tour).to_contain_text('1/3 complete')
    tour.get_by_role('button', name='Cancel').click()
    open_tour.click()
    tour.get_by_text('Team progress (1)').click()
    tour.get_by_role('button', name='By lesson').click()
    rows = tour.get_by_role('list', name='Lesson progress').get_by_role('listitem')
    expect(rows).to_have_text(['Step 1 · Orientation 1 of 1', 'Step 2 · Page unavailable 0 of 1', 'Step 3 · Orientation 0 of 1'],
                              use_inner_text=True)
    check_width(editor)
    assert len(assignments) == 3
    assert not errors, errors
    browser.close()
    print('PASS learning path loading, roles, progress retry, navigation, ordered steps, conflicts, assignment retries and lesson counts')

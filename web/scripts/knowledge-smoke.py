"""Import a synthetic PLAUD transcript and find its tasks, source and approved SOP by tag."""
import json
import os
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

port = os.environ.get('SET_TEST_PORT', '')
if os.environ.get('SET_DISPOSABLE_TEST') != '1' or not port.isdigit() or not 1 <= int(port) <= 65535:
    raise RuntimeError('Use a disposable local stack with demo data and SET_TEST_PORT.')
base = f'http://127.0.0.1:{int(port)}'
api = base + '/api'
output = os.environ.get('SET_KNOWLEDGE_ARTIFACTS')


def exercise(browser):
    ctx = browser.new_context(viewport={'width': 1280, 'height': 800}, service_workers='block', reduced_motion='reduce')
    assert ctx.request.get(api + '/ready').ok
    login = ctx.request.post(api + '/auth/login', data={'email': 'demo@set.local', 'password': 'demo-demo'})
    assert login.ok
    token = login.json()['token']
    auth = {'Authorization': 'Bearer ' + token}
    # The first-page smoke covers the welcome dialog. Start this workflow as
    # a returning editor so the lazy welcome cannot race the notebook dialog.
    assert ctx.request.put(api + '/users/onboarding', headers=auth, data={'welcomed': True}).ok
    ctx.add_init_script("localStorage.setItem('set_token'," + json.dumps(token) + ")")
    ctx.route('**/*', lambda route: route.continue_() if route.request.url.startswith(base + '/') else route.abort())
    tab = ctx.new_page()
    tab.set_default_timeout(12_000)
    errors = []
    tab.on('pageerror', lambda error: errors.append(error.name))
    tab.on('response', lambda r: errors.append((r.status, urlsplit(r.url).path)) if r.status >= 500 else None)

    def post(path, body):
        response = ctx.request.post(api + path, data=body, headers=auth)
        assert response.ok, (path, response.status)
        return response.json()

    space = post('/spaces', {'name': 'Front desk ' + uuid4().hex[:8]})['space']['id']
    workspace = '/spaces/' + space
    site = base + '/app/space/' + space

    def call(tool, **args):
        return post('/v1' + workspace + '/tools/' + tool, {'arguments': args})['result']

    def button(name):
        return tab.get_by_role('button', name=name, exact=True)

    def capture(step, target):
        tab.evaluate('document.fonts.ready')
        assert target.evaluate('e => e.scrollWidth <= e.clientWidth + 1'), step
        assert tab.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), step
        if output:
            tab.screenshot(path=Path(output) / (step + '.png'))

    # Publish one procedure as the test owner. An action from a memo may only suggest a change.
    assert ctx.request.patch(api + workspace + '/settings', headers=auth,
                             data={'settings': {'surfaces': {'paths': True}}}).ok
    title, instruction = 'Reception SOP', 'Check the radio at the gate.'
    lesson = post('/pages', dict(spaceId=space, title=title, markdown=instruction))['page']['id']
    path = post(workspace + '/paths', dict(title=title, items=[dict(pageId=lesson)]))['path']['id']
    procedure = '/paths/' + path + '/procedure/'
    plan = dict(markdown=instruction, assignees=[], excludeIds=[])
    digest = post(procedure + 'preview', plan)['digest']
    release = post(procedure + 'activate', dict(plan=plan, requestId=str(uuid4()), digest=digest))
    call('set_knowledge_tags', kind='page', id=lesson, expected=[], tags=['reception'])
    book = post(workspace + '/notebooks', dict(title='Desk notes'))['notebook']['id']
    newer = post(workspace + '/notebooks', dict(title='Other notes'))['notebook']['id']
    tab.goto(site + '/notebook/' + book, wait_until='domcontentloaded')
    expect(button('Voice memo')).to_be_visible(timeout=30_000)
    main = tab.locator('main')
    dialog = tab.get_by_role('dialog')
    button('Record or import a voice memo').click()
    destination = dialog.get_by_label('Notebook', exact=True)
    expect(destination).to_have_value(book)
    destination.select_option(newer)
    expect(destination).to_have_value(newer)
    button('Close').click()
    expect(dialog).to_have_count(0)
    capture('entry', main)
    button('Voice memo').press('Enter')
    expect(dialog.get_by_role('textbox', name='Transcript', exact=True)).to_be_visible()
    dialog.get_by_label('Transcript', exact=True).fill(
        'Speaker 1: Could you check the west gate?\n'
        'Speaker 2: Update the Reception SOP to include: Sign the gate log.\n'
        'Action item: Create a training course on Visitor check-in: Verify the badge.\n'
        'Create a page called Dispatch notes: Confirm the gate is staffed.\n'
        'Create a notebook called West desk.\nWrite an SOP on Gate key returns: Log the time.')
    button('Review memo').click()
    expect(dialog.get_by_label('Task 1', exact=True)).to_be_visible()
    dialog.get_by_label('Title', exact=True).fill('Opening notes')
    dialog.get_by_role('combobox', name='Source').select_option('plaud')
    dialog.get_by_label('Tags', exact=True).fill('')
    for label in ['Title', 'Tags']:
        field = dialog.get_by_label(label, exact=True)
        field.press('Enter')
        expect(field).to_be_focused()
    dialog.evaluate('el => el.scrollTo(0, 0)')
    capture('review', dialog)
    button('Save & run 5 actions').press('Enter')
    tasks = dialog.get_by_role('link', name='Open tasks')
    expect(tasks).to_be_visible()
    capture('receipt', dialog)
    links = {name: dialog.get_by_role('link', name=name).get_attribute('href') for name in [
        'Open tasks', 'Review course draft', 'Review SOP draft', 'Review SOP suggestion',
        'Open page', 'Open notebook', 'Read transcript']}
    assert all(links.values()) and len(set(links.values())) == 7
    page_id = links['Open tasks'].rsplit('/', 1)[1]
    assert len([t for t in call('list_page_tasks')['tasks'] if t['pageId'] == page_id]) == 4
    dialog.get_by_role('link', name='Review SOP suggestion').press('Enter')
    button('Use wording in draft').click()
    expect(tab.get_by_role('textbox', name='Proposed procedure')).to_have_value(instruction + '\n\nSign the gate log.')
    sop = call('list_sops', query=title)['lessons'][0]
    assert sop['releaseId'] == release['id']

    tab.goto(site + '/tasks')
    pending = {
        'Review course draft · Visitor check-in': 'Review course draft',
        'Review SOP draft · Gate key returns': 'Review SOP draft',
        'Review SOP suggestion · Reception SOP': 'Review SOP suggestion',
    }
    for task, destination in pending.items():
        expect(main.get_by_role('link', name=task, exact=True)).to_have_attribute('href', links[destination])
    course = main.get_by_role('link', name='Review course draft · Visitor check-in')
    course.scroll_into_view_if_needed()
    capture('followups', main)
    course.press('Enter')
    expect(tab.get_by_label('Path title', exact=True)).to_have_value('Visitor check-in')
    capture('course', main)

    tab.goto(base + links['Read transcript'])
    button('Edit source tags').click()
    button('+ reception').click()
    expect(dialog.get_by_label('Tags', exact=True)).to_have_value('reception')
    button('Save tags').click()
    expect(button('Find #reception')).to_be_visible()
    capture('source', dialog)
    button('Find #reception').click()
    search = tab.get_by_role('combobox', name='Search or run a command')
    expect(search).to_have_value('#reception')
    tab.get_by_role('option', name=title).click()
    expect(tab).to_have_url(base + sop['url'])
    expect(main.get_by_text(instruction, exact=False).first).to_be_visible()
    expect(main.get_by_role('article').get_by_role('heading')).to_have_count(1)
    expect(main.get_by_role('link', name='My Tasks', exact=False)).to_have_count(1)
    expect(main.get_by_text('Current procedure.', exact=False)).to_be_visible()
    capture('approved', main)

    tab.goto(base + links['Open tasks'])
    button('Edit page tags').press('Enter')
    field = dialog.get_by_label('Tags', exact=True)
    field.fill('#reception, New staff, RECEPTION')
    # Another editor saved tags while the dialog was open. Recover without dropping their work.
    call('set_knowledge_tags', kind='page', id=page_id, expected=[], tags=['safety'])
    button('Save tags').press('Enter')
    expect(dialog.get_by_role('alert')).to_be_visible()
    capture('conflict', dialog)
    button('Load latest tags').click()
    expect(field).to_have_value('safety')
    field.fill('Safety, #reception, New staff, RECEPTION')
    button('Save tags').press('Enter')
    expect(button('Find #new staff')).to_be_visible()
    assert call('read_page', ref=page_id)['tags'] == ['new staff', 'reception', 'safety']
    button('Open command palette').click()
    search.fill('reception')
    expect(dialog.get_by_role('option', name='Opening notes', exact=False)).to_have_count(2)
    expect(dialog.get_by_role('option', name=title)).to_have_count(1)
    capture('plain', dialog)
    search.fill('#rec')
    expect(tab.get_by_role('option', name='#reception')).to_be_visible()
    search.press('Enter')
    expect(search).to_have_value('#reception')
    expect(dialog.get_by_role('listbox', name='Search results').get_by_role('option')).to_have_count(3)
    capture('results', dialog)
    dialog.get_by_role('option', name='Opening notes').last.click()
    expect(button('Edit source tags')).to_be_visible()
    expect(button('Find #reception')).to_be_visible()
    # Only the synthetic owner's explicit approval changes the current edition.
    tab.goto(base + links['Review SOP suggestion'])
    button('Use wording in draft').press('Enter')
    expect(tab.get_by_role('textbox', name='Proposed procedure')).to_have_value(instruction + '\n\nSign the gate log.')
    button('Preview update').press('Enter')
    expect(button('Approve and publish')).to_be_visible()
    capture('preview', main)
    button('Approve and publish').press('Enter')
    expect(tab.get_by_text('Update approved', exact=False)).to_be_visible()
    approved = call('list_sops', query=title)['lessons'][0]
    assert approved['releaseId'] != release['id']
    assert call('read_page', ref=approved['pageId'])['markdown'] == instruction + '\n\nSign the gate log.'
    tab.goto(base + approved['url'])
    expect(main.get_by_text('Sign the gate log.', exact=False).first).to_be_visible()
    capture('new-edition', main)
    assert not errors, errors
    print('PASS voice actions, SOP suggestion, owner approval, new edition, tag conflict and search')


with sync_playwright() as p:
    chromium = p.chromium.launch()
    try:
        exercise(chromium)
    finally:
        chromium.close()

"""Real browser retries, tab recovery and conflict checks. Disposable stack only."""
from playwright.sync_api import sync_playwright, expect
from lab import skip_guide, browser_user, register, origin, uid, assert_width
from work import issue_tools


def run(engine):
    actor, editor = register('Nila Finch'), register('Cal Morgan')
    space = actor.workspace()
    actor.invite(space, editor, 'editor')
    agent = editor.grant(space, issue_tools)
    base = origin + '/app/space/' + space
    browser = engine.launch()
    page = browser_user(browser, actor)
    button = lambda label: page.get_by_role('button', name=label, exact=True).last
    form = page.get_by_role('dialog')
    requests = {}

    def lose_first(route):
        command = route.request.url.split('/')[-1]
        ids = requests.setdefault(command, [])
        ids.append(route.request.post_data_json['arguments']['requestId'])
        response = route.fetch()
        assert response.status == 200, response.status
        if len(ids) == 1:
            route.abort()
        else:
            route.fulfill(response=response)

    skip_guide(page)
    page.wait_for_load_state('networkidle')
    page.goto(base+'/work')
    for name in ['create_issue', 'comment_issue', 'update_issue']:
        page.route('**/tools/'+name, lose_first)
    button('New issue').click()
    title = 'Check late bus arrivals'
    form.get_by_label('Title', exact=True).fill(title)
    form.get_by_label('Assignee').select_option(agent.installation)
    form.get_by_label('Project').fill('Bus route')
    button('Assign and send').click()
    expect(form.get_by_role('alert')).to_be_visible()
    expect(form.get_by_label('Title', exact=True)).to_be_disabled()
    page.reload()
    button('New issue').click()
    expect(form).to_contain_text('Save unconfirmed')
    button('Restore draft').click()
    button('Retry save').click()
    expect(page.get_by_role('heading', name=title)).to_be_visible()
    item, = actor.tool(space, 'list_issues')['issues']
    issue = item['id']
    read = lambda client: client.tool(space, 'read_issue', {'issueId': issue})
    handoff = read(agent)['issue']['handoffId']
    assert handoff and issue in agent.tool(space, 'get_handoff_history', {'id': handoff})['work']['detail']['instructions']
    assert read(actor)['issue']['version'] == 1
    print('PASS dropped create response, reload, one issue and one assignment')

    message = 'Use the weekend timetable.'
    comment = page.get_by_role('textbox', name='Comment')
    comment.fill(message)
    page.reload()
    expect(comment).to_have_value(message)
    button('Comment').click()
    expect(button('Retry comment')).to_be_enabled()
    page.reload()
    expect(comment).to_have_value(message)
    button('Retry comment').click()
    expect(comment).to_have_value('')
    assert [e['message'] for e in read(actor)['history'] if e['action'] == 'commented'] == [message]
    print('PASS unsent comment, dropped response and single discussion entry')

    button('Edit issue').click()
    form.get_by_label('Description').fill('Inspect delays at the last stop.')
    button('Save changes').click()
    expect(form.get_by_role('alert')).to_be_visible()
    page.reload()
    button('Edit issue').click()
    button('Restore draft').click()
    button('Retry save').click()
    expect(form).to_have_count(0)
    assert read(actor)['issue']['version'] == 3
    for ids in requests.values():
        assert len(ids) == 2 and ids[0] == ids[1]
    assert len(requests) == 3
    page.unroute('**/tools/update_issue')
    print('PASS lost edit receipt recovered after reload using its original version and request ID')

    button('Edit issue').click()
    form.get_by_label('Project').fill('Evening service')
    page.keyboard.press('Escape')
    expect(form).to_have_count(0)
    editor.tool(space, 'update_issue', {'issueId': issue, 'version': 3, 'requestId': uid(), 'changes': {'priority': 'high'}})
    page.reload()
    button('Edit issue').click()
    button('Restore draft').click()
    expect(form).to_contain_text('Draft from version 3')
    button('Save changes').click()
    expect(form).to_have_count(0)
    live = read(actor)['issue']
    assert live['priority'] == 'high' and live['project'] == 'Evening service'
    button('Edit issue').click()
    form.get_by_label('Title', exact=True).fill('Compare service records')
    page.keyboard.press('Escape')
    expect(form).to_have_count(0)
    editor.tool(space, 'update_issue', {'issueId': issue, 'version': 5, 'requestId': uid(),
                                       'changes': {'title': 'Review late arrivals'}})
    page.reload()
    button('Edit issue').click()
    button('Restore draft').click()
    button('Save changes').click()
    expect(form.get_by_role('alert')).to_contain_text('Review late arrivals')
    assert read(actor)['issue']['title'] == 'Review late arrivals'
    button('Keep my edits on the latest version').click()
    assert read(actor)['issue']['title'] == 'Review late arrivals'
    button('Save changes').click()
    expect(form).to_have_count(0)
    assert read(actor)['issue']['title'] == 'Compare service records'
    assert read(agent)['issue']['handoffId'] == handoff
    assert_width(page)
    print('PASS draft rebased across independent changes, same field blocked until explicit review')
    button('All issues').click()
    button('List').click()
    button('Filters').click()
    page.get_by_role('combobox', name='Priority').select_option('high')
    page.get_by_role('combobox', name='Due', exact=True).select_option('none')
    page.get_by_role('combobox', name='Assignee').select_option(agent.installation)
    page.get_by_role('searchbox', name='Find an issue').fill('service records')
    link = page.get_by_role('link', name='Compare service records')
    expect(link).to_be_visible()
    page.get_by_role('link', name='Notes', exact=True).click()
    expect(page.get_by_role('heading', name='My notes', exact=True)).to_be_visible()
    page.get_by_role('link', name='Work', exact=True).click()
    expect(link).to_be_visible()
    expect(page.get_by_role('combobox', name='Assignee')).to_have_value(agent.installation)
    expect(page.get_by_role('combobox', name='Due', exact=True)).to_have_value('none')
    expect(page.get_by_role('searchbox', name='Find an issue')).to_have_value('service records')
    page.set_viewport_size({'width': 320, 'height': 720})
    expect(link).to_be_visible()
    assert_width(page)
    page.get_by_role('combobox', name='Due', exact=True).select_option('late')
    expect(page.get_by_text('No matching issues')).to_be_visible()
    button('Clear filters').click()
    expect(link).to_be_visible()
    print('PASS filters survive surface changes on a narrow display and can be cleared')
    browser.close()


if __name__ == '__main__':
    with sync_playwright() as p:
        run(p.chromium)

"""Exercise the real task, board, reviewer and phone views on disposable fixtures."""
import re
from playwright.sync_api import sync_playwright, expect
from lab import skip_guide, browser_user, register, assert_width, origin, uid
from evidence_ui import still


def run(engine):
    owner, editor = register('Rae Woods'), register('Noor Gale')
    space = owner.workspace()
    owner.invite(space, editor, 'editor')
    base = origin + '/app/space/' + space
    page = owner.post('/pages', {'spaceId': space, 'title': 'Sampling route',
                                'markdown': 'The west end has six trees.\n\n- [ ] Verify the route'})
    browser = engine.launch()
    author = browser_user(browser, owner)
    worker = browser_user(browser, editor, width=390, height=844)
    errors = []
    for screen in [author, worker]:
        screen.on('pageerror', lambda e: errors.append(str(e)[:120]))
        skip_guide(screen)
    author.goto(base + '/tasks')
    author.get_by_role('link', name='Track in Work · Verify the route').click()
    form = author.get_by_role('dialog', name='New issue')
    expect(form.get_by_label('Title', exact=True)).to_have_value('Verify the route')
    form.get_by_label('Assignee').select_option(label='Noor Gale')
    form.get_by_label('Description').fill('Walk both ends of the route.')
    form.get_by_label('Project').fill('Spring survey')
    form.get_by_label('Priority').select_option('high')
    if not form.get_by_label('Labels', exact=True).is_visible():
        form.get_by_role('button', name='Labels, milestone and blockers').click()
    form.get_by_label('Labels', exact=True).fill('fieldwork')
    form.get_by_role('button', name='Create issue').click()
    expect(author.get_by_role('heading', name='Verify the route')).to_be_visible()
    expect(author.get_by_role('link', name='Sampling route')).to_be_visible()
    assert owner.request('/spaces/' + space + '/mytasks')['tasks'][0]['checked'] is False
    item, = owner.tool(space, 'list_issues')['issues']
    assert item['sources'][0]['task'] == 0 and item['sources'][0]['id'] == page['page']['id']
    print('PASS task to linked issue, source revision and role assignment without changing the checkbox')
    worker.goto(base + '/tasks')
    worker.get_by_role('link', name=re.compile('Verify the route.*backlog')).click()
    expect(worker.get_by_role('heading', name='Verify the route')).to_be_visible()
    assert_width(worker)
    worker.get_by_role('combobox', name='Move Verify the route').select_option('active')
    expect(author.get_by_role('combobox', name='Move Verify the route')).to_have_value('active', timeout=9000)
    author.get_by_role('button', name='Edit issue').click()
    edit = author.get_by_role('dialog', name='Edit issue')
    edit.get_by_label('Title', exact=True).fill('Verify the route in spring')
    worker.get_by_role('button', name='Edit issue').click()
    mobile = worker.get_by_role('dialog', name='Edit issue')
    mobile.get_by_label('Due date').fill('2030-03-12')
    mobile.get_by_role('button', name='Save changes').click()
    expect(mobile).to_have_count(0)
    edit.get_by_role('button', name='Save changes').click()
    expect(edit).to_have_count(0)
    expect(author.get_by_text('2030-03-12', exact=True)).to_be_visible()
    expect(worker.get_by_role('heading', name='Verify the route in spring')).to_be_visible()
    worker.get_by_role('textbox', name='Comment').fill('All six markers were visible.')
    worker.get_by_role('button', name='Comment', exact=True).click()
    expect(author.get_by_text('All six markers were visible.')).to_be_visible()
    print('PASS realtime refresh, independent field edits and attributed comment on phone and desktop')
    worker.get_by_role('button', name='Submit for review').click()
    submit = worker.get_by_role('dialog', name='Submit for review')
    submit.get_by_label('What changed?').fill('Checked both ends of the route against the guide.')
    submit.get_by_role('button', name='Link a source').click()
    submit.get_by_role('button', name='Sampling route').click()
    submit.get_by_role('button', name='Submit for review').click()
    expect(worker.get_by_text('Waiting for another member to review.')).to_be_visible()
    author.get_by_role('button', name='Accept result').click()
    decision = author.get_by_role('dialog', name='Accept result')
    decision.get_by_label('What did you verify?').fill('Confirmed the marked trees and the source.')
    decision.get_by_role('button', name='Accept result').click()
    expect(worker.get_by_role('heading', name='Accepted result')).to_be_visible()
    # A lone result in the last lane must be visible even with the sidebar open.
    worker.set_viewport_size({'width': 820, 'height': 1110})
    worker.goto(base + '/work')
    completed = worker.get_by_role('link', name='Verify the route in spring')
    view = worker.get_by_role('group', name='Issue view')
    query = worker.get_by_role('searchbox', name='Find an issue')
    query.fill('spring')
    for width in (820, 1024):
        worker.set_viewport_size({'width': width, 'height': 900})
        expect(view.get_by_role('button', name='List')).to_have_attribute('aria-pressed', 'true')
        expect(completed).to_be_in_viewport(ratio=1)
        still(worker, 'issue-match-' + str(width))
    worker.set_viewport_size({'width': 1440, 'height': 900})
    expect(view.get_by_role('button', name='Board')).to_have_attribute('aria-pressed', 'true')
    worker.set_viewport_size({'width': 820, 'height': 900})
    view.get_by_role('button', name='Board').click()
    worker.reload()
    expect(view.get_by_role('button', name='Board')).to_have_attribute('aria-pressed', 'true')
    query.fill('spring')
    expect(completed).to_be_in_viewport(ratio=1)
    still(worker, 'issue-match-board')
    print('PASS automatic tablet list, saved board preference and last-lane search')
    author.get_by_role('button', name='All issues', exact=True).last.click()
    author.get_by_role('button', name='Board', exact=True).click()
    done = author.get_by_role('region', name='Done')
    expect(done.get_by_role('link', name='Verify the route in spring')).to_be_visible()
    author.get_by_role('button', name='List', exact=True).click()
    author.get_by_role('button', name='Filters', exact=True).click()
    author.get_by_role('combobox', name='Priority', exact=True).select_option('low')
    expect(author.get_by_text('No matching issues')).to_be_visible()
    author.get_by_role('button', name='Clear filters').click()
    expect(author.get_by_role('link', name='Verify the route in spring')).to_be_visible()
    for w in [320, 390, 768, 1024, 1440]:
        author.set_viewport_size({'width': w, 'height': 850})
        assert_width(author)
    assert not errors, errors
    browser.close()
    print('PASS separate submission and review, list filters, board and phone through desktop widths')


if __name__ == '__main__':
    with sync_playwright() as p:
        run(p.chromium)

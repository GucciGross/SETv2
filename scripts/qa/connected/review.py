"""Exercise solo completion and same-object evidence refresh on a real board."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from lab import skip_guide, browser_user, register, assert_width, origin, uid


def run(engine, width):
    owner, reader = register('Solo maker'), register('Reader')
    space = owner.workspace()
    owner.invite(space, reader, 'viewer')
    owner.patch('/spaces/' + space + '/settings', {'settings': {'surfaces': {'canvas': True}}})
    target, other = sorted([uid(), uid()], reverse=True)
    box = {'kind': 'rectangle', 'color': '#aa4433', 'x': 150, 'y': 80, 'width': 200, 'height': 140}

    def change(version, shapes):
        inputs = {'version': version, 'patch': {'objects': shapes}}
        plan = owner.tool(space, 'preview_canvas_patch', inputs)
        owner.tool(space, 'apply_canvas_patch', {**inputs, 'preview': plan['preview'], 'requestId': uid()})

    change(0, [{**box, 'id': other, 'x': -160}, {**box, 'id': target}])
    choices = owner.tool(space, 'find_issue_sources', {'kind': 'canvas'})['sources']
    assert [s['ref']['id'] for s in choices] == [other, target]
    original = choices[1]['ref']
    issue = owner.tool(space, 'create_issue', {'requestId': uid(), 'fields': {
        'title': 'Check the orchard map', 'sources': [original]}})['issueId']
    owner.tool(space, 'submit_issue', {'issueId': issue, 'version': 1, 'requestId': uid(),
                                      'summary': 'Checked the map.', 'evidence': []}, 409)
    change(1, [{**box, 'id': target, 'y': 185}])
    source, = owner.tool(space, 'read_issue', {'issueId': issue})['sources']
    assert source['status'] == 'changed' and source['latest']['id'] == target
    browser = engine.launch()
    screen = browser_user(browser, owner, width=width, height=790)
    skip_guide(screen)
    screen.goto(origin + '/app/space/' + space + '/work/' + issue)
    done = screen.get_by_role('button', name='Mark done')
    expect(done).to_be_disabled()
    expect(screen.get_by_role('button', name='Submit for review')).to_have_count(0)
    screen.get_by_role('button', name='Edit issue').click()
    form = screen.get_by_role('dialog', name='Edit issue')
    view = form.get_by_role('link', name='View Rectangle')
    expect(view).to_have_attribute('href', source['url'])
    with screen.expect_popup() as popup:
        view.click()
    obj = popup.value
    expect(obj.get_by_label('Find a frame or object')).to_have_value(target)
    obj.close()
    screen.bring_to_front()
    if os.environ.get('SET_QA_SHOTS'):
        screen.screenshot(path=str(Path(os.environ['SET_QA_SHOTS']) / f'evidence-{width}.png'))
    form.get_by_role('button', name='Use revision ' + source['latest']['revision'][:8]).click()
    form.get_by_role('button', name='Save changes').click()
    expect(done).to_be_enabled()
    current, = owner.tool(space, 'read_issue', {'issueId': issue})['sources']
    assert current['ref'] == source['latest'] and current['status'] == 'current'
    done.click()
    expect(screen.get_by_role('combobox', name='Move Check the orchard map')).to_have_value('done')
    latest = owner.tool(space, 'read_issue', {'issueId': issue})
    assert latest['issue']['outcome'] is None and latest['issue']['state'] == 'done'
    assert latest['history'][-1]['changes']['sources'] == [original]
    print('PASS solo completion, stale block, exact canvas object inspection, new evidence and preserved history', width)
    screen.goto(origin + '/app/space/' + space + '/work/new')
    form = screen.get_by_role('dialog', name='New issue')
    form.get_by_role('button', name='Link a source').click()
    form.get_by_label('Source type').select_option('canvas')
    for obj_id in (other, target):
        pick = form.get_by_role('button', name='Rectangle' + ' ' + obj_id[:8])
        expect(pick).to_be_visible()
        expect(form.get_by_role('link', name='View Rectangle · ' + obj_id[:8])).to_have_attribute(
            'href', '/app/space/' + space + '/canvas?object=' + obj_id)
    if os.environ.get('SET_QA_SHOTS'):
        pick.scroll_into_view_if_needed()
        screen.screenshot(path=str(Path(os.environ['SET_QA_SHOTS']) / f'choices-{width}.png'))
    assert_width(screen)
    assert form.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    browser.close()
    print('PASS distinct links for identically named objects', width)


if __name__ == '__main__':
    with sync_playwright() as p:
        run(p.chromium, 1280)
        run(p.webkit, 320)

"""Check that a saved diagram remains tied to the release its author used."""
from playwright.sync_api import expect, sync_playwright
from procedures import scenario, prepare, activate, replacement
from lab import origin, register, browser_user, uid, skip_guide
from evidence_ui import click, still

tools = ['read_canvas', 'list_canvas_sources', 'sync_surface_changes', 'apply_canvas_patch', 'preview_canvas_patch']


def run():
    owner, writer, learner = register('Intake supervisor'), register('Botanist'), register('Assistant')
    space, source, course = scenario(owner, writer, learner)
    root = '/spaces/' + space
    _, first = prepare(owner, learner, course)
    old = activate(owner, course, first)
    scoped = writer.grant(space, [*tools, 'read_page'])
    blind = writer.grant(space, tools)
    item = dict(kind='text', x=52, y=98, width=300, height=72, text='Sort incoming samples',
                size=25, color='#194449', id=uid(), resource={'kind': 'page', 'id': source})
    card = dict(kind='page', x=420, y=96, width=250, height=84, pageId=source, id=uid())
    edge = {'source': item['id'], 'target': card['id']}
    query = {'version': 1, 'kind': 'page'}
    plan = {'version': 0, 'patch': {'objects': [item,card], 'connect': [edge]}}
    def preview(change):
        return {**change, 'preview': scoped.tool(space, 'preview_canvas_patch', change)['preview'], 'requestId': uid()}
    def apply(command):
        return scoped.tool(space, 'apply_canvas_patch', command)
    def sync(actor, cursor=None):
        return actor.tool(space, 'sync_surface_changes', {'stream':'canvas', **({'cursor':cursor} if cursor else {})})
    def inspect(actor, v=1):
        return actor.tool(space, 'list_canvas_sources', {**query, 'version':v})['sources']
    def assert_origin(info):
        assert info['recorded']['version'] == 1 and info['recorded']['agentId'] == scoped.installation
        assert info['recorded']['userId'] == writer.user['id'] and info['recorded']['releaseId'] == old['id']

    assert apply(preview(plan))['version'] == 1
    blind.tool(space,'list_canvas_sources',query,403)
    assert len(inspect(scoped)) == 2
    for ref in inspect(learner):
        assert_origin(ref)
        assert ref['status'] == 'current' and old['editionId'] in ref['latest']['url']
    cursors = {actor: sync(actor)['cursor'] for actor in [scoped,blind]}
    document = '/v1' + root + '/documents/' + source
    writer.patch(document, {'revision':writer.request(document)['revision'], 'markdown':'Awaiting supervisor review.'})
    assert all(ref['status']=='current' for ref in inspect(scoped))
    assert not sync(scoped,cursors[scoped])['refresh']
    before = preview({'version':1, 'patch':{'objects':[{**item, 'id':uid(), 'y': 300}]}})
    _, cmd = prepare(owner, learner, course, replacement, 2)
    final = activate(owner, course, cmd)
    scoped.tool(space,'apply_canvas_patch',before,409)
    for actor,cursor in cursors.items():
        result = sync(actor,cursor)
        assert not result['events'] and result['refresh'] == (actor == scoped)
    for ref in inspect(scoped):
        assert_origin(ref)
        assert ref['status']=='changed' and ref['latest']['releaseId']==final['id']
    print('PASS source permission, unchanged draft, approved-only refresh, changed preview rejected')
    assert apply(preview({'version':1,'patch':{'objects':[{**item, 'y':108}]}}))['version']==2
    assert inspect(scoped,2)==inspect(scoped)
    link, sheet = inspect(scoped,2)
    confirmation = {k:link[k] for k in ['objectId','slot','kind','sourceId']}
    patch = {'version':2, 'patch':{'confirmSources':[{**confirmation, 'releaseId':old['id'],
        'revision':link['recorded']['revision']}]}}
    blind.tool(space,'preview_canvas_patch',patch,403)
    scoped.tool(space,'preview_canvas_patch',patch,409)
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser_user(browser, owner, 1216, 832)
        skip_guide(page)
        base = origin + '/app/space/' + space + '/canvas?object='
        page.goto(base + item['id'])
        page.get_by_text('Release changed', exact=True).click()
        inspector = page.get_by_role('group', name='Canvas properties')
        expect(inspector.get_by_text(old['id'], exact=True)).to_be_visible()
        expect(inspector.get_by_text(link['recorded']['revision'], exact=True)).to_be_visible()
        expect(inspector).to_contain_text(final['id'][:8])
        still(page, 'canvas-changed')
        with page.expect_response('**/canvas/apply') as approval:
            click(inspector, 'Use this revision')
        assert approval.value.ok, approval.value.status
        receipt = approval.value.json()
        assert receipt['changes'] == [{'id':item['id'],'action':'edited','fields':['source']}]
        page.reload()
        inspector.get_by_text('Release ' + final['id'][:8] + ' · Current', exact=True).click()
        expect(inspector.get_by_text(final['id'], exact=True)).to_be_visible()
        expect(inspector.get_by_text(link['latest']['revision'], exact=True)).to_be_visible()
        page.goto(base + card['id'])
        page.get_by_text('Release changed', exact=True).wait_for()
        edition = page.get_by_role('group',name='Canvas properties').get_by_role('link', name='Orchard sample intake').first
        assert final['editionId'] in edition.get_attribute('href')
        browser.close()
    refreshed, retained = inspect(scoped,3)
    assert refreshed['recorded']['userId']==owner.user['id'] and refreshed['recorded']['agentId'] is None
    assert refreshed['recorded']['version']==3 and refreshed['status']=='current'
    assert retained==sheet and inspect(scoped)==[link,sheet]
    assert owner.request(root+'/canvas')['board']['objects'][0] == {**item,'y':108}
    print('PASS moving a shape preserves the pin, human review confirms only that link, history and approved card navigation preserved')


if __name__ == '__main__':
    run()

"""Move one reviewed passage to a workspace, with the return link visible only to its writer."""
import json
from playwright.sync_api import sync_playwright, expect
from lab import register, browser_user, uid, origin, skip_guide
from evidence_ui import click, still


def share(page, actor, space, note, passage, title, drop=False, prefix=''):
    base = origin + '/app/space/' + space
    url = '/spaces/' + space + '/notes/' + note['id'] + '/excerpts'
    page.goto(base + '/notes/' + note['id'])
    click(page, 'Note actions')
    click(page, 'Share a passage')
    panel = page.get_by_role('dialog')
    click(panel, 'Use first paragraph')
    expect(panel.get_by_role('blockquote')).to_have_text(passage)
    panel.get_by_label('Workspace page title').fill(title)
    assert not actor.request(url)['excerpts']
    still(page, prefix + 'excerpt-preview')
    ids = []

    def lost(route):
        response = route.fetch()
        assert response.ok, response.status
        ids.append(response.json()['pageId'])
        route.abort()

    if drop:
        page.route('**/api' + url, lost, times=1)
        click(panel, 'Create workspace page')
        expect(panel.get_by_role('alert')).to_contain_text('confirm')
    with page.expect_response('**/api' + url) as result:
        click(panel, 'Retry' if drop else 'Create workspace page')
    assert result.value.ok, result.value.status
    receipt = result.value.json()
    if drop:
        assert ids == [receipt['pageId']]
    expect(panel).to_contain_text('Access to your original note hasn’t changed')
    panel.get_by_role('link', name='Save to memory').click()
    click(page, 'Use first paragraph')
    expect(page.get_by_label('Who can use this')).to_have_value('personal')
    page.get_by_label('Who can use this').select_option('workspace')
    still(page, prefix + 'shared-memory')
    with page.expect_response('**/tools/retain_observation') as kept:
        click(page, 'Share with workspace')
    assert kept.value.ok, kept.value.status
    observation = kept.value.json()['result']
    click(page, 'View')
    expect(page.get_by_role('dialog')).to_contain_text(passage)
    return receipt, observation


def keyboard(engine, writer, peer, space):
    # The first paragraph contains a second line the writer must not share.
    passage = 'Use the north desk.'
    private = passage + '\nPersonal appointment at 8.'
    path = '/spaces/' + space + '/notes'
    note = writer.post(path, dict(title='My visit', markdown=private, requestId=uid()))['note']
    browser = engine.launch()
    page = browser_user(browser, writer, 390, 844)
    page.goto(origin + '/app/space/' + space + '/notes/' + note['id'])
    click(page, 'Note actions')
    click(page, 'Share a passage')
    panel = page.get_by_role('dialog')
    source = panel.get_by_role('textbox', name='Select text or trim this copy')
    page.keyboard.press('Tab')
    expect(source).to_be_focused()
    for _ in passage:
        page.keyboard.press('Shift+ArrowRight')
    page.keyboard.press('Tab')
    expect(panel.get_by_role('button', name='Use selection')).to_be_focused()
    page.keyboard.press('Enter')
    quote = panel.get_by_role('blockquote')
    expect(quote).to_be_focused()
    expect(quote).to_have_text(passage)
    page.keyboard.press('Tab')
    expect(panel.get_by_label('Workspace page title')).to_be_focused()
    page.keyboard.type('Receiving hours')
    click(panel, 'Change passage')
    expect(source).to_be_focused()
    source.fill('Use the east desk.')
    expect(panel.get_by_role('button', name='Use passage')).to_be_disabled()
    expect(panel.get_by_role('button', name='Create workspace page')).to_be_disabled()
    click(panel, 'Reset copy')
    expect(source).to_have_value(private)
    source.fill(passage)
    click(panel, 'Use passage')
    expect(quote).to_have_text(passage)
    still(page, 'keyboard-quote-' + engine.name)
    with page.expect_response('**/notes/' + note['id'] + '/excerpts') as saved:
        click(panel, 'Create workspace page')
    assert saved.value.ok
    assert peer.request('/pages/' + saved.value.json()['pageId'])['page']['markdown'] == passage
    latest = writer.request(path + '/' + note['id'])['note']
    assert latest['markdown'] == private and latest['baseId'] == note['baseId']
    browser.close()
    print('PASS', engine.name, 'keyboard selection, exact copy only, focus, private second line excluded')


def run():
    writer, editor = register('Field inspector'), register('Second editor')
    space = writer.post('/spaces', {'name': 'Packing shed'})['space']['id']
    writer.invite(space, editor, 'editor')
    root = '/spaces/' + space
    passage = 'The receiving bench has moved to the west wall.'
    secret = 'UnsharedFieldComment'
    title = 'Receiving bench inspection'
    private = dict(title='Personal shift record', folder='April/Site visit', markdown=passage + '\n\n' + secret)
    note = writer.post(root + '/notes', {**private, 'requestId': uid()})['note']
    path = root + '/notes/' + note['id']
    payload = {'baseId': note['baseId'], 'requestId': uid(), 'title': title, 'passage': passage}
    editor.post(path + '/excerpts', payload, 404)
    editor.request(path + '/excerpts', status=404)
    writer.post(path + '/excerpts', {**payload, 'baseId': uid()}, 409)
    writer.post(path + '/excerpts', {**payload, 'passage': 'This is missing.'}, 409)
    assert not writer.request(path + '/excerpts')['excerpts']
    assert not [p for p in editor.request(root + '/pages')['pages'] if p['title'] == title]
    agent = writer.grant(space, ['find_private_notes', 'read_private_note', 'read_page'])
    writer.put(path + '/access', dict(expected='none', permission='read', agentId=agent.installation))
    assert secret in agent.tool(space, 'read_private_note', {'noteId': note['id']})['markdown']
    agent.post(path + '/excerpts', payload, 401)
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser_user(browser, writer, 390, 844)
        skip_guide(page)
        receipt, memory = share(page, writer, space, note, passage, title, True)
        public = receipt['pageId']
        writer.post(path + '/excerpts', {**payload, 'requestId': uid()}, 409)
        assert len([p for p in editor.request(root + '/pages')['pages'] if p['title'] == title]) == 1
        assert writer.request(path)['note']['baseId'] == note['baseId']
        entry, = writer.request(path + '/excerpts')['excerpts']
        assert entry['noteRevision'] == note['baseId'] and entry['pageRevision'] == receipt['pageRevision']
        assert entry['start'] == 0 and entry['characters'] == len(passage) and entry['author'] == writer.user['id']
        related = {'linkedTo': {'kind': 'page', 'id': public}}
        assert writer.tool(space, 'find_private_notes', related)['notes'][0]['id'] == note['id']
        assert not editor.tool(space, 'find_private_notes', related)['notes']
        assert not agent.tool(space, 'find_private_notes', related)['notes']
        lookup = {'sourceKind': 'page', 'observationId': memory['observationId']}
        current = editor.tool(space, 'inspect_observation', lookup)
        assert current['observation']['sourceId'] == public
        assert current['observation']['data']['evidence'] == passage
        shared_page = editor.request('/pages/' + public)
        assert shared_page['page']['markdown'] == passage
        backlinks = editor.request('/pages/' + public + '/backlinks?references=1')
        search = editor.request(root + '/search?q=' + secret)
        data = json.dumps([shared_page, backlinks, current, search])
        for word in [note['id'], note['baseId'], private['folder'], private['title'], secret]:
            assert word not in data, 'Private material appeared in shared data'
        print('PASS stale, forged, peer and connection denials, lost response, private source, team quote and memory')
        new = writer.patch(path, {'baseId': note['baseId'], 'requestId': uid(), 'changes': {'folder': 'June'}})
        assert new['note']['baseId'] != entry['noteRevision']
        doc = '/v1' + root + '/documents/' + public
        editor.patch(doc, {'revision': editor.request(doc)['revision'], 'markdown': 'Updated after inspection.'})
        page.goto(origin + '/app/space/' + space + '/notes/' + note['id'])
        click(page, 'Note actions')
        click(page, 'Links and backlinks')
        link = page.get_by_role('dialog').get_by_role('link', name=title)
        expect(link).to_contain_text('Note changed')
        expect(link).to_contain_text('Page changed')
        assert editor.tool(space, 'inspect_observation', lookup)['observation']['status'] == 'changed'
        browser.close()
        print('PASS independent note and page revisions, changed evidence and private return link')
        for engine in (pw.chromium, pw.webkit):
            keyboard(engine, writer, editor, space)


if __name__ == '__main__':
    run()

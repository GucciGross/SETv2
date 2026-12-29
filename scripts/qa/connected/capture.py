"""Private capture, independent grants, typed graph edges and portable links."""
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from zipfile import ZipFile
from playwright.sync_api import sync_playwright, expect
from lab import skip_guide, browser_user, origin, register, assert_width, uid
from agents import authorize
from procedures import scenario, prepare, activate
from illustration import snap


def run():
    owner, editor, learner = register('Writer'), register('Coauthor'), register('Reader')
    space, page, course = scenario(owner, editor, learner)
    _, update = prepare(owner, learner, course)
    approved = activate(owner, course, update)
    root = '/spaces/'+space+'/notes'
    base = origin + '/app/space/'+space
    first = owner.grant(space, ['create_private_note', 'read_private_note', 'link_private_note',
                                'edit_private_note', 'read_page', 'read_issue'])
    second = owner.grant(space, ['read_private_note', 'link_private_note'])
    general = authorize(owner, space)
    note = {'title': 'Rainfall', 'requestId': uid(), 'markdown': 'Filed on Monday.', 'folder': 'Field visits'}
    general.call('create_private_note', note, True)
    second.tool(space, 'create_private_note', note, 403)
    with ThreadPoolExecutor(max_workers=3) as pool:
        receipts = list(pool.map(lambda _: first.tool(space, 'create_private_note', note), range(3)))
    first_result = receipts[0]
    assert receipts == [first_result]*3 and set(first_result) == {'noteId', 'baseId', 'requestId'}
    key = first_result['noteId']
    read = {'noteId': key}
    path = root+'/'+key
    first.tool(space, 'read_private_note', read, 404)
    assert not learner.request(root)['notes'] and len(owner.request(root)['notes']) == 1
    other = owner.post(root, {'title': 'Garden', 'requestId': uid(), 'markdown': 'Planting schedule.'})['note']
    for a in (first, second):
        owner.put(path+'/access', {'agentId': a.installation, 'expected': 'none', 'permission': 'edit'})
    link = {**first_result, 'requestId': uid(), 'action': 'add', 'target': {'kind': 'note', 'id': other['id']}}
    second.tool(space, 'link_private_note', link, 403)
    first.tool(space, 'link_private_note', link, 404)
    owner.put(root+'/'+other['id']+'/access', {'agentId': first.installation, 'expected': 'none', 'permission': 'read'})
    added = first.tool(space, 'link_private_note', link)
    assert added == first.tool(space, 'link_private_note', link)
    assert first.tool(space, 'create_private_note', note) == first_result
    assert '[[note:'+other['id']+'|Garden]]' in first.tool(space, 'read_private_note', read)['markdown']
    first.tool(space, 'link_private_note', {**link,'requestId':uid()}, 409)
    remove = {**added, 'requestId': uid(), 'action':'remove'}
    removed = first.tool(space, 'link_private_note', remove)
    assert first.tool(space, 'read_private_note', read)['markdown'] == note['markdown']
    again = first.tool(space, 'link_private_note', {**link,'requestId':uid(),'baseId':removed['baseId']})
    first.tool(space, 'link_private_note', {**again,'requestId':uid(),'target':{'kind':'page','id':page}})
    print('PASS delivery without self-grant, three simultaneous retries, dependency permissions and revision-bound link edits')
    owner.patch(root+'/'+other['id'], {'baseId':other['baseId'],'requestId':uid(),
                'changes':{'folder':'Greenhouse','title':'Garden log'}})
    archive = ZipFile(BytesIO(owner.request(root+'/export', raw=True)))
    assert '[Garden](../Greenhouse/Garden%20log.md)' in archive.read('Field visits/Rainfall.md').decode()
    assert b'Garden' in archive.read('set-notes.json')
    issue = editor.tool(space,'create_issue',{'requestId':uid(),'fields':{'title':'Find soil samples'}})
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        tab = browser_user(browser, owner, 390, 844)
        click=lambda label:tab.get_by_role('button',name=label,exact=True).click()
        skip_guide(tab)
        tab.goto(base+'/notes/'+key)
        tab.locator('[data-target="page:'+page+'"]').first.click()
        tab.wait_for_url('**/paths?path='+course+'&edition='+approved['editionId'])
        tab.go_back()
        tab.locator('[data-target="note:'+other['id']+'"]').first.click()
        tab.wait_for_url(base+'/notes/'+other['id'])
        expect(tab.get_by_role('button',name='Field visits/Rainfall')).to_be_visible()
        tab.go_back()
        click('Note actions')
        tab.get_by_role('dialog',name='Note actions').get_by_role('button',name='Agent access').click()
        access = tab.get_by_role('dialog',name='Agent access')
        for a in (first, second):
            expect(access.get_by_text(a.installation[:8],exact=True)).to_be_visible()
        tab.keyboard.press('Escape')
        click('Note actions')
        click('Link a workspace item')
        tab.get_by_label('Item type').select_option('issue')
        picker = tab.get_by_role('dialog',name='Link a workspace item')
        expect(picker.get_by_text('Find soil samples',exact=True)).to_be_visible()
        snap(tab,'link-issue')
        assert_width(tab)
        picker.get_by_text('Find soil samples',exact=True).click()
        expect(tab.locator('.note-status')).to_have_text('Saved')
        tab.locator('[data-target="issue:'+issue['issueId']+'"]').first.click()
        tab.wait_for_url(base+'/work/'+issue['issueId'])
        assert not editor.request(root)['notes']
        print('PASS relative Markdown after rename, current approved link, backlink, distinct grants and mobile issue navigation')
        browser.close()


if __name__=='__main__':
    run()

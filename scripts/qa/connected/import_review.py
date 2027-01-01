"""Preview conflicts, keep both, undo only unchanged and unused imports, then restore."""
from io import BytesIO
from zipfile import ZipFile, ZIP_DEFLATED
import json
import re
import warnings
from urllib.error import HTTPError
from playwright.sync_api import sync_playwright, expect
from evidence_ui import click, still
from lab import register, origin, browser_user, skip_guide, uid
from recovery import archive
from notes import pixel


def build(*pairs):
    stream = BytesIO()
    with ZipFile(stream, 'w', compression=ZIP_DEFLATED) as z:
        for path, data in pairs:
            z.writestr(path, data)
    return stream.getvalue()


def run():
    writer, second = register('Robin Lane'), register('Coauthor')
    space = writer.workspace()
    writer.invite(space,second,'editor')
    root = '/spaces/' + space
    notes = root + '/notes'
    record = writer.post(notes, dict(requestId=uid(), title='Start', folder='Record', markdown='Original note.'))['note']
    before = writer.request(notes)['notes']
    meta = dict(id=record['id'], file='Log.md', title='Start', tags=['north'], template=False)
    with warnings.catch_warnings():
        warnings.simplefilter('ignore', UserWarning)
        bad = [
            (build(('../Escape.md','Test')), 'unsafe'),
            (build(('C:/Outside.md','Test')), 'unsafe'),
            (build(('Shift.md','First'), ('Shift.md','Second')), 'Two files'),
            (build(('Log.md','First'), ('set-notes.json', json.dumps({'format':'set-notes/1', 'notes':[meta,meta]}))),
             'Repeated metadata'),
        ]
    for data, reason in bad:
        try:
            archive(writer,root,data)
            raise AssertionError('Unexpected acceptance')
        except HTTPError as err:
            assert err.code == 422 and reason in json.load(err)['error'],reason
    assert writer.request(notes)['notes']==before
    front = '---\nid: ' + record['id'] + '\nsource: Field station\ntags: [west]\n---\n'
    data = build(('Record/Start.md', front + 'Incoming copy.'),
                 ('Record/Index.md', front + '[Entry](Start.md)'),
                 ('Record/Edited.md','Keep later additions.'),
                 ('Record/Read.md','Retain the grant.'),
                 ('Record/Plot.md','A field sample.\n\n![[photo.png]]'),
                 ('Record/photo.png',pixel),
                 ('Record/Summary.md','[[Plot]]'))
    preview = archive(writer,root,data)
    assert preview['review']['collisions']==['Record/Start.md']
    assert len(preview['review']['titles'])==5
    print('PASS invalid paths, duplicate entries, conflicting metadata, default skip, zero writes during preview')
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        tab = browser_user(browser,writer,1280,860)
        skip_guide(tab)
        tab.goto(origin+'/app/space/'+space+'/notes')
        click(tab,'Import')
        panel = tab.get_by_role('dialog')
        panel.locator('input[type=file]').set_input_files(dict(name='Visit.zip', mimeType='application/zip', buffer=data))
        tab.route('**/notes/import', lambda route: route.abort(), times=1)
        click(panel,'Review files')
        expect(panel.get_by_role('alert')).to_contain_text('Nothing was imported')
        assert writer.request(notes)['notes'] == before
        click(panel,'Review files')
        expect(panel).to_contain_text('5 notes and 1 attachment')
        labels = []

        def observe_review(route):
            labels.append(panel.locator('button[type=submit]').inner_text().strip())
            route.continue_()

        tab.route('**/notes/import', observe_review, times=1)
        click(panel,'Keep both')
        expect(panel).to_contain_text('6 notes and 1 attachment')
        assert labels == ['Checking…'] and writer.request(notes)['notes'] == before
        expect(panel).to_contain_text('same source ID')
        expect(panel).to_contain_text('Record/Start.md → Record/Start 2')
        still(tab,'import-preview')
        tab.route('**/notes/import', observe_review, times=1)
        with tab.expect_response('**/notes/import') as imported:
            click(panel,'Import notes')
        assert imported.value.ok and labels[-1] == 'Importing…'
        expect(panel).to_have_count(0)
        ids = imported.value.json()['ids']
        assert len(set(ids))==6 and record['id'] not in ids
        assert writer.request(notes+'/'+record['id'])['note']['markdown']=='Original note.'
        saved = {n['title']:n for n in (writer.request(notes+'/'+key)['note'] for key in ids)}
        assert saved['Start 2']['frontmatter']==front
        assert '[[Record/Start 2|Entry]]' in saved['Index']['markdown']
        url = notes + '/imports'
        batch, = writer.request(url)['batches']
        assert not batch['undone'] and batch['count']==6
        path = url + '/' + batch['batchId']
        assert not second.request(url)['batches']
        second.request(path,status=404)
        actor=writer.grant(space,['read_private_note'])
        actor.request(path,status=401)
        writer.put(notes+'/'+saved['Read']['id']+'/access',dict(expected='none', permission='read', agentId=actor.installation))
        click(tab,'Import')
        click(panel,'Recent imports')
        panel.get_by_role('button',name='Record/Start',exact=False).click()
        click(panel,'Review undo')
        expect(panel).to_contain_text('Move to Trash (5)')
        print('PASS separate new IDs, correct links to numbered copies, private commit receipts, explicit note grant')
        edited = saved['Edited']
        writer.patch(notes+'/'+edited['id'],dict(requestId=uid(),baseId=edited['baseId'],
            changes={'markdown':'See [[Record/Index]].'}))
        click(panel,'Move 5 notes to Trash')
        expect(panel.get_by_role('alert')).to_contain_text('notes changed')
        assert len(writer.request(notes)['notes'])==7
        click(panel,'Review again')
        expect(panel).to_contain_text('Move to Trash (2)')
        expect(panel).to_contain_text('Keep · edited (1)')
        expect(panel).to_contain_text('Keep · still in use (3)')
        tab.set_viewport_size(dict(width=390,height=844))
        still(tab,'undo-review')
        replies=[]
        def interrupted(route):
            reply=route.fetch()
            assert reply.ok
            replies.append(reply.json())
            route.abort()
        tab.route('**/imports/*/undo',interrupted,times=1)
        click(panel,'Move 2 notes to Trash')
        expect(panel.get_by_role('alert')).to_contain_text('confirm')
        with tab.expect_response('**/imports/*/undo') as retried:
            click(panel,'Move 2 notes to Trash')
        expect(panel).to_have_count(0)
        assert [retried.value.json()]==replies
        assert writer.request(url)['batches'][0]['undone']
        assert {n['title'] for n in writer.request(notes)['notes']}=={'Start','Start 2','Edited','Read','Index'}
        assert actor.tool(space,'read_private_note',{'noteId':saved['Read']['id']})['markdown']=='Retain the grant.'
        print('PASS stale review refused atomically, inbound chain retained, grant preserved, lost reply retried once')
        archive_ids = writer.request(notes+'?trashed=1')['notes']
        assert len(archive_ids)==2
        destination=notes+'/'+saved['Plot']['id']
        assert len(writer.request(destination+'/history')['versions'])==2
        trashed = writer.request(destination)['note']
        again=writer.patch(destination,dict(requestId=uid(),baseId=trashed['baseId'],changes={'archived':False}))['note']
        assert again['markdown']==saved['Plot']['markdown']
        image=re.search(r'/api(/files/notes/[a-f0-9-]+)',again['markdown'])[1]
        assert writer.request(image,raw=True)==pixel
        second.request(image,status=404)
        browser.close()
    print('PASS restore through Trash, exact original Markdown, private attachment bytes and revision history')


if __name__ == '__main__':
    run()

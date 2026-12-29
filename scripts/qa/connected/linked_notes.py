"""Follow personal references without including them in shared views or agent context."""
from playwright.sync_api import sync_playwright, expect
from lab import register, browser_user, skip_guide, uid, assert_width, origin
from illustration import snap
from procedures import scenario


def run():
    owner, editor, student = register('Researcher'), register('Collaborator'), register('Participant')
    space, page, _ = scenario(owner, editor, student)
    root = '/spaces/' + space
    base = origin + '/app/space/' + space
    item = owner.tool(space, 'create_issue', {'requestId': uid(), 'fields': {'title': 'Verify seed labels'}})
    issue = item['issueId']
    shape = dict(id=uid(), kind='rectangle', x=80, y=100, width=240, height=110, color='#156149')
    owner.put(root + '/canvas', {'version': 0, 'board': dict(format=1, objects=[shape], frames=[], links=[])})
    source = editor.request(root + '/h5p/card-source?kind=page&id=' + page)
    activity = editor.post(root + '/h5p/from-source', dict(
        requestId=uid(), source=dict(kind='page', id=page), revision=source['origin']['revision'],
        title='Intake practice', cards=[dict(question='What goes on the tray?', answer='Samples')]))['activity']
    owner.post('/h5p/activities/' + activity['id'] + '/publish', {'expectedRevision': 1})
    refs = {'page': page, 'canvas': shape['id'], 'issue': issue, 'activity': activity['id']}
    title = 'Nursery visit in March'
    body = '\n\n'.join('[[' + k + ':' + ref + '|Fieldwork]]' for k, ref in refs.items())
    note = owner.post(root + '/notes', dict(title=title, markdown=body, requestId=uid()))['note']
    owner.post(root + '/notes', dict(title='Code samples', markdown='```\n'+body+'\n```', requestId=uid()))
    path = root + '/notes/' + note['id']
    all_reads = ['read_private_note', 'find_private_notes', 'read_page', 'read_issue', 'read_canvas',
                 'h5p_list_activities']
    one = owner.grant(space, all_reads)
    narrow = owner.grant(space, all_reads[:2])
    lookup = lambda k: {'linkedTo': {'kind': k, 'id': refs[k]}}
    for k in refs:
        assert not one.tool(space, 'find_private_notes', lookup(k))['notes']
        assert not editor.tool(space, 'find_private_notes', lookup(k))['notes']
        assert not student.tool(space, 'find_private_notes', lookup(k))['notes']
    for actor in [one, narrow]:
        owner.put(path + '/access', dict(expected='none', permission='read', agentId=actor.installation))
    for k in refs:
        narrow.tool(space, 'find_private_notes', lookup(k), 403)
        result, = one.tool(space, 'find_private_notes', lookup(k))['notes']
        assert result['id'] == note['id'] and result['title'] == title
    assert title not in str(editor.request('/pages/' + page + '/backlinks?references=1'))
    print('PASS shared items and fenced code stay separate from private references, both agent grants required')
    with sync_playwright() as p:
        browser = p.chromium.launch()
        screen = browser_user(browser, owner)
        skip_guide(screen)
        role = screen.get_by_role
        click = lambda name: role('button', name=name, exact=True).click()
        dialog = role('dialog', name='My linked notes')
        lookups = []
        screen.on('request', lambda r: lookups.append(r.url) if r.url.endswith('/tools/find_private_notes') else None)
        for k, url in [('page', '/page/'+page), ('canvas', '/canvas?object='+refs['canvas']),
                       ('activity', '/h5p/'+refs['activity']), ('issue', '/work/'+issue)]:
            if k in ('activity','issue'):
                screen.set_viewport_size({'width': 360, 'height': 765})
            screen.goto(base+url)
            expect(role('button', name='My linked notes')).to_be_visible()
            assert not lookups and title not in screen.locator('body').inner_text()
            click('My linked notes')
            link = dialog.get_by_role('link', name=title)
            expect(link).to_have_attribute('href', '/app/space/'+space+'/notes/'+note['id'])
            assert_width(screen)
            assert len(lookups) == 1
            lookups.clear()
            snap(screen, 'private-from-' + k)
            link.click()
            expect(role('textbox', name='Note title')).to_have_value(title)
            print('PASS private lookup on demand from', k)
        screen.goto(base+'/work/'+issue)
        click('My linked notes')
        click('New linked note')
        dialog.get_by_label('New note title').fill('Visit questions')
        replies = []

        def lose_once(route):
            result = route.fetch()
            replies.append(result.json()['result'])
            if len(replies) == 1:
                route.abort()
            else:
                route.fulfill(response=result)
        screen.route('**/tools/create_private_note', lose_once)
        click('Create and open')
        expect(dialog.get_by_role('alert')).to_be_visible()
        click('Create and open')
        screen.wait_for_url(base + '/notes/' + replies[0]['noteId'])
        expect(role('textbox', name='Note title', exact=True)).to_have_value('Visit questions')
        assert len(replies) == 2 and replies[0] == replies[1]
        assert len(owner.tool(space, 'find_private_notes', lookup('issue'))['notes']) == 2
        assert len(one.tool(space, 'find_private_notes', lookup('issue'))['notes']) == 1
        assert owner.tool(space, 'read_issue', {'issueId': issue})['issue']['version'] == 1
        screen.locator('[data-target="issue:'+issue+'"]').first.click()
        screen.wait_for_url(base+'/work/'+issue)
        click('My linked notes')
        expect(dialog.get_by_role('link')).to_have_count(2)
        owner.put(path+'/access', dict(expected='read',permission='none',agentId=one.installation))
        assert not one.tool(space, 'find_private_notes', lookup('issue'))['notes']
        peer = browser_user(browser, editor, 320, 720)
        skip_guide(peer)
        peer.goto(base+'/work/'+issue)
        peer.get_by_role('button', name='My linked notes').click()
        expect(peer.get_by_text('No notes linked yet.')).to_be_visible()
        assert title not in peer.locator('body').inner_text()
        assert_width(peer)
        print('PASS exact retry, no shared change, no implicit grant, revoked and separate editor isolation')
        browser.close()


if __name__ == '__main__':
    run()

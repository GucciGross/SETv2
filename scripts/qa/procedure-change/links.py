"""Compare both learner entry points after a live edit. Writes fictional accounts to a disposable stack."""
import json
import os
from urllib.parse import urlparse
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

port = os.getenv('SET_TEST_PORT', '')
if not __debug__ or os.getenv('SET_DISPOSABLE_TEST') != '1' or not port.isdigit() or not 1 <= int(port) <= 65535:
    raise RuntimeError('Requires SET_DISPOSABLE_TEST=1, SET_TEST_PORT and assertions on a fresh local stack')
base = 'http://127.0.0.1:' + str(int(port))

with sync_playwright() as p:
    client = p.request.new_context()

    def call(who, path, body=None, method=None):
        result = client.fetch(base + '/api' + path, method=method or ('POST' if body else 'GET'),
                              headers={'authorization': 'Bearer ' + who['token']} if who else {},
                              data=body, max_redirects=0)
        assert result.status == 200, (path, result.status)
        return result.json()

    def register(name):
        user = call(None, '/auth/register', dict(name=name, email=str(uuid4())+'@example.test', password=str(uuid4())))
        call(user, '/users/onboarding', {'welcomed': True}, 'PUT')
        return user

    assert call(None, '/ready')['ok']
    owner, viewer = register('North manager'), register('Desk learner')
    space = '/spaces/' + call(owner, '/spaces', {'name': 'North library'})['space']['id']
    call(owner, space + '/settings', {'settings': {'surfaces': {'paths': True}}}, 'PATCH')
    call(owner, space + '/invite', {'email': viewer['user']['email'], 'role': 'viewer'})
    doc = call(owner, '/v1' + space + '/documents', dict(title='North holds', markdown='Release to cart A.'))
    path = call(owner, space + '/paths', dict(title='North opening', items=[dict(pageId=doc['id'])]))['path']['id']
    course = '/v1' + space + '/courses/' + path
    review = call(owner, course + '/review')
    edition = call(owner, course + '/editions', dict(digest=review['digest']))['edition']['id']
    call(owner, '/v1' + space + '/tools/create_training_rule',
         dict(arguments=dict(requestId=str(uuid4()), editionId=edition, audience='viewer', dueDays=7)))
    call(owner, '/v1' + space + '/documents/' + doc['id'],
         dict(revision=doc['revision'], markdown='Release to cart B.'), 'PATCH')
    assert any(n['payload'].get('editionId') == edition for n in call(viewer, '/notifications')['notifications'])

    browser = p.chromium.launch()
    tab = browser.new_page(service_workers='block', reduced_motion='reduce')
    tab.add_init_script("localStorage.setItem('set_token', " + json.dumps(viewer['token']) + ")")
    tab.route('**/*', lambda r: r.continue_() if urlparse(r.request.url).netloc == urlparse(base).netloc else r.abort())
    root = base + '/app/space/' + space.split('/')[-1]
    href = '/paths?path=' + path + '&edition=' + edition
    for route in ('tasks', 'bell'):
        tab.goto(root + '/tasks')
        link = tab.locator('a[href$="' + href + '"]').first
        expect(link).to_be_visible()
        if route == 'tasks':
            link.click()
        else:
            tab.get_by_role('button', name='Notifications', exact=True).click()
            tab.get_by_role('region', name='Notifications').get_by_text('North opening', exact=False).click()
        tab.wait_for_url('**/paths*')
        if tab.url == root + '/paths#' + path:
            tab.unroute_all(behavior='wait')
            browser.close()
            raise SystemExit(route + ' opened the live path instead of assigned edition 1')
        expect(tab).to_have_url(root + href)
        expect(tab.get_by_role('article')).to_contain_text('Release to cart A.')
        print(route + ' opened the assigned edition')

    if os.getenv('SET_TEST_PROCEDURE_RELEASE') == '1':
        copy = call(owner, '/v1' + space + '/documents', dict(title='Counter guide', markdown='Release to cart A.'))
        manager = browser.new_page(service_workers='block', reduced_motion='reduce')
        manager.add_init_script("localStorage.setItem('set_token', " + json.dumps(owner['token']) + ")")
        manager.route('**/*', lambda r: r.continue_() if urlparse(r.request.url).netloc == urlparse(base).netloc else r.abort())
        manager.goto(root + '/paths#' + path)
        manager.get_by_role('link', name='Prepare update').click()
        expect(manager.get_by_role('checkbox', name='Desk learner')).to_be_checked()
        manager.get_by_role('checkbox', name='Assign to new viewers who join later').check()
        manager.get_by_role('button', name='Preview update').click()
        expect(manager.get_by_text('Replacement procedure')).to_be_visible()
        with manager.expect_response('**/procedure/activate') as response:
            manager.get_by_role('button', name='Approve and assign').click()
        assert response.value.ok, response.value.status
        active = response.value.json()
        expect(manager.get_by_role('heading', name='Update approved')).to_be_visible()
        manager.get_by_role('button', name='View current update and report').click()
        expect(manager.get_by_role('region', name='Release results')).to_contain_text('0 of 1 acknowledged')

        tab.goto(root + href)
        expect(tab.get_by_text('Historical edition.', exact=False)).to_be_visible()
        expect(tab.get_by_role('article')).to_contain_text('Release to cart A.')
        expect(tab.get_by_role('button', name='Acknowledge lesson 1')).to_have_count(0)
        tab.get_by_role('button', name='Notifications', exact=True).click()
        tab.get_by_role('region', name='Notifications').get_by_text('Procedure update · North opening').click()
        expect(tab).to_have_url(root + '/tasks?release=' + active['id'])
        expect(tab.get_by_role('region', name='Procedure updates')).to_contain_text('Release to cart B.')
        tab.goto(root + '/paths?path=' + path + '&edition=' + active['editionId'])
        expect(tab.get_by_text('Current procedure.', exact=False)).to_be_visible()
        expect(tab.get_by_role('article')).to_contain_text('Release to cart B.')
        expect(tab.get_by_role('button', name='Acknowledge lesson 1')).to_have_count(0)
        live = '/pages/' + doc['id']
        saved = call(owner, live)['page']
        assert not {'workingCopy', 'superseded', 'editionUrl'}.intersection(saved)
        call(owner, live, dict(revision=saved['revision'], markdown='Proposed cart C.'), 'PATCH')
        manager.goto(root + '/page/' + doc['id'])
        expect(manager.get_by_text('This working copy differs', exact=False)).to_be_visible()
        manager.get_by_role('link', name='Open approved edition').click()
        expect(manager.get_by_role('article')).to_contain_text('Release to cart B.')
        print('Owner approval, report, procedure notice, working copy and historical wording passed')

        editor = register('Shift manager')
        call(owner, space + '/invite', {'email': editor['user']['email'], 'role': 'editor'})
        author = browser.new_page(service_workers='block', reduced_motion='reduce')
        author.add_init_script("localStorage.setItem('set_token', " + json.dumps(editor['token']) + ")")
        author.route('**/*', lambda r: r.continue_() if urlparse(r.request.url).netloc == urlparse(base).netloc else r.abort())
        author.goto(root + '/paths#' + path)
        author.get_by_role('link', name='Prepare update').click()
        author.get_by_role('textbox', name='Proposed procedure').fill('Release to cart B. If offline, call the lead.')
        author.get_by_role('checkbox', name='Add decision checks').check()
        for label, prompt, answer in [('Initial check 1','The desk is offline. What now?',2),
                                      ('Day seven 1','The hold just expired and the network works.',1)]:
            form = author.get_by_role('group', name=label)
            form.get_by_label('What should the learner do?').fill(prompt)
            form.get_by_label('Choice 1', exact=True).fill('Use cart B')
            form.get_by_label('Choice 2', exact=True).fill('Call the lead')
            form.get_by_label(f'Choice {answer} is correct').check()
            form.get_by_label('Explain the decision').fill('Only release while online.')
        author.get_by_role('button', name='Preview update').click()
        author.get_by_role('button', name='Send for owner review').click()
        expect(author.get_by_role('heading', name='Sent for owner review')).to_be_visible()
        assert call(owner, live)['page']['markdown'] == 'Proposed cart C.'
        manager.goto(root + '/tasks')
        manager.get_by_role('button', name='Notifications', exact=True).click()
        manager.get_by_role('button', name='Review procedure · North opening').click()
        expect(manager.get_by_text('Submitted by Shift manager.', exact=False)).to_be_visible()
        with manager.expect_response('**/procedure/activate') as accepted:
            manager.get_by_role('button', name='Approve and assign').click()
        assert accepted.value.ok, accepted.value.status
        tab.goto(root)
        required = tab.get_by_role('region', name='Next required task')
        expect(required).to_contain_text('North holds')
        expect(required).to_contain_text('Closes')
        required.get_by_role('link', name='Read and acknowledge').click()
        expect(tab).to_have_url(root + '/tasks?release=' + accepted.value.json()['id'])
        tab.get_by_role('button', name='Acknowledge this update').click()
        expect(tab.get_by_text('The hold just expired', exact=False)).to_have_count(0)
        tab.get_by_role('radio', name='Use cart B').check()
        tab.get_by_role('button', name='Submit decisions').click()
        expect(tab.get_by_text('Review this action · Call the lead')).to_be_visible()
        manager.get_by_role('button', name='View current update and report').click()
        expect(manager.get_by_role('region', name='Release results')).to_contain_text('0 of 1 first decisions correct')
        print('Editor submission, owner notification, first decision, corrective feedback and report passed')

        manager.goto(root + '/paths')
        manager.get_by_role('link', name='Alignment overview').click()
        row = manager.get_by_role('article', name='North holds')
        for label in ('0 of 1 correct', 'Includes new viewers', 'Available'):
            expect(row.get_by_text(label, exact=True)).to_be_visible()
        row.get_by_role('button', name='View report').click()
        expect(row.get_by_text('Title and ID both returned the approved text and edition link.')).to_be_visible()
        manager.get_by_role('link', name='Paused materials').click()
        review_copy = manager.get_by_role('link', name='Review Counter guide for North holds')
        review_copy.click()
        restore = manager.get_by_role('button', name='Restore page')
        expect(manager.get_by_role('button', name='Recheck saved changes')).to_be_visible()
        expect(restore).to_have_count(0)
        call(owner, '/v1' + space + '/documents/' + copy['id'],
             dict(revision=copy['revision'], markdown='Release to cart B. If offline, call the lead.'), 'PATCH')
        manager.get_by_role('button', name='Recheck saved changes').click()
        restore.click()
        manager.get_by_role('dialog').get_by_role('button', name='Restore page').click()
        expect(manager.get_by_text('Restoration approved', exact=False)).to_be_visible()
        manager.get_by_role('link', name='Back to paused materials').click()
        expect(manager.get_by_role('link', name='Paused materials')).to_be_visible()
        expect(review_copy).to_have_count(0)
        assert not call(viewer, '/pages/' + copy['id'])['page'].get('superseded')
        print('Alignment, new viewer policy, repair of a carried hold and learner access passed')

        active_id = accepted.value.json()['id']
        follow_up = root + '/paths?alignment&learners=' + active_id
        author.goto(follow_up)
        expect(author.get_by_role('heading', name='Learner follow-up')).to_be_visible()
        expect(author.get_by_text('Desk learner', exact=True)).to_be_visible()
        expect(author.get_by_text('0 of 1 correct')).to_be_visible()
        expect(author.get_by_role('button', name='Assign learners')).to_have_count(0)
        tab.goto(root)
        expect(tab.get_by_role('region', name='Next scheduled check')).to_contain_text('Day two practice')
        manager.get_by_role('link', name='Procedures').click()
        row.get_by_role('link', name='Follow up').click()
        expect(manager).to_have_url(follow_up)
        manager.get_by_role('button', name='Assign learners').click()
        manager.get_by_role('checkbox', name='Shift manager').check()
        manager.get_by_role('button', name='Review assignment').click()
        manager.get_by_role('dialog').get_by_role('button', name='Assign and notify').click()
        expect(manager.get_by_text('Assigned to 1 new learner.')).to_be_visible()
        expect(manager.get_by_text('0 of 1 correct')).to_be_visible()
        author.goto(root)
        expect(author.get_by_role('region', name='Next required task')).to_contain_text('North holds')
        print('Home, assignment schedule, editor visibility and owner follow-up passed')
    browser.close()

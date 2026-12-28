"""Exercise update review, assignment, retries and history using synthetic HTTP only."""
import os
from urllib.parse import urlparse
from uuid import UUID
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
assert urlparse(base).hostname in ('localhost', '127.0.0.1')
space, path_id, lesson, edition, learner, release = [f'10000000-0000-4000-8000-{i:012}' for i in range(6)]
root = f'{base}/app/space/{space}'
endpoint = f'/api/paths/{path_id}/procedure'
course = dict(id=path_id, space_id=space, title='North library', description='', items=[dict(pageId=lesson)],
              assignees=[learner], due_date=None, done_indices=[], can_edit_steps=False, has_activities=False)
source = dict(pageId=lesson, title='Holds', markdown='Use cart A after 48 hours.')
replacement = 'Use cart B after 24 hours.'
preview = dict(digest='a' * 64, before=source['markdown'], changes=['Time limit changed'], truncated=False, materials=[
    dict(kind='path', id=path_id, title='North library', reason='Contains this lesson', required=True),
    dict(kind='page', id=lesson, title='South branch', reason='Check timing', required=False),
])
proposal = dict(id='proposal', author='Editor', preview=preview,
                plan=dict(markdown=replacement, assignees=[learner], excludeIds=[lesson]))


def exercise(browser, role, pending=False, stale=False):
    page = browser.new_page(viewport={'width': 320 if role == 'owner' else 1280, 'height': 800},
                            reduced_motion='reduce', service_workers='block')
    page.add_init_script("localStorage.setItem('set_token', 'fixture-only')")
    page.route_web_socket('**/*', lambda _: None)
    errors, reads, previews, writes = [], [], [], []
    current = True
    page.on('pageerror', lambda e: errors.append(str(e)))

    def transport(route):
        req, url = route.request, urlparse(route.request.url)
        if url.netloc != urlparse(base).netloc:
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.continue_()
        if url.path == endpoint:
            reads.append(url.path)
            return route.fulfill(json=dict(source=source, eligible=[dict(id=learner, name='Reader', assigned=True)],
                                           suggestions=[dict(id=lesson, pageId=lesson, title='Holds', reason='Handover',
                                               author='Editor', fromAgent=True, markdown=replacement, stale=False,
                                               createdAt='2026-01-01T00:00:00Z')] if role == 'editor' else [],
                                           canApprove=role == 'owner', active=None, pending=proposal if pending else None))
        if url.path == endpoint + '/preview':
            previews.append(req.post_data_json)
            return route.fulfill(json={**preview, 'digest': ('a' if len(previews) == 1 else 'b') * 64})
        if url.path.startswith(endpoint + '/'):
            writes.append((url.path, req.post_data_json))
            if stale and not url.path.endswith('/reject'):
                return route.fulfill(status=409, json={'error': 'Source changed. Review the latest procedure.'})
            if url.path.endswith('/reject'):
                return route.fulfill(json={'ok': True})
            if len(writes) == 1:
                return route.fulfill(status=503, json={'error': 'Response lost'})
            return route.fulfill(json={'id': release, 'editionId': edition})
        if url.path.endswith('/editions/' + edition):
            return route.fulfill(json={'edition': dict(id=edition, number=1, procedureState='current' if current else 'superseded',
                assignment=dict(assignedAt='2026-06-01T12:00:00Z'), receipts=[],
                snapshot=dict(title='Old holds', description='', lessons=[source]))})
        if req.method != 'GET':
            errors.append((req.method, url.path))
            return route.fulfill(status=403, json={'error': 'Unexpected write'})
        route.fulfill(json={
            'user': {'id': learner, 'name': 'Reader', 'email': 'reader@example.invalid',
                     'onboarding': {'welcomed': True}, 'mascot': {'enabled': False}},
            'spaces': [{'id': space, 'name': 'Workspace', 'kind': 'team', 'role': role}],
            'settings': {'surfaces': {'paths': True}}, 'paths': [course], 'drafts': [], 'tasks': [],
            'pages': [{'id': lesson, 'title': 'Holds'}], 'members': [], 'activities': [], 'databases': [],
            'notebooks': [], 'subjects': [], 'providers': [], 'presets': [], 'available': False,
            'notifications': [dict(id='alert', type='assigned', read=True, spaceName='Workspace',
                                   payload=dict(spaceId=space, pathId=path_id, editionId=edition, title='Old holds'))],
            'agents': {'set_guide': {'name': 'set_guide'}},
        })

    page.route('**/*', transport)
    page.goto(root + '/paths' + ('?procedure=' + path_id if role == 'viewer' else ''), wait_until='domcontentloaded')
    card = page.get_by_role('region', name='North library', exact=True)
    expect(card).to_be_visible(timeout=60000)
    prepare = card.get_by_role('link', name='Prepare update')
    button = lambda label: page.get_by_role('button', name=label, exact=True)
    if role == 'viewer':
        expect(prepare).to_have_count(0)
        button('Notifications').click()
        page.get_by_role('button', name='Someone assigned you').click()
        expect(page).to_have_url(root + '/paths?path=' + path_id + '&edition=' + edition)
        expect(page.get_by_text('Current procedure.', exact=False)).to_be_visible()
        expect(button('Acknowledge lesson 1')).to_have_count(0)
        current = False
        page.evaluate("id => window.dispatchEvent(new CustomEvent('set:remote-page-update', {detail: {pathId:id}}))", path_id)
        expect(page.get_by_text('Historical edition.', exact=False)).to_be_visible()
        expect(button('Acknowledge lesson 1')).to_have_count(0)
        assert not reads and not previews and not writes
    else:
        prepare.press('Enter')
        if not pending:
            wording = page.get_by_role('textbox', name='Proposed procedure')
            if role == 'editor':
                button('Use wording in draft').press('Enter')
                expect(wording).to_have_value(replacement)
            else:
                wording.fill(replacement)
            expect(page.get_by_role('checkbox', name='Reader')).to_be_checked()
            if role == 'editor':
                page.get_by_role('checkbox', name='Add decision checks').check()
                for group, question in [('Initial check 1', 'At expiry?'), ('Day seven 1', 'After 25 hours?')]:
                    form = page.get_by_role('group', name=group)
                    form.get_by_label('What should the learner do?').fill(question)
                    form.get_by_label('Choice 1', exact=True).fill('Cart A')
                    form.get_by_label('Choice 2', exact=True).fill('Cart B')
                    form.get_by_label('Choice 2 is correct').check()
                    form.get_by_label('Explain the decision').fill('Use the new cart.')
            button('Preview update').click()
            expect(page.get_by_text('Time limit changed')).to_be_visible()
            expect(page.get_by_role('checkbox', name='Exclude North library')).to_have_count(0)
            page.get_by_role('checkbox', name='Exclude South branch').check()
            expect(button('Approve and assign')).to_have_count(0)
            button('Refresh preview').click()
        else:
            expect(button('Reject update')).to_be_visible()
            expect(page.get_by_role('checkbox', name='Exclude South branch')).to_have_count(0)
        expect(page.get_by_text('Replacement procedure')).to_be_visible()
        assert page.locator('.set-view').evaluate('e => e.scrollWidth <= e.clientWidth + 1')
        if os.environ.get('SET_DESIGN_SCREENSHOTS') and not pending:
            folder = Path(os.environ['SET_DESIGN_SCREENSHOTS'])
            folder.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(folder / ('procedure-' + role + '.png')))
        if role == 'editor':
            expect(button('Approve and assign')).to_have_count(0)
            button('Send for owner review').click()
        else:
            button('Approve and assign').click()
        if stale:
            expect(button('Reload saved procedure')).to_be_visible()
            expect(button('Approve and assign')).to_have_count(0)
            assert len(writes) == 1
            button('Reject update').click()
            expect(page.get_by_role('heading', name='Update rejected')).to_be_visible()
            assert writes[1] == (endpoint + '/reject', {'proposalId': proposal['id']})
        else:
            if role == 'owner':
                # Let the path list refresh finish while synthetic routing is still active.
                with page.expect_response(f'**/api/spaces/{space}/paths'):
                    button('Retry request').click()
            else:
                button('Retry request').click()
            expect(page.get_by_role('heading', name='Sent for owner review' if role == 'editor' else 'Update approved')).to_be_visible()
            assert len(writes) == 2 and writes[0] == writes[1]
        url, body = writes[0]
        assert url == endpoint + ('/submit' if role == 'editor' else '/activate')
        assert UUID(body['requestId']).version == 4
        if pending:
            assert body['proposalId'] == proposal['id'] and body['plan'] == proposal['plan']
        else:
            assert body['plan'] == previews[1] and body['digest'] == 'b' * 64
            assert body['plan']['excludeIds'] == [lesson] and body['plan']['assignees'] == [learner]
            if role == 'editor':
                assert body['plan']['forms']['delayed'][0]['answerIndex'] == 1
    assert not errors, errors
    page.close()


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    exercise(browser, 'viewer')
    exercise(browser, 'editor')
    exercise(browser, 'owner')
    exercise(browser, 'owner', pending=True)
    exercise(browser, 'owner', pending=True, stale=True)
    browser.close()
    print('PASS procedure review, decisions, exclusions, approval, stale proposals, retries and edition notices')

"""Approved sources on the board, canvas, memory, review and scoped reads."""
import json
from playwright.sync_api import sync_playwright, expect
from lab import skip_guide, browser_user, assert_width, origin, register, uid
from procedures import scenario, prepare, activate, current, replacement
from work import issue_tools


def run():
    owner, author, member = register('School owner'), register('Course editor'), register('Field worker')
    space, page, course = scenario(owner, author, member)
    _, command = prepare(owner, member, course)
    first = activate(owner, course, command)
    api = '/v1/spaces/' + space
    source = {'sourceKind': 'page', 'sourceId': page}
    procedure = '/paths/' + course + '/procedure'
    agent = author.grant(space, issue_tools + ['read_page', 'list_sops', 'prepare_sop_update', 'observation_source',
                                             'retain_observation', 'recall_observations', 'inspect_observation'])

    def verify(text, release):
        lesson, = agent.tool(space, 'list_sops')['lessons']
        assert lesson['releaseId'] == release['id']
        reading = member.request(api + '/courses/' + course + '/procedure')['procedure']
        assert reading['releaseId'] == release['id'] and reading['editionId'] == release['editionId']
        doc = agent.tool(space, 'observation_source', source)
        assert doc['releaseId'] == release['id']
        assert text == doc['markdown'] == reading['markdown'] == agent.tool(space, 'read_page', {'ref': page})['markdown']
        return {'sourceKind': 'page', 'releaseId': release['id'], 'revision': doc['revision'], 'topic': 'Sample sorting',
                'statement': text, 'evidence': text, 'kind': 'instruction', 'project': 'Field school', 'requestId': uid()}

    def recall():
        return agent.tool(space, 'recall_observations', {**source, 'scope': 'workspace'})['observations']

    def ref():
        return owner.tool(space, 'find_issue_sources', {'sourceId': page})['sources'][0]['ref']

    fields = verify(current, first)
    hold = {**source, **fields, 'scope': 'workspace'}
    owner.tool(space, 'retain_observation', {**hold, 'statement': replacement}, 422)
    memory = owner.tool(space, 'retain_observation', hold)
    key = {'observationId': memory['observationId'], 'sourceKind': 'page'}
    assert recall()[0]['authority'] == 'approved_quote'
    for client, scope in ((author, 'personal'), (agent, 'agent')):
        client.tool(space, 'retain_observation', {**hold, 'scope': scope, 'topic': 'Unshared', 'requestId': uid()})

    old = ref()
    assert old['releaseId'] == first['id']
    fields = {'title': 'Verify the new tray', 'assignee': {'kind': 'agent', 'id': agent.installation}, 'sources': [old]}
    issue = owner.tool(space, 'create_issue', {'requestId': uid(), 'fields': fields})['issueId']
    linked = {'issueId': issue}
    job = agent.tool(space, 'read_issue', linked)['issue']['handoffId']
    agent.tool(space, 'accept_handoff', {'id': job, 'version': 1, 'note': 'Checking labels.'})
    card = {'kind': 'page', 'id': uid(), 'pageId': page, 'x': 50, 'y': 30, 'width': 230, 'height': 100}
    board = {'format': 1, 'objects': [card], 'frames': [], 'links': []}
    author.put('/spaces/' + space + '/canvas', {'version': 0, 'board': board})

    def resume(stream, cursor=None):
        args = {'stream': stream}
        if cursor:
            args['cursor'] = cursor
        return agent.tool(space, 'sync_surface_changes', args)

    checkpoint = {stream: resume(stream)['cursor'] for stream in ('issues', 'observations')}

    suggestion = {'pageId': page, 'releaseId': first['id'], 'markdown': replacement,
                  'reason': 'Replace the old tray.', 'requestId': uid()}
    proposed = agent.tool(space, 'prepare_sop_update', suggestion)
    assert proposed['status'] == 'needs_review'
    document = api + '/documents/' + page
    author.patch(document, {'revision': author.request(document)['revision'], 'markdown': 'Unapproved tray. Do not use.'})
    verify(current, first)
    assert recall()[0]['data']['statement'] == current
    assert ref() == old
    for stream, cursor in checkpoint.items():
        page_of_changes = resume(stream, cursor)
        assert not page_of_changes['events'] and not page_of_changes['refresh']
    print('PASS suggestion and working edit kept separate from the approved edition, memory and work evidence')

    preview, draft = prepare(author, member, course, replacement, 2)
    refs = preview['connections']['references']
    assert {r['id'] for r in refs} == {issue, card['id'], memory['observationId']}
    assert all(r['sourceId'] == page for r in refs)
    assert all(r['assigned'] == 'agent' for r in refs if r['kind'] == 'issue')
    assert 'Unshared' not in json.dumps(preview)
    pending = author.post(procedure + '/submit', draft)
    proposal = owner.request(procedure)['pending']
    assert proposal['preview']['connections'] == preview['connections']
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        view = browser_user(browser, owner, 390, 844)
        skip_guide(view)
        view.goto(origin + '/app/space/' + space + '/paths?procedure=' + course)
        view.locator('summary').filter(has_text='Linked work').click()
        links = view.locator('details').filter(has_text='Linked work')
        for text in ('Sample sorting', 'Verify the new tray', 'Page card'):
            expect(links.get_by_text(text, exact=True)).to_be_visible()
        assert 'Unshared' not in links.inner_text()
        assert_width(view)
        with view.expect_popup() as tab:
            links.get_by_text('Sample sorting', exact=True).click()
        expect(tab.value.get_by_role('dialog')).to_contain_text(current)
        tab.value.close()
        browser.close()

    final = {**draft, 'proposalId': pending['id'], 'requestId': uid()}
    author.post(procedure + '/activate', final, 403)
    second = activate(owner, course, final)
    assert second['id'] != first['id']
    for stream, cursor in checkpoint.items():
        for retry in range(2):
            changed = resume(stream, cursor)
            assert changed['refresh'] and not changed['events']
        assert not resume(stream, changed['cursor'])['refresh']
    print('PASS source-only change refreshes both authorized caches after reconnect without inventing edit events')
    fresh = verify(replacement, second)
    assert not recall()
    stale = owner.tool(space, 'inspect_observation', key)['observation']
    assert stale['status'] == 'changed' and stale['data']['releaseId'] == first['id']
    assert owner.tool(space, 'read_issue', linked)['sources'][0]['status'] == 'changed'
    submit = {**linked, 'version': 1, 'requestId': uid(), 'summary': 'Checked the label.', 'evidence': [old]}
    agent.tool(space, 'submit_issue', submit, 409)
    print('PASS shared-only review links, new release, withheld memory, separate historical evidence and blocked submission')

    verify(replacement, second)
    corrected = {**fresh, **key, 'version': 1}
    owner.tool(space, 'correct_observation', corrected)
    assert recall()[0]['data']['evidence'] == replacement
    newest, prior = owner.tool(space, 'inspect_observation', key)['history']
    assert newest['data']['releaseId'] == second['id'] and prior['data']['releaseId'] == first['id']
    assert prior['supersededBy'] == 2
    new = ref()
    assert new['releaseId'] == second['id']
    owner.tool(space, 'update_issue', {**linked, 'requestId': uid(), 'version': 1, 'changes': {'sources': [new]}})
    report = agent.tool(space, 'submit_issue', {**submit, 'version': 2, 'evidence': [new], 'requestId': uid()})
    assert report['changes']['outcome']['evidence'][0] == new
    decision = {**linked, 'requestId': uid(), 'version': 3, 'decision': 'accept', 'reason': 'Matches the new edition.'}
    agent.tool(space, 'review_issue', decision, 403)
    owner.tool(space, 'review_issue', decision)
    assert member.tool(space, 'read_issue', linked)['issue']['decision'] == 'accepted'
    verify(replacement, second)
    print('PASS explicit correction, retained superseded version and independent human decision on an agent result')


if __name__ == '__main__':
    run()

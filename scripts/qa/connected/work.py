"""Synthetic multi-actor and replay checks for a disposable installation."""
from concurrent.futures import ThreadPoolExecutor
from lab import register, uid

handoff = ['get_agent_inbox', 'get_handoff_history', 'accept_handoff', 'decline_handoff', 'complete_handoff']
issue_tools = ['list_issues', 'read_issue', 'update_issue', 'comment_issue', 'submit_issue',
               'sync_surface_changes', 'review_issue', *handoff]


def run():
    owner, editor, viewer = register('Field coordinator'), register('Shift editor'), register('Trainee')
    space = owner.post('/spaces', {'name': 'Orchard survey'})['space']['id']
    owner.invite(space, editor, 'editor')
    owner.invite(space, viewer, 'viewer')
    one, two = owner.grant(space, issue_tools), editor.grant(space, issue_tools)
    options = owner.tool(space, 'issue_assignees')
    assert {one.installation, two.installation}.issubset({item['id'] for item in options['agents']})
    page = owner.post('/pages', {'spaceId': space, 'title': 'West orchard', 'markdown': 'Five trees.'})['page']
    source, = owner.tool(space, 'find_issue_sources', {'sourceId': page['id']})['sources']
    body = {'requestId': uid(), 'fields': {'title': 'Check the survey', 'project': 'Field notes',
            'assignee': {'kind': 'person', 'id': editor.user['id']}, 'sources': [source['ref']]}}
    result = owner.tool(space, 'create_issue', body)
    assert result == owner.tool(space, 'create_issue', body)
    summary, = editor.tool(space, 'list_issues', {'mine': True})['issues']
    assert summary['title'] == 'Check the survey' and 'outcome' not in summary and 'description' not in summary
    assert not viewer.tool(space, 'list_issues', {'mine': True})['issues']
    issue = result['issueId']
    assert editor.request('/spaces/' + space + '/mytasks')['issues'][0]['id'] == issue
    viewer.tool(space, 'create_issue', body, 403)
    viewer.tool(viewer.workspace(), 'read_issue', {'issueId': issue}, 404)

    def read(client=owner):
        return client.tool(space, 'read_issue', {'issueId': issue})

    def edit(client, version, changes, status=200, key=None):
        return client.tool(space, 'update_issue',
                           {'issueId': issue, 'version': version, 'requestId': key or uid(), 'changes': changes}, status)

    assert read(viewer)['sources'][0]['status'] == 'current'
    assert 'title' not in read(one)['sources'][0]
    with ThreadPoolExecutor(max_workers=4) as pool:
        writes = [pool.submit(edit, client, 1, change) for client, change in (
            (one, {'labels': ['inspection']}), (two, {'priority': 'high'}),
            (owner, {'due': '2030-05-01'}), (editor, {'milestone': 'Blossom'}))]
        assert sorted(w.result()['version'] for w in writes) == [2, 3, 4, 5]
    live = read()['issue']
    assert [live[k] for k in ('priority', 'labels', 'due', 'milestone')] == ['high', ['inspection'], '2030-05-01', 'Blossom']
    edit(one, 1, {'priority': 'low'}, 409)
    edit(two, 5, {'state': 'done'}, 403)
    edit(two, 5, {'assignee': {'kind': 'agent', 'id': two.installation}}, 403)
    edit(viewer, 5, {'title': 'No'}, 403)
    print('PASS two members and two agents kept four independent changes, conflicting fields and viewer writes denied')

    other = editor.tool(space, 'create_issue', {'requestId': uid(), 'fields': {'title': 'Waiting', 'blockers': [issue]}})
    edit(owner, 5, {'blockers': [other['issueId']]}, 422)
    editor.tool(space, 'update_issue', {'issueId': other['issueId'], 'version': 1, 'requestId': uid(), 'changes': {'state': 'done'}}, 409)
    key = uid()
    change = {'assignee': {'kind': 'agent', 'id': one.installation}}
    assigned = edit(owner, 5, change, key=key)
    assert assigned == edit(owner, 5, change, key=key)
    work = read(one)['issue']['handoffId']
    assert work and read(two)['issue']['handoffId'] is None
    event = one.tool(space, 'get_handoff_history', {'id': work})
    assert issue in event['work']['detail']['instructions']
    submit = {'requestId': uid(), 'issueId': issue, 'version': 6,
              'summary': 'Checked the five marked trees.', 'evidence': [source['ref']]}
    two.tool(space, 'submit_issue', submit, 403)
    one.tool(space, 'submit_issue', submit, 409)
    one.tool(space, 'accept_handoff', {'id': work, 'version': 1, 'note': 'Checking the marked trees.'})
    submitted = one.tool(space, 'submit_issue', submit)
    assert submitted['version'] == 7 and submitted['agentId'] == one.installation
    assert read(one)['issue']['handoffState'] == 'completed'
    assert one.tool(space, 'submit_issue', submit) == submitted
    decide = {'issueId': issue, 'version': 7, 'requestId': uid(), 'decision': 'accept', 'reason': 'Matched the survey.'}
    one.tool(space, 'review_issue', decide, 403)
    edit(owner, 7, {'state': 'done'}, 409)
    owner.tool(space, 'comment_issue', {'issueId': issue, 'message': 'Verified against the original list.', 'requestId': uid()})
    owner.tool(space, 'review_issue', decide, 409)
    reject = {**decide, 'decision': 'reject', 'version': 8, 'requestId': uid(), 'reason': 'Check the fifth tree.'}
    rejected = editor.tool(space, 'review_issue', reject)
    assert rejected == editor.tool(space, 'review_issue', reject)
    pickup, = one.tool(space, 'get_agent_inbox')['items']
    assert pickup['id'] == work and pickup['state'] == 'pending' and pickup['version'] == 4
    history = one.tool(space, 'get_handoff_history', {'id': work})
    assert not history['work']['pickedAt']
    event = history['events'][-1]
    assert event['action'] == 'changes_requested' and issue in event['note'] and reject['reason'] not in event['note']
    assert read(one)['issue']['outcome']['reason'] == reject['reason']
    assert not two.tool(space, 'get_agent_inbox')['items']
    two.tool(space, 'get_handoff_history', {'id': work}, 404)
    assert one.tool(space, 'submit_issue', submit) == submitted
    revision = {**submit, 'requestId': uid(), 'version': 9, 'summary': 'Checked the fifth tree again.'}
    one.tool(space, 'submit_issue', revision, 409)
    one.tool(space, 'accept_handoff', {'id': work, 'version': 2, 'note': 'Old claim'}, 409)
    one.tool(space, 'accept_handoff', {'id': work, 'version': 4, 'note': 'Checking the fifth tree.'})
    one.tool(space, 'submit_issue', revision)
    assert not one.tool(space, 'get_agent_inbox')['items']
    print('PASS one manual correction, explicit reacceptance, private reason behind read_issue and duplicate replay')
    accepted = owner.tool(space, 'review_issue', {**decide, 'version': 10})
    assert accepted['changes']['state'] == 'done' and read()['issue']['decision'] == 'accepted'
    assert len(read()['history']) == 11
    closed, = one.tool(space, 'list_issues', {'state': 'done'})['issues']
    assert closed['decision'] == 'accepted'
    print('PASS dependency cycle, exactly one manual handoff, assigned agent outcome and separate human review')

    first = one.tool(space, 'sync_surface_changes', {'stream': 'issues', 'limit': 2})
    assert first['more'] and len(first['events']) == 2
    args = {'stream': 'issues', 'cursor': first['cursor'], 'limit': 20}
    two.tool(space, 'sync_surface_changes', args, 409)
    replay = one.tool(space, 'sync_surface_changes', args)
    assert replay['events'] == one.tool(space, 'sync_surface_changes', args)['events']
    identifiers = {event['eventId'] for event in first['events'] + replay['events']}
    assert len(identifiers) == 12 and accepted['eventId'] in identifiers
    assert not one.tool(space, 'sync_surface_changes', {'stream': 'issues', 'cursor': replay['cursor']})['events']
    one.tool(space, 'sync_surface_changes', {'stream': 'notes'}, 403)
    owner.grant(space, ['sync_surface_changes'], rotate=one)
    one.tool(space, 'sync_surface_changes', args, 401)
    print('PASS bounded replay, stable event IDs, credential rotation, tenant and installation isolation')


if __name__ == '__main__':
    run()

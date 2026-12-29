"""Source-bound observations across people, installations, projects and revisions."""
from concurrent.futures import ThreadPoolExecutor
from lab import register, uid

tools = ['read_private_note', 'read_page', 'observation_source', 'recall_observations', 'inspect_observation',
         'retain_observation', 'correct_observation', 'forget_observation', 'sync_surface_changes']


def run():
    owner, peer, viewer = register('Botany author'), register('Course editor'), register('Field learner')
    space = owner.workspace()
    owner.invite(space, peer, 'editor')
    owner.invite(space, viewer, 'viewer')
    notes = '/spaces/' + space + '/notes'
    one, two = owner.grant(space, tools), owner.grant(space, tools)
    partial = owner.grant(space, ['recall_observations', 'sync_surface_changes'])
    passage = 'The west bed opens first.'
    text = passage + '\n\nThe east bed blooms a week later.'
    note = owner.post(notes, {'requestId': uid(), 'title': 'My observations', 'markdown': text})['note']
    page = owner.post('/pages', {'title': 'Planting report', 'spaceId': space, 'markdown': text})['page']
    note_path = notes + '/' + note['id']

    def source(client, kind='note'):
        return client.tool(space, 'observation_source', {'sourceKind': kind,
                           'sourceId': note['id'] if kind == 'note' else page['id']})

    def fields(doc, statement='Start in the west'):
        return {**{key: doc[key] for key in ('sourceKind', 'sourceId', 'revision', 'releaseId')},
                'evidence': passage, 'kind': 'fact', 'topic': 'Spring survey', 'statement': statement,
                'observedAt': '2026-04-02T12:00:00Z', 'project': 'Blossom', 'requestId': uid()}

    def find(client=owner, **query):
        return client.tool(space, 'recall_observations', query)['observations']

    private, shared = fields(source(owner)), fields(source(owner, 'page'))
    owner.tool(space, 'retain_observation', {**private, 'scope': 'workspace'}, 403)
    owner.tool(space, 'retain_observation', {**shared, 'kind': 'instruction'}, 422)
    owner.tool(space, 'retain_observation', {**private, 'evidence': 'No source'}, 422)
    owner.tool(space, 'retain_observation', {**private, 'revision': uid()}, 409)
    viewer.tool(space, 'retain_observation', shared, 403)
    with ThreadPoolExecutor(max_workers=3) as pool:
        a, b, c = pool.map(lambda _: owner.tool(space, 'retain_observation', private), range(3))
    assert a == b == c and a['version'] == 1
    ref = {'observationId': a['observationId'], 'sourceKind': 'note'}
    current, = find(query='spring', project='blossom', since='2026-04-01T00:00:00Z')
    assert current['data']['evidence'] == passage and current['status'] == 'current'
    assert current['authority'] == 'member' and 'Topic match' in current['why'] and current['url'].endswith(note['id'])
    assert not find(project='Apples') and not find(until='2026-03-01T00:00:00Z')
    assert not find(peer) and not find(peer, scope='workspace')
    peer.tool(space, 'inspect_observation', ref, 404)
    viewer.tool(viewer.workspace(), 'inspect_observation', ref, 404)
    for client in (one, two):
        client.tool(space, 'recall_observations', {'sourceKind': 'note'}, 403)
        client.tool(space, 'inspect_observation', ref, 404)
        assert not find(client, scope='agent', sourceKind='note')
    print('PASS literal evidence, dates, projects, private scope and three-way idempotency')

    for client in (one, two):
        owner.put(note_path + '/access', {'agentId': client.installation, 'expected': 'none', 'permission': 'read'})
    held = one.tool(space, 'retain_observation', {**private, 'requestId': uid(), 'scope': 'agent'})
    one.tool(space, 'retain_observation', {**private, 'requestId': uid(), 'scope': 'agent', 'agentId': two.installation}, 403)
    one.tool(space, 'retain_observation', {**shared, 'scope': 'workspace'}, 403)
    one.tool(space, 'recall_observations', {'scope': 'agent', 'sourceKind': 'note', 'status': 'all'}, 403)
    assert not find(two, scope='agent', sourceKind='note')
    assert not find(two, scope='workspace', sourceKind='page')
    mine, = find(one, scope='agent', sourceKind='note')
    assert mine['authority'] == 'agent' and mine['observationId'] == held['observationId']
    cursor = one.tool(space, 'sync_surface_changes', {'stream': 'observations'})
    assert [item['resourceId'] for item in cursor['events']] == [held['observationId']]
    assert not two.tool(space, 'sync_surface_changes', {'stream': 'observations'})['events']
    owner.put(note_path + '/access', {'agentId': one.installation, 'expected': 'read', 'permission': 'none'})
    assert not find(one, scope='agent', sourceKind='note')
    one.tool(space, 'sync_surface_changes', {'stream': 'observations', 'cursor': cursor['cursor']}, 409)
    assert len(find()) == 1
    print('PASS separate agent memory, per-note revalidation, role checks and revocation during replay')

    new = {**private, **ref, 'requestId': uid(), 'version': 1, 'statement': 'Inspect the west bed before the east'}
    del new['sourceId']
    changed = owner.tool(space, 'correct_observation', new)
    owner.tool(space, 'correct_observation', {**new, 'requestId': uid()}, 409)
    history = owner.tool(space, 'inspect_observation', ref)['history']
    assert [v['supersededBy'] for v in history] == [None, 2] and history[1]['data']['statement'] == private['statement']
    assert changed['version'] == 2
    owner.patch(note_path, {'baseId': note['baseId'], 'requestId': uid(), 'changes': {'markdown': text + '\nRecheck.'}})
    assert not find() and find(status='attention')[0]['status'] == 'changed'
    assert owner.tool(space, 'review_observations')['observations'][0]['status'] == 'changed'
    owner.tool(space, 'correct_observation', {**new, 'version': 2, 'requestId': uid()}, 409)
    fresh = source(owner)
    owner.tool(space, 'correct_observation', {**new, 'version': 2, 'requestId': uid(), 'revision': fresh['revision']})
    assert len(find()) == 1
    print('PASS correction chain, stale withholding and explicit revalidation')

    stored = owner.tool(space, 'retain_observation', {**shared, 'scope': 'workspace'})
    shared_ref = {'sourceKind': 'page', 'observationId': stored['observationId']}
    assert len(find(viewer, scope='workspace')) == 1 and len(find(one, scope='workspace', sourceKind='page')) == 1
    partial.tool(space, 'recall_observations', {'scope': 'workspace', 'sourceKind': 'page'}, 403)
    assert not partial.tool(space, 'sync_surface_changes', {'stream': 'observations'})['events']
    peer.tool(space, 'forget_observation', {**shared_ref, 'version': 1, 'requestId': uid()}, 403)
    dup = peer.tool(space, 'retain_observation', {**shared, 'scope': 'workspace', 'requestId': uid()})
    assert all(r['duplicates'] == 1 for r in find(scope='workspace'))
    assert len(owner.tool(space, 'review_observations', {'scope': 'workspace'})['observations']) == 2
    conflict = peer.tool(space, 'retain_observation',
                         {**shared, 'scope': 'workspace', 'requestId': uid(), 'statement': 'Start in the east'})
    assert not find(one, scope='workspace', sourceKind='page')
    assert all(r['status'] == 'disputed' for r in find(scope='workspace', status='attention'))
    for receipt in (conflict, dup):
        body = {'observationId': receipt['observationId'], 'sourceKind': 'page', 'version': 1, 'requestId': uid()}
        erased = peer.tool(space, 'forget_observation', body)
        assert peer.tool(space, 'forget_observation', body) == erased
        peer.tool(space, 'inspect_observation', {k: body[k] for k in shared_ref}, 404)
    assert len(find(one, scope='workspace', sourceKind='page')) == 1
    assert source(owner, 'page')['markdown'] == text
    print('PASS duplicate and conflict review, human removal, safe replay and source preservation')


if __name__ == '__main__':
    run()

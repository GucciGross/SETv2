"""Only a current, independent shared quote can support an approved revision."""
import json
from lab import register, uid
from procedures import scenario, prepare, activate, replacement, assessment

reads = ['list_sops', 'read_page', 'recall_observations', 'inspect_observation']
tools = [*reads, 'prepare_sop_update', 'read_sop_suggestion', 'observation_source', 'sync_surface_changes']


def run():
    owner, editor, learner = register('Nursery lead'), register('Shift lead'), register('Orchard assistant')
    space, lesson, course = scenario(owner, editor, learner)
    endpoint = '/paths/' + course + '/procedure'
    _, command = prepare(owner, learner, course)
    first = activate(owner, course, command)
    agent = editor.grant(space, tools)
    peer = editor.grant(space, tools)
    limited = editor.grant(space, ['prepare_sop_update', 'list_sops', 'read_page'])
    foreign = editor.grant(editor.workspace(), tools)
    quote = 'The east counter now has a single orange tray.'
    witness = editor.tool(space, 'create_page', {'title': 'Refit inspection', 'markdown': quote, 'requestId': uid()})
    source = {'sourceId': witness['pageId'], 'sourceKind': 'page'}
    ref = editor.tool(space, 'observation_source', source)
    statement = dict(**source, statement=quote, evidence=quote, topic='Counter location', revision=ref['revision'],
                     scope='workspace', releaseId=None, kind='observation')
    memory = editor.tool(space, 'retain_observation', {**statement, 'requestId': uid()})
    pin = {k: memory[k] for k in ('observationId', 'version')}
    change = dict(pageId=lesson, releaseId=first['id'], markdown=replacement, reason='Follow the refit inspection.',
                  evidence=pin, requestId=uid())
    limited.tool(space, 'prepare_sop_update', change, 403)
    foreign.tool(space, 'prepare_sop_update', change, 403)
    for override, status in [({'scope': 'personal'}, 409), ({'kind': 'insight'}, 422)]:
        m = editor.tool(space, 'retain_observation', {**statement, **override, 'requestId': uid()})
        agent.tool(space, 'prepare_sop_update', {**change, 'evidence': {**pin, 'observationId': m['observationId']}}, status)
    own = agent.tool(space, 'observation_source', {**source, 'sourceId': lesson})
    circular = owner.tool(space, 'retain_observation', {**statement, 'sourceId': lesson, 'requestId': uid(),
        'statement': own['markdown'], 'evidence': own['markdown'], 'revision': own['revision'], 'releaseId': first['id']})
    agent.tool(space, 'prepare_sop_update', {**change, 'evidence': {**pin, 'observationId': circular['observationId']}}, 422)
    print('PASS scoped reads, foreign company, personal memory, inference and circular evidence refused')

    def sync(client, cursor=None):
        return client.tool(space, 'sync_surface_changes', {'stream': 'procedures', **({'cursor': cursor} if cursor else {})})

    cursors = {client: sync(client)['cursor'] for client in (peer, agent)}

    def propose(body):
        suggested = agent.tool(space, 'prepare_sop_update', body)
        again = agent.tool(space, 'prepare_sop_update', body)
        assert suggested == {**again, 'repeated': False} and again['repeated']
        lookup = {'suggestionId': suggested['suggestionId']}
        peer.tool(space, 'read_sop_suggestion', lookup, 404)
        foreign.tool(editor.workspace(), 'read_sop_suggestion', lookup, 404)
        by_key = {'requestId': body['requestId']}
        receipt = agent.tool(space, 'read_sop_suggestion', lookup)
        assert receipt['status'] == 'needs_review' and receipt == agent.tool(space, 'read_sop_suggestion', by_key)
        peer.tool(space, 'read_sop_suggestion', by_key, 404)
        agent.tool(space, 'read_sop_suggestion', {**lookup, **by_key}, 400)
        assert agent.tool(space, 'prepare_sop_update', {**body, 'reason': 'Another proposal.'}, 409)
        return lookup

    key = propose(change)
    for client in cursors:
        diff = sync(client, cursors[client])
        assert not diff['events'] and diff['refresh'] == (client == agent)
        cursors[client] = diff['cursor']

    def submit(key, wording, passage):
        plan = {**key, 'markdown': wording, 'assignees': [learner.user['id']], 'excludeIds': [], 'forms': assessment(2)}
        preview = editor.post(endpoint + '/preview', plan)
        assert preview['evidence']['passage'] == passage and preview['evidence']['agentId'] == agent.installation
        if preview.get('withdrawsEvidence'):
            plan['excludeIds'] = [source['sourceId']]
            preview = editor.post(endpoint + '/preview', plan)
        body = dict(plan=plan, digest=preview['digest'], requestId=uid())
        result = editor.post(endpoint + '/submit', body)
        assert editor.post(endpoint + '/submit', body) == result
        assert agent.tool(space, 'read_sop_suggestion', key)['status'] == 'in_review'
        assert owner.request(endpoint)['pending']['preview']['evidence'] == preview['evidence']
        return {**body, 'proposalId': result['id'], 'requestId': uid()}

    staged = submit(key, replacement, quote)
    doc = '/v1/spaces/' + space + '/documents/' + source['sourceId']
    fresh = 'The east counter now has a labeled orange tray.'
    editor.patch(doc, {'revision': editor.request(doc)['revision'], 'markdown': fresh})
    owner.post(endpoint + '/activate', staged, 409)
    assert owner.request(endpoint)['pending']['preview']['evidence']['status'] == 'changed'
    assert agent.tool(space, 'read_sop_suggestion', key)['status'] == 'outdated'
    owner.post(endpoint + '/reject', {'proposalId': staged['proposalId']})
    assert agent.tool(space, 'read_sop_suggestion', key)['status'] == 'declined'
    assert agent.tool(space, 'list_sops')['lessons'][0]['releaseId'] == first['id']
    print('PASS repeated proposal, sponsor isolation, refresh without disclosure, changed quote blocks approval and rejection recorded')

    ref = editor.tool(space, 'observation_source', source)
    fields = {k: statement[k] for k in ('topic', 'kind', 'releaseId', 'sourceKind')}
    corrected = editor.tool(space, 'correct_observation', {**fields, **pin, 'requestId': uid(), 'statement': fresh,
        'evidence': fresh, 'revision': ref['revision']})
    assert corrected['version'] == 2
    agent.tool(space, 'prepare_sop_update', {**change, 'requestId': uid()}, 409)
    new = propose({**change, 'requestId': uid(), 'evidence': {**pin, 'version': 2}})
    wording = 'Put each orchard sample in the orange tray.'
    planned = submit(new, wording, fresh)
    editor.post(endpoint + '/activate', planned, 403)
    final = activate(owner, course, planned)
    receipt = agent.tool(space, 'read_sop_suggestion', new)
    assert receipt['status'] == 'accepted' and receipt['wordingEdited']
    assert receipt['acceptedReleaseId'] == final['id'] == receipt['currentReleaseId']
    assert receipt['editionId'] == final['editionId']
    assert agent.tool(space, 'read_page', {'ref': lesson})['markdown'] == wording
    for client, cursor in cursors.items():
        events = sync(client, cursor)['events']
        assert events == sync(client, cursor)['events'] == [
            {'eventId': final['id'], 'operation': 'create', 'resourceId': final['id']}]
    proof = owner.request(endpoint)['active']['evidence']
    assert proof['acceptedReleaseId'] == final['id'] and proof['passage'] == fresh
    assert proof['status'] == 'current' and proof['sourceRevision'] == ref['revision']
    assert 'personal' not in json.dumps(proof)
    editor.tool(space, 'forget_observation', {**pin, 'version': 2, 'sourceKind': 'page', 'requestId': uid()})
    removed = owner.request(endpoint)['active']['evidence']
    assert removed['status'] == 'unavailable' and fresh not in json.dumps(removed)
    assert agent.tool(space, 'read_sop_suggestion', new)['evidence']['status'] == 'withheld'
    print('PASS supersession, explicit human edits, owner-only approval, one replayable release event and removal without erasing approval')


if __name__ == '__main__':
    run()

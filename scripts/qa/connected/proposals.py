"""Only a reviewer can turn a connection's proposal into shared memory."""
from playwright.sync_api import sync_playwright, expect
from lab import register, origin, browser_user, skip_guide, uid
from evidence_ui import click, still

tools = ['observation_source', 'read_page', 'recall_observations', 'inspect_observation',
         'propose_observation_correction', 'read_observation_proposal', 'sync_surface_changes']


def run():
    owner, writer, peer = register('Depot lead'), register('Coordinator'), register('Installer')
    space = owner.post('/spaces', {'name': 'Equipment depot'})['space']['id']
    for member in writer, peer:
        owner.invite(space, member, 'editor')
    alpha, beta = (peer.grant(space, tools) for _ in range(2))
    minimal = peer.grant(space, ['propose_observation_correction', 'read_page'])
    foreign = peer.grant(peer.workspace(), tools)
    quote = 'Hold returns in the east room.'
    updated = 'Returns now go to the west room. A clerk checks them at noon.'
    title = 'Returns desk'
    doc = writer.tool(space, 'create_page', {'title': title, 'markdown': quote, 'requestId': uid()})
    source = {'sourceKind': 'page', 'sourceId': doc['pageId']}
    endpoint = '/v1/spaces/' + space + '/documents/' + doc['pageId']

    def change(text):
        writer.patch(endpoint, {'markdown': text, 'revision': writer.request(endpoint)['revision']})
        return alpha.tool(space, 'observation_source', source)['revision']

    def sync(client, cursor=None):
        return client.tool(space, 'sync_surface_changes', {'stream': 'observations', **({'cursor': cursor} if cursor else {})})

    def retain(scope):
        return writer.tool(space, 'retain_observation', {
            **source, 'requestId': uid(), 'statement': quote, 'evidence': quote, 'scope': scope,
            'topic': title, 'kind': 'observation', 'project': 'West entrance', 'releaseId': None,
            'revision': writer.tool(space, 'observation_source', source)['revision']})

    private = retain('personal')
    memory = retain('workspace')
    key = {'observationId': memory['observationId'], 'sourceKind': 'page'}
    assert alpha.tool(space, 'inspect_observation', key)['observation']['data']['statement'] == quote
    revision = change(updated)
    new = {'requestId': uid(), 'version': 1, 'observationId': key['observationId'], 'revision': revision,
           'releaseId': None, 'statement': updated, 'evidence': updated, 'sourceId': source['sourceId'],
           'reason': 'The desk moved to the other entrance.'}
    alpha.tool(space, 'inspect_observation', key, 404)
    alpha.tool(space, 'propose_observation_correction', {**new, 'observationId': private['observationId']}, 404)
    alpha.tool(space, 'propose_observation_correction', {**new, 'evidence': quote}, 422)
    minimal.tool(space, 'propose_observation_correction', new, 403)
    foreign.tool(peer.workspace(), 'propose_observation_correction', new, 404)
    cursors = {agent: sync(agent)['cursor'] for agent in [alpha, beta]}
    saved = alpha.tool(space, 'propose_observation_correction', new)
    assert saved == alpha.tool(space, 'propose_observation_correction', new)
    assert saved['decision'] == 'pending'
    alpha.tool(space, 'propose_observation_correction', {**new, 'reason': 'different'}, 409)
    alpha.tool(space, 'propose_observation_correction', {**new, 'requestId': uid()}, 409)
    first = {'proposalId': saved['proposalId']}
    beta.tool(space, 'read_observation_proposal', first, 404)
    peer.tool(space, 'read_observation_proposal', first, 404)
    assert not peer.tool(space, 'list_observation_proposals')['proposals']
    for agent, cursor in cursors.items():
        reply = sync(agent, cursor)
        assert not reply['events'] and reply['refresh'] == (agent == alpha)
        cursors[agent] = reply['cursor']
    row, = owner.tool(space, 'list_observation_proposals')['proposals']
    assert writer.tool(space, 'list_observation_proposals')['proposals'] == [row]
    assert row['previous']['statement'] == quote and row['suggested']['statement'] == updated
    approve = {**key, **first, **row['suggested'], 'version': 1, 'requestId': uid()}
    reject = {**first, 'requestId': uid()}
    peer.tool(space, 'correct_observation', approve, 403)
    peer.tool(space, 'reject_observation_proposal', reject, 404)
    owner.tool(space, 'correct_observation', {**approve, 'topic': 'Other'}, 409)
    owner.tool(space, 'correct_observation', {**approve, 'statement': 'My theory'}, 422)
    assert not alpha.tool(space, 'recall_observations', {**source, 'scope': 'workspace'})['observations']
    print('PASS no stale reads, unrelated scope, tenant and installation denials, literal evidence, retry, version and audience checks')

    current = updated.replace('noon', '9 am')
    revision = change(current)
    assert writer.tool(space, 'list_observation_proposals')['proposals'][0]['status'] == 'changed'
    writer.tool(space, 'correct_observation', approve, 409)
    before = sync(alpha)['cursor']
    declined = writer.tool(space, 'reject_observation_proposal', reject)
    assert declined == writer.tool(space, 'reject_observation_proposal', reject)
    assert sync(alpha, before)['refresh'] and declined['decision'] == 'rejected'
    assert alpha.tool(space, 'read_observation_proposal', first) == declined
    fresh = {**new, 'requestId': uid(), 'statement': 'Return items before 9 am.', 'evidence': current, 'revision': revision}
    a = alpha.tool(space, 'propose_observation_correction', fresh)
    b = beta.tool(space, 'propose_observation_correction', {**fresh, 'requestId': uid(), 'statement': current})
    assert len(owner.tool(space, 'list_observation_proposals')['proposals']) == 2
    assert alpha.tool(space, 'read_observation_proposal', {'proposalId': a['proposalId']})['decision'] == 'pending'
    print('PASS changed source blocks acceptance, rejection is durable and two open suggestions coexist')
    amendment = 'The west room check is at 9 am.'
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser_user(browser, writer, 390, 844)
        skip_guide(page)
        page.goto(origin + '/app/space/' + space + '/memory')
        click(page, 'Workspace')
        buttons = page.get_by_role('button', name='Review suggestion')
        expect(buttons).to_have_count(2)
        buttons.first.click()
        sheet = page.get_by_role('dialog')
        expect(sheet).to_contain_text(quote)
        expect(sheet.get_by_role('blockquote')).to_have_text(current)
        sheet.get_by_label('Proposed wording').fill(amendment)
        expect(sheet).to_contain_text('Inferred insight')
        still(page, 'review-memory')
        with page.expect_response('**/tools/correct_observation') as result:
            click(sheet, 'Apply edited wording')
        assert result.value.ok, result.value.status
        transaction = result.value.request.post_data_json['arguments']
        receipt = result.value.json()['result']
        assert receipt == writer.tool(space, 'correct_observation', transaction)
        expect(page.get_by_text('Correction saved.', exact=False)).to_be_visible()
        click(page, 'View')
        sheet.get_by_text('History · v2').click()
        expect(sheet).to_contain_text('Edited suggestion from agent')
        expect(sheet).to_contain_text('Superseded by v2')
        still(page, 'review-history')
        browser.close()
    for client, proposal, state in [(alpha, a, 'edited'), (beta, b, 'superseded')]:
        status = client.tool(space, 'read_observation_proposal', {'proposalId': proposal['proposalId']})
        assert status['decision'] == state and status['resultVersion'] == (2 if client == alpha else None)
        events = sync(client, cursors[client])['events']
        assert events == sync(client, cursors[client])['events'] == [
            {'eventId': receipt['eventId'], 'operation': 'edit', 'resourceId': key['observationId']}]
    assert not owner.tool(space, 'list_observation_proposals')['proposals']
    checked = alpha.tool(space, 'inspect_observation', key)
    assert not checked['history'] and checked['observation']['authority'] == 'inference'
    assert checked['observation']['data']['statement'] == amendment
    original = owner.tool(space, 'inspect_observation', key)['history']
    assert original[1]['data']['statement'] == quote
    assert original[0]['suggestion']['agentId'] == alpha.installation
    assert original[0]['userId'] == writer.user['id']
    print('PASS mobile review, edited inference, independent attribution, old wording preserved, one replayable event')
    pending = alpha.tool(space, 'propose_observation_correction', {**fresh, 'requestId': uid(), 'version': 2})
    owner.tool(space, 'forget_observation', {**key, 'version': 2, 'requestId': uid()})
    assert not owner.tool(space, 'list_observation_proposals')['proposals']
    assert alpha.tool(space, 'read_observation_proposal', {'proposalId': pending['proposalId']})['decision'] == 'superseded'
    owner.tool(space, 'inspect_observation', key, 404)
    print('PASS removing a memory retires pending suggestions while keeping opaque receipts')


if __name__ == '__main__':
    run()

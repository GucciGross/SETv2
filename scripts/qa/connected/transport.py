"""Two credentials for one installation. The current policy limits both."""
from agents import authorize
from lab import register, uid
from proposals import tools


def run():
    lead = register('Inspection lead')
    space = lead.workspace()
    client = authorize(lead, space)
    path = '/spaces/' + space + '/mcp/agents/' + client.installation

    def allow(names):
        lead.patch(path, dict(policy='granted', allowedTools=names, label='Inspection desk'))

    allow(tools)
    narrow = lead.grant(space, ['read_page'], rotate=client)
    page = lead.tool(space, 'create_page', dict(requestId=uid(), title='Tray count', markdown='Two trays.'))
    target = dict(sourceId=page['pageId'], sourceKind='page')
    pin = lead.tool(space, 'observation_source', target)
    record = lead.tool(space, 'retain_observation', dict(
        **target, requestId=uid(), kind='observation', topic='Tray count', scope='workspace',
        revision=pin['revision'], releaseId=None, evidence='Two trays.', statement='Two trays.'))
    url = '/v1/spaces/' + space + '/documents/' + target['sourceId']
    lead.patch(url, dict(revision=lead.request(url)['revision'], markdown='Three trays.'))
    actual = client.call('observation_source', target)
    action = 'propose_observation_correction'
    cmd = dict(observationId=record['observationId'], version=1, requestId=uid(), sourceId=target['sourceId'],
               revision=actual['revision'], releaseId=None, statement='Three trays.', evidence='Three trays.',
               reason='The desk has a new delivery.')
    narrow.tool(space, action, cmd, 403)
    proposal = client.call(action, cmd)
    assert proposal['decision'] == 'pending' and client.call(action, cmd) == proposal
    http = lead.grant(space, tools, rotate=narrow)
    narrow.tool(space, 'read_page', dict(ref=target['sourceId']), 401)
    assert http.tool(space, action, cmd) == proposal
    allow([name for name in tools if name != 'inspect_observation'])
    client.call(action, cmd, True)
    http.tool(space, action, cmd, 403)
    item, = lead.tool(space, 'list_observation_proposals')['proposals']
    assert item['proposalId'] == proposal['proposalId']
    lead.post(path + '/revoke', {})
    client.rpc('tools/list', status=401)
    http.tool(space, 'read_page', dict(ref=target['sourceId']), 401)
    print('PASS MCP grant independent of narrow HTTP credential, same installation replay, changed policy and revocation')


if __name__ == '__main__':
    run()

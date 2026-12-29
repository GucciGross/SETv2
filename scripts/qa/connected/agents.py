"""Local MCP client. No outside callback or model. The synthetic sponsor authorizes the installation."""
import argparse
import base64
import hashlib
import json
import secrets
from urllib.parse import urlsplit, parse_qs
from urllib.request import Request
from lab import http, Client, register, origin, uid

uri = 'set://changes'


def authorize(person, space):
    redirect = 'https://client.example/callback'
    client = Client().post('/oauth/register', {'client_name': 'Field checker', 'redirect_uris': [redirect]})
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
    approval = person.post('/oauth/consent', {'clientId': client['client_id'], 'spaceId': space,
                           'scope': 'mcp:read mcp:write', 'redirectUri': redirect,
                           'codeChallenge': challenge, 'state': uid()})
    code = parse_qs(urlsplit(approval['redirect_to']).query)['code'][0]
    grant = Client().post('/oauth/token', {'grant_type': 'authorization_code', 'code': code,
                          'redirect_uri': redirect, 'code_verifier': verifier})
    return MCP(grant['access_token'], person.user, grant['installation_id'])


class MCP(Client):
    def rpc(self, method, params=None, status=200):
        body = {'jsonrpc': '2.0', 'method': method, 'id': 1, 'params': params or {}}
        result = self.post('/mcp', body, status)
        if status != 200:
            return
        assert 'error' not in result, result.get('error', {}).get('code')
        return result['result']

    def call(self, name, args, denied=False):
        result = self.rpc('tools/call', {'name': name, 'arguments': args})
        if denied:
            assert result.get('isError')
            return
        assert not result.get('isError'), name
        return result['structuredContent']

    def stamp(self):
        response = self.rpc('resources/read', {'uri': uri})['contents'][0]
        assert response['uri'] == uri and response['mimeType'] == 'application/json'
        value = json.loads(response['text'])
        assert list(value) == ['revision']
        return value['revision']

    def stream(self):
        req = Request(origin + '/api/mcp', headers={'Authorization': 'Bearer '+self.token, 'Accept': 'text/event-stream'})
        return http.open(req, timeout=15)


def await_change(stream):
    for _ in range(16):
        line = stream.readline()
        assert line, 'Subscription closed unexpectedly'
        if line.startswith(b'data:'):
            value = json.loads(line[5:])
            assert value == {'jsonrpc': '2.0', 'method': 'notifications/resources/updated', 'params': {'uri': uri}}
            return
    raise AssertionError('Missing change notification')


def run(restart=None):
    member, peer = register('Team sponsor'), register('Field recorder')
    space = member.workspace()
    member.invite(space, peer, 'editor')
    route = '/spaces/'+space
    agent = authorize(member, space)
    policy = route+'/mcp/agents/'+agent.installation
    enabled = ['read_issue', 'sync_surface_changes', 'read_private_note', 'find_private_notes',
               'recall_observations', 'read_page', 'read_canvas']
    member.patch(policy, {'policy': 'observe', 'label': 'Field checker', 'allowedTools': enabled})
    init = agent.rpc('initialize', {'protocolVersion': '2025-11-25', 'capabilities': {},
                                  'clientInfo': {'name': 'Field checker', 'version': '1'}})
    assert init['capabilities']['resources']['subscribe']
    assert uri in {r['uri'] for r in agent.rpc('resources/list')['resources']}
    catalog = {t['name']: t for t in agent.rpc('tools/list')['tools']}
    assert set(enabled) == set(catalog) and 'create_issue' not in catalog
    assert catalog['sync_surface_changes']['inputSchema']['type'] == 'object'
    stamp = agent.stamp()
    for author in (peer, member):
        note = author.post(route+'/notes', {'title': 'Fruit counts', 'markdown': 'Seven samples', 'requestId': uid()})['note']
    assert agent.stamp() == stamp
    stream = 'sync_surface_changes'
    empty = agent.call(stream, {'stream': 'notes'})
    assert not empty['events'] and not agent.call('find_private_notes', {})['notes']
    grant = route+'/notes/'+note['id']+'/access'
    body = {'expected': 'none', 'agentId': agent.installation, 'permission': 'read'}
    member.put(grant, body)
    assert agent.stamp() != stamp
    agent.call(stream, {'stream': 'notes', 'cursor': empty['cursor']}, True)
    replay = agent.call(stream, {'stream': 'notes'})
    assert [e['resourceId'] for e in replay['events']] == [note['id']]
    assert agent.call('read_private_note', {'noteId': note['id']})['markdown'] == 'Seven samples'
    retained = member.tool(space, 'retain_observation', dict(scope='agent', agentId=agent.installation,
        sourceKind='note', sourceId=note['id'], revision=note['baseId'], releaseId=None, kind='observation',
        topic='Sample count', statement='Seven', evidence='Seven samples', requestId=uid()))
    memory = agent.call(stream, {'stream': 'observations'})
    assert memory['events'][0]['eventId'] == retained['eventId']
    assert not memory['refresh']
    stamp = agent.stamp()
    member.patch(route+'/notes/'+note['id'], {'baseId': note['baseId'], 'requestId': uid(),
                                              'changes': {'markdown': 'Nine samples'}})
    assert stamp != agent.stamp()
    changed = agent.call(stream, {'stream': 'observations', 'cursor': memory['cursor']})
    assert changed['refresh'] and not changed['events']
    assert not agent.call('recall_observations', {'scope': 'agent', 'sourceKind': 'note'})['observations']
    stamp = agent.stamp()
    member.put(grant, {**body, 'expected': 'read', 'permission': 'none'})
    assert stamp != agent.stamp()
    agent.call('read_private_note', {'noteId': note['id']}, True)
    agent.call(stream, {'stream': 'notes', 'cursor': replay['cursor']}, True)
    assert not agent.call(stream, {'stream': 'notes'})['events']
    agent.call(stream, {'stream': 'observations', 'cursor': changed['cursor']}, True)
    stamp = agent.stamp()
    hidden = member.request(route+'/notes/'+note['id'])['note']
    member.patch(route+'/notes/'+note['id'], {'baseId': hidden['baseId'], 'requestId': uid(),
                                             'changes': {'markdown': 'Eleven samples'}})
    assert agent.stamp() == stamp
    print('PASS MCP discovery, structured reads, private non-interference, grant change and access-bound replay')

    checkpoint = agent.call(stream, {'stream': 'issues'})
    for _ in range(2):
        assert agent.rpc('resources/subscribe', {'uri': uri}) == {}
    with agent.stream() as events:
        await_change(events)
        before = agent.stamp()
        action = {'requestId': uid(), 'fields': {'title': 'Check colors'}}
        issue = peer.tool(space, 'create_issue', action)
        assert issue == peer.tool(space, 'create_issue', action)
        await_change(events)
        assert agent.stamp() != before
    if restart:
        restart()
        assert Client().request('/ready')['ok']
        assert issue == peer.tool(space, 'create_issue', action)
        print('PASS same issue receipt after restart without renewing the grant')
    resume = {'stream': 'issues', 'cursor': checkpoint['cursor']}
    result = agent.call(stream, resume)
    assert result['events'] == agent.call(stream, resume)['events']
    event, = result['events']
    assert event['eventId'] == issue['eventId'] and event['resourceId'] == issue['issueId']
    agent.call('create_issue', action, True)
    assert not agent.call(stream, {'stream': 'issues', 'cursor': result['cursor']})['events']
    print('PASS subscribed notification, lost-response retry, one event and stable replay after reconnect')

    peer.tool(space, 'comment_issue', {'issueId': issue['issueId'], 'requestId': uid(), 'message': 'Ready'})
    with agent.stream() as events:
        await_change(events)
        saved = agent.call(stream, {'stream': 'issues', 'cursor': result['cursor']})
        assert len(saved['events']) == 1 and saved['events'][0]['eventId'] != event['eventId']
        agent.rpc('resources/unsubscribe', {'uri': uri})
        agent.rpc('resources/subscribe', {'uri': uri})
        member.post(policy+'/revoke', {})
        assert events.read().count(b'notifications/resources/updated') == 0
    agent.rpc('resources/list', status=401)
    print('PASS reconnect invalidation, offline event, unsubscribe, live stream revocation and access denied')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--pause-for-restart', action='store_true')
    args = parser.parse_args()
    run((lambda: input('Restart only the disposable project. Press Enter after /api/ready succeeds. '))
        if args.pause_for_restart else None)

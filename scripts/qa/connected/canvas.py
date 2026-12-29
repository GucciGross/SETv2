"""Real preview, concurrent edits, version restore and grant checks on the disposable stack."""
from concurrent.futures import ThreadPoolExecutor
from lab import register, uid

tools = ['read_canvas', 'preview_canvas_patch', 'apply_canvas_patch', 'list_canvas_versions',
         'read_canvas_version', 'sync_surface_changes']


def run():
    owner, editor, learner = register('Map author'), register('Caption editor'), register('Map reader')
    space = owner.workspace()
    path = '/spaces/' + space
    owner.invite(space, editor, 'editor')
    owner.invite(space, learner, 'viewer')
    owner.request(path + '/canvas', status=403)
    owner.patch(path + '/settings', {'settings': {'surfaces': {'canvas': True}}})
    one, two = owner.grant(space, tools), editor.grant(space, tools)
    issue = owner.tool(space, 'create_issue', {'requestId': uid(), 'fields': {'title': 'Check pollen count'}})
    label = {'kind': 'text', 'text': 'Pollen', 'color': '#183638', 'size': 28, 'width': 180, 'height': 64,
             'id': uid(), 'x': -12, 'y': 402, 'resource': {'kind': 'issue', 'id': issue['issueId']}}
    pen = {'kind': 'stroke', 'id': uid(), 'x': 0, 'y': -38, 'width': 315, 'height': 164, 'weight': 4,
           'alt': 'Path from the north', 'color': '#776611', 'points': [[42, 33], [4096, 827], [3100, 3312]]}

    def review(client, version, patch):
        arg = {'version': version, 'patch': patch}
        plan = client.tool(space, 'preview_canvas_patch', arg)
        assert plan['changes']
        return {**arg, 'requestId': uid(), 'preview': plan['preview']}

    def apply(client, arg, status=200):
        return client.tool(space, 'apply_canvas_patch', arg, status)

    initial = review(one, 0, {'objects': [label, pen]})
    assert not learner.request(path + '/canvas')['version']
    apply(two, initial, 409)
    apply(one, {**initial, 'patch': {'objects': [label]}}, 409)
    apply(learner, initial, 403)
    with ThreadPoolExecutor(max_workers=3) as pool:
        a, b, c = pool.map(lambda _: apply(one, initial), range(3))
        assert a == b == c and a['version'] == 1 and len(a['changes']) == 2
        edge = {'source': label['id'], 'target': pen['id']}
        first = review(one, 1, {'objects': [{**label, 'text': 'Pollen trail'}]})
        second = review(two, 1, {'objects': [{**label, 'x': 42}], 'connect': [edge]})
        conflict = review(one, 1, {'objects': [{**label, 'x': 96}]})
        removal = review(one, 1, {'remove': [pen['id']]})
        results = [pool.submit(apply, one, first), pool.submit(apply, two, second)]
        assert sorted(f.result()['version'] for f in results) == [2, 3]
        apply(one, removal, 409)
        apply(one, conflict, 409)
        assert apply(one, initial) == a
    board = learner.request(path + '/canvas')['board']
    assert board['objects'][0] == {**label, 'x': 42, 'text': 'Pollen trail'}
    assert board['links'] == [edge]
    assert [v['version'] for v in one.tool(space, 'list_canvas_versions')['versions']] == [3, 2, 1]
    print('PASS preview bound to installation and edit, atomic retry, independent edits, connector and field conflicts')

    saved = two.tool(space, 'read_canvas_version', {'version': 1})
    assert saved['board']['objects'][0] == label
    assert saved == owner.request(path + '/canvas/history?version=1')
    owner.put(path + '/canvas', saved, 409)
    owner.put(path + '/canvas', {'version': 3, 'board': saved['board']})
    assert owner.request(path + '/canvas')['version'] == 4
    assert learner.request(path + '/canvas/history?version=3')['board'] == board
    for wrong in [{**label, 'resource': {'kind': 'issue', 'id': uid()}},
                  {**label, 'resource': {'kind': 'page', 'id': uid()}}]:
        one.tool(space, 'preview_canvas_patch', {'version': 4, 'patch': {'objects': [wrong]}}, 422)
    one.tool(space, 'preview_canvas_patch', {'version': 4, 'patch': {'objects': [{**pen, 'points': [[1, 9999]]}]}}, 400)
    cursor = one.tool(space, 'sync_surface_changes', {'stream': 'canvas'})
    assert len({event['eventId'] for event in cursor['events']}) == 4
    assert not one.tool(space, 'sync_surface_changes', {'stream': 'canvas', 'cursor': cursor['cursor']})['events']
    owner.patch(path + '/settings', {'settings': {'surfaces': {'canvas': False}}})
    one.tool(space, 'read_canvas_version', {'version': 1}, 403)
    one.tool(space, 'sync_surface_changes', {'stream': 'canvas'}, 403)
    print('PASS historical inspection, non-destructive restore, geometry and source checks, cursor and surface deactivation')


if __name__ == '__main__':
    run()

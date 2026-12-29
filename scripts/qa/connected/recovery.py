"""Run seed on a disposable source, then check on source and restored instance.

Use the same fresh random UUID as SET_RECOVERY_FIXTURE each time. The state file
contains only synthetic record IDs. No session token or password is persisted.
"""
from io import BytesIO
import json
import os
from pathlib import Path
import re
import sys
from urllib.request import Request
from uuid import UUID
from zipfile import ZipFile

from lab import Client, uid, origin, http
from notes import vault, pixel, front
from procedures import current, replacement, scenario, prepare, activate
from work import issue_tools


def actor(role, new, name=None):
    key = str(UUID(os.environ['SET_RECOVERY_FIXTURE']))
    body = dict(email=f'{role}-{key}@example.test', password=key)
    if new:
        body['name'] = name or 'Synthetic ' + role
    account = Client().request('/auth/' + ('register' if new else 'login'), 'POST', body, wait_for_registration=new)
    return Client(account['token'], account['user'])


def archive(user, root, data=None, **fields):
    boundary = uid()
    parts = b''.join((f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n').encode()
                     for name, value in fields.items())
    header = f'--{boundary}\r\nContent-Disposition: form-data; name="files"; filename="garden.zip"\r\n'
    payload = parts + (header + 'Content-Type: application/zip\r\n\r\n').encode() + (data or vault()) + f'\r\n--{boundary}--\r\n'.encode()
    request = Request(origin + '/api' + root + '/notes/import', method='POST', data=payload,
                      headers={'Authorization': 'Bearer ' + user.token, 'Content-Type': 'multipart/form-data; boundary=' + boundary})
    with http.open(request, timeout=30) as response:
        return json.load(response)


def seed(owner, editor, learner):
    space, page, course = scenario(owner, editor, learner)
    root = '/spaces/' + space
    review = archive(owner, root)
    assert review['review']['attachments'] == 1
    archive(owner, root, requestId=uid(), digest=review['digest'])
    note, = [n for n in owner.request(root + '/notes')['notes'] if n['title'] == 'Orchard']
    note_path = root + '/notes/' + note['id']
    note = owner.request(note_path)['note']
    owner.patch(note_path, dict(baseId=note['baseId'], requestId=uid(), changes=dict(markdown=note['markdown'] + '\n\nHarvest on Monday.')))
    agent = editor.grant(space, issue_tools + ['read_page', 'list_sops'])
    source = dict(sourceId=page, sourceKind='page')
    tasks = root + '/procedure-tasks/'

    def release(text, answer):
        _, command = prepare(owner, learner, course, text, answer)
        result = activate(owner, course, command)
        reading = owner.tool(space, 'observation_source', source)
        assert reading['markdown'] == text and reading['releaseId'] == result['id']
        learner.put(tasks + result['id'], {'stage': 'ack', 'index': 0})
        return dict(releaseId=result['id'], revision=reading['revision'], topic='Sorting trays', statement=text,
                    evidence=text, kind='instruction', project='Sorting', requestId=uid())

    first = release(current, 1)
    learner.put(tasks + first['releaseId'], {'stage': 'immediate', 'answers': [1, 1]})
    observation = owner.tool(space, 'retain_observation', {**source, **first, 'scope': 'workspace'})['observationId']
    second = release(replacement, 2)
    learner.put(tasks + second['releaseId'], {'stage': 'immediate', 'draft': {'version': 0, 'choices': [2, None]}})
    owner.tool(space, 'correct_observation', {**second, 'sourceKind': 'page', 'observationId': observation, 'version': 1})
    ref = owner.tool(space, 'find_issue_sources', {'sourceId': page})['sources'][0]['ref']
    fields = dict(title='Inspect the new tray', sources=[ref], assignee=dict(kind='agent', id=agent.installation))
    issue = owner.tool(space, 'create_issue', dict(requestId=uid(), fields=fields))['issueId']
    key = {'issueId': issue}
    work = agent.tool(space, 'read_issue', key)['issue']['handoffId']
    agent.tool(space, 'accept_handoff', dict(id=work, version=1, note='Checking sign.'))
    agent.tool(space, 'submit_issue', dict(issueId=issue, requestId=uid(), version=1, evidence=[ref], summary='Sign matches.'))
    decision = owner.tool(space, 'review_issue', dict(issueId=issue, requestId=uid(), version=2, decision='accept', reason='Checked.'))
    origin = editor.request(root + '/h5p/card-source?kind=page&id=' + page)['origin']
    game = editor.post(root + '/h5p/from-source', dict(requestId=uid(), source=dict(kind='page', id=page),
                       revision=origin['revision'], title='Sort the sample', cards=[dict(question='Which tray?', answer='Orange')]))['activity']
    owner.post('/h5p/activities/' + game['id'] + '/publish', {'expectedRevision': 1})
    card = dict(kind='page', id=uid(), x=40, y=70, width=250, height=120, pageId=page)
    frame = dict(id=uid(), title='Intake', notes='', x=0, y=0, width=640, activityId=game['id'])
    board = dict(format=1, objects=[card], frames=[frame], links=[])
    editor.put(root + '/canvas', dict(version=0, board=board))
    card['resource'] = dict(kind='issue', id=issue)
    editor.put(root + '/canvas', dict(version=1, board=board))
    return dict(space=space, note=note['id'], revision=note['baseId'], page=page, course=course,
                first=first['releaseId'], second=second['releaseId'], issue=issue, event=decision['eventId'],
                observation=observation, game=game['id'], agent=agent.installation)


def check(owner, editor, learner, state):
    space = state['space']
    root = '/spaces/' + space
    path = root + '/notes/' + state['note']
    note = owner.request(path)['note']
    assert 'Harvest on Monday' in note['markdown'] and 'field/graft guide' in note['targets']
    assert state['revision'] in [v['id'] for v in owner.request(path + '/history')['versions']]
    asset = re.search(r'/api(/files/notes/[a-f0-9-]+)', note['markdown'])[1]
    assert owner.request(asset, raw=True) == pixel
    editor.request(path, status=404)
    editor.request(asset, status=404)
    export = ZipFile(BytesIO(owner.request(root + '/notes/export', raw=True)))
    assert export.read('Field/Orchard.md').decode().startswith(front)
    assert any(export.read(name) == pixel for name in export.namelist() if name.endswith('.png'))
    print('PASS private imported note, old revision, link, original frontmatter, exact image bytes, peer denials and ZIP')
    task = root + '/procedure-tasks/'
    old = learner.request(task + state['first'])['task']
    current_task = learner.request(task + state['second'])['task']
    assert not old['active'] and old['checks'][0]['correct'] == 2
    assert current_task['active'] and current_task['form']['draft'] == dict(version=1, choices=[2, None])
    assert owner.request(task + state['second'] + '/report')['report']['checks'][0]['completed'] == 0
    learner.post('/h5p/activities/' + state['game'] + '/launch', dict(mode='play'))
    print('PASS earlier 2/2 score, active edition, ungraded private draft and published H5P launch')
    data = editor.tool(space, 'inspect_observation', dict(observationId=state['observation'], sourceKind='page'))
    latest, prior = data['history']
    assert latest['data']['releaseId'] == state['second'] and latest['data']['statement'] == replacement
    assert prior['data']['releaseId'] == state['first'] and prior['supersededBy'] == 2
    agent = editor.grant(space, ['list_sops', 'read_page', 'recall_observations', 'read_issue'])
    assert agent.tool(space, 'read_page', dict(ref=state['page']))['markdown'] == replacement
    found, = agent.tool(space, 'recall_observations', dict(scope='workspace', sourceKind='page', sourceId=state['page']))['observations']
    assert found['data']['releaseId'] == state['second']
    agent.tool(space, 'read_private_note', dict(noteId=state['note']), 403)
    print('PASS source provenance, original and corrected observations, current-only agent read and scoped denial')
    detail = agent.tool(space, 'read_issue', dict(issueId=state['issue']))
    issue = detail['issue']
    assert detail['history'][0]['eventId'] == state['event']
    assert issue['decision'] == 'accepted' and issue['state'] == 'done'
    assert issue['assignee']['id'] == state['agent'] and issue['outcome']['evidence'][0]['releaseId'] == state['second']
    previous = editor.request(root + '/canvas/history?version=1')['board']
    canvas = learner.request(root + '/canvas')
    assert canvas['version'] == 2 and canvas['board']['objects'][0]['resource']['id'] == state['issue']
    assert previous['frames'][0]['activityId'] == state['game'] and 'resource' not in previous['objects'][0]
    print('PASS attributed agent assignment, accepted outcome, precise evidence, two canvas versions and linked activity')


if __name__ == '__main__':
    mode, target = sys.argv[1:]
    assert mode in ['seed', 'check']
    path = Path(target).resolve()
    assert not path.is_relative_to(Path(__file__).resolve().parents[3])
    if mode == 'seed':
        assert not path.exists()
        with path.open('x') as f:
            json.dump(seed(*(actor(name, True) for name in ['owner', 'editor', 'learner'])), f)
    check(*(actor(name, False) for name in ['owner', 'editor', 'learner']), json.loads(path.read_text()))

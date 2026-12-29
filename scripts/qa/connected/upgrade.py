"""Exercise the tagged HTTP contract before an upgrade, after it and on an isolated rollback."""
from hashlib import sha256
import json
from pathlib import Path
import sys
from urllib.request import Request

from lab import Client, http, origin, uid
from notes import pixel
from recovery import actor

title = 'Field school archive'


def seed(owner, learner):
    space = owner.post('/spaces', {'name': title})['space']['id']
    root = '/spaces/' + space
    owner.patch(root + '/settings', {'settings': {'surfaces': {'paths': True}}})
    owner.invite(space, learner, 'viewer')
    boundary = uid()
    body = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="mark.png"\r\n'
            'Content-Type: image/png\r\n\r\n').encode() + pixel + f'\r\n--{boundary}--\r\n'.encode()
    request = Request(origin + '/api' + root + '/files', method='POST', data=body, headers={
        'Authorization': 'Bearer ' + owner.token, 'Content-Type': 'multipart/form-data; boundary=' + boundary})
    with http.open(request, timeout=30) as response:
        image = json.load(response)['files'][0]['id']
    text = 'Tag each sample.\n\n![Sample mark](/api/files/' + image + ')'
    page = owner.post('/pages', {'spaceId': space, 'title': 'Collect a sample', 'markdown': text})['page']['id']
    share = owner.post('/pages/' + page + '/share', {})['share']
    path = owner.post(root + '/paths', {'title': 'At the orchard', 'items': [{'pageId': page}]})['path']['id']
    owner.patch('/paths/' + path + '/assign', {'assignees': [learner.user['id']], 'dueDate': '2027-05-02'})
    learner.post('/paths/' + path + '/progress', {'itemIndex': 0, 'pageId': page, 'done': True})
    return dict(space=space, page=page, image=image, path=path, owner=owner.user['id'], learner=learner.user['id'],
                share=share['id'], fingerprint=sha256(share['token'].encode()).hexdigest())


def check(owner, learner, state):
    assert owner.user['id'] == state['owner'] and learner.user['id'] == state['learner']
    root = '/spaces/' + state['space']
    page = '/pages/' + state['page']
    file = '/files/' + state['image']
    path = '/paths/' + state['path']
    assert any(w['id'] == state['space'] and w['name'] == title for w in learner.request('/spaces')['spaces'])
    assert learner.request(page)['page']['markdown'] == 'Tag each sample.\n\n![Sample mark](/api' + file + ')'
    assert learner.request(file, raw=True) == pixel
    Client().request(file, status=401)
    link, = owner.request(page + '/shares')['shares']
    assert link['id'] == state['share'] and not link['revoked_at']
    assert sha256(link['token'].encode()).hexdigest() == state['fingerprint']
    assert Client().request(file + '?share=' + link['token'], raw=True) == pixel
    print('PASS original accounts, space, Markdown, member and shared file bytes, direct denial and link identity')
    detail = learner.request(path)
    assert detail['path']['items'][0]['pageId'] == state['page']
    assert detail['path']['due_date'] == '2027-05-02' and detail['progress'][0]['done'] is True
    learner.request(path + '/progress/all', status=403)
    assert owner.request(path + '/progress/all')['members'][0]['done'] == 1
    assert learner.request(root + '/mytasks')['paths'][0]['done'] == 1
    print('PASS path, due date, learner progress, denied manager read and owner report')


if __name__ == '__main__':
    mode, target = sys.argv[1:]
    path = Path(target).resolve()
    assert mode in ('seed', 'check') and not path.is_relative_to(Path(__file__).resolve().parents[3])
    assert Client().request('/ready')['ok']
    if mode == 'seed':
        with path.open('x') as state_file:
            json.dump(seed(actor('archive-owner', True), actor('archive-learner', True)), state_file)
    check(actor('archive-owner', False), actor('archive-learner', False), json.loads(path.read_text()))

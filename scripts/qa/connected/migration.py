"""Seed synthetic private archives on the previous build. Check and undo on its replacement."""
from collections import Counter
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
import sys
from time import monotonic
from zipfile import ZipFile

from lab import Client, uid
from migration_fixtures import CSV, FRONT, INDEX, MISSING, PNG, TABLE, TARGET, UNSUPPORTED, fixtures
from recovery import actor, archive


def library(owner, root, trash=False):
    offset, rows = 0, {}
    while offset is not None:
        page = owner.request(f'{root}?trashed={int(trash)}&offset={offset}')
        for row in page['notes']:
            assert row['id'] not in rows
            rows[row['id']] = row['baseId']
        offset = page['nextOffset']
    return rows


def seed(owner, peer, count):
    space = owner.workspace()
    owner.invite(space, peer, 'editor')
    base = '/spaces/' + space
    root = base + '/notes'
    assert not library(owner, root)
    batches = {}
    for source, data in fixtures(count).items():
        before = library(owner, root)
        plan = archive(owner, base, data)
        review = plan['review']
        assert len(review['titles']) == count and review['attachments'] == 1
        assert review['skipped'] == [UNSUPPORTED] and not review['collisions']
        assert len(review['warnings']) == 1 and MISSING in review['warnings'][0]
        assert library(owner, root) == before
        command = dict(requestId=uid(), digest=plan['digest'])
        start = monotonic()
        result = archive(owner, base, data, **command)
        assert result['attachments'] == 1 and len(set(result['ids'])) == count
        assert archive(owner, base, data, **command) == result
        assert set(library(owner, root)) - before.keys() == set(result['ids'])
        again = archive(owner, base, data)['review']
        assert len(again['collisions']) == count and not again['titles']
        batches[source] = dict(command=command, ids=result['ids'], sha256=sha256(data).hexdigest())
        print(f'PASS {source} preview, {count} imported, retry and duplicate review in {monotonic()-start:.2f}s')
    return dict(space=space, batches=batches, revisions=library(owner, root), count=count)


def verify(owner, peer, state):
    base = '/spaces/' + state['space']
    root = base + '/notes'
    assert library(owner, root) == state['revisions'] and not library(peer, root)
    assert not library(owner, root, True)
    assert not peer.request(root + '/imports')['batches']
    sources = fixtures(state['count'])
    for source, batch in state['batches'].items():
        data = sources[source]
        assert sha256(data).hexdigest() == batch['sha256']
        assert archive(owner, base, data, **batch['command'])['ids'] == batch['ids']
        path = root + '/imports/' + batch['command']['requestId']
        peer.request(path, status=404)
        entries = owner.request(path)['notes']
        assert {row['id'] for row in entries} == set(batch['ids'])
        assert all(row['status'] == 'ready' for row in entries)
        ids = {row['name']: row['id'] for row in entries}

        def read(name):
            note = root + '/' + ids[name]
            peer.request(note, status=404)
            return owner.request(note)['note']

        index = read(INDEX[source])
        assert index['frontmatter'] == FRONT and index['tags'] == ['field', 'orchard']
        assert f'[[{TARGET[source]}|Open guide]]' in index['markdown']
        assert f'[[{INDEX[source]}|Back to plan]]' in read(TARGET[source])['markdown']
        if source == 'notion':
            assert f'[[{TABLE}|Open visits]]' in index['markdown']
            attachment = read(TABLE)
            assert 'River, north' in attachment['markdown'] and not attachment['targets']
            expected = CSV
        else:
            attachment, expected = index, PNG
        url = re.search(r'/api(/files/notes/[a-f0-9-]+)', attachment['markdown'])[1]
        assert owner.request(url, raw=True) == expected
        peer.request(url, status=404)
        with ZipFile(BytesIO(owner.request(root + '/export', 'POST', {'folder': source.title()}, raw=True))) as export:
            assert len(json.loads(export.read('set-notes.json'))['notes']) == state['count']
            assert export.read(INDEX[source] + '.md').startswith(FRONT.encode())
            file, = [name for name in export.namelist() if name.startswith('attachments/')]
            assert export.read(file) == expected
        print(f'PASS {source} revisions, receipt replay, links, private file bytes, folder export and editor denials')


def undo(owner, state):
    root = '/spaces/' + state['space'] + '/notes'
    kept, moved = set(), set()
    for source, batch in state['batches'].items():
        path = root + '/imports/' + batch['command']['requestId']
        prior = owner.request(path)
        index, = [n for n in prior['notes'] if n['name'] == INDEX[source]]
        note = root + '/' + index['id']
        original = owner.request(note)['note']
        body = original['markdown'] + '\n\nChecked after upgrade.'
        owner.patch(note, dict(requestId=uid(), baseId=original['baseId'], changes=dict(markdown=body)))
        owner.post(path + '/undo', dict(requestId=uid(), digest=prior['digest']), status=409)
        assert set(library(owner, root, True)) == moved
        review = owner.request(path)
        protected = 2 if source == 'notion' else 1
        total = state['count'] - protected - 1
        assert Counter(n['status'] for n in review['notes']) == dict(edited=1, in_use=protected, ready=total)
        eligible = {n['id'] for n in review['notes'] if n['status'] == 'ready'}
        command = dict(requestId=uid(), digest=review['digest'])
        receipt = owner.post(path + '/undo', command)
        assert set(receipt['ids']) == eligible
        assert owner.post(path + '/undo', command) == receipt
        assert owner.request(note)['note']['markdown'] == body
        moved.update(eligible)
        kept.update(set(batch['ids']) - eligible)
        print(f'PASS {source} stale undo refused, {total} moved to Trash, edited note and {protected} linked kept, retry')
    assert set(library(owner, root)) == kept and set(library(owner, root, True)) == moved


if __name__ == '__main__':
    mode, destination = sys.argv[1:]
    path = Path(destination).resolve()
    assert mode in ('seed', 'check', 'undo') and not path.is_relative_to(Path(__file__).resolve().parents[3])
    assert Client().request('/ready')['ok']
    new = mode == 'seed'
    if new:
        assert not path.exists() and Client().request('/meta')['registrationOpen']
    owner, peer = (actor('migration-' + role, new) for role in ('owner', 'editor'))
    if new:
        with path.open('x') as file:
            json.dump(seed(owner, peer, 400), file)
    state = json.loads(path.read_text())
    verify(owner, peer, state)
    if mode == 'undo':
        undo(owner, state)

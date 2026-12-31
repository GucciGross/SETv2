"""Offline assertions for the proposed Community release. No updater or signing code."""
from hashlib import sha256
import json
import re


FILES = ('REVISION', 'source.tar', 'vm.yml', 'images.env', 'images.tar')
COMPONENTS = ('web', 'server', 'intelligence', 'db', 'redis')


def digest(data):
    return sha256(data).hexdigest()


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def unique_fields(pairs):
    fields = dict(pairs)
    require(len(fields) == len(pairs), 'duplicate manifest field')
    return fields


def check_release(pin, refs, download, verify_detached):
    """Only pin and the tag resolution come from the independent review record.

    download is an in-memory URL to bytes mapping. The verifier must authenticate
    the original manifest bytes before any field can influence a check.
    """
    tag, source = pin['tag'], pin['source']
    require(re.fullmatch(r'v[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?', tag),
            'release tag')
    require(re.fullmatch('[a-f0-9]{40}', source) and
            refs.get(f'refs/tags/{tag}') == source, 'tag target')
    # Only fixture routes. Do not follow URLs supplied by the manifest.
    if pin['private']:
        base = f'https://set.example.test/downloads/{tag}/'
        changelog = f'https://set.example.test/changelog/{tag}'
    else:
        base = f'https://github.com/GucciGross/SETv2/releases/download/{tag}/'
        changelog = f'https://github.com/GucciGross/SETv2/releases/tag/{tag}'
    require(pin['changelog'] == changelog, 'public changelog')

    def asset(name):
        data = download.get(base + name)
        require(isinstance(data, bytes) and 0 < len(data) <= pin['maxBytes'], 'download ' + name)
        return data

    raw, signature = asset('manifest.json'), asset('manifest.sig')
    require(verify_detached is not None and verify_detached(raw, signature) is True,
            'unverified manifest')
    manifest = json.loads(raw.decode('utf-8'), object_pairs_hook=unique_fields)
    require(manifest == {
        'format': 'set-community-v1', 'platform': 'linux/amd64',
        'version': tag[1:], 'tag': tag, 'source': source, 'base': base,
        'sha256sums': pin['sha256sums'], 'patchNotes': pin['patchNotes'],
    }, 'manifest differs from review')

    notes = download.get(changelog)
    require(notes and digest(notes) == pin['patchNotes'] and
            all(item.encode() in notes for item in (tag, source, base + 'SHA256SUMS', pin['sha256sums'])) and
            all(re.search(rb'^## ' + heading + rb'[^\n]*\n\s*[^#\s]', notes, re.MULTILINE)
                for heading in (b'Changes', b'Upgrade', b'Rollback')),
            'patch notes')
    sums = asset('SHA256SUMS')
    require(digest(sums) == pin['sha256sums'], 'different build')
    # Match pack.sh exactly. Never use a downloaded filename as a path.
    files = {name: asset(name) for name in FILES}
    require(sums == ''.join(f'{digest(data)}  {name}\n' for name, data in files.items()).encode(),
            'kit checksum')
    require(files['REVISION'] == (source + '\n').encode(), 'kit revision')
    lock = ''.join(f'VM_{name.upper()}_IMAGE=set-community-local/{name}:{pin["images"][name]}\n'
                   for name in COMPONENTS)
    require(files['images.env'] == lock.encode(), 'image lock')


def check_drill(before, upgrade, restored, candidate):
    """Compare independent observations from a synthetic upgrade and isolated restore."""
    require(before['kit'] != upgrade['kit'] and upgrade['kit'] == candidate['sha256sums'] and
            upgrade['images'] == candidate['images'] and
            upgrade['migration'] == '200_note_import_undo.sql', 'candidate kit')
    project = before['project']
    require(project and upgrade['project'] == project and
            upgrade['volumes'] == before['volumes'] == [project + '_db_data', project + '_server_data'],
            'upgrade storage')
    require(before['writersStopped'] is True and before['verified'] is True and
            re.fullmatch('[a-f0-9]{64}', before['snapshot']) and
            restored['snapshot'] == before['snapshot'], 'pre-upgrade snapshot')
    target = restored['project']
    require(target and target != before['project'] and restored['empty'] is True and
            restored['isolated'] is True and
            restored['volumes'] == [target + '_db_data', target + '_server_data'] and
            set(restored['volumes']).isdisjoint(before['volumes']),
            'separate empty restore')
    require(restored['kit'] == before['kit'] and set(before['images']) == set(COMPONENTS) and
            restored['images'] == before['images'] and
            restored['inventory'] == before['inventory'], 'prior images and inventory')
    for run in (upgrade, restored):
        require(run['direct'] == {'ok': True, 'state': 'ready'} and run['restarted'] is True and
                run['registrationOpen'] is False, 'direct readiness')
        require(run['records'] == before['records'] and run['anonymousFile'] == 401 and
                run['learnerReport'] == 403, 'records or access')

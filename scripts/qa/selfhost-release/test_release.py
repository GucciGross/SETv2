"""Exercise the Community kit contract with local bytes and synthetic observations."""
from io import BytesIO
import json
from pathlib import Path
import shutil
import subprocess
import tarfile
from tempfile import TemporaryDirectory
import unittest

from contract import COMPONENTS, FILES, check_drill, check_release, digest

HERE = Path(__file__).resolve().parent
VM = HERE.parents[2] / 'deploy/community-vm'
TAG = 'v0.0.0-fixture.2'
PUBLIC = f'https://github.com/GucciGross/SETv2/releases/download/{TAG}/'
PRODUCT = f'https://set.example.test/downloads/{TAG}/'
IDS = {name: digest(name.encode()) for name in COMPONENTS}


def pack_fixture():
    # Give the real packer a tiny Git history, a closed PATH and no Docker binary.
    # The fake image archive contains only the requested tags, one per line.
    with TemporaryDirectory() as tmp:
        root = Path(tmp)
        tools = root / 'bin'
        tools.mkdir()
        for name in ('git', 'mkdir', 'cp', 'sha256sum'):
            (tools / name).symlink_to(shutil.which(name))
        date = '2026-01-01T00:00:00Z'
        env = dict(HOME=tmp, PATH=str(tools), GIT_CONFIG_NOSYSTEM='1',
                   GIT_AUTHOR_DATE=date, GIT_COMMITTER_DATE=date, LC_ALL='C')

        def run(*args):
            return subprocess.check_output(args, cwd=root, env=env, text=True).strip()

        run('git', 'init', '-q', '--template=', '--object-format=sha1')
        (root / 'README.md').write_text('Synthetic SET source\n')
        run('git', 'add', 'README.md')
        run('git', '-c', 'user.name=Fixture', '-c', 'user.email=test@example.test',
            'commit', '-qm', 'Synthetic source')
        source = run('git', 'rev-parse', 'HEAD')
        (root / 'deploy/community-vm').mkdir(parents=True)
        shutil.copyfile(VM / 'compose.yml', root / 'deploy/community-vm/compose.yml')
        output = run('/bin/bash', '-c', r'''
            docker() {
                case "$1 $2" in
                    "image inspect")
                        case "$4" in
                            '{{.Os}}/{{.Architecture}}') echo linux/amd64 ;;
                            '{{.Id}}') echo "sha256:${5##*:}" ;;
                            *) return 1 ;;
                        esac ;;
                    "image save") printf '%s\n' "${@:5}" > "$4" ;;
                    *) return 1 ;;
                esac
            }
            source "$0" "$@"
        ''', str(VM / 'pack.sh'), 'kit', source, *('sha256:' + value for value in IDS.values()))
        files = {path.name: path.read_bytes() for path in (root / 'kit').iterdir()}
        return source, output, files


def encode(manifest):
    return json.dumps(manifest, sort_keys=True).encode()


class Release(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.source, cls.output, cls.kit = pack_fixture()

    def setUp(self):
        self.refs = {'refs/tags/' + TAG: self.source}  # peeled tag observation, no tag creation
        self.sums = self.output.split()[0]
        self.prepare(PUBLIC, 'https://github.com/GucciGross/SETv2/releases/tag/' + TAG)

    def prepare(self, base, changelog, private=False):
        notes = (f'# SET Community {TAG}\n\nSource `{self.source}`\n\n'
                 f'[SHA256SUMS]({base}SHA256SUMS) · `{self.sums}`\n\n').encode()
        notes += (HERE / 'PATCH_NOTES.md').read_bytes()
        self.pin = dict(source=self.source, tag=TAG, private=private, images=IDS, changelog=changelog,
                        sha256sums=self.sums, patchNotes=digest(notes), maxBytes=64 * 1024)
        self.manifest = dict(format='set-community-v1', platform='linux/amd64', version=TAG[1:],
                             tag=TAG, source=self.source, base=base, sha256sums=self.sums,
                             patchNotes=digest(notes))
        self.download = {base + name: data for name, data in self.kit.items()}
        self.download[changelog] = notes
        self.download[base + 'manifest.json'] = encode(self.manifest)
        self.download[base + 'manifest.sig'] = b'fixture-only'

    def verifier(self, raw, signature):
        # Exact test pair only. Neither a signature algorithm nor a release credential.
        return raw == encode(self.manifest) and signature == b'fixture-only'

    def check(self):
        check_release(self.pin, self.refs, self.download, self.verifier)

    def test_real_packer_and_download(self):
        self.assertEqual(set(self.kit), {*FILES, 'SHA256SUMS'})
        self.assertEqual(self.output, self.sums + '  SHA256SUMS')
        with tarfile.open(fileobj=BytesIO(self.kit['source.tar'])) as archive:
            self.assertEqual(archive.pax_headers['comment'], self.source)
            self.assertEqual(archive.getnames(), ['README.md'])
        self.assertEqual(self.kit['vm.yml'], (VM / 'compose.yml').read_bytes())
        tags = {name: f'set-community-local/{name}:{value}\n' for name, value in IDS.items()}
        self.assertEqual(self.kit['images.tar'], ''.join(tags.values()).encode())
        self.check()
        print('Synthetic kit SHA256SUMS:', self.sums)
        print('Synthetic public manifest.json:', digest(self.download[PUBLIC + 'manifest.json']))

    def test_changed_image_lock_blocks_the_upgrade(self):
        pin = {**self.pin, 'images': {**IDS, 'server': digest(b'different server')}}
        with self.assertRaisesRegex(ValueError, 'image lock'):
            check_release(pin, self.refs, self.download, self.verifier)

    def test_missing_moved_or_floating_tag_and_short_source(self):
        for refs in ({}, {'refs/heads/' + TAG: self.source}, {'refs/tags/' + TAG: 'a' * 40}):
            with self.assertRaisesRegex(ValueError, 'tag target'):
                check_release(self.pin, refs, self.download, self.verifier)
        self.pin['source'] = self.refs['refs/tags/' + TAG] = self.source[:7]
        with self.assertRaisesRegex(ValueError, 'tag target'):
            self.check()
        self.pin['tag'] = 'main'
        with self.assertRaisesRegex(ValueError, 'release tag'):
            self.check()

    def test_signature_is_required_on_the_exact_bytes(self):
        for verify in (None, lambda *_: False, lambda *_: 'verified'):
            with self.assertRaisesRegex(ValueError, 'unverified'):
                check_release(self.pin, self.refs, self.download, verify)
        for name in ('manifest.json', 'manifest.sig'):
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, 'unverified'):
                check_release(self.pin, self.refs,
                              {**self.download, PUBLIC + name: self.download[PUBLIC + name] + b' '},
                              self.verifier)

    def test_authentication_alone_cannot_approve_different_metadata(self):
        for field, value in dict(version='latest', tag='v1.0.0', source='0' * 40, format='other',
                                 platform='linux/arm64', sha256sums='f' * 64, patchNotes='e' * 64,
                                 base='https://other.example.test/').items():
            with self.subTest(field=field), self.assertRaisesRegex(ValueError, 'manifest differs'):
                raw = encode({**self.manifest, field: value})
                check_release(self.pin, self.refs, {**self.download, PUBLIC + 'manifest.json': raw},
                              lambda body, _: body == raw)
        raw = b'{"version":"old",' + encode(self.manifest)[1:]
        with self.assertRaisesRegex(ValueError, 'duplicate manifest field'):
            check_release(self.pin, self.refs, {**self.download, PUBLIC + 'manifest.json': raw},
                          lambda body, _: body == raw)

    def test_metadata_alone_is_not_patch_notes(self):
        url = self.pin['changelog']
        header = self.download[url].split(b'## Changes')[0]
        self.download[url] = header
        self.pin['patchNotes'] = self.manifest['patchNotes'] = digest(header)
        self.download[PUBLIC + 'manifest.json'] = encode(self.manifest)
        with self.assertRaisesRegex(ValueError, 'patch notes'):
            self.check()

    def test_missing_changed_or_oversized_download_and_retry(self):
        for url, data in self.download.items():
            with self.subTest(url=url), self.assertRaises(ValueError):
                check_release(self.pin, self.refs, {**self.download, url: b''}, self.verifier)
            with self.subTest(url=url), self.assertRaises(ValueError):
                check_release(self.pin, self.refs, {**self.download, url: b'!' + data[1:]}, self.verifier)
        with self.assertRaisesRegex(ValueError, 'download source.tar'):
            check_release({**self.pin, 'maxBytes': len(self.kit['source.tar']) - 1},
                          self.refs, self.download, self.verifier)
        self.check()

    def test_recomputed_checksums_do_not_replace_the_qualified_build(self):
        self.download[PUBLIC + 'images.tar'] += b'repack'
        self.download[PUBLIC + 'SHA256SUMS'] = ''.join(
            f'{digest(self.download[PUBLIC + name])}  {name}\n' for name in FILES).encode()
        with self.assertRaisesRegex(ValueError, 'different build'):
            self.check()

    def test_private_source_uses_product_downloads_manifest_and_public_changelog(self):
        with self.assertRaisesRegex(ValueError, 'changelog'):
            check_release({**self.pin, 'private': True}, self.refs, self.download, self.verifier)
        self.prepare(PRODUCT, 'https://set.example.test/changelog/' + TAG, private=True)
        self.check()
        for name in ('manifest.json', 'images.tar'):
            moved = self.download.copy()
            moved[PUBLIC + name] = moved.pop(PRODUCT + name)
            with self.assertRaisesRegex(ValueError, 'download'):
                check_release(self.pin, self.refs, moved, self.verifier)

    def test_direct_upgrade_and_previous_kit_restore(self):
        records = dict(workspace='orchard', file=digest(b'photo'), due='2027-05-02', done=1)
        prior = dict(kit=digest(b'old kit'), images={**IDS, 'server': digest(b'old server'), 'web': digest(b'old web')},
                     snapshot=digest(b'pre-upgrade'), inventory=digest(b'rows, sequences, files'))
        storage = dict(project='orchard', volumes=['orchard_db_data', 'orchard_server_data'])
        before = dict(**storage, **prior, records=records, writersStopped=True, verified=True)
        checks = dict(records=records, direct={'ok': True, 'state': 'ready'}, restarted=True,
                      registrationOpen=False, anonymousFile=401, learnerReport=403)
        upgrade = dict(**storage, **checks, kit=self.sums, images=IDS, migration='200_note_import_undo.sql')
        restored = dict(**checks, **prior, project='drill', volumes=['drill_db_data', 'drill_server_data'],
                        empty=True, isolated=True)
        check_drill(before, upgrade, restored, self.pin)
        for field, value in dict(kit=prior['kit'], project='other', volumes=[], direct={'ok': True},
                                 images={**IDS, 'web': prior['images']['web']}, migration='',
                                 learnerReport=200, records={}).items():
            with self.subTest(upgrade=field), self.assertRaises(ValueError):
                check_drill(before, {**upgrade, field: value}, restored, self.pin)
        for field, value in dict(**storage, empty=False, isolated=False, snapshot=digest(b'new'),
                                 kit=self.sums, images=IDS, inventory='', restarted=False, records={},
                                 anonymousFile=200, registrationOpen=True).items():
            with self.subTest(restore=field), self.assertRaises(ValueError):
                check_drill(before, upgrade, {**restored, field: value}, self.pin)
        with self.assertRaisesRegex(ValueError, 'separate empty restore'):
            check_drill(before, upgrade, {**restored, 'volumes': []}, self.pin)
        for field in ('writersStopped', 'verified'):
            with self.assertRaisesRegex(ValueError, 'snapshot'):
                check_drill({**before, field: False}, upgrade, restored, self.pin)


if __name__ == '__main__':
    unittest.main()

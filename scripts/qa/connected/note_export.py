"""A library larger than one import. Check links, duplicate media, folder scope and loss of access."""
from hashlib import sha256
from http.client import IncompleteRead
from io import BytesIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic
from urllib.request import Request
from zipfile import ZipFile, ZIP_DEFLATED

from playwright.sync_api import sync_playwright, expect
from lab import browser_user, http, origin, register, skip_guide, uid
from recovery import archive
from notes import front, pixel


def batch(group):
    result = BytesIO()
    hashes = []
    with ZipFile(result, 'w', compression=ZIP_DEFLATED) as z:
        for i in range(280):
            body = front + f'{group} sample {i}. See [[{group}/Plot 000]].'
            if i < 53:
                is_doc = i < 4
                name = f'guide-{i}.pdf' if is_doc else f'plot-{i}.png'
                content = (b'%PDF-1.4\n% Synthetic fixture\n' + b'x'*(5*1024*1024) + b'\n%%EOF') if is_doc else pixel
                hashes.append(sha256(content).digest())
                z.writestr(group + '/' + name, content)
                body += '\n\n[First](' + name + ')\n\n[Again](' + name + ')'
            z.writestr(f'{group}/Plot {i:03}.md', body)
    return result.getvalue(), hashes


def verify(data, groups, hashes):
    with ZipFile(BytesIO(data)) as z:
        rows = json.loads(z.read('set-notes.json'))['notes']
        assert len(rows) == len(groups)*280
        assert all(row['tags'] == ['fruit', 'seasons'] for row in rows)
        assert {p['file'].split('/')[0] for p in rows} == set(groups)
        attachments = [name for name in z.namelist() if name.startswith('attachments/')]
        assert sorted(sha256(z.read(n)).digest() for n in attachments) == sorted(hashes)
        assert len(z.namelist()) == len(rows) + len(attachments) + 1
        for row in rows:
            md = z.read(row['file']).decode()
            assert md.startswith(front) and '/api/files/' not in md
            assert '(Plot%20000.md)' in md
            if md.count('[First]'):
                assert len([name for name in attachments if md.count(name) == 2]) == 1


def run():
    owner, peer = register('Archive author'), register('Workshop lead')
    sid = owner.workspace()
    root = '/spaces/' + sid
    owner.invite(sid, peer, 'editor')
    all_hashes = {}
    for group in ('North', 'South'):
        data, hashes = batch(group)
        all_hashes[group] = hashes
        preview = archive(owner, root, data)
        assert not preview['review']['warnings'] and len(preview['review']['titles']) == 280
        stored = archive(owner, root, data, requestId=uid(), digest=preview['digest'])
        assert len(stored['ids']) == 280 and stored['attachments'] == 53
    path = root+'/notes/export'
    peer.request(path, status=404)
    peer.post(path, {'folder': 'North'}, 404)
    owner.post(path, {'folder': '../North'}, 400)
    with sync_playwright() as p, TemporaryDirectory() as directory:
        browser = p.chromium.launch()
        tab = browser_user(browser, owner)
        skip_guide(tab)
        tab.get_by_role('link', name='Notes', exact=True).click()
        button = lambda name: tab.get_by_role('button', name=name, exact=True)
        downloads = []
        tab.on('download', lambda item: downloads.append(item))
        tab.route('**/notes/export', lambda r: r.fulfill(content_type='application/zip', body=b'PK\x03\x04short'), times=1)
        button('Export notes').click()
        expect(tab.get_by_text('Download interrupted.', exact=False)).to_be_visible()
        assert not downloads
        with tab.expect_download(timeout=60000) as result:
            start = monotonic()
            button('Export notes').click()
        destination = Path(directory) / 'all.zip'
        result.value.save_as(destination)
        took = monotonic()-start
        assert destination.stat().st_size > 36*1024*1024
        verify(destination.read_bytes(), all_hashes, sum(all_hashes.values(), []))
        print(f'PASS retry after truncation, 560 notes, 106 files, 40 MiB media, full download in {took:.2f}s')
        button('North').click()
        with tab.expect_download(timeout=60000) as result:
            button('Export folder').click()
        result.value.save_as(destination)
        subset = destination.read_bytes()
        verify(subset, ['North'], all_hashes['North'])
        plan = archive(peer, root, subset)
        assert len(plan['review']['titles']) == 280 and plan['review']['attachments'] == 53
        assert not plan['review']['warnings'] and not plan['review']['collisions']
        assert len(downloads) == 2
        print('PASS selected folder, nested relative links, exact bytes, import review and other member isolation')
        browser.close()
    req = Request(origin+'/api'+path, headers={'Authorization': 'Bearer '+owner.token})
    with http.open(req, timeout=30) as response:
        assert response.read(2) == b'PK'
        owner.post('/auth/logout', {})
        try:
            rest = response.read()
        except (IncompleteRead, ConnectionError):
            rest = b''
        assert rest[-22:-18] != b'PK\x05\x06'
    owner.request(path, status=401)
    print('PASS session revocation interrupted a live download before ZIP finalization')


if __name__ == '__main__':
    run()

"""Private file insertion, transport retries, editor access and portable media."""
import io
import os
from pathlib import Path
import wave
from zipfile import ZipFile
from playwright.sync_api import sync_playwright, expect
from lab import register, browser_user, origin, assert_width


def run(engine):
    owner, peer = register('Lee Fox'), register('Elliot Park')
    space, browser = owner.workspace(), engine.launch()
    owner.invite(space, peer, 'editor')
    root = '/spaces/' + space + '/notes'
    tab = browser_user(browser, owner, 390, 800)
    button = lambda label: tab.get_by_role('button', name=label, exact=True).last
    status = tab.locator('.note-status')
    content = tab.get_by_role('textbox', name='Note content')
    failures = []
    tab.on('pageerror', lambda e: failures.append(str(e)))

    # WebKit does not expose file bytes to route.fetch. Keep the multipart
    # body in the browser and interrupt delivery after the real server reply.
    tab.evaluate("""() => {
        const send = window.fetch.bind(window);
        window.uploads = [];
        window.fetch = async (url, options) => {
            const response = await send(url, options)
            if (typeof url !== 'string' || !url.endsWith('/notes/attachment') || !response.ok) return response
            const key = new Headers(options.headers).get('idempotency-key')
            const receipt = await response.clone().json()
            uploads.push([key, receipt.url])
            if (uploads.length === 1) throw new TypeError('Synthetic lost reply')
            if (uploads.length === 3) await new Promise(resolve => window.finishUpload = resolve)
            return response
        }
    }""")
    sample = io.BytesIO()
    with wave.open(sample, 'w') as audio:
        audio.setparams((1, 2, 8000, 0, 'NONE', ''))
        audio.writeframes(b'\x00\x00' * 80)
    data = sample.getvalue()
    source = {'name': 'Plot 12.wav', 'mimeType': 'audio/wav', 'buffer': data}
    button('Write a private note').click()
    title = tab.get_by_role('textbox', name='Note title')
    title.fill('North meadow recordings')
    title.press('Enter')
    content.press_sequentially('/attach')
    option = tab.get_by_role('option').filter(has_text='Attach file')
    expect(option).to_be_visible()
    with tab.expect_file_chooser() as choose:
        content.press('Enter')
    choose.value.set_files(source)
    alert = tab.get_by_role('alert').filter(has_text='Upload failed')
    alert.get_by_role('button', name='Retry').click()
    link = content.get_by_role('link', name=source['name'])
    expect(link).to_be_visible()
    expect(status).to_have_text('Saved')
    uploads = tab.evaluate('window.uploads')
    key, url = uploads[0]
    assert key and uploads == [[key, url], [key, url]]
    assert link.get_attribute('href') == url
    assert owner.request(url[4:], raw=True) == data
    peer.request(url[4:], status=404)
    note = owner.request(root)['notes'][0]
    assert note['title'] == 'North meadow recordings'
    assert owner.request(root+'/'+note['id'])['note']['markdown'].count(url) == 1
    # A reused key with different bytes cannot replace a file already in the note.
    denied = tab.request.post(origin+'/api'+root+'/attachment', headers={
        'authorization': 'Bearer '+owner.token, 'idempotency-key': key},
        multipart={'files': {**source, 'buffer': data + b'\0'}})
    assert denied.status == 409
    assert owner.request(url[4:], raw=True) == data
    link.click()
    dialog = tab.get_by_role('dialog', name='Edit link')
    with tab.expect_download() as download:
        dialog.get_by_role('link', name='Download file').click()
    assert download.value.path().read_bytes() == data
    dialog.get_by_role('button', name='Close', exact=True).click()
    content.press('Control+End')
    content.press('Enter')
    content.press_sequentially('Sample conditions')
    content.press('Home')
    button('Formatting').click()
    with tab.expect_file_chooser() as choose:
        button('Attach PDF, audio or video').click()
    choose.value.set_files({**source, 'name': 'Plot 14.wav'})
    expect(tab.get_by_text('Uploading file…')).to_be_visible()
    content.locator('p').last.click()
    content.press('End')
    content.press_sequentially(' after rain.')
    tab.wait_for_function("() => !!window.finishUpload")
    tab.evaluate('finishUpload()')
    expect(content.get_by_role('link', name='Plot 14.wav')).to_be_visible()
    expect(status).to_have_text('Saved')
    final = owner.request(root+'/'+note['id'])['note']['markdown']
    assert final.index('Plot 14.wav') < final.index('Sample conditions after rain.'), final[-100:]
    expect(content).to_contain_text('Plot 14.wav Sample conditions')
    assert_width(tab)
    if os.getenv('SET_QA_SHOTS'):
        tab.screenshot(path=str(Path(os.environ['SET_QA_SHOTS']) / ('note-files-'+engine.name+'.png')))
    with ZipFile(io.BytesIO(owner.request(root+'/export', raw=True))) as archive:
        media = [name for name in archive.namelist() if name.endswith('.wav')]
        assert len(media) == 2 and all(archive.read(name) == data for name in media)
        body = archive.read(next(n for n in archive.namelist() if n.endswith('.md')))
        assert body.count(b'attachments/') == 2 and b'/api/files/' not in body
    assert not failures, failures
    browser.close()
    print('PASS', engine.name, 'private recording, retry, altered bytes rejected, delivery during typing, exact export')


if __name__ == '__main__':
    with sync_playwright() as p:
        for engine in (p.chromium, p.webkit):
            run(engine)

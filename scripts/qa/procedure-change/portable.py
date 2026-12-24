"""Move a synthetic illustrated course between two isolated, disposable workspaces."""
import base64
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
from uuid import uuid4
import wave
from zipfile import ZipFile, ZIP_DEFLATED

from playwright.sync_api import expect, sync_playwright

port = os.getenv('SET_TEST_PORT', '')
if not __debug__ or os.getenv('SET_DISPOSABLE_TEST') != '1' or not port.isdigit() or not 1 <= int(port) <= 65535:
    raise RuntimeError('Requires assertions, SET_DISPOSABLE_TEST=1 and SET_TEST_PORT on a fresh local stack')
base = 'http://127.0.0.1:' + str(int(port))
images = os.getenv('SET_DESIGN_SCREENSHOTS')
png = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==')


def archive(entries):
    out = BytesIO()
    with ZipFile(out, 'w', ZIP_DEFLATED) as output:
        for name, data in entries.items():
            output.writestr(name, data)
    return out.getvalue()


def docx():
    def row(*labels):
        return '<w:tr>' + ''.join('<w:tc><w:p><w:r><w:t>' + label + '</w:t></w:r></w:p></w:tc>'
                                  for label in labels) + '</w:tr>'

    schemas = 'http://schemas.openxmlformats.org/'
    rel = schemas + 'officeDocument/2006/relationships'
    return archive({
        '[Content_Types].xml': f'''<Types xmlns="{schemas}package/2006/content-types">
          <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
          <Default Extension="png" ContentType="image/png"/>
          <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
        </Types>''',
        '_rels/.rels': f'''<Relationships xmlns="{schemas}package/2006/relationships">
          <Relationship Id="rId1" Type="{rel}/officeDocument" Target="word/document.xml"/></Relationships>''',
        'word/document.xml': f'''<w:document xmlns:w="{schemas}wordprocessingml/2006/main" xmlns:r="{rel}"
          xmlns:wp="{schemas}drawingml/2006/wordprocessingDrawing" xmlns:a="{schemas}drawingml/2006/main"
          xmlns:pic="{schemas}drawingml/2006/picture"><w:body>
          <w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>Parcel handoff</w:t></w:r></w:p>
          <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Check the parcel</w:t></w:r></w:p>
          <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Check the seal.</w:t></w:r></w:p>
          <w:tbl>{row('Weight', 'Tray')}{row('Light', 'Green')}</w:tbl>
          <w:p><w:r><w:drawing><wp:inline><wp:docPr id="1" name="Seal" descr="Seal diagram"/>
          <a:graphic><a:graphicData uri="{schemas}drawingml/2006/picture"><pic:pic>
          <pic:blipFill><a:blip r:embed="rId1"/></pic:blipFill></pic:pic></a:graphicData></a:graphic>
          </wp:inline></w:drawing></w:r></w:p></w:body></w:document>''',
        'word/_rels/document.xml.rels': f'''<Relationships xmlns="{schemas}package/2006/relationships">
          <Relationship Id="rId1" Type="{rel}/image" Target="media/seal.png"/></Relationships>''',
        'word/media/seal.png': png,
    })


def office(kind):
    """Two lessons, repeated asset, native-only formatting and an inert external link."""
    ns = 'http://schemas.openxmlformats.org/'
    rel = ns + 'officeDocument/2006/relationships'
    a, p, w = (ns + name + '/2006/main' for name in ('drawingml', 'presentationml', 'wordprocessingml'))
    titles = ['Check the parcel', 'Release the parcel']

    def relations(items):
        return f'<Relationships xmlns="{ns}package/2006/relationships">' + ''.join(
            f'<Relationship Id="{key}" Type="{rel}/{role}" Target="{target}"' +
            (' TargetMode="External"' if role == 'hyperlink' else '') + '/>' for key, role, target in items) + '</Relationships>'

    def links(path):
        return relations([('img', 'image', path + 'media/seal.png'),
                          ('web', 'hyperlink', 'https://example.invalid/training')])

    if kind == 'docx':
        def cell(text, props=''):
            return f'<w:tc><w:tcPr>{props}</w:tcPr><w:p><w:r><w:t>{text}</w:t></w:r></w:p></w:tc>'

        body = ''.join(f'''
          <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>{title}</w:t></w:r></w:p>
          <w:p><w:r><w:rPr><w:b/><w:u w:val="single"/></w:rPr><w:t>Check the seal.</w:t></w:r></w:p>
          <w:p><w:hyperlink r:id="web"><w:r><w:t>Desk guide</w:t></w:r></w:hyperlink></w:p>
          <w:tbl><w:tr>{cell('Step')}{cell('Desk')}</w:tr>
          <w:tr>{cell('Parcel pickup', '<w:gridSpan w:val="2"/>')}</w:tr></w:tbl>
          <w:p><w:r><w:drawing><wp:inline><wp:docPr id="{i}" name="Seal" descr="Seal diagram {i}"/>
          <a:graphic><a:graphicData><a:blip r:embed="img"/></a:graphicData></a:graphic>
          </wp:inline></w:drawing></w:r></w:p>''' for i, title in enumerate(titles, 1))
        files = {'word/document.xml': f'<w:document xmlns:w="{w}" xmlns:r="{rel}" xmlns:a="{a}" '
                 f'xmlns:wp="{ns}drawingml/2006/wordprocessingDrawing"><w:body>{body}</w:body></w:document>',
                 'word/_rels/document.xml.rels': links(''), 'word/media/seal.png': png}
        mime = 'wordprocessingml.document'
    else:
        def cell(text, attrs=''):
            return f'<a:tc {attrs}><a:txBody><a:p><a:r><a:t>{text}</a:t></a:r></a:p></a:txBody></a:tc>'

        files = {'ppt/presentation.xml': f'<p:presentation xmlns:p="{p}" xmlns:r="{rel}"><p:sldIdLst>'
                 '<p:sldId r:id="one"/><p:sldId r:id="two"/></p:sldIdLst></p:presentation>',
                 'ppt/_rels/presentation.xml.rels': relations([('one', 'slide', 'slides/slide1.xml'),
                                                              ('two', 'slide', 'slides/slide2.xml')]),
                 'ppt/media/seal.png': png}
        for i, title in enumerate(titles, 1):
            files[f'ppt/slides/slide{i}.xml'] = f'''<p:sld xmlns:p="{p}" xmlns:r="{rel}" xmlns:a="{a}"><p:cSld><p:spTree>
              <p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
              <p:txBody><a:p><a:r><a:t>{title}</a:t></a:r></a:p></p:txBody></p:sp>
              <p:sp><p:txBody><a:p><a:r><a:rPr b="1" u="sng"/><a:t>Check the seal.</a:t></a:r></a:p>
              <a:p><a:r><a:rPr><a:hlinkClick r:id="web"/></a:rPr><a:t>Desk guide</a:t></a:r></a:p></p:txBody></p:sp>
              <p:graphicFrame><a:graphic><a:graphicData><a:tbl>
              <a:tr>{cell('Step')}{cell('Desk')}</a:tr>
              <a:tr>{cell('Parcel pickup', 'gridSpan="2"')}{cell('', 'hMerge="1"')}</a:tr>
              </a:tbl></a:graphicData></a:graphic></p:graphicFrame>
              <p:pic><p:nvPicPr><p:cNvPr descr="Seal diagram {i}"/></p:nvPicPr>
              <p:blipFill><a:blip r:embed="img"/></p:blipFill></p:pic>
              </p:spTree></p:cSld></p:sld>'''
            files[f'ppt/slides/_rels/slide{i}.xml.rels'] = links('../')
        mime = 'presentationml.presentation'
    return dict(name='Parcel release.' + kind, buffer=archive(files),
                mimeType='application/vnd.openxmlformats-officedocument.' + mime)


def clips():
    buffer = BytesIO()
    with wave.open(buffer, 'wb') as audio:
        audio.setparams((1, 2, 8000, 0, 'NONE', ''))
        audio.writeframes(bytes(8000))
    yield 'reading.wav', 'audio/wav', buffer.getvalue()
    if shutil.which('ffmpeg'):
        yield 'tray.webm', 'video/webm', subprocess.check_output([
            'ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=96x64:d=1', '-c:v', 'libvpx', '-f', 'webm', 'pipe:1'])


with sync_playwright() as p:
    api = p.request.new_context()
    browser = p.chromium.launch()
    errors = []

    def call(user, path, body=None, method=None, code=200, multipart=None, raw=False):
        response = api.fetch(base + '/api' + path, method=method or ('POST' if body or multipart else 'GET'),
                             headers={'authorization': 'Bearer ' + user['token']} if user else {},
                             data=body, multipart=multipart, max_redirects=0)
        assert response.status == code, (path, response.status, code)
        return response.body() if raw else response.json()

    def member(name):
        user = call(None, '/auth/register', dict(name=name, email=str(uuid4())+'@example.test', password=str(uuid4())))
        call(user, '/users/onboarding', dict(welcomed=True), 'PUT')
        return user

    def workspace(owner, name):
        space = '/spaces/' + call(owner, '/spaces', dict(name=name))['space']['id']
        call(owner, space+'/settings', dict(settings=dict(surfaces=dict(paths=True))), 'PATCH')
        call(owner, space+'/invite', dict(email=learner['user']['email'], role='viewer'))
        return space

    def page(user, space, width=1280):
        tab = browser.new_page(service_workers='block', reduced_motion='reduce', viewport=dict(width=width, height=930))
        tab.set_default_timeout(10000)
        tab.add_init_script('localStorage.setItem("set_token", ' + json.dumps(user['token']) + ')')
        tab.route('**/*', lambda route: route.continue_() if route.request.url.startswith(base + '/') else route.abort())
        tab.on('pageerror', lambda error: errors.append(error.name))
        tab.goto(base + '/app/space/' + space.split('/')[-1] + '/paths')
        return tab

    def button(scope, label):
        return scope.get_by_role('button', name=label, exact=True)

    def snap(tab, name):
        assert tab.locator('.set-view').first.evaluate('el => el.scrollWidth <= el.clientWidth + 1'), name
        if images:
            Path(images).mkdir(exist_ok=True, parents=True)
            tab.screenshot(path=str(Path(images) / ('portable-' + name + '.png')))

    def publish(user, space, path):
        course = '/v1' + space + '/courses/' + path['id']
        review = call(user, course+'/review')
        edition = call(user, course+'/editions', dict(digest=review['digest']))['edition']['id']
        url = course + '/editions/' + edition
        assert call(learner, url)['edition']['snapshot'] == review['snapshot']
        package = space + '/training/paths/' + path['id'] + '/editions/' + edition + '/package'
        return url, package, review['snapshot']

    assert call(None, '/ready')['ok']
    owner, editor, learner = member('Course owner'), member('Lesson editor'), member('Trainee')
    source = workspace(owner, 'Packing workshop')
    target = workspace(editor, 'Packing practice')
    document = dict(name='packing.docx', mimeType='application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                    buffer=docx())
    draft = call(owner, source+'/training/preview', multipart=dict(file=document))
    assert draft['title'] == 'Parcel handoff' and len(draft['lessons']) == 1
    first = draft['lessons'][0]
    assert first['title'] == 'Check the parcel' and '**Check the seal.**' in first['markdown']
    seal = sha256(png).hexdigest()
    assert 'media/' + seal in first['markdown'] and len(draft['assets']) == 1
    assert base64.b64decode(draft['assets'][0]['data'], validate=True) == png
    assert not call(learner, source+'/files')['files']
    first.update(note='At the counter', recall=dict(question='What should you check?', answer='The seal'))
    step = dict(title='Choose a tray', markdown='## Use the scale\n\n- [ ] Record the weight.')
    media = {seal: png}
    for name, mime, data in clips():
        key = sha256(data).hexdigest()
        media[key] = data
        step['markdown'] += '\n\n@[' + mime.split('/')[0] + '](media/' + key + ')'
        draft['assets'].append(dict(id=key, name=name, mime=mime, data=base64.b64encode(data).decode()))
    body = dict(requestId=str(uuid4()), title=draft['title'], lessons=[first, step],
                description='Prepare each parcel for pickup.', assets=draft['assets'])
    original = call(owner, source+'/training/import', body)['path']
    # A native-only mark is absent from the Markdown projection. Confirm it
    # survives the ZIP, private draft, republication and live page reader.
    step_url = '/pages/' + original['items'][1]['pageId']
    step_page = call(owner, step_url)['page']
    native = step_page['content']
    native['content'][0]['content'][0]['marks'] = [dict(type='underline')]
    call(owner, step_url, dict(content=native, markdown=step_page['markdown']), 'PATCH')
    # Repeat one real page at a different position with its own note and recall question.
    repeat = dict(pageId=original['items'][0]['pageId'], note='Check again before pickup',
                  recall=dict(question='Which tray takes a light parcel?', answer='Green'))
    call(owner, '/paths/'+original['id'], dict(items=[*original['items'], repeat]), 'PATCH')
    edition, package, before = publish(owner, source, original)
    call(owner, edition+'/assignments', dict(assignees=[learner['user']['id']]), 'PUT')
    call(learner, edition+'/receipts', dict(index=0), 'PUT')
    call(owner, '/paths/'+original['id'], dict(title='Unpublished changes'), 'PATCH')
    call(None, package, code=401)
    call(editor, package, code=404)

    def check_lesson(scope):
        expect(scope.locator('strong').filter(has_text='Check the seal.')).to_be_visible()
        expect(scope.get_by_role('cell').filter(has_text='Green')).to_be_visible()
        scope.locator('img').scroll_into_view_if_needed()
        expect(scope.locator('img')).to_have_js_property('naturalWidth', 1)

    reader = page(learner, source)
    button(reader, 'Text editions').click()
    check_lesson(reader.locator('article .prose-set').first)
    with reader.expect_download() as download:
        button(reader, 'Export course').click()
    assert download.value.suggested_filename.endswith('.zip')
    exported = download.value.path().read_bytes()
    reader.close()
    with ZipFile(BytesIO(exported)) as bundle:
        expected = ['course.json', *('media/' + key for key in media)]
        assert sorted(bundle.namelist()) == sorted(expected)
        entries = {name: bundle.read(name) for name in expected}
    manifest = json.loads(entries['course.json'])
    assert set(manifest) == {'format', 'course', 'assets'} and manifest['format'] == 'set-course-bundle/1'
    assert set(manifest['course']) == {'title', 'description', 'lessons'}
    assert manifest['course']['title'] == before['title']
    assert len(manifest['assets']) == len(media)
    for asset in manifest['assets']:
        key = asset['id']
        assert entries['media/' + key] == media[key] and asset['size'] == len(media[key])
    assert not re.search(rb'/api/files/|[a-f0-9]{8}-[a-f0-9-]{27,}|@example\.test|assignees|receipts|grants',
                         entries['course.json'])

    def upload(data):
        return dict(name='handoff.zip', mimeType='application/zip', buffer=data)

    def reject(data, user=editor, code=400):
        call(user, target+'/training/preview', code=code, multipart=dict(file=upload(data)))

    reject(b'not a zip')
    reject(archive({name: data for name, data in entries.items() if name != 'media/'+seal}))
    # A valid ZIP checksum must not hide an incorrect media digest.
    reject(archive({**entries, 'media/'+seal: png[:-1] + bytes([png[-1] ^ 1])}))
    reject(exported, learner, 403)
    call(learner, target+'/training/import', body, code=403)
    # Independent upload permission is required even with a training grant.
    access = call(editor, target+'/access')
    grant = dict(id=learner['user']['id'], roles=[], overrides=dict(training=True, files=False))
    granted = call(editor, target+'/access', dict(version=access['version'], policy=access['policy'], assignments=[grant]), 'PUT')
    call(learner, target+'/training/import', body, code=403)
    assert not call(learner, target+'/paths')['paths']

    author = page(editor, target)
    button(author, 'Import training').click()
    form = author.get_by_role('form', name='Import training')
    form.get_by_label('Training document', exact=True).set_input_files(upload(exported))
    with author.expect_response('**/training/preview') as preview:
        button(form, 'Preview lessons').click()
    assert preview.value.ok
    received = preview.value.json()
    assert {a['id']: base64.b64decode(a['data'], validate=True) for a in received['assets']} == media
    formatted = form.get_by_role('region', name='Formatted lesson')
    check_lesson(formatted)
    button(form, 'Edit Markdown').click()
    button(form, 'Continue to Markdown').click()
    form.get_by_label('Lesson text (Markdown)').fill('Temporary edit')
    button(form, 'Restore original text and formatting').click()
    check_lesson(formatted)
    button(form, 'Preview as learner').click()
    dialog = author.get_by_role('dialog', name='Learner preview')
    check_lesson(dialog)
    expect(dialog.locator('img')).to_have_attribute('src', re.compile('^blob:'))
    snap(author, 'preview')
    button(dialog, 'Next lesson').click()
    for tag in ('audio', 'video') if len(media) == 3 else ('audio',):
        expect(dialog.locator(tag)).to_have_attribute('src', re.compile('^blob:'))
    button(dialog, 'Close preview').click()
    button(form, 'Save draft').click()
    resume = author.get_by_role('link', name='Resume '+draft['title'], exact=True)
    expect(resume).to_be_visible()
    assert not call(learner, target+'/training/drafts')['drafts']
    assert not call(learner, target+'/files')['files']
    resume.click()
    check_lesson(formatted)
    form.get_by_role('combobox', name='Practice game').select_option(label='Skip the game')
    with author.expect_response('**/training/import') as saved:
        button(form, 'Create path').click()
    assert saved.value.ok, saved.value.status
    imported = saved.value.json()['path']
    retry = saved.value.request.post_data_json
    assert retry['requestId'] and retry['draftVersion']
    assert call(editor, target+'/training/import', retry)['path']['id'] == imported['id']
    call(editor, target+'/training/import', dict(retry, title='Different title'), code=409)
    assert call(editor, target+'/access')['version'] == granted['version']
    assert not call(editor, target+'/training/drafts')['drafts']
    assert imported['id'] != original['id'] and not imported['assignees']
    assert len({item['pageId'] for item in imported['items']}) == 3
    assert not {item['pageId'] for item in original['items']} & {item['pageId'] for item in imported['items']}
    author.close()

    copied, new_package, after = publish(editor, target, imported)
    assert not call(editor, copied+'/assignments')['assignments']
    assert not call(learner, copied)['edition']['receipts']

    def normalized(space, snapshot, outsider, media=media):
        files = call(learner, space+'/files')['files']
        assert len(files) == len(media)
        serialized = json.dumps(snapshot)
        recovered = {}
        for file in files:
            url = '/files/' + file['id']
            call(outsider, url, code=404)
            data = call(learner, url, raw=True)
            key = sha256(data).hexdigest()
            recovered[key] = data
            assert '/api' + url in serialized
            serialized = serialized.replace('/api' + url, 'media/' + key)
        assert recovered == media and '/api/files/' not in serialized
        result = json.loads(serialized)
        for lesson in result['lessons']:
            del lesson['pageId']
            assert lesson['content']['type'] == 'doc'
        return result

    assert normalized(source, before, editor) == normalized(target, after, owner)
    with ZipFile(BytesIO(call(learner, new_package, raw=True))) as second:
        assert json.loads(second.read('course.json'))['course'] == manifest['course']
        for key, data in media.items():
            assert second.read('media/' + key) == data
    mobile = page(learner, target, 390)
    button(mobile, 'Text editions').click()
    check_lesson(mobile.locator('article .prose-set').first)
    expect(mobile.locator('article .prose-set img')).to_have_count(2)
    expect(mobile.locator('article .prose-set audio')).to_have_count(1)
    snap(mobile, 'reader')
    live = base + '/app/space/' + target.split('/')[-1] + '/page/' + imported['items'][1]['pageId']
    mobile.goto(live)
    expect(mobile.locator('[data-reading-body] u')).to_have_text('Use the scale')
    expect(mobile.locator('[data-reading-body] audio')).to_have_count(1)
    expect(button(mobile, 'Edit Markdown')).to_have_count(0)
    writer = page(editor, target)
    writer.goto(live)
    expect(writer.locator('[data-reading-body] u')).to_have_text('Use the scale')
    button(writer, 'Edit Markdown').click()
    expect(writer.get_by_role('textbox', name='Page content')).to_be_visible()
    def office_roundtrip(kind):
        # Repeated text and a repeated source image must stay independent on edit.
        src = workspace(owner, kind + ' source')
        dst = workspace(editor, kind + ' destination')
        author = page(owner, src)
        outgoing = []
        author.on('request', lambda req: outgoing.append(req.url) if req.url.startswith('https://example.invalid/') else None)
        button(author, 'Import training').click()
        form = author.get_by_role('form', name='Import training')
        form.get_by_label('Training document', exact=True).set_input_files(office(kind))
        with author.expect_response('**/training/preview') as response:
            button(form, 'Preview lessons').click()
        assert response.value.ok, (kind, response.value.status)
        initial = response.value.json()
        titles = ['Check the parcel', 'Release the parcel']
        assert [lesson['title'] for lesson in initial['lessons']] == titles and len(initial['assets']) == 1
        region = form.get_by_role('region', name='Formatted lesson')
        expect(region.locator('a')).to_have_count(0)
        expect(region.locator('td[colspan="2"]')).to_have_text('Parcel pickup')
        run = region.get_by_role('textbox', name='Edit text Check the seal.')
        run.fill('Cancel this change')
        run.press('Escape')
        expect(run).to_have_text('Check the seal.')
        run.fill('Check both seals.')
        run.press('Enter')
        expect(region.locator('u strong')).to_have_text('Check both seals.')
        form.get_by_label('Lesson note').fill('At the counter')
        form.get_by_role('checkbox', name='Add recall question').check()
        form.locator('textarea[name="question"]').fill('Which seals?')
        form.locator('textarea[name="answer"]').fill('Both')
        region.scroll_into_view_if_needed()
        snap(author, kind + '-formatted')
        button(form, 'Edit Markdown').click()
        converted = form.get_by_role('region', name='Markdown preview')
        expect(converted.locator('u,td[colspan="2"],a')).to_have_count(0)
        expect(form.get_by_text(re.compile('Check for changes to .*merged cells'))).to_be_visible()
        converted.scroll_into_view_if_needed()
        snap(author, kind + '-loss')
        button(form, 'Keep formatting').click()
        expect(region.locator('u strong')).to_have_text('Check both seals.')
        button(form, 'Edit Markdown').click()
        button(form, 'Continue to Markdown').click()
        form.get_by_label('Lesson text (Markdown)').fill('Temporary')
        button(form, 'Move lesson down').click()
        outline = form.get_by_role('list', name='Lesson outline')
        outline.get_by_role('button', name=re.compile('Release the parcel')).click()
        expect(region.locator('u strong')).to_have_text('Check the seal.')
        outline.get_by_role('button', name=re.compile('Check the parcel')).click()
        button(form, 'Restore original text and formatting').click()
        button(form, 'Move lesson up').click()
        expect(region.locator('u strong')).to_have_text('Check both seals.')
        expect(region.locator('td[colspan="2"]')).to_have_text('Parcel pickup')
        form.get_by_role('combobox', name='Practice game').select_option(label='Skip the game')
        with author.expect_response('**/training/import') as created:
            button(form, 'Create path').click()
        assert created.value.ok, (kind, created.value.status)
        sent = created.value.request.post_data_json
        expected = initial['lessons']
        expected[0]['content']['content'][0]['content'][0]['text'] = 'Check both seals.'
        expected[0]['markdown'] = expected[0]['markdown'].replace('Check the seal.', 'Check both seals.')
        expected[0].update(note='At the counter', recall=dict(question='Which seals?', answer='Both'))
        assert sent['lessons'] == expected, kind
        assert not outgoing
        _, download, snapshot = publish(owner, src, created.value.json()['path'])
        author.close()
        bundle = call(owner, download, raw=True)
        with ZipFile(BytesIO(bundle)) as z:
            assert z.read('media/' + seal) == png and len(z.namelist()) == 2
        copied = call(editor, dst + '/training/preview', multipart=dict(file=upload(bundle)))
        assert [l['title'] for l in copied['lessons']] == titles
        assert len(copied['assets']) == 1 and base64.b64decode(copied['assets'][0]['data']) == png
        for index, l in enumerate(copied['lessons'], 1):
            assert 'Seal diagram ' + str(index) in l['markdown'] and 'https://example.invalid/training' in l['markdown']
        payload = {k: copied[k] for k in ('title', 'lessons', 'assets')}
        payload['requestId'] = str(uuid4())
        call(editor, dst + '/training/import', dict(payload, assets=[]), code=400)
        bad = dict(payload['assets'][0], data=base64.b64encode(png + b'damaged').decode())
        call(editor, dst + '/training/import', dict(payload, assets=[bad]), code=400)
        assert not call(editor, dst + '/files')['files'] and not call(editor, dst + '/paths')['paths']
        received = call(editor, dst + '/training/import', payload)['path']
        _, again, restored = publish(editor, dst, received)
        assert normalized(src, snapshot, editor, {seal: png}) == normalized(dst, restored, owner, {seal: png})
        with ZipFile(BytesIO(call(editor, again, raw=True))) as exported, ZipFile(BytesIO(bundle)) as original:
            for path in original.namelist():
                assert exported.read(path) == original.read(path)
        print(kind.upper(), 'two lessons, one formatted edit, cancel, reorder, restore and clean import passed.')

    for kind in ['docx', 'pptx']:
        office_roundtrip(kind)

    assert not errors, errors
    browser.close()
    print('Portable course passed with 3 lessons and', len(media), 'distinct local media files.')

"""Synthetic mixed-format approval and reissue on an isolated disposable SET instance."""
import base64
from io import BytesIO
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
from urllib.parse import urlparse
from uuid import uuid4
import wave

from playwright.sync_api import expect, sync_playwright

port = os.getenv('SET_TEST_PORT', '')
if not __debug__ or os.getenv('SET_DISPOSABLE_TEST') != '1' or not port.isdigit() or not 1 <= int(port) <= 65535:
    raise RuntimeError('Requires assertions, SET_DISPOSABLE_TEST=1 and SET_TEST_PORT on a fresh local stack')
base = 'http://127.0.0.1:' + str(int(port))
images = os.getenv('SET_DESIGN_SCREENSHOTS')
png = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==')
buffer = BytesIO()
with wave.open(buffer, 'wb') as audio:
    audio.setparams((1, 2, 8000, 0, 'NONE', ''))
    audio.writeframes(bytes(8000))

with sync_playwright() as p:
    api = p.request.new_context()
    browser = p.chromium.launch()
    external, errors = [], []

    def call(user, path, body=None, method=None, code=200, multipart=None):
        response = api.fetch(base + '/api' + path, method=method or ('POST' if body or multipart else 'GET'),
                             headers={'authorization': 'Bearer ' + user['token']} if user else {},
                             data=body, multipart=multipart, max_redirects=0)
        assert response.status == code, (path, response.status, code)
        return response.json()

    def member(name):
        user = call(None, '/auth/register', dict(name=name, email=str(uuid4())+'@example.test', password=str(uuid4())))
        call(user, '/users/onboarding', dict(welcomed=True), 'PUT')
        return user

    def route(request):
        url = urlparse(request.request.url)
        if url.netloc == urlparse(base).netloc:
            return request.continue_()
        if url.hostname == 'example.invalid':
            external.append(url.hostname)
        request.abort()

    def page(member, width):
        tab = browser.new_page(service_workers='block', reduced_motion='reduce', viewport=dict(width=width, height=930))
        tab.set_default_timeout(10000)
        tab.add_init_script('localStorage.setItem("set_token", ' + json.dumps(member['token']) + ')')
        tab.route('**/*', route)
        tab.on('pageerror', lambda error: errors.append(error.name))
        return tab

    def snap(tab, name):
        assert tab.locator('.set-view').first.evaluate('el => el.scrollWidth <= el.clientWidth + 1'), name
        if images:
            Path(images).mkdir(exist_ok=True, parents=True)
            tab.screenshot(path=str(Path(images) / ('lessons-' + name + '.png')))

    def button(tab, label):
        return tab.get_by_role('button', name=label, exact=True)

    assert call(None, '/ready')['ok']
    owner, editor, learner = member('Course owner'), member('Lesson editor'), member('Trainee')
    space = '/spaces/' + call(owner, '/spaces', dict(name='Packing workshop'))['space']['id']
    root = base + '/app/space/' + space.split('/')[-1]
    call(owner, space+'/settings', dict(settings=dict(surfaces=dict(paths=True))), 'PATCH')
    for person, role in ((editor, 'editor'), (learner, 'viewer')):
        call(owner, space+'/invite', dict(email=person['user']['email'], role=role))

    def file(name, mime, data):
        attachment = dict(name=name, mimeType=mime, buffer=data)
        out = call(editor, space+'/files', multipart=dict(file=attachment))
        return '/api/files/' + out['files'][0]['id']

    sound = file('reading.wav', 'audio/wav', buffer.getvalue())
    movie = None
    if shutil.which('ffmpeg'):
        webm = subprocess.check_output(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=96x64:d=1',
                                        '-c:v', 'libvpx', '-f', 'webm', 'pipe:1'])
        movie = file('tray.webm', 'video/webm', webm)
    names = ['Check the parcel', 'Choose a tray', 'Finish the log']
    steps = [dict(pageId=call(editor, '/v1'+space+'/documents', dict(title=name, markdown='Draft step '+str(i)))['id'])
             for i, name in enumerate(names)]
    path = call(owner, space+'/paths', dict(title='Parcel handoff', items=steps))['path']['id']
    edit = root+'/paths?procedure='+path
    current = '/v1'+space+'/courses/'+path+'/procedure'
    manager, author, reader = page(owner, 1360), page(editor, 1080), page(learner, 390)
    # Exercise controls without relying on a host voice or a speech service.
    reader.add_init_script("""window.SpeechSynthesisUtterance=class { constructor(text){this.text=text;} };
    Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices:()=>[
          {name:'Network',default:true,localService:false,lang:'en-US',voiceURI:'remote'},
          {name:'Device',default:false,localService:true,lang:'en-US',voiceURI:'local'},
        ].filter(v=>!v.localService || !sessionStorage.getItem('remote-only')),
        addEventListener(){}, removeEventListener(){},
        cancel(){ window.reading=null; },
        speak(utterance){ window.reading=utterance; }
    }});""")
    author.goto(root+'/paths#'+path)
    author.get_by_role('link', name='Prepare update').click()
    lesson = author.get_by_role('textbox', name='Proposed lesson 1')
    lesson.fill('## At the counter\n\n1. Scan the parcel label.\n2. Check the destination.\n3. Compare both seals.\n\n- [ ] Confirm the weight')
    lesson.press('Control+End')
    button(author, 'Media').click()
    author.locator('input[type=file][accept*="audio"]').set_input_files(dict(name='label.png', mimeType='image/png', buffer=png))
    author.get_by_label('Image description').fill('Seal position')
    button(author, 'Insert image').click()
    expect(lesson).to_have_value(re.compile(r'Seal position'))
    author.get_by_label('Add a practice question').check()
    author.get_by_label('Practice question', exact=True).fill('How many seals should you compare?')
    author.get_by_label('Practice answer', exact=True).fill('Both seals')
    author.locator('.set-view').first.evaluate('el => el.scrollIntoView({block:"start"})')
    snap(author, 'author')
    button(author, 'Next lesson').click()
    second = 'Choose the tray from the **weight** on the scale.\n\n| Weight | Tray |\n| --- | --- |\n| Under 1 kg | Green |\n| 1 kg or more | Blue |'
    second += '\n\n@[audio]('+sound+')\n\nRead the scale before selecting a tray.'
    if movie:
        second += '\n\n@[video]('+movie+')\n\nThe blue tray is for parcels of 1 kg or more.'
    author.get_by_role('textbox', name='Proposed lesson 2').fill(second)
    author.get_by_label('Add a practice question').check()
    author.get_by_label('Practice question', exact=True).fill('Which tray takes a parcel of 2 kg?')
    author.get_by_label('Practice answer', exact=True).fill('Blue')
    button(author, 'Next lesson').click()
    author.get_by_role('textbox', name='Proposed lesson 3').fill(
        '> Confirm the tray with the next shift.\n\nRecord the **time** in the log.\n\n![Example](https://example.invalid/example.png)')
    author.get_by_text('Publish study materials', exact=False).first.click()
    for name in ('Study guide', 'Flashcards', 'Audio overview', 'Practice quiz'):
        author.get_by_label('Publish '+name).check()
    author.get_by_role('checkbox', name='Trainee').check()
    button(author, 'Preview update').click()
    expect(author.get_by_role('heading', name='New study materials')).to_be_visible()
    button(author, 'Send for owner review').click()
    expect(author.get_by_role('heading', name='Sent for owner review')).to_be_visible()
    manager.goto(edit)
    expect(manager.get_by_role('heading', name='Pending owner review')).to_be_visible()
    button(manager, 'Next lesson').click()
    expect(manager.get_by_role('cell', name='Green')).to_be_visible()
    snap(manager, 'approval')
    with manager.expect_response('**/procedure/activate') as response:
        button(manager, 'Approve and assign').click()
    assert response.value.ok, response.value.status
    live = response.value.json()
    approved = call(learner, current)['procedure']
    assert len(approved['lessons']) == 3 and approved['releaseId'] == live['id']
    assert all('recall' not in lesson for lesson in approved['lessons'])
    assert 'Green' in approved['markdown'] and 'Draft step' not in approved['markdown']
    call(learner, '/paths/'+path+'/procedure', code=403)
    call(learner, space+'/alignment/'+live['id']+'/learners', code=403)
    print('PASS editor proposal, frozen rich preview, owner approval, API and role boundaries')

    reader.goto(root)
    reader.get_by_role('link', name='Start lesson 1').first.click()
    expect(reader.get_by_role('heading', name='Check the parcel')).to_be_visible()
    region = reader.get_by_role('region', name='Procedure updates')
    image = region.get_by_role('img', name='Seal position')
    image.scroll_into_view_if_needed()
    reader.wait_for_function("document.querySelector('img[alt=\"Seal position\"]')?.naturalWidth > 0")
    expect(region.get_by_role('checkbox', name='Confirm the weight')).to_be_disabled()
    button(reader, 'Acknowledge lesson 1').click()
    expect(region.get_by_role('heading', name='Choose a tray')).to_be_visible()
    reader.goto(root)
    expect(reader.get_by_role('region', name='Next required task')).to_contain_text('1 of 3 lessons acknowledged')
    reader.get_by_role('link', name='Resume lesson 2').first.click()
    expect(region.get_by_role('cell', name='Green')).to_be_visible()
    for tag in (['audio', 'video'] if movie else ['audio']):
        media = region.locator(tag)
        expect(media).to_be_visible()
        media.evaluate("el => el.load()")
        reader.wait_for_function("tag => document.querySelector('article '+tag)?.readyState >= 1", arg=tag)
    region.get_by_role('navigation', name='Lesson navigation').evaluate('el => el.scrollIntoView({block:"start"})')
    snap(reader, 'mobile')
    button(reader, 'Previous lesson').click()
    expect(region.get_by_role('heading', name='Check the parcel')).to_be_visible()
    button(reader, 'Resume lesson 2').click()
    manager.goto(root+'/paths?alignment&learners='+live['id'])
    expect(manager.get_by_text('1 of 3 lessons', exact=True)).to_be_visible()
    snap(manager, 'followup')
    button(reader, 'Acknowledge lesson 2').click()
    expect(region.get_by_role('link', name=re.compile('example.invalid'))).to_be_visible()
    button(reader, 'Acknowledge lesson 3').click()
    links = region.get_by_role('navigation', name='Study this procedure')
    expect(links).to_be_visible()
    expect(links.get_by_role('link')).to_have_count(4)
    destinations = {item.inner_text().strip(): item.get_attribute('href') for item in links.get_by_role('link').all()}
    assert not external
    print('PASS phone reading, local attachments, remote media opt-in, progress resume and manager counts')

    for kind, href in destinations.items():
        reader.goto(base+href)
        expect(reader.get_by_text('Approved source', exact=False)).to_be_visible()
        if kind == 'Flashcards':
            reader.get_by_text('How many seals should you compare?', exact=True).click()
            expect(reader.get_by_text('Both seals', exact=True)).to_be_visible()
            reader.get_by_text('Review lesson · Check the parcel').click()
            expect(reader.get_by_role('img',name='Seal position')).to_be_visible()
        if kind == 'Study guide':
            expect(reader.get_by_role('cell', name='Green')).to_be_visible()
            expect(reader.get_by_role('img', name='Seal position')).to_be_visible()
        if kind == 'Audio overview':
            expect(reader.get_by_text('Tray — Green', exact=False)).to_be_visible()
            picker = reader.get_by_label('Narration lesson')
            picker.select_option('1')
            button(reader, 'Play audio overview').click()
            assert reader.evaluate('window.reading.text').startswith('2. Choose a tray')
            assert reader.evaluate('window.reading.voice.voiceURI') == 'local'
            reader.get_by_label('Playback speed').select_option('1.25')
            assert reader.evaluate('window.reading.rate') == 1.25
            reader.evaluate('window.reading.onend()')
            sentence = reader.evaluate('window.reading.text')
            assert 'weight' in sentence
            button(reader, 'Pause').click()
            assert reader.evaluate('window.reading===null')
            button(reader, 'Resume audio').click()
            assert reader.evaluate('window.reading.text') == sentence
            button(reader, 'Restart').click()
            expect(picker).to_have_value('0')
            reader.get_by_text('Review lesson · Choose a tray').click()
            expect(reader.get_by_role('cell',name='Green')).to_be_visible()
            # Reopen the player without a usable local voice.
            snap(reader, 'device-voice')
            reader.evaluate("sessionStorage.setItem('remote-only','yes')")
            reader.reload()
            expect(reader.get_by_text('No on-device voice', exact=False)).to_be_visible()
            expect(reader.get_by_text('Tray — Green', exact=False)).to_be_visible()
            expect(button(reader,'Play audio overview')).to_have_count(0)
        if kind == 'Practice quiz':
            button(reader, 'Start practice').click()
            expect(reader.get_by_text('How many seals should you compare?', exact=False).first).to_be_visible()
            button(reader, 'Both seals').first.click()
            reader.get_by_text('Review lesson · Check the parcel').click()
            expect(reader.get_by_role('img',name='Seal position')).to_be_visible()
            button(reader,'Both seals').last.click()
            expect(reader.get_by_text('1 of 2 correct in this tab')).to_be_visible()
            button(reader,'Retry missed questions').click()
            expect(button(reader,'Both seals').first).to_be_disabled()
            button(reader,'Blue').last.click()
            expect(reader.get_by_text('2 of 2 correct in this tab')).to_be_visible()
            button(reader,'Practice again').click()
            expect(button(reader,'Both seals').first).to_be_enabled()
            assert not call(learner, '/decks/'+href.split('/')[-1])['attempts']
        snap(reader, kind.replace(' ', '-').lower())
    matches = call(editor, '/v1'+space+'/tools/h5p_list_training_paths',
                   dict(arguments=dict(search='Parcel handoff')))['result']['paths']
    assert len(matches) == 1 and matches[0]['lessonCount'] == 3 and matches[0]['questionCount'] == 2
    assert 'Both seals' not in str(matches)
    for kind in ['cards', 'blanks', 'sequence', 'quiz', 'roleplay', 'mistake', 'branching']:
        request = dict(pathId=path, type=kind, requestId=str(uuid4()))
        game = call(editor, space+'/h5p/from-training', request)
        assert game['activity']['draftRevision'] == 1 and game['activity']['publishedRevision'] is None
        assert call(editor, space+'/h5p/from-training', request)['activity']['id'] == game['activity']['id']
    print('PASS four learning formats and seven H5P formats with replay')
    missing = '/pages/'+steps[2]['pageId']
    call(owner, missing, method='DELETE')
    call(learner, current, code=404)
    call(editor, space+'/h5p/from-training', dict(pathId=path, type='cards', requestId=str(uuid4())), code=422)
    call(owner, missing+'/restore', method='POST')
    assert call(learner, current)['procedure']['releaseId'] == live['id']
    print('PASS missing lesson withholds incomplete guidance and game generation')

    reader.goto(root+'/page/'+steps[1]['pageId'])
    open_source = reader.locator('[data-scroll-root] .ProseMirror')
    expect(open_source).to_contain_text('Choose the tray')
    manager.goto(edit)
    button(manager, 'Copy 2 approved practice questions').click()
    expect(manager.get_by_label('Add a practice question')).to_be_checked()
    manager.get_by_label('Add a practice question').scroll_into_view_if_needed()
    snap(manager, 'reuse')
    expect(manager.get_by_role('textbox', name='Practice answer', exact=True)).to_have_value('Both seals')
    manager.get_by_label('Choose lesson').select_option('1')
    expect(manager.get_by_role('textbox', name='Practice answer', exact=True)).to_have_value('Blue')
    manager.get_by_label('Add a practice question').uncheck()
    manager.get_by_role('textbox', name='Proposed lesson 2').fill('Use the purple tray for all parcels.')
    button(manager, 'Preview update').click()
    with manager.expect_response('**/procedure/activate') as response:
        button(manager, 'Approve and assign').click()
    assert response.value.ok, response.value.status
    replacement = response.value.json()
    expect(open_source).to_contain_text('Use the purple tray')
    assert 'purple' in call(learner, current)['procedure']['markdown']
    for href in destinations.values():
        call(learner, '/decks/'+href.split('/')[-1], code=404)
    manager.goto(edit)
    unsaved = manager.get_by_role('textbox', name='Proposed lesson 1')
    unsaved.fill('Temporary wording')
    manager.get_by_label('Source for this update').select_option(live['editionId'])
    button(manager, 'Preview update').click()
    button(manager, 'Edit update').click()
    manager.get_by_label('Source for this update').select_option('')
    expect(unsaved).to_have_value('Temporary wording')
    manager.get_by_label('Source for this update').select_option(live['editionId'])
    button(manager, 'Preview update').click()
    button(manager, 'Next lesson').click()
    expect(manager.get_by_role('cell', name='Green')).to_be_visible()
    with manager.expect_response('**/procedure/activate') as response:
        button(manager, 'Approve and assign').click()
    assert response.value.ok, response.value.status
    back = response.value.json()
    assert back['id'] not in [live['id'], replacement['id']] and back['editionId'] == live['editionId']
    assert call(learner, current)['procedure']['lessons'] == approved['lessons']
    assert 'purple' in call(owner, '/pages/'+steps[1]['pageId'])['page']['markdown']
    reader.goto(root+'/paths#'+path)
    button(reader,'Text editions').click()
    expect(reader.get_by_label('Text edition',exact=True)).to_have_value(live['editionId'])
    expect(reader.get_by_text('Edition receipt', exact=False).first).to_be_visible()
    with reader.expect_download() as download:
        button(reader,'Export formatted copy').click()
    saved = json.loads(download.value.path().read_text(encoding='utf-8'))
    assert saved['format']=='set-course-rich/1'
    assert saved['course']['lessons'][1]['content']==approved['lessons'][1]['content']
    reader.get_by_role('link',name='Open current assignment').click()
    expect(reader).to_have_url(root+'/tasks?release='+back['id'])
    expect(button(reader, 'Acknowledge lesson 1')).to_be_visible()
    expect(region.get_by_text('0 of 3 acknowledged', exact=True)).to_be_visible()
    assert not errors, errors
    assert not external, external
    print('PASS second lesson replacement, retirement, reissue, intact draft and fresh learner evidence')

    doc = '/v1'+space+'/documents'
    last = call(editor, doc, dict(title='Lock the counter', markdown='Turn the key.'))
    def extend():
        author.goto(edit)
        button(author, 'Add lesson').click()
        author.get_by_label('Search workspace pages').fill('Lock the counter')
        button(author, 'Lock the counter').click()
        button(author, 'Add Lock the counter as lesson 4').click()
        expect(author.get_by_label('Choose lesson')).to_have_value('3')
        snap(author, 'append')
        button(author, 'Preview update').click()
        expect(author.get_by_text('Add lesson 4 · Lock the counter', exact=True)).to_be_visible()

    extend()
    call(editor, doc+'/'+last['id'], dict(revision=last['revision'], markdown='Turn both keys.'), 'PATCH')
    with author.expect_response('**/procedure/submit') as response:
        button(author, 'Send for owner review').click()
    assert response.value.status == 409
    assert call(learner, current)['procedure']['releaseId'] == back['id']
    extend()
    button(author, 'Send for owner review').click()
    expect(author.get_by_role('heading', name='Sent for owner review')).to_be_visible()
    manager.goto(edit)
    manager.get_by_label('Choose lesson').select_option('3')
    expect(manager.get_by_role('article', name='Learner preview')).to_contain_text('Turn both keys.')
    with manager.expect_response('**/procedure/activate') as response:
        button(manager, 'Approve and assign').click()
    assert response.value.ok, response.value.status
    assert len(call(learner, current)['procedure']['lessons']) == 4
    manager.goto(edit)
    manager.get_by_label('Source for this update').select_option(live['editionId'])
    button(manager, 'Preview update').click()
    expect(manager.get_by_text('Remove lesson 4 · Lock the counter', exact=True)).to_be_visible()
    with manager.expect_response('**/procedure/activate') as response:
        button(manager, 'Approve and assign').click()
    assert response.value.ok, response.value.status
    assert call(learner, current)['procedure']['lessons'] == approved['lessons']
    assert call(owner, '/pages/'+last['id'])['page']['superseded']
    assert not errors and not external, (errors, external)
    print('PASS added lesson, stale page protection, editor submission and rollback to a shorter edition')
    browser.close()

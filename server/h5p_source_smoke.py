"""Real SET UI and installed Dialog Cards. Use only on a fresh, private loopback stack."""
from io import BytesIO
import base64
import json
import os
from pathlib import Path
import re
from urllib.parse import urlparse
from uuid import uuid4
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright


def run():
    port = os.getenv('SET_TEST_PORT', '')
    if not __debug__ or os.getenv('SET_DISPOSABLE_TEST') != '1' or not port.isdigit() or not 1 <= int(port) <= 65535:
        raise RuntimeError('Requires SET_DISPOSABLE_TEST=1 and SET_TEST_PORT on a disposable stack')
    origin = 'http://127.0.0.1:' + str(int(port))
    images = os.getenv('SET_DESIGN_SCREENSHOTS')
    with sync_playwright() as p:
        api = p.request.new_context(base_url=origin)
        browser = p.chromium.launch()
        errors = []

        def call(who, path, data=None, method=None, status=200):
            headers = {'origin': origin}
            if who:
                headers['authorization'] = 'Bearer ' + who['token']
            response = api.fetch('/api' + path, method=method or ('POST' if data is not None else 'GET'),
                                 headers=headers, data=data, max_redirects=0)
            assert response.status == status, (path, response.status)
            if path.endswith('/export'):
                return json.loads(ZipFile(BytesIO(response.body())).read('content/content.json'))
            return response.json()

        def account(name):
            who = call(None, '/auth/register', dict(name=name, email=str(uuid4()) + '@example.test', password=str(uuid4())))
            call(who, '/users/onboarding', dict(welcomed=True), 'PUT')
            return who

        def session(who):
            tab = browser.new_page(service_workers='block', reduced_motion='reduce', viewport=dict(width=1250, height=940))
            tab.set_default_timeout(12000)
            tab.add_init_script('localStorage.setItem("set_token", ' + json.dumps(who['token']) + ')')
            tab.route('**/*', lambda r: r.continue_() if urlparse(r.request.url).netloc == urlparse(origin).netloc else r.abort())
            tab.on('pageerror', lambda e: errors.append(e.name))
            return tab

        def button(tab, name):
            return tab.get_by_role('button', name=name, exact=True)

        def snap(tab, name):
            if images:
                Path(images).mkdir(exist_ok=True, parents=True)
                tab.screenshot(path=str(Path(images) / (name + '.png')))

        assert call(None, '/ready')['ok']
        owner, editor, learner = account('Library owner'), account('Library editor'), account('Library learner')
        sid = call(owner, '/spaces', {'name': 'Synthetic returns desk'})['space']['id']
        space = '/spaces/' + sid
        root = origin + '/app/space/' + sid
        call(owner, space + '/settings', {'settings': {'surfaces': {'paths': True}}}, 'PATCH')
        for person, role in [(editor, 'editor'), (learner, 'viewer')]:
            call(owner, space + '/invite', {'email': person['user']['email'], 'role': role})
        text = 'Q: Which tray?\nA: The blue tray.\n\nQ: Which desk?\nA: The returns desk.'
        page = call(editor, '/pages', {'spaceId': sid, 'title': 'Desk rules', 'markdown': text})['page']
        notebook = call(editor, space + '/notebooks', {'title': 'Desk notes'})['notebook']
        source = call(editor, '/notebooks/' + notebook['id'] + '/sources', {'name': 'Desk memo', 'text': text})['sources'][0]
        course = call(owner, space + '/paths', {'title': 'Return a book', 'items': [{'pageId': page['id']}]})['path']
        path = '/paths/' + course['id']
        manager = session(owner)
        published = []
        for kind, item, author in [('page', page, editor), ('notebook', notebook, owner)]:
            tab = session(author)
            tab.goto(root + '/' + kind + '/' + item['id'])
            if kind == 'notebook':
                button(tab, 'Interactive').press('Enter')
            else:
                button(tab, 'Add activity').press('Enter')
            button(tab, 'Make recall cards').press('Enter')
            form = tab.get_by_role('form', name='Make recall cards')
            expect(form.get_by_label('Answer 1')).to_have_value('The blue tray.', timeout=15000)
            form.get_by_label('Answer 1').fill('The green tray.')
            form.get_by_label('Activity title').fill(kind.title() + ' practice')
            snap(tab, kind + '-cards')
            with tab.expect_response(lambda r: r.url.endswith('/h5p/from-source')) as result:
                button(form, 'Save and preview cards').press('Enter')
            assert result.value.status == 200, result.value.status
            activity = result.value.json()['activity']
            ref = activity['cardSource']
            assert ref['kind'] == kind and ref['id'] == item['id'] and len(ref['revision']) == 64
            if kind == 'notebook':
                assert ref['sourceId'] == source['id']
            url = '/h5p/activities/' + activity['id']
            call(learner, url, status=404)
            tab.wait_for_url(root + '/h5p/' + activity['id'] + '?preview=1')
            tab.reload()
            frame = tab.frame_locator('iframe[title^="Play "]')
            expect(frame.get_by_text('Which tray?', exact=True).first).to_be_visible(timeout=20000)
            frame.locator('.h5p-dialogcards-turn').first.press('Enter')
            expect(frame.get_by_text('The green tray.', exact=True).first).to_be_visible()
            assert 'green tray' in call(author, url + '/export')['dialogs'][0]['answer']
            button(tab, 'Edit').press('Enter')
            native = tab.get_by_role('region', name='Native H5P editor')
            expect(native.locator('input[type=text]').first).to_be_visible(timeout=20000)
            snap(tab, kind + '-edit')
            answer = native.locator('[contenteditable=true]').filter(has_text='The green tray.').first
            answer.press('Control+a')
            tab.keyboard.insert_text('The green returns tray.')
            answer.press('Tab')
            title = native.locator('input[type=text]').first
            title.press('Control+a')
            title.press_sequentially(kind.title() + ' reviewed')
            if kind == 'notebook':
                picture = dict(name='desk.png', mimeType='image/png', buffer=base64.b64decode(
                    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='))
                upload = re.compile(r'/ajax\?.*action=files')
                tab.route(upload, lambda route: route.fulfill(status=503, json={'error': 'Retry this illustration.'}), times=1)
                for code in (503, 200):
                    with tab.expect_file_chooser() as chooser:
                        native.locator('.file a.add').first.press('Enter')
                    with tab.expect_response(upload) as sent:
                        chooser.value.set_files(picture)
                    assert sent.value.status == code
                    if code == 503:
                        expect(native.get_by_text('Retry this illustration.')).to_be_visible()
                        expect(title).to_have_value('Notebook reviewed')
                expect(native.locator('.file .thumbnail img').first).to_be_visible()
            with tab.expect_response(lambda r: r.url.endswith(url + '/draft')) as saved:
                button(native, 'Save draft').first.press('Enter')
            assert saved.value.status == 200 and saved.value.json()['activity']['draftRevision'] == 2
            tab.reload()
            button(tab, 'Review source').press('Enter')
            details = tab.get_by_role('dialog', name='Card source')
            details.get_by_text('Source revision', exact=True).press('Enter')
            expect(details.get_by_text(ref['revision'], exact=True)).to_be_visible()
            button(details, 'Close source review').press('Enter')
            assert 'green returns tray' in call(author, url + '/export')['dialogs'][0]['answer']
            if kind == 'notebook':
                assert call(author, url + '/export')['dialogs'][0]['image']['path'].endswith('.png')
            button(tab, 'Publish saved draft').press('Enter')
            expect(button(tab, 'Published activity')).to_be_visible()
            call(author, url + '/placements', {'kind': 'path', 'id': course['id']}, 'PUT')
            if kind == 'page':
                call(editor, '/pages/' + page['id'], {'markdown': 'Use a different tray.'}, 'PATCH')
            else:
                call(editor, '/sources/' + source['id'], method='DELETE')
            assert call(owner, url)['activity']['cardSource'] == ref
            assert call(learner, url)['activity']['publishedRevision'] == 2
            assert 'green returns tray' in call(learner, url + '/export')['dialogs'][0]['answer']
            published.append((url, activity['id']))
            tab.close()
        manager.goto(root + '/paths#' + course['id'])
        button(manager, 'Assign').press('Enter')
        assign = manager.get_by_role('form', name='Assign Return a book')
        assign.get_by_role('checkbox', name=re.compile('Library learner')).check()
        assign.locator('input[type=date]').fill('2030-04-12')
        button(assign, 'Save assignment').press('Enter')
        expect(button(manager, 'Assign (1)')).to_be_visible()
        peer = account('Another learner')
        call(owner, space + '/invite', {'email': peer['user']['email'], 'role': 'viewer'})
        optional = call(editor, space + '/training/import', dict(requestId=str(uuid4()), title='Optional practice',
                        lessons=[dict(title='Read a label', markdown='Read the date.', recall=dict(question='Read what?', answer='The date.'))]))['path']
        call(learner, '/paths/' + optional['id'] + '/progress',
             dict(itemIndex=0, pageId=optional['items'][0]['pageId'], done=True))

        def evidence():
            return (call(learner, space + '/mytasks')['paths'], call(learner, space + '/mastery'),
                    call(owner, path + '/progress/all'), call(learner, space + '/practice'))

        before = evidence()
        reader = session(learner)
        reader.goto(root)
        required = reader.get_by_role('region', name='Next required task')
        expect(required).to_contain_text('Return a book')
        due = required.locator('time')
        expect(due).to_have_attribute('datetime', '2030-04-12')
        due_label = due.inner_text()
        first_lesson = required.get_by_role('link').get_attribute('href')
        assert '?path=' + course['id'] + '&step=0' in first_lesson
        practice = reader.get_by_role('link', name=re.compile('Practice now')).first
        expect(practice).to_be_visible()
        assert practice.bounding_box()['y'] > required.bounding_box()['y']
        required.get_by_role('link').press('Enter')
        reader.wait_for_url(origin + first_lesson)
        reader.goto(root + '/tasks')
        expect(reader.locator('time[datetime="2030-04-12"]').first).to_have_text(due_label)
        expect(reader.locator('a[href="' + first_lesson + '"]').first).to_be_visible()
        reader.get_by_role('link', name='Return a book', exact=True).press('Enter')
        reader.wait_for_url(root + '/paths#' + course['id'])
        expect(button(reader, 'Play')).to_have_count(2)
        expect(button(reader, 'Make recall cards')).to_have_count(0)
        region = reader.get_by_role('region', name='Return a book', exact=True)
        button(region, 'Play').first.press('Enter')
        player = reader.frame_locator('iframe[title^="Play "]')
        expect(player.get_by_text('Which tray?', exact=True).first).to_be_visible()
        playing = reader.locator('iframe[title^="Play "]').first
        launch = playing.get_attribute('src')
        index = 1 if 'Notebook' in playing.get_attribute('title') else 0
        url, aid = published[index]
        with reader.expect_response(lambda r: '/contentUserData/' in r.url and r.request.method == 'POST', timeout=23000) as state:
            player.locator('.h5p-dialogcards-next').press('Enter')
            expect(player.get_by_text('Which desk?', exact=True).first).to_be_visible()
        assert state.value.status == 200, state.value.status
        snap(reader, 'learner-cards')
        reader.close()

        def another_device(who, question):
            second = session(who)
            second.goto(root + '/h5p/' + aid)
            cards = second.frame_locator('iframe[title^="Play "]')
            expect(cards.get_by_text(question, exact=True).first).to_be_visible(timeout=20000)
            expect(second.get_by_text('This activity can’t save your place.', exact=False)).to_have_count(0)
            second.close()

        another_device(learner, 'Which desk?')
        another_device(peer, 'Which tray?')
        assert evidence() == before
        call(owner, url + '/restore', dict(revision=1, expectedRevision=2))
        call(owner, url + '/publish', dict(expectedRevision=3))
        another_device(learner, 'Which tray?')
        call(owner, url + '/unpublish', dict(expectedRevision=3))
        assert api.get(launch).status in (403, 404)
        static = call(editor, space + '/h5p/activities', {'title': 'Reading'})['activity']['id']
        call(editor, '/h5p/activities/' + static + '/draft', dict(expectedRevision=0, library='H5P.AdvancedText 1.1',
             params=dict(metadata=dict(title='Reading', license='U'), params=dict(text='<p>Read the log.</p>'))))
        call(editor, '/h5p/activities/' + static + '/publish', dict(expectedRevision=1))
        reader = session(learner)
        reader.goto(root + '/h5p/' + static)
        expect(reader.get_by_text('This activity can’t save your place.', exact=False)).to_be_visible(timeout=15000)
        print('PASS matching assignments, date and priority, device resume, user and revision isolation, unchanged reports, revocation and restart notice')
        assert not errors, errors
        browser.close()
        print('PASS source cards, keyboard authoring, saved parameters, source revisions, publication, assignment and learner playback')


if __name__ == '__main__':
    run()

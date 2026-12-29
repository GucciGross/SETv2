"""An editor draws for a lesson, an owner approves and a learner practices on a phone."""
import os
import re
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from lab import skip_guide, assert_width, browser_user, origin, register, uid
from procedures import scenario, current, replacement, prepare


def snap(page, name):
    if os.environ.get('SET_QA_SHOTS'):
        page.screenshot(path=str(Path(os.environ['SET_QA_SHOTS']) / (name + '.png')))


def run():
    owner, editor, student = register('School lead'), register('Teacher'), register('Riley Lane')
    space, source, course = scenario(owner, editor, student)
    path = '/spaces/' + space
    base = origin + '/app/space/' + space
    edit = base + '/paths?procedure=' + course
    frame = dict(id=uid(), x=0, y=0, width=640, title='Sample intake', notes='Keep this speaker note out of print.')
    title = dict(id=uid(), kind='text', x=55, y=46, size=30, text='Sort the samples', color='#214a43', width=480, height=52)
    color = dict(id=uid(), kind='rectangle', x=55, y=128, width=240, height=180, color='#156149')
    tray = dict(id=uid(), kind='text', x=95, y=180, size=35, text='Green', color='#ffffff', width=160, height=90)
    mark = dict(id=uid(), kind='stroke', x=313, y=164, width=145, height=142, color='#8d3d14', weight=9,
                points=[[4000, 140], [3350, 2100], [1940, 2980], [120, 2670], [1340, 1330], [120, 2670], [990, 3950]],
                alt='Direction to the tray', resource={'kind': 'page', 'id': source})
    card = dict(id=uid(), kind='page', pageId=source, x=1200, y=1040, width=210, height=96)
    board = dict(format=1, objects=[title, color, tray, mark, card], frames=[frame], links=[])
    editor.put(path + '/canvas', {'version': 0, 'board': board})
    description = 'A green tray with an arrow pointing toward it.'

    def check(actor, path_id, v):
        backlinks = actor.request('/pages/' + path_id + '/backlinks?references=1')['connections']
        image, = [r for r in backlinks['references'] if r['kind'] == 'illustration']
        assert image['version'] == v and image['title'] == frame['title']
        return image['id']

    def click(page, text):
        page.get_by_role('button', name=text, exact=True).click()

    def open_page(browser, account, width, height):
        page = browser_user(browser, account, width, height)
        skip_guide(page)
        return page

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        author = open_page(browser, editor, 1024, 900)
        manager = open_page(browser, owner, 1440, 960)
        phone = open_page(browser, student, 390, 844)
        author.goto(edit)
        field = author.get_by_role('textbox', name='Proposed procedure')
        field.fill('## Sample sorting\n\n' + current)
        field.press('Control+End')
        click(author, 'Media')
        click(author, 'From Canvas')
        picker = author.get_by_role('dialog', name='Insert from Canvas')
        picker.get_by_label('Image description').fill(description)
        preview = picker.get_by_role('img', name=description)
        assert preview.evaluate('e=>[e.naturalWidth,e.naturalHeight]') == [1280, 720]
        author.set_viewport_size({'width': 390, 'height': 844})
        assert_width(author)
        snap(author, 'lesson-drawing')
        keys = []

        def lost(route):
            result = route.fetch()
            assert result.ok, result.status
            keys.append(result.json()['image']['id'])
            route.abort('failed')

        author.route('**/canvas/artwork?*', lost, times=1)
        click(author, 'Insert drawing')
        expect(picker.get_by_role('alert')).to_contain_text('confirm')
        assert description not in field.input_value()
        click(author, 'Insert drawing')
        expect(picker).to_have_count(0)
        expect(field).to_have_value(re.compile('green tray with'))
        assert len(keys) == 1 and field.input_value().count(keys[0]) == 1
        saved = [f for f in editor.request(path + '/files')['files'] if f['name'].endswith('.png')]
        assert len(saved) == 1 and saved[0]['id'] == keys[0]
        still = student.request('/files/' + keys[0], raw=True)
        assert still.startswith(b'\x89PNG') and len(still) > 500
        print('PASS exact frame, phone preview, offline response after upload and one durable local file')

        author.set_viewport_size({'width': 1024, 'height': 900})
        author.get_by_label('Add a practice question').check()
        author.get_by_label('Practice question', exact=True).fill('Where should a new sample go?')
        author.get_by_label('Practice answer', exact=True).fill('Green tray')
        author.get_by_label('Add decision checks').check()
        author.get_by_role('checkbox', name='Riley Lane').check()
        for n, question in enumerate(('A new sample arrived. Which tray?', 'After the shift change, where do samples go?')):
            author.get_by_label('What should the learner do?').nth(n).fill(question)
            for i, option in enumerate(('Blue', 'Green')):
                author.get_by_label('Choice '+str(i+1), exact=True).nth(n).fill(option)
            author.get_by_label('Choice 2 is correct').nth(n).check()
            author.get_by_label('Explain the decision').nth(n).fill('Match the label on the green tray.')
        click(author, 'Preview update')
        click(author, 'Send for owner review')
        expect(author.get_by_role('heading', name='Sent for owner review')).to_be_visible()
        manager.goto(edit)
        expect(manager.get_by_role('heading', name='Pending owner review')).to_be_visible()
        expect(manager.get_by_role('img', name=description).first).to_be_visible()
        snap(manager, 'lesson-approval')
        with manager.expect_response('**/procedure/activate') as activated:
            click(manager, 'Approve and assign')
        assert activated.value.ok
        release = activated.value.json()
        assert check(student, source, 1) == keys[0]
        approved = student.request('/v1'+path+'/courses/'+course+'/procedure')['procedure']
        assert release['id'] == approved['releaseId'] and description in approved['markdown']
        assert 'speaker note' not in str(approved)
        owner.put(path + '/canvas', {'version': 1, 'board': {**board, 'objects': [{**title, 'text': 'Draft 2'}, card]}})
        assert check(student, source, 1) == keys[0] and student.request('/files/' + keys[0], raw=True) == still
        phone.goto(base + '/tasks?release=' + release['id'])
        picture = phone.get_by_role('img', name=description).first
        expect(picture).to_be_visible()
        assert picture.evaluate('e=>e.naturalWidth==1280 && e.clientWidth<=window.innerWidth')
        assert_width(phone)
        snap(phone, 'lesson-phone')
        click(phone, 'Acknowledge this update')
        phone.get_by_role('radio', name='Green').check()
        expect(phone.get_by_text('Draft saved', exact=True)).to_be_visible()
        phone.reload()
        expect(phone.get_by_role('radio', name='Green')).to_be_checked()
        click(phone, 'Submit decisions')
        expect(phone.get_by_text('First decisions recorded')).to_be_visible()
        assert student.request(path+'/procedure-tasks/'+release['id'])['task']['checks'][0]['correct'] == 1
        print('PASS owner approval, fixed image despite canvas edits, phone read, interrupted choice and scored submission')

        review = editor.request(path+'/h5p/card-source?kind=page&id='+source)
        assert review['origin']['releaseId'] == release['id']
        body = dict(requestId=uid(), source=dict(kind='page', id=source),
                    revision=review['origin']['revision'], title='Sample practice',
                    cards=[dict(question='Fresh sample?', answer='Green tray')])
        game = editor.post(path+'/h5p/from-source', body)['activity']
        activity = '/h5p/activities/' + game['id']
        owner.post(activity+'/publish', {'expectedRevision': 1})
        board['frames'][0]['activityId'] = game['id']
        owner.put(path + '/canvas', {'version': 2, 'board': board})
        launch = student.post(activity+'/launch', {'mode': 'play'})['url']
        assert launch.startswith('/') and phone.goto(origin+launch).ok
        preview, _ = prepare(owner, student, course, replacement, 2)
        assert game['id'] in [m['id'] for m in preview['materials'] if m['kind'] == 'activity']
        assert any(r['id'] == frame['id'] and r['sourceId'] == game['id'] for r in preview['connections']['references'])
        print('PASS published H5P from approved content, learner launch and affected frame on the next revision')

        page = editor.post('/pages', {'title': 'Field sketchbook', 'spaceId': space, 'markdown': 'Visual notes'})['page']
        author.set_viewport_size({'width': 1440, 'height': 960})
        author.goto(base+'/page/'+page['id'])
        click(author, 'Insert from Canvas')
        picker.get_by_label('Image description').fill(description)
        click(author, 'Insert drawing')
        expect(author.locator('.ProseMirror img').first).to_be_visible()
        author.locator('summary').filter(has_text='Linked work').click()
        with author.expect_popup() as popup:
            author.get_by_role('link').filter(has_text='Image source').first.click()
        expect(popup.value.get_by_role('dialog', name='Canvas version 3')).to_be_visible()
        assert check(editor, page['id'], 3)
        print('PASS page editor insertion, saved source link and exact version reopening')
        browser.close()


if __name__ == '__main__':
    run()

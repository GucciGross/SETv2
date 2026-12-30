"""Write two synthetic accounts and a course on a disposable loopback SET stack."""
import json
import os
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

port = os.environ.get('SET_TEST_PORT', '')
if os.environ.get('SET_DISPOSABLE_TEST') != '1' or not port.isdigit() or not 1 <= int(port) <= 65535:
    raise RuntimeError('Set SET_DISPOSABLE_TEST=1 and SET_TEST_PORT for a fresh local instance.')
base = 'http://127.0.0.1:' + str(int(port))
screens = os.environ.get('SET_EDITION_SCREENSHOTS')
course = {
    'title': 'Print room handover',
    'description': 'Close the studio after a print session.',
    'lessons': [
        {'title': 'Store the prints', 'markdown': 'Leave the prints on the blue rack.',
         'note': 'Lay each sheet flat.', 'recall': {'question': 'Which rack?', 'answer': 'The drying rack.'}},
        {'title': 'Return the tools', 'markdown': 'Put the clean rollers in the tray.'},
    ],
}
updated = 'Leave the prints on the green rack.'


def setup(client):
    def call(user, method, path, body=None):
        result = client.fetch(base + '/api' + path, method=method, data=body, max_redirects=0,
                              headers={'authorization': 'Bearer ' + user['token']} if user else {})
        assert result.status == 200, (method, path, result.status)
        return result.json()

    def register(name):
        user = call(None, 'POST', '/auth/register',
                    {'name': name, 'email': str(uuid4()) + '@example.test', 'password': str(uuid4())})
        call(user, 'PUT', '/users/onboarding', {'welcomed': True})
        return user

    assert call(None, 'GET', '/ready')['ok']
    owner = register('Print instructor')
    learner = register('Print learner')
    return owner, learner, register('Second learner'), call


def open_page(browser, account, url, width, errors):
    page = browser.new_page(viewport={'width': width, 'height': 900}, reduced_motion='reduce',
                            service_workers='block', has_touch=width < 1000)
    page.add_init_script("localStorage.setItem('set_token', " + json.dumps(account['token']) + ")")
    page.route('**/*', lambda route: route.continue_() if urlparse(route.request.url).netloc == urlparse(base).netloc
               else route.abort())
    page.on('pageerror', lambda e: errors.append(type(e).__name__))
    page.goto(base + url, wait_until='domcontentloaded')
    return page


def button(page, label):
    return page.get_by_role('button', name=label, exact=True)


def capture_view(page, name):
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth && scrollX === 0')
    if screens:
        directory = Path(screens)
        directory.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(directory / (name + '.png')))


def screenshot(page, name):
    edition = page.get_by_role('combobox', name='Text edition')
    edition.evaluate("el => el.scrollIntoView({block:'start'})")
    assert edition.evaluate('el => el.getBoundingClientRect().right <= innerWidth && el.clientHeight >= 42')
    capture_view(page, name)


def assign(page, number):
    label = 'Assign edition ' + str(number)
    button(page, label).press('Enter')
    form = page.get_by_role('form', name=label)
    learner = form.get_by_role('checkbox', name='Print learner')
    learner.check()
    button(form, 'Save edition assignment').click()
    expect(form.get_by_role('status')).to_have_text(f'Edition {number} assigned.')
    expect(button(page, label)).to_have_count(1)
    expect(learner).to_be_checked()
    expect(learner).to_be_disabled()
    if number == 1:
        form.evaluate("el => el.scrollIntoView({block:'center'})")
        capture_view(page, 'assign-edition')
    button(form, 'Close').click()


def exercise(browser, owner, learner, peer, call):
    errors = []
    space = call(owner, 'POST', '/spaces', {'name': 'Print studio'})['space']['id']
    root = '/spaces/' + space
    call(owner, 'PATCH', root + '/settings', {'settings': {'surfaces': {'paths': True}}})
    for member in (learner, peer):
        call(owner, 'POST', root + '/invite', {'email': member['user']['email'], 'role': 'viewer'})
    path = call(owner, 'POST', root + '/training/import', dict(course, requestId=str(uuid4())))['path']
    call(owner, 'PATCH', '/paths/' + path['id'] + '/assign', {'assignees': [learner['user']['id']]})
    workspace = '/app/space/' + space
    path_url = workspace + '/paths#' + path['id']
    editions = '/v1' + root + '/courses/' + path['id'] + '/editions'
    author = open_page(browser, owner, path_url, 1440, errors)
    toggle = button(author, 'Text editions')
    expect(toggle).to_be_visible()
    toggle.focus()
    author.keyboard.press('Enter')
    expect(toggle).to_have_attribute('aria-expanded', 'true')
    expect(author.get_by_role('article')).to_contain_text('blue rack')
    author.keyboard.press('Tab')
    expect(author.get_by_role('combobox', name='Text edition')).to_be_focused()
    screenshot(author, 'author-review')
    publish = button(author, 'Publish text to workspace')
    publish.press('Enter')
    expect(author.get_by_role('status').filter(has_text='Edition 1 is available')).to_be_visible()
    expect(button(author, 'Acknowledge lesson 1')).to_be_visible()
    first = call(owner, 'GET', editions)['editions'][0]['id']
    assign(author, 1)
    search = root + '/search?q=handover&learning=1'
    results = call(learner, 'GET', search)['learning']
    assert [row['kind'] for row in results] == ['course', 'edition']
    assert results[1] == dict(kind='edition', pathId=path['id'], id=first, title=course['title'], number=1, done=0, total=2)
    assert call(peer, 'GET', search)['learning'] == []

    phone = open_page(browser, learner, path_url, 320, errors)
    expect(button(phone, 'Text editions')).to_be_visible()
    button(phone, 'Open command palette').tap()
    palette = phone.get_by_role('dialog', name='Command palette')
    palette.get_by_role('combobox').fill('handover')
    expect(palette.get_by_role('option').filter(has_text='Start lesson 1')).to_be_visible()
    capture_view(phone, 'search-course-and-edition')
    palette.get_by_role('option').filter(has_text='Edition 1').tap()
    expect(phone).to_have_url(base + workspace + '/paths?path=' + path['id'] + '&edition=' + first)
    expect(phone.get_by_role('article')).to_contain_text('blue rack')
    expect(button(phone, 'Acknowledge lesson 1')).to_be_visible()
    # The direct link opens a pinned edition. Return to the path's own
    # selector to keep exercising the multi-edition browser below.
    phone.go_back()
    button(phone, 'Text editions').tap()
    expect(phone.get_by_role('article')).to_contain_text('blue rack')
    expect(button(phone, 'Publish text to workspace')).to_have_count(0)
    expect(button(phone, 'Review changes')).to_have_count(0)
    expect(button(phone, 'Assign edition 1')).to_have_count(0)
    phone.get_by_text('Which rack?', exact=True).tap()
    expect(phone.get_by_text('The drying rack.', exact=True)).to_be_visible()

    # Let the server commit the receipt but drop the first reply.
    def lose_reply(route):
        assert route.fetch().status == 200
        route.abort()

    phone.route('**/receipts', lose_reply, times=1)
    acknowledge = button(phone, 'Acknowledge lesson 1')
    acknowledge.tap()
    expect(phone.get_by_text('Could not save your receipt.', exact=False)).to_be_visible()
    acknowledge.tap()
    expect(phone.get_by_role('article').get_by_text('Acknowledged', exact=False)).to_be_visible()
    screenshot(phone, 'learner-receipt')
    original = call(learner, 'GET', editions + '/' + first)['edition']
    assert len(original['receipts']) == 1
    assert call(owner, 'GET', editions + '/' + first)['edition']['receipts'] == []
    assert call(learner, 'GET', '/paths/' + path['id'])['progress'] == []

    editor = open_page(browser, owner, workspace + '/page/' + path['items'][0]['pageId'], 768, errors)
    body = editor.get_by_role('textbox', name='Page content', exact=True)
    expect(body).to_contain_text('blue rack')
    body.click()
    editor.keyboard.press('Control+a')
    with editor.expect_response(lambda r: r.request.method == 'PATCH' and '/api/pages/' in r.url) as saved:
        editor.keyboard.insert_text(updated)
    assert saved.value.status == 200
    expect(editor.get_by_role('status').filter(has_text='Saved')).to_have_text('Saved')
    button(editor, 'Check training impact').tap()
    expect(editor.get_by_text('Saved text differs from edition 1', exact=False)).to_be_visible()
    button(author, 'Review changes').press('Enter')
    expect(author.get_by_role('article')).to_contain_text('green rack')
    expect(author.get_by_text('Lesson 1 changed since edition 1.')).to_be_visible()
    screenshot(author, 'author-change')
    publish.press('Enter')
    expect(author.get_by_role('status').filter(has_text='Edition 2 is available')).to_be_visible()
    second, previous = call(owner, 'GET', editions)['editions']
    assert previous['id'] == first and second['number'] == 2
    assert call(learner, 'GET', editions + '/' + first)['edition'] == original

    # After publication of new wording a task must still open the assigned copy.
    def href(edition_id):
        return workspace + '/paths?path=' + path['id'] + '&edition=' + edition_id

    def task(page, edition_id):
        # The SET switcher also remembers the last edition URL.
        return page.locator('a[href="' + href(edition_id) + '"]').filter(has_text=course['title'])

    phone.goto(base + workspace + '/tasks')
    expect(task(phone, first)).to_contain_text('1/2 acknowledged')
    expect(task(phone, second['id'])).to_have_count(0)
    task(phone, first).tap()
    expect(phone).to_have_url(base + href(first))
    expect(phone.get_by_role('article')).to_contain_text('blue rack')
    expect(phone.get_by_text('1 of 2 lessons acknowledged')).to_be_visible()
    expect(phone.get_by_text('green rack', exact=False)).to_have_count(0)
    expect(phone.get_by_role('combobox', name='Text edition')).to_have_count(0)
    capture_view(phone, 'assigned-reader')
    # Copying the link to a different member cannot show the first learner's work.
    other = open_page(browser, peer, href(first), 1280, errors)
    expect(other.get_by_text('This edition is not assigned to you.')).to_be_visible()
    expect(other.get_by_role('article')).to_have_count(0)
    first_url = editions + '/' + first
    assert call(peer, 'GET', first_url)['edition']['receipts'] == []
    call(owner, 'PUT', first_url + '/assignments', {'assignees': [peer['user']['id']]})
    other.reload()
    expect(other.get_by_text('0 of 2 lessons acknowledged')).to_be_visible()
    button(other, 'Acknowledge lesson 2').click()
    expect(other.get_by_text('1 of 2 lessons acknowledged')).to_be_visible()
    assert call(learner, 'GET', first_url)['edition'] == original
    assert [r['index'] for r in call(peer, 'GET', first_url)['edition']['receipts']] == [1]
    other.close()
    assign(author, 2)
    phone.reload()
    expect(phone.get_by_role('article')).to_contain_text('blue rack')
    button(phone, 'Acknowledge lesson 2').tap()
    expect(phone.get_by_text('2 of 2 lessons acknowledged')).to_be_visible()
    milestone = phone.get_by_role('complementary', name='Learning milestone')
    expect(milestone).to_contain_text('You acknowledged every lesson in this edition!')
    expect(milestone.get_by_role('link')).to_be_visible()
    phone.get_by_role('link', name='Back to My Tasks').tap()
    expect(task(phone, first)).to_contain_text('2/2 acknowledged')
    expect(task(phone, second['id'])).to_contain_text('0/2 acknowledged')
    expect(phone.get_by_role('heading', name='Completed editions')).to_be_visible()
    expect(phone.get_by_role('heading', name='Live assignments')).to_be_visible()
    capture_view(phone, 'assigned-tasks')
    assert call(learner, 'GET', '/paths/' + path['id'])['progress'] == []
    dashboard = open_page(browser, learner, workspace, 1280, errors)
    expect(task(dashboard, first)).to_have_count(0)
    task(dashboard, second['id']).click()
    expect(dashboard.get_by_role('article')).to_contain_text('green rack')
    expect(dashboard.get_by_text('0 of 2 lessons acknowledged')).to_be_visible()
    expect(button(dashboard, 'Acknowledge lesson 1')).to_be_visible()
    capture_view(dashboard, 'assigned-new')

    tablet = open_page(browser, learner, path_url, 768, errors)
    button(tablet, 'Assigned to me').tap()
    expect(task(tablet, first)).to_contain_text('2/2 acknowledged')
    expect(task(tablet, second['id'])).to_contain_text('0/2 acknowledged')
    button(tablet, 'Text editions').tap()
    expect(tablet.get_by_role('article')).to_contain_text('green rack')
    expect(button(tablet, 'Acknowledge lesson 1')).to_be_visible()
    screenshot(tablet, 'learner-new')
    tablet.get_by_role('combobox', name='Text edition').select_option(value=first)
    expect(tablet.get_by_role('article')).to_contain_text('blue rack')
    expect(tablet.get_by_role('article').get_by_text('Acknowledged', exact=False)).to_have_count(2)
    expect(tablet.get_by_role('complementary', name='Learning milestone')).to_have_count(0)
    with tablet.expect_download() as download:
        button(tablet, 'Export text').tap()
    assert download.value.suggested_filename == 'edition-1.json'
    assert json.loads(download.value.path().read_text(encoding='utf-8')) == {'format': 'set-course-text/1', 'course': course}
    assert not errors, errors
    print('PASS review, assignments, retry, source change, pinned tasks, separate receipts, completed history and old text export')


if __name__ == '__main__':
    with sync_playwright() as playwright:
        accounts = setup(playwright.request.new_context())
        chromium = playwright.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
        exercise(chromium, *accounts)
        chromium.close()

"""Create a synthetic Community account and verify its first page on a disposable stack."""
import os
import re
from urllib.parse import urlparse
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

port = os.environ.get('SET_TEST_PORT', '')
if os.environ.get('SET_DISPOSABLE_TEST') != '1' or not port.isdigit() or not 1 <= int(port) <= 65535:
    raise RuntimeError('Use a disposable loopback instance with SET_DISPOSABLE_TEST=1 and SET_TEST_PORT.')
base = f'http://127.0.0.1:{int(port)}'


def check_training(page):
    page.get_by_role('button', name='Quick guide', exact=True).press('Enter')
    page.get_by_role('dialog').get_by_role('button', name='Set up training').press('Enter')
    switch = page.get_by_role('switch', name='Learning Paths', exact=True)
    switch.press('Space')
    expect(switch).to_be_checked()
    expect(switch).to_be_focused()
    page.keyboard.press('Tab')
    expect(page.get_by_role('link', name='Open Learning Paths')).to_be_focused()
    page.keyboard.press('Enter')
    page.get_by_role('button', name='Finish guide').press('Enter')
    start = page.get_by_role('button', name='Import training', exact=True)
    expect(start).to_be_enabled()
    start.press('Enter')
    form = page.get_by_role('form', name='Import training')
    form.get_by_role('button', name='Try an example').press('Enter')
    form.get_by_role('button', name='Preview lessons').press('Enter')
    expect(form.get_by_label('Path title')).to_have_value('Library desk handover')
    preview = form.get_by_role('button', name='Preview as learner')
    preview.press('Enter')
    dialog = page.get_by_role('dialog', name='Learner preview')
    dialog.get_by_role('button', name='Next lesson').press('Enter')
    expect(dialog.get_by_text('A charging cable', exact=True)).to_be_visible()
    dialog.get_by_role('button', name='Try question').press('Enter')
    expect(dialog.get_by_role('heading', name=re.compile('complete loan kit'))).to_be_focused()
    expect(dialog).not_to_contain_text('A charging cable')
    dialog.get_by_role('textbox', name='Your answer').fill('Private practice response')
    dialog.get_by_role('button', name='Show answer').press('Enter')
    expect(dialog).to_contain_text('A charging cable')
    dialog.get_by_role('button', name='Back to draft').press('Enter')
    expect(preview).to_be_focused()

    with page.expect_response(lambda r: r.request.method == 'PUT' and '/training/drafts/' in r.url) as save:
        form.get_by_role('button', name='Save draft').press('Enter')
    assert save.value.ok and b'Private practice response' not in save.value.request.post_data_buffer
    resume = page.get_by_role('link', name='Resume Library desk handover')
    expect(resume).to_be_focused()
    page.reload()
    resume.press('Enter')
    expect(form.get_by_label('Path title')).to_have_value('Library desk handover')
    preview.press('Enter')
    dialog.get_by_role('button', name='Next lesson').press('Enter')
    dialog.get_by_role('button', name='Try question').press('Enter')
    expect(dialog.get_by_role('textbox', name='Your answer')).to_have_value('')
    expect(dialog).not_to_contain_text('A charging cable')


with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True,
                            reduced_motion='reduce', service_workers='block')
    assert page.request.get(base + '/api/ready', max_redirects=0).ok
    meta = page.request.get(base + '/api/meta', max_redirects=0).json()
    assert meta['deployment']['edition'] == 'self-hosted' and meta['registrationOpen']
    attempts, errors = [], []
    page.on('pageerror', lambda error: errors.append(type(error).__name__))

    def transport(route):
        request = route.request
        if not request.url.startswith(base + '/'):
            return route.abort()
        if request.method == 'POST' and urlparse(request.url).path == '/api/pages':
            attempts.append(request.post_data_json['requestId'])
            if len(attempts) == 1:
                # The server committed the page, but the browser lost its reply.
                assert route.fetch(max_redirects=0).ok
                return route.abort('connectionclosed')
        route.continue_()

    page.route('**/*', transport)
    page.goto(base + '/login?signup=1')
    page.locator('#name').fill('Robin')
    page.locator('#email').fill(f'{uuid4()}@example.test')
    page.locator('#password').fill(str(uuid4()))
    page.locator('form button[type=submit]').tap()
    guide = page.get_by_role('dialog', name='Welcome to SET')
    guide.get_by_role('button', name='Skip for now').tap()
    root = page.locator('[data-scroll-root]')
    create = root.get_by_role('button', name='New page', exact=True)
    expect(create).to_be_in_viewport()
    expect(create).to_have_accessible_description(re.compile("Everyone in Robin's Vault can read the page"))
    home = page.url
    shortcuts = root.get_by_role('navigation', name='Workspace shortcuts')
    expect(shortcuts.get_by_role('link', name='Pages 0', exact=True)).to_be_visible()
    root.get_by_role('button', name='Preview starter pages').tap()
    preview = page.get_by_role('dialog', name='Starter pages')
    expect(preview.get_by_role('region', name='Page preview')).to_be_visible()
    preview.get_by_role('button', name='Back').tap()
    expect(shortcuts.get_by_role('link', name='Pages 0', exact=True)).to_be_visible()
    assert not attempts

    create.tap()
    page.get_by_role('dialog').get_by_role('button', name='Retry', exact=True).tap()
    title = root.get_by_label('Page title', exact=True)
    expect(title).to_be_focused()
    expect(title).to_have_accessible_description("Visible to everyone in Robin's Vault")
    assert len(attempts) == 2 and attempts[0] == attempts[1]
    title.fill('Friday print run')
    title.press('Enter')
    body = root.get_by_role('textbox', name='Page content')
    expect(body).to_be_focused()

    def write_and_save(text):
        with page.expect_response(lambda r: r.request.method == 'PATCH' and '/api/pages/' in r.url
                                  and text in r.request.post_data_json.get('markdown', '')) as save:
            page.keyboard.insert_text(text)
        assert save.value.ok
        expect(root.get_by_role('status').filter(has_text=re.compile('^Saved$'))).to_be_visible()

    text = 'Check the margins on the first proof.'
    write_and_save(text)

    page.set_viewport_size({'width': 1280, 'height': 820})
    page.goto(home)
    expect(shortcuts.get_by_role('link', name='Pages 1', exact=True)).to_be_visible()
    root.get_by_role('link', name='Reopen page Friday print run').click()
    expect(title).to_have_value('Friday print run')
    expect(body).to_have_text(text)

    # Choosing a goal must not create anything. Only New page can do that.
    page.get_by_role('button', name='Quick guide', exact=True).press('Enter')
    page.get_by_role('dialog').get_by_role('button', name='Write a page').press('Enter')
    steps = page.get_by_role('complementary', name='Step-by-step guide')
    expect(steps).to_contain_text('Choose New page')
    expect(steps.get_by_role('link')).to_have_count(0)
    expect(create).to_be_enabled()
    expect(create).to_have_accessible_description("Everyone in Robin's Vault can read new pages as you write.")
    assert len(attempts) == 2
    create.press('Enter')
    expect(title).to_be_focused()
    expect(steps).to_have_count(0)
    assert len(attempts) == 3 and attempts[-1] != attempts[0]
    title.fill('Second proof')
    title.press('Enter')
    expect(body).to_be_focused()
    write_and_save('Check the trim.')
    page.go_back()
    expect(root.get_by_text('Second proof', exact=True).first).to_be_visible()
    expect(steps).to_have_count(0)

    # Rows are pages too. Check the preview against the actual workspace.
    simple = page.get_by_role('group', name='Interface mode').get_by_role('button', name='Simple')
    simple.click()
    page.get_by_role('button', name='Quick guide', exact=True).click()
    page.get_by_role('dialog').get_by_role('button', name='Starter pages').click()
    preview.get_by_role('button', name='Team onboarding').click()
    expect(preview).to_contain_text('5 pages, including 2 database rows')
    preview.get_by_role('checkbox', name='Include 2 sample tasks').check()
    preview.get_by_role('button', name='Next page').click()
    expect(preview.get_by_role('status')).to_contain_text('Onboarding Path')
    preview.get_by_role('button', name='Add set and open this page').click()
    expect(title).to_have_value('Onboarding Path')
    expect(simple).to_have_attribute('aria-pressed', 'true')
    body.get_by_text('Team Home', exact=True).click()
    expect(title).to_have_value('Team Home')
    expect(body).to_contain_text('Review the first copy')
    page.get_by_role('link', name='My Tasks', exact=True).click()
    complete = root.get_by_role('button', name='Complete Review the first copy on Team Home')
    complete.press('Enter')
    root.get_by_role('button', name='Undo', exact=True).press('Enter')
    expect(complete).to_be_enabled()
    page.goto(home)
    expect(shortcuts.get_by_role('link', name='Pages 7', exact=True)).to_be_visible()
    expect(shortcuts.get_by_role('link', name='Databases 1', exact=True)).to_be_visible()
    expect(simple).to_have_attribute('aria-pressed', 'true')
    shortcuts.get_by_role('link', name='Pages 7', exact=True).click()
    root.get_by_role('link', name='Friday print run', exact=True).click()
    expect(title).to_have_value('Friday print run')
    expect(body).to_have_text(text)
    assert len(attempts) == 3
    check_training(page)
    assert not errors, errors
    browser.close()
    print('PASS first workspace, lost reply, guided page creation, linked starters, row count and task undo')
    print('PASS keyboard setup, real sample import, separate practice and private draft recovery')

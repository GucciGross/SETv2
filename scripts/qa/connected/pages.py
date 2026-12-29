"""Conflict, retry, reload and actor boundaries on real shared pages."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from lab import skip_guide, browser_user, register, origin, assert_width


def run(engine):
    a, b = register('Jo Fisher'), register('Taylor Brooks')
    space = a.workspace()
    a.invite(space, b, 'editor')
    page = a.post('/pages', {'spaceId': space, 'title': 'Water samples',
                             'markdown': 'First test.\n\nSecond test.'})['page']
    path = '/pages/' + page['id']
    target = origin + '/app/space/' + space + '/page/' + page['id']
    browser = engine.launch()
    errors = []

    def current():
        return a.request(path)['page']

    def writer(user):
        tab = browser_user(browser, user)
        tab.on('pageerror', lambda e: errors.append(str(e)))
        skip_guide(tab)
        tab.wait_for_load_state('networkidle')
        tab.goto(target)
        expect(tab.get_by_label('Page title', exact=True)).to_have_value('Water samples')
        return tab

    first, second = writer(a), writer(b)
    role = first.get_by_role
    body = role('textbox', name='Page content')
    alert = role('alert').filter(has_text='Could not save')
    review = role('dialog', name='Review edits')
    button = lambda label: role('button', name=label, exact=True)
    title = second.get_by_label('Page title', exact=True)
    is_write = lambda r: r.url.endswith('/api' + path) and r.request.method == 'PATCH'
    copies = lambda: first.evaluate("() => Object.keys(sessionStorage).filter(k => k.startsWith('set_page:'))")
    preview = review.get_by_role('region', name='Page preview')

    def append(tab, n, text):
        block = tab.get_by_role('textbox', name='Page content').locator('p').nth(n)
        block.click()
        tab.keyboard.press('End')
        tab.keyboard.insert_text(text)
        expect(block).to_contain_text(text.strip())

    def rename(value):
        title.fill(value)
        with second.expect_response(is_write) as result:
            title.press('Enter')
        assert result.value.status == 200 and current()['title'] == value

    def confirmed():
        # A live update can replace the transient success message with the
        # confirmed update date before the next browser frame.
        first.wait_for_function("() => !Object.keys(sessionStorage).some(k => k.startsWith('set_page:'))")
        expect(first.get_by_text('Unsaved', exact=True)).to_have_count(0)
        expect(first.get_by_text('Saving…', exact=True)).to_have_count(0)
        expect(review).not_to_be_visible()

    def save(status=200):
        with first.expect_response(is_write) as result:
            review.get_by_role('button', name='Save edits').click()
        assert result.value.status == status, result.value.status
        if status == 200:
            confirmed()
            assert not copies()

    first.context.set_offline(True)
    append(first, 0, ' Keep the water cold.')
    expect(alert).to_be_visible()
    assert len(copies()) == 1
    rename('River samples')
    first.context.set_offline(False)
    alert.get_by_role('button', name='Retry').click()
    button('Review edits').click()
    expect(preview).to_contain_text('River samples')
    expect(preview).to_contain_text('Keep the water cold.')
    # Another change after the preview must invalidate its write.
    with second.expect_response(is_write) as result:
        append(second, 1, ' Record the time.')
    assert result.value.status == 200
    save(409)
    first.reload()
    expect(body).to_contain_text('Keep the water cold.')
    button('Review edits').click()
    expect(preview).to_contain_text('Record the time.')
    expect(preview).to_contain_text('Keep the water cold.')
    expect(preview).to_contain_text('River samples')
    save()
    assert current()['markdown'] == 'First test. Keep the water cold.\n\nSecond test. Record the time.'
    assert current()['title'] == 'River samples'
    second.reload()
    expect(second.get_by_role('textbox', name='Page content')).to_contain_text('Keep the water cold.')

    first.context.set_offline(True)
    append(first, 0, ' Use the blue label.')
    expect(alert).to_be_visible()
    with second.expect_response(is_write) as result:
        append(second, 0, ' Use the red label.')
    assert result.value.status == 200
    first.context.set_offline(False)
    first.set_viewport_size(dict(width=320, height=700))
    first.reload()
    button('Review edits').click()
    expect(review.get_by_role('button', name='Save edits')).to_be_disabled()
    expect(review.get_by_role('radio', name='Latest version')).to_have_count(1)
    assert 'blue' not in current()['markdown']
    assert_width(first)
    assert review.evaluate('d=>d.scrollWidth <= d.clientWidth + 1')
    if os.getenv('SET_QA_SHOTS'):
        first.screenshot(path=str(Path(os.environ['SET_QA_SHOTS']) / ('page-conflict-' + engine.name + '.png')))
    review.get_by_role('radio', name='My draft').check()
    expect(preview).to_contain_text('blue')
    save()
    assert 'blue' in current()['markdown'] and 'red' not in current()['markdown']

    # Lose a write before delivery and reload with a different authorized actor.
    # Merely opening this page in the same tab must not restore someone else's draft.
    first.set_viewport_size(dict(width=1024, height=800))
    payloads = []
    delivery = ['before', 'retry', 'after']

    def intercept(route):
        if route.request.method != 'PATCH':
            route.continue_()
            return
        payloads.append(route.request.post_data_json)
        mode = delivery.pop(0)
        if mode == 'before':
            route.abort()
            return
        response = route.fetch()
        assert response.status == 200
        if mode == 'after':
            route.abort()
        else:
            route.fulfill(response=response)

    first.route('**/api'+path, intercept)
    append(first, 1, ' Save a second sample.')
    expect(alert).to_be_visible()
    for who in (b, a):
        first.evaluate("x => localStorage.setItem('set_token', x)", who.token)
        first.reload()
        expect(body).to_contain_text('blue')
        if who == b:
            expect(body).not_to_contain_text('second sample')
            expect(button('Resume saving')).to_have_count(0)
        else:
            expect(body).to_contain_text('second sample')
            assert 'second sample' not in current()['markdown']
            button('Resume saving').click()
    confirmed()
    assert payloads[0] == payloads[1] and payloads[1]['requestId']
    assert 'second sample' in current()['markdown'] and not copies()
    append(first, 1, ' Return by noon.')
    expect(alert).to_be_visible()
    latest = current()
    assert 'by noon' in latest['markdown']
    first.reload()
    button('Review edits').click()
    review.get_by_role('button', name='Use saved page').click()
    expect(review).not_to_be_visible()
    assert not copies() and not delivery and current()['history_id'] == latest['history_id']
    assert not errors, errors
    browser.close()
    print('PASS', engine.name, 'independent paragraphs and title, stale review, mobile overlap, per-actor retry, lost receipt')


if __name__ == '__main__':
    with sync_playwright() as p:
        for engine in (p.chromium, p.webkit):
            run(engine)

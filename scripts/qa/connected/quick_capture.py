"""Capture in place without sending a private thought to a shared page."""
from playwright.sync_api import sync_playwright, expect
from lab import register, browser_user, uid, skip_guide, assert_width, origin
from evidence_ui import still


def run():
    owner, editor = register('Avery Reed'), register('Casey Vale')
    space = owner.post('/spaces', {'name': 'Orchard trials'})['space']['id']
    owner.patch('/spaces/' + space + '/settings', {'settings': {'surfaces': {'canvas': True}}})
    owner.invite(space, editor, 'editor')
    base = origin + '/app/space/' + space
    root = '/spaces/' + space + '/notes'
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser_user(browser, owner, 1366, 880)
        skip_guide(page)
        errors = []
        page.on('pageerror', lambda exc: errors.append(exc.name))
        dialog = page.get_by_role('dialog', name='Quick capture')
        body = dialog.get_by_label('Capture text')
        button = page.get_by_role('button', name='Quick capture', exact=True)
        for path in ('', '/notes', '/canvas', '/work'):
            page.goto(base + path)
            button.click()
            expect(body).to_be_focused()
            expect(dialog.get_by_label('Save to')).to_have_value('private')
            page.keyboard.press('Escape')
            expect(button).to_be_focused()
            assert page.url == base + path
        page.keyboard.press('Control+Alt+n')
        text = 'Check the west row\nCount the first five trees before the morning shift.'
        body.fill(text)
        still(page, 'capture-work')
        page.keyboard.press('Escape')
        page.goto(origin + '/app/space/' + owner.workspace() + '/notes')
        button.click()
        expect(body).to_have_value('')
        page.keyboard.press('Escape')
        page.goto(base + '/work')
        button.click()
        expect(body).to_have_value(text)
        calls = []

        def drop(route):
            calls.append(route.request.post_data_json)
            if len(calls) == 1:
                response = route.fetch()
                assert response.ok
                route.abort()
            else:
                route.continue_()

        page.route('**/api' + root, drop)
        page.keyboard.press('Control+Enter')
        expect(dialog.get_by_role('alert')).to_contain_text('unconfirmed')
        page.reload()
        button.click()
        expect(body).to_have_value(text)
        dialog.get_by_role('button', name='Retry').click()
        expect(dialog).to_have_count(0)
        assert calls[0] == calls[1] and len(calls) == 2
        note, = owner.request(root)['notes']
        assert owner.request(root + '/' + note['id'])['note']['markdown'] == text
        editor.request(root + '/' + note['id'], status=404)
        assert not editor.request(root)['notes']
        assert not any(p['title'] == 'Inbox' for p in owner.request('/spaces/' + space + '/pages')['pages'])
        assert page.url == base + '/work'
        print('PASS four surfaces, focus return, isolated tab draft, lost response, reload and single private note')

        def shared(content):
            button.click()
            dialog.get_by_label('Save to').select_option('inbox')
            expect(dialog.get_by_text('Everyone in Orchard trials can read the Inbox page.')).to_be_visible()
            body.fill(content)
            dialog.get_by_role('button', name='Add to Inbox').click()
            expect(dialog).to_have_count(0)

        shared('Check the wind gauge')
        inbox, = [p['id'] for p in editor.request('/spaces/' + space + '/pages')['pages'] if p['title'] == 'Inbox']
        page.reload()
        button.click()
        expect(dialog.get_by_label('Save to')).to_have_value('private')
        dialog.get_by_label('Save to').select_option('inbox')
        body.fill('Count empty crates')
        editor.tool(space, 'append_to_page', {'ref': inbox, 'markdown': 'Close the gate', 'requestId': uid()})
        dialog.get_by_role('button', name='Add to Inbox').click()
        expect(dialog).to_have_count(0)
        message = editor.request('/pages/' + inbox)['page']['markdown']
        assert all(message.count(v) == 1 for v in ('Check the wind gauge', 'Close the gate', 'Count empty crates'))
        assert 'west row' not in message
        print('PASS explicit shared choice, private default on reopen and another editor’s intervening append')
        for width in (768, 390, 320):
            page.set_viewport_size({'width': width, 'height': 844})
            if width == 320:
                page.get_by_role('button', name='Open navigation').click()
            button.click()
            expect(body).to_be_focused()
            assert_width(page)
            assert dialog.evaluate('e => e.scrollWidth <= e.clientWidth')
            page.keyboard.press('Escape')
        assert not errors, errors
        browser.close()
        browser = pw.webkit.launch()
        page = browser_user(browser, owner, 390, 844)
        page.goto(base + '/notes/' + note['id'])
        page.get_by_role('button', name='Quick capture', exact=True).click()
        body = page.get_by_label('Capture text')
        body.fill('Spring field log\nThe first pollinators arrived just after eight.')
        still(page, 'capture-phone')
        assert_width(page)
        page.context.set_offline(True)
        page.get_by_role('button', name='Save note').click()
        expect(page.get_by_role('dialog').get_by_role('alert')).to_contain_text('unconfirmed')
        page.context.set_offline(False)
        page.get_by_role('dialog').get_by_role('button', name='Retry').click()
        expect(page.get_by_role('dialog')).to_have_count(0)
        assert len(owner.request(root)['notes']) == 2 and page.url.endswith(note['id'])
        print('PASS tablet, narrow navigation, WebKit capture, offline retry and original document preserved')
        browser.close()


if __name__ == '__main__':
    run()

"""An outstanding private draft never travels with a replacement browser session."""
from playwright.sync_api import sync_playwright, expect
from lab import skip_guide, browser_user, origin, register


def run():
    owner, colleague = register('Note author'), register('Reviewer')
    space = owner.workspace()
    owner.invite(space, colleague, 'editor')
    path = '/spaces/' + space + '/notes'
    notes = origin + '/app/space/' + space + '/notes'
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        tab = browser_user(browser, owner)
        skip_guide(tab)
        tab.goto(notes + '/new')
        other = tab.context.new_page()
        other.goto(origin + '/login')
        attempted = []

        def disconnected(route):
            if route.request.method == 'POST':
                attempted.append(route.request.header_value('authorization') == 'Bearer ' + owner.token)
                route.abort('failed')
                return
            route.continue_()

        tab.route('**/api'+path, disconnected)
        tab.get_by_role('textbox', name='Note title').fill('Unsent personal draft')
        expect(tab.get_by_role('button', name='Retry save')).to_be_visible()
        other.evaluate("x=>localStorage.setItem('set_token', x)", colleague.token)
        expect(tab.get_by_role('heading', name='Your sign-in changed')).to_be_visible()
        assert 'Unsent personal draft' not in tab.locator('body').inner_text()
        tab.unroute('**/api'+path)
        tab.evaluate("window.dispatchEvent(new Event('online'))")
        other.goto(notes)
        expect(other.get_by_role('heading', name='My notes')).to_be_visible()
        expect(other.get_by_text('Unsent drafts on this device')).to_have_count(0)
        assert not colleague.request(path)['notes'] and not owner.request(path)['notes']
        assert attempted and all(attempted)
        other.evaluate("x=>localStorage.setItem('set_token', x)", owner.token)
        tab.goto(notes + '/new')
        tab.get_by_role('button', name='Recover draft').click()
        expect(tab.locator('.note-status')).to_have_text('Saved')
        assert owner.request(path)['notes'][0]['title'] == 'Unsent personal draft'
        assert not colleague.request(path)['notes']
        print('PASS cross-tab identity change, closed stale view, scoped local recovery and no new-account writes')
        browser.close()


if __name__ == '__main__':
    run()

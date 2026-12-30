"""Check the page controls in the real shell for viewers and editors, using only synthetic workspace data."""
import os
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173')
assert urlparse(base).hostname in {'localhost', '127.0.0.1'}, 'Disposable loopback only'
fixture = base + '/scripts/fixtures/copilot-controls.html?tasks=1'


def transport(route):
    path = urlparse(route.request.url).path
    if path.endswith('/trash'):
        route.fulfill(json={'pages': [{'id': 'deleted', 'title': 'Archived notes'}]})
    else:
        route.fulfill(json={'pages': [{'id': 'intro', 'title': 'Orientation'}], 'settings': {}, 'paths': [],
                            'tasks': [], 'completedToday': 0, 'notebooks': [], 'databases': [], 'subjects': [],
                            'notifications': [], 'providers': [], 'presets': [], 'available': False})


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    for viewer in (True, False):
        editable = 0 if viewer else 1
        errors = []
        page = browser.new_page(viewport={'width': 1280, 'height': 900}, reduced_motion='reduce')
        page.on('pageerror', lambda error: errors.append(str(error)))
        console = []
        page.on('console', lambda message: console.append(f'{message.type}: {message.text[:600]}'))
        page.route('**/api/**', transport)
        page.goto(fixture + ('&viewer=1' if viewer else ''), wait_until='domcontentloaded')
        sidebar = page.locator('[data-tour-sidebar]')
        expect(sidebar.get_by_role('button', name='Simple')).to_be_visible(timeout=60000)
        for title in ['New page', "Today's daily note"]:
            expect(sidebar.get_by_title(title)).to_have_count(editable)
        expect(sidebar.get_by_role('button', name='Record or import a voice memo')).to_have_count(editable)

        page.keyboard.press('Control+Shift+n')
        capture = page.get_by_role('dialog', name='Quick capture', exact=True)
        expect(capture).to_have_count(editable)
        if not viewer:
            expect(capture.get_by_label('Save to')).to_have_value('private')
            page.keyboard.press('Escape')
            expect(capture).to_have_count(0)
        page.keyboard.press('Control+k')
        palette = page.get_by_role('dialog', name='Command palette')
        expect(palette.get_by_role('option', name='My Tasks')).to_be_visible()
        expect(palette.get_by_role('option', name='Learning Paths')).to_have_count(0)
        for command in ['New page', "Today's note", "Write today's brief"]:
            expect(palette.get_by_role('option', name=command)).to_have_count(editable)
        page.keyboard.press('Escape')

        sidebar.get_by_role('button', name='Studio', exact=True).click()
        expect(sidebar.get_by_text('Orientation')).to_be_visible()
        tree = sidebar.get_by_role('list', name='Page tree')
        expect(tree.get_by_role('link', name='Orientation')).to_be_visible()
        actions = tree.get_by_role('button', name='Actions for Orientation')
        expect(actions).to_have_count(editable)
        if not viewer:
            actions.press('Enter')
            menu = page.get_by_role('dialog', name='Orientation')
            for action in ['Add subpage', 'Move to trash', 'Duplicate page', 'Share page']:
                expect(menu.get_by_role('button', name=action)).to_be_visible()
            page.keyboard.press('Escape')
            expect(actions).to_be_focused()
        expect(sidebar.get_by_text('Import .md')).to_have_count(editable)
        sidebar.get_by_role('button', name='Trash', exact=True).click()
        expect(page.get_by_text('Archived notes')).to_be_visible()
        expect(page.get_by_role('button', name='Restore')).to_have_count(editable)
        page.mouse.click(8, 8)

        sidebar.get_by_role('link', name='Pages', exact=True).click()
        main = page.locator('[data-scroll-root]')
        row = main.get_by_role('link', name='Orientation')
        try:
            expect(row).to_be_visible()
        except AssertionError:
            # Keep what the browser actually showed so a failure can be diagnosed from the CI artifact.
            tag = 'viewer' if viewer else 'editor'
            out = Path('/tmp/copilot-controls'); out.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(out / f'viewer-controls-{tag}.png'), full_page=True)
            # Never wait on the missing container here: a blank page is the thing being recorded.
            body = page.locator('body')
            (out / f'viewer-controls-{tag}.txt').write_text(
                f'url: {page.url}\nscroll roots: {page.locator("[data-scroll-root]").count()}\n'
                f'pageerrors: {errors}\nconsole (last 60): {console[-60:]}\n\n' + body.inner_text(timeout=2000))
            raise
        tools = main.get_by_role('button', name='Tools', exact=True)
        expect(tools).to_have_attribute('aria-expanded', 'false')
        tools.press('Enter')
        expect(main.get_by_text('Import ZIP')).to_have_count(editable)
        expect(main.get_by_role('button', name='Synced notes', exact=True)).to_have_count(1)
        main.get_by_role('button', name='Synced notes', exact=True).click()
        expect(page.get_by_role('button', name='Connect a source')).to_have_count(editable)
        page.keyboard.press('Escape')
        main.get_by_role('button', name='Code graph').click()
        expect(main.get_by_role('checkbox', name='Create a new workspace for it')).to_have_count(editable)
        if viewer:
            expect(main.get_by_text('The graph will open in a new workspace.')).to_be_visible()
        main.get_by_role('button', name='Cancel').click()

        page.set_viewport_size({'width': 375, 'height': 844})
        # Keep a single action above the list. On phones Copilot opens from the header; it must stay tappable.
        expect(main.get_by_role('button', name='New page', exact=True)).to_have_count(editable)
        assert main.evaluate('el => el.clientWidth >= el.scrollWidth - 1')
        text_mode = page.get_by_role('button', name='Open Copilot', exact=True)
        assert text_mode.evaluate("""el => {
            const r = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(r.right - 28, r.top + r.height / 2));
        }""")
        row.click(button='right')
        expect(main.get_by_role('button', name='Duplicate page')).to_have_count(editable)
        if viewer:
            row.press('Enter')
            expect(page.locator('[data-fixture-route]')).to_contain_text('/page/intro')
        assert not errors, errors
        page.close()
    browser.close()
    print('PASS viewer and editor controls in Simple, Studio, command palette and mobile Pages')

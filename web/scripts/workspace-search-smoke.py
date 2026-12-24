"""Exercise the real sidebar and command palette against synthetic workspace results."""
import os
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173')
assert urlparse(base).hostname in {'localhost', '127.0.0.1'}, 'Disposable loopback only'
empty = {'pages': [], 'notebooks': [], 'databases': []}
matches = {
    'pages': [{'id': f'p{i}', 'title': f'Gear test {i}'} for i in range(20)],
    'notebooks': [{'id': 'n1', 'title': 'Gear notes'}],
    'databases': [{'id': 'd1', 'name': 'Gear inventory'}],
}

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    page = browser.new_page(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce')
    errors, queries, pending, writes = [], [], {}, []
    page.on('pageerror', lambda error: errors.append(str(error)))

    def transport(route):
        url = urlparse(route.request.url)
        if url.path == '/api/pages' and route.request.method == 'POST':
            writes.append(url.path)
            return route.fulfill(status=403, json={'error': 'No writes in this fixture'})
        if not url.path.endswith('/search'):
            route.fulfill(json={**empty, 'settings': {}, 'subjects': [], 'notifications': [],
                                'providers': [], 'presets': [], 'members': [], 'available': False})
            return
        query = parse_qs(url.query)['q'][0]
        queries.append(query)
        if query in ('slow', 'gears'):
            pending[query] = route
        elif query == 'gear' and queries.count(query) == 1:
            route.fulfill(status=503, json={'error': 'Search unavailable'})
        else:
            route.fulfill(json=matches if query == 'gear' else empty)

    page.route('**/api/**', transport)
    page.goto(base + '/scripts/fixtures/copilot-controls.html', wait_until='domcontentloaded')
    sidebar = page.get_by_role('combobox', name='Search workspace', exact=True)
    dialog = page.get_by_role('dialog', name='Command palette')
    palette = dialog.get_by_role('combobox', name='Search or run a command')
    options = page.get_by_role('listbox').get_by_role('option')
    route_text = page.locator('[data-fixture-route]')
    expect(sidebar).to_be_visible(timeout=60000)
    workspace = route_text.inner_text()

    def open_result(field, title, path):
        target = options.filter(has_text=title)
        expect(target).to_be_visible()
        for _ in range(options.count()):
            if target.get_attribute('aria-selected') == 'true':
                break
            field.press('ArrowDown')
        expect(target).to_have_attribute('aria-selected', 'true')
        expect(field).to_have_attribute('aria-activedescendant', target.get_attribute('id'))
        expect(target).to_be_in_viewport(ratio=0.95)
        expect(field).to_be_focused()
        field.press('Enter')
        expect(route_text).to_have_text(workspace + path)

    sidebar.fill('missing')
    expect(page.get_by_text('No matches')).to_be_visible()
    sidebar.press('Escape')
    expect(sidebar).to_have_value('')
    expect(sidebar).to_be_focused()
    sidebar.fill('onboarding')
    expect(options.filter(has_text='Quick guide and tour')).to_be_visible()
    sidebar.fill('my bot')
    expect(options.filter(has_text='Customize bot')).to_be_visible()
    sidebar.press('Escape')
    sidebar.fill('gear')
    page.get_by_role('button', name='Retry', exact=True).click()
    open_result(sidebar, 'Gear notes', '/notebook/n1')
    assert queries.count('gear') == 2, queries

    sidebar.focus()
    page.keyboard.press('Control+k')
    expect(palette).to_be_focused()
    palette.press('Enter')
    expect(palette).to_be_focused()
    palette.fill('new')
    expect(options.filter(has_text='New page')).to_be_visible()
    palette.press('Enter')
    expect(palette).to_be_focused()
    assert not writes
    palette.press('ArrowDown')
    expect(options.filter(has_text='New page')).to_have_attribute('aria-selected', 'true')
    palette.fill('connections')
    expect(options.filter(has_text='Connect an agent with MCP')).to_be_visible()
    palette.fill('api keys')
    expect(options.filter(has_text='Create a Content API key')).to_be_visible()
    palette.press('Escape')
    expect(dialog).to_be_hidden()
    expect(sidebar).to_be_focused()
    page.keyboard.press('Control+k')
    palette.fill('gear')
    expect(options.filter(has_text='Gear notes')).to_be_visible()

    # Hold both searches. Older options must disappear immediately, and pressing
    # Down on an empty list must leave the first fresh result selectable.
    for query in ('slow', 'gears'):
        with page.expect_request(f'**/search?q={query}'):
            palette.fill(query)
        expect(dialog.get_by_text('Searching…')).to_be_visible()
        expect(dialog.get_by_text('No matches')).to_be_hidden()
        expect(options).to_have_count(0)
        palette.press('ArrowDown')
        palette.press('Enter')
        expect(palette).to_be_focused()
    pending['gears'].fulfill(json=matches)
    expect(options.first).to_have_attribute('aria-selected', 'true')
    pending['slow'].fulfill(json=empty)
    open_result(palette, 'Gear inventory', '/db/d1')
    expect(dialog).to_be_hidden()

    # A tool response can be useful even when no pages matched.
    page.evaluate("window.controlsFixture.nextRun = 'workspace-search'")
    page.evaluate("window.dispatchEvent(new CustomEvent('set:ask-copilot', {detail:'Find gear'}))")
    chat = page.locator('[data-copilot-popup]')
    expect(chat.get_by_role('button', name='Gear inventory')).to_be_visible()
    chat.get_by_role('button', name='Gear notes').click()
    expect(route_text).to_have_text(workspace + '/notebook/n1')
    chat.get_by_role('button', name='Gear inventory').click()
    expect(route_text).to_have_text(workspace + '/db/d1')
    assert not errors, errors
    browser.close()
    print('PASS workspace search, retry, late responses, keyboard navigation and focus')

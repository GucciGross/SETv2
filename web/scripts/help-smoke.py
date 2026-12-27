"""Exercise the bundled guides without visiting external sites or real workspaces."""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
assert urlsplit(base).hostname in {'localhost', '127.0.0.1'}
space = '10000000-0000-4000-8000-000000000004'
workspace = base + '/app/space/' + space


def route(r):
    if not r.request.url.startswith(base + '/'):
        return r.abort()
    if not urlsplit(r.request.url).path.startswith('/api/'):
        return r.continue_()
    return r.fulfill(json={
        'user': {'id': 'pat', 'name': 'Pat', 'email': 'pat@example.invalid',
                 'onboarding': {'welcomed': True}, 'mascot': {'enabled': False}},
        'spaces': [dict(id=space, name='Field Guide', kind='team', role='editor')],
        'pages': [], 'notifications': [], 'settings': {}, 'connections': [], 'tokens': [],
        'notebooks': [], 'subjects': [], 'databases': [], 'presets': [], 'providers': [],
        'agents': {'set_guide': {'name': 'set_guide', 'description': 'Guide'}}, 'version': '1.0',
    })


def check(browser, width, inside=False):
    phone = width < 768
    page = browser.new_page(viewport=dict(width=width, height=820), service_workers='block', reduced_motion='reduce')
    errors = []
    page.on('pageerror', lambda e: errors.append(e.name))
    page.route_web_socket('**/*', lambda socket: None)
    page.route('**/*', route)
    if not inside:
        page.add_init_script("localStorage.setItem('set_theme', 'dark')")
    if inside:
        page.add_init_script("""localStorage.setItem('set_token', 'fixture-only');
                              localStorage.setItem('set_theme', 'light');""")
    doc = (workspace if inside else base) + '/docs'
    page.goto(doc + '?section=mcp', wait_until='domcontentloaded')
    article = page.get_by_role('article', name='Connect an agent')
    expect(article).to_be_visible(timeout=60000)
    search = page.get_by_role('textbox', name='Search help')
    menu = page.get_by_role('button', name='Search help', exact=True)
    nav = page.get_by_role('navigation', name='Help topics')

    def capture(name):
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert article.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
        if folder := os.getenv('SET_DESIGN_SCREENSHOTS'):
            Path(folder).mkdir(parents=True, exist_ok=True)
            page.screenshot(path=Path(folder) / f'help-{name}-{width}.png', animations='disabled')

    capture('connect')
    if phone:
        menu.click()
        expect(search).to_be_focused()
    search.fill('not-in-this-guide-459')
    expect(nav.get_by_text('No matching topics.', exact=False)).to_be_visible()
    assert '459' not in page.url
    capture('empty')
    search.press('Escape')
    expect(search).to_have_value('')
    expect(search).to_be_focused()
    if phone:
        search.press('Escape')
        expect(menu).to_be_focused()
        menu.click()
    search.fill('assign work')
    target = nav.get_by_role('link', name='Assign work and get a reply', exact=False)
    expect(target).to_be_visible()
    capture('search')
    if phone:
        target.click()
    else:
        search.press('Enter')
    expect(page).to_have_url(doc + '?section=mcp&topic=assign-work-and-get-a-reply')
    heading = article.get_by_role('heading', name='Assign work and get a reply')
    expect(heading).to_be_focused()
    expect(heading).to_be_in_viewport()
    capture('reply')
    page.reload(wait_until='domcontentloaded')
    expect(heading).to_be_in_viewport()
    page.go_back()
    expect(page).to_have_url(doc + '?section=mcp')
    expect(article.get_by_role('heading', name='Connect an agent')).to_be_in_viewport()
    if inside:
        article.get_by_role('link', name='Open Connections').click()
        expect(page).to_have_url(workspace + '/settings?tab=mcp')
        page.get_by_role('link', name='Agent setup and tasks').click()
        expect(article).to_be_visible()
    else:
        expect(article.get_by_role('link', name='Client guides')).to_have_attribute('href', '/agents')
        if phone:
            menu.click()
        search.fill('recovery code')
        nav.get_by_role('link', name='Recover your account', exact=False).click()
        expect(page.get_by_role('heading', name='Recover your account')).to_be_in_viewport()
        page.goto(doc + '?section=missing&topic=unknown', wait_until='domcontentloaded')
        expect(page.get_by_role('heading', name='Start here')).to_be_visible()
    assert not errors, errors
    page.close()


with sync_playwright() as p:
    chrome = p.chromium.launch()
    check(chrome, 1360)
    check(chrome, 320, inside=True)
    chrome.close()
    webkit = p.webkit.launch()
    check(webkit, 390)
    check(webkit, 1100, inside=True)
    webkit.close()
    print('PASS Help search, keyboard, browser history and workspace navigation')

"""Read-only, personal owner checks with entirely synthetic service results."""
import os
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
assert urlparse(base).hostname in {'localhost', '127.0.0.1'}
space = '10000000-0000-4000-8000-000000000001'
root = '/app/space/' + space
report = dict(checkedAt=datetime.now(timezone.utc).isoformat(), cloud=False, events='connected',
              studio=True, provider=False, relay='unpaired', registration=False, recoveryEmail=False, freeGiB=1,
              mcp=dict(enabled=True, calls=dict(total=12, failed=1)), sources=dict(ready=8, processing=1, errors=2),
              internal='extra-field-must-stay-private')


def run(browser, width, role):
    page = browser.new_page(viewport={'width': width, 'height': 912}, reduced_motion='reduce', service_workers='block')
    page.route_web_socket('**/*', lambda socket: None)
    page.add_init_script("localStorage.setItem('set_token', 'synthetic');window.copied = ''; Object.defineProperty(navigator, 'clipboard', {value:{writeText: async value=>{ window.copied = value }}})")
    errors, reads, writes = [], [], []
    reviews = []
    phase = 'offline'
    page.on('pageerror', lambda error: errors.append(str(error)))

    def transport(route):
        req = route.request
        parsed = urlparse(req.url)
        if parsed.netloc != urlparse(base).netloc:
            return route.abort()
        if not parsed.path.startswith('/api/'):
            return route.continue_()
        if req.method != 'GET':
            writes.append(parsed.path)
        if parsed.path.endswith('/knowledge-health'):
            reviews.append(parsed.path)
            options = parse_qs(parsed.query)
            days = int(options['days'][0])
            offset = int(options['offset'][0])

            def group(kind, titles, count=1):
                rows = [dict(id=kind + '-' + str(i), title=t, matches=count, updatedAt=report['checkedAt'],
                             example='Spare parts' if kind == 'links' else None) for i, t in enumerate(titles)]
                return dict(kind=kind, total=len(rows), items=rows[offset:offset+25])
            groups = [group('links', ['Bench setup', 'Field kit']),
                      group('titles', ['New member guide', 'New Member Guide'], 2),
                      group('age', ['Handbook ' + str(i) for i in range(1, 28)] if days == 90 else ['Earlier edition'] if days == 180 else []),
                      group('sources', ['Workshop notes'], 2)]
            return route.fulfill(json=dict(groups=groups, limit=25, offset=offset, days=days, checkedAt=report['checkedAt']))
        if parsed.path.endswith('/system-health'):
            reads.append(parsed.path)
            if phase == 'offline':
                return route.fulfill(status=503)
            return route.fulfill(json=report if phase == 'connected' else dict(report, events=None, sources=None))
        return route.fulfill(json=dict(user=dict(id='fixture', email='tester@example.invalid', name='Casey',
            onboarding=dict(welcomed=True)), spaces=[dict(id=space, name='Robotics lab', role=role, kind='team')],
            settings=dict(surfaces={}), tasks=[], notifications=[], notebooks=[], pages=[], subjects=[], activities=[],
            providers=[], presets=[], agents=dict(set_guide={}), available=False))

    page.route('**/*', transport)
    page.goto(base + root + '/settings?tab=health', wait_until='domcontentloaded')
    nav = page.get_by_role('navigation', name='Settings sections')
    expect(nav).to_be_visible(timeout=45000)
    if role == 'owner':
        view = page.get_by_role('region', name='System health', exact=True)
        expect(view.get_by_role('alert')).to_contain_text('current report')
        phase = 'connected'
        view.get_by_role('button', name='Retry').click()
        expect(view).to_contain_text('3 items need review')
        expect(view).to_contain_text('1 to under 5 GiB free')
        expect(view).to_contain_text('Verify separately')
        expect(view.get_by_role('link', name='View activity')).to_have_attribute('href', root + '/settings?tab=mcp&connect=manage')
        expect(view.get_by_role('link', name='Review sources')).to_have_attribute('href', root + '/knowledge-health?issue=sources')
        assert view.evaluate('e => e.scrollWidth <= e.clientWidth + 1')
        if folder := os.environ.get('SET_DESIGN_SCREENSHOTS'):
            Path(folder).mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(Path(folder) / ('health-' + str(width) + '.png')), animations='disabled')
        view.get_by_role('button', name='Copy summary').click()
        expect(view.get_by_role('button', name='Copied')).to_be_visible()
        summary = page.evaluate('window.copied')
        assert '2 failed' in summary and 'Verify separately' in summary
        assert all(value not in summary for value in (space, 'Robotics lab', 'example.invalid', 'extra-field-must-stay-private'))
        phase = 'partial'
        view.get_by_role('button', name='Run again').click()
        expect(view.get_by_text('Unavailable', exact=True)).to_have_count(2)
        expect(view).not_to_contain_text('8 ready')
        assert len(reads) >= 3
    else:
        expect(nav.get_by_role('button', name='System health')).to_have_count(0)
        expect(page.get_by_role('region', name='System health')).to_have_count(0)
        assert not reads
    page.goto(base + root + '/knowledge-health', wait_until='domcontentloaded')
    main = page.locator('main')
    if role == 'viewer':
        expect(main).to_contain_text('Page editing access is required', timeout=30000)
        assert not reviews
    else:
        expect(main.get_by_text('Missing [[Spare parts]]', exact=False)).to_have_count(2, timeout=30000)
        expect(main.get_by_role('link').filter(has_text='Bench setup')).to_have_attribute('href', root + '/page/links-0')
        if folder := os.environ.get('SET_DESIGN_SCREENSHOTS'):
            page.screenshot(path=str(Path(folder) / ('knowledge-' + str(width) + '.png')), animations='disabled')
        main.get_by_role('button').filter(has_text='Duplicate titles').click()
        expect(main.get_by_text('2 pages with this title', exact=False)).to_have_count(2)
        main.get_by_role('button').filter(has_text='Failed sources').click()
        expect(main.get_by_role('link').filter(has_text='Workshop notes')).to_have_attribute('href', root + '/notebook/sources-0')
        main.get_by_role('button').filter(has_text='Older pages').click()
        main.get_by_role('button', name='Next', exact=True).click()
        expect(main).to_contain_text('Handbook 27')
        age = main.get_by_label('Last updated over')
        age.select_option('180')
        expect(main).to_contain_text('Earlier edition')
        age.select_option('365')
        expect(main).to_contain_text('Nothing to review')
        assert main.evaluate('e => e.scrollWidth <= e.clientWidth + 1')
    assert not writes and not errors, (writes, errors)
    page.close()


with sync_playwright() as pw:
    for engine, width in [('chromium', 1370), ('webkit', 390)]:
        browser = getattr(pw, engine).launch()
        run(browser, width, 'owner')
        run(browser, width, 'viewer' if width < 500 else 'editor')
        browser.close()
        print('PASS', engine, 'owner health, safe copy, knowledge review, age filters and role-gated navigation')

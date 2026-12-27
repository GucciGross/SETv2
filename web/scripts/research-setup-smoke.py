"""Research preferences, destinations and report controls, with local fixtures only."""
import os
import re
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from playwright.sync_api import expect, sync_playwright

base = os.getenv('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
assert urlsplit(base).hostname in ('127.0.0.1', 'localhost')
space = '10000000-0000-4000-8000-000000000001'
root = f'{base}/app/space/{space}'
shots = os.getenv('SET_DESIGN_SCREENSHOTS')
question = 'How should we handle a shift change?'


def capture(name):
    main = page.get_by_role('main')
    assert main.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    if shots:
        Path(shots).mkdir(exist_ok=True, parents=True)
        page.evaluate('document.fonts.ready')
        page.screenshot(path=Path(shots) / (name + '.png'), animations='disabled')


def transport(route):
    req = route.request
    url = urlsplit(req.url)
    if url.netloc != urlsplit(base).netloc:
        return route.abort()
    if not url.path.startswith('/api/'):
        return route.continue_()
    if url.path.endswith('/settings') and req.method == 'PATCH':
        updates = req.post_data_json['settings']['research']
        writes.append(updates)
        if mode['reject']:
            return route.fulfill(status=503, json={})
        preferences.update(updates)
        return route.fulfill(json={'ok': True})
    if url.path.endswith('/research') and req.method == 'POST':
        starts.append(req.post_data_json)
        if len(starts) == 1:
            return route.fulfill(status=503, json={})
        return route.fulfill(json={'run': {'id': 'report'}})
    if url.path.endswith('/research') and mode['offline']:
        return route.fulfill(status=503, json={})
    if url.path.endswith('/research/report/deck'):
        pending.append(route)
        return
    if url.path.endswith('/research/report'):
        return route.fulfill(json={'run': {'id': 'report', 'status': 'finished', 'question': question, 'canManage': True,
                                         'report_md': '# Guide\n\n## Abstract\n\nRead the notes. [S1]\n\n## At work\n\n' + 'Check the log. [S1]\n\n' * 120,
                                         'created_at': '2026-01-10', 'source_count': 1, 'style': 'study',
                                         'sources': [{'id': 'one', 'ordinal': 1, 'uri': 'https://example.invalid/log', 'name': 'Log'}],
                                         'report_page_id': 'page', 'notebook_id': 'guide', 'audience': 'workspace'}})
    return route.fulfill(json={
        'user': {'id': 'test', 'name': 'Sam', 'email': 'sam@example.invalid', 'onboarding': {'welcomed': True}},
        'spaces': [{'id': space, 'name': 'Team handbook', 'kind': 'team', 'role': mode['role']}],
        'settings': {'research': preferences}, 'runs': [], 'hosts': ['handbook.example.test'],
        'notebooks': [{'id': 'guide', 'title': 'Field guide'}], 'pages': [], 'databases': [], 'subjects': [],
        'notifications': [], 'providers': [], 'members': [], 'tasks': [], 'paths': [],
    })


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('SET_BROWSER_EXECUTABLE'))
    for width in (1360, 360):
        preferences = {'style': 'study', 'maxMinutes': 17, 'firecrawlConfigured': True}
        mode = {'role': 'owner', 'reject': True, 'offline': True}
        errors, writes, pending, starts = [], [], [], []
        page = browser.new_page(viewport={'width': width, 'height': 900}, reduced_motion='reduce', service_workers='block')
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.route_web_socket('**/*', lambda socket: None)
        page.route('**/*', transport)
        page.add_init_script("""localStorage.setItem('set_token','fixture-only');
          Object.defineProperty(navigator, 'clipboard', {value:{writeText: async text => {
            if (!window.allowCopy) throw Error('No clipboard');
            window.copied = text;
          }}});""")
        main = page.get_by_role('main')
        def button(label):
            return main.get_by_role('button', name=label, exact=True)
        page.goto(root + '/settings?tab=research', wait_until='domcontentloaded')
        settings = main.get_by_role('region', name='Deep Research')
        expect(settings.get_by_label('Default report style')).to_have_value('study', timeout=45000)
        settings.get_by_text('Firecrawl · Key saved', exact=True).click()
        expect(settings.get_by_label('Replace API key')).to_have_value('')
        settings.get_by_label('Firecrawl URL').fill('https://reader.example.invalid')
        expect(settings.get_by_role('alert')).to_contain_text('removes the previous key')
        settings.get_by_label('Firecrawl URL').fill('')
        settings.get_by_text('Firecrawl · Key saved', exact=True).click()
        settings.get_by_label('Research model').fill('sample-model')
        capture(f'research-settings-{width}')
        settings.get_by_label('Template name').fill('Briefing')
        instructions = settings.get_by_label('Writing instructions')
        instructions.fill('Use short sentences.')
        button('Add template').click()
        expect(settings.get_by_role('alert')).to_contain_text('Couldn’t confirm')
        expect(instructions).to_have_value('Use short sentences.')
        mode['reject'] = False
        button('Add template').click()
        expect(button('Remove Briefing')).to_be_visible()
        assert all(set(patch) == {'templates'} for patch in writes)
        button('Save research settings').click()
        expect(settings.get_by_text('Settings saved.')).to_be_visible()
        assert writes[-1]['chatModel'] == 'sample-model' and 'templates' not in writes[-1] and 'firecrawlKey' not in writes[-1]
        page.reload(wait_until='domcontentloaded')
        button('Remove Briefing').click()
        page.get_by_role('button', name='Remove', exact=True).click()
        expect(settings.get_by_text('Template removed.')).to_be_visible()
        assert writes[-1] == {'templates': []} and preferences['maxMinutes'] == 17
        page.goto(root + '/research', wait_until='domcontentloaded')
        expect(main.get_by_label('Report style')).to_have_value('study')
        expect(main.get_by_label('Time limit')).to_have_value('17')
        expect(main.get_by_text('No research yet.')).to_have_count(0)
        expect(main.get_by_role('alert')).to_contain_text('Couldn’t load recent research')
        mode['offline'] = False
        button('Try again').click()
        expect(main.get_by_text('No research yet.')).to_be_visible()
        capture(f'research-empty-{width}')
        main.get_by_label('Research question').fill(question)
        main.get_by_label('Research destination').select_option('guide')
        expect(main.get_by_text('Workspace members with notebook access', exact=False)).to_be_visible()
        button('Copy setup link').click()
        manual = main.get_by_role('textbox', name='Setup link')
        link = manual.input_value()
        assert parse_qs(urlsplit(link).query) == {'q': [question], 'style': ['study'], 'minutes': ['17']}
        page.evaluate('window.allowCopy = true')
        button('Copy setup link').click()
        expect(main.get_by_text('Setup link copied.')).to_be_visible()
        assert page.evaluate('window.copied') == link
        page.goto(link, wait_until='domcontentloaded')
        expect(main.get_by_label('Research destination')).to_have_value('')
        expect(main.get_by_label('Research question')).to_have_value(question)
        assert not starts
        button('Start research').click()
        expect(main.get_by_role('alert')).to_contain_text('Couldn’t confirm the start')
        assert starts[0]['saveToNotebook'] is False and 'notebookId' not in starts[0]
        capture(f'research-failed-{width}')
        main.get_by_label('Research destination').select_option('guide')
        button('Start research').click()
        with page.expect_request('**/api/research/report/deck'):
            button('Create quiz').click()
        expect(button('Creating quiz…')).to_be_disabled()
        expect(button('Plain-English rewrite')).to_be_disabled()
        assert len(starts) == 2 and starts[1]['notebookId'] == 'guide'
        assert len(pending) == 1
        pending.pop().fulfill(status=503, json={})
        expect(main.get_by_role('alert')).to_contain_text('Couldn’t confirm quiz creation')
        expect(button('Create quiz')).to_be_enabled()
        main.get_by_role('link', name='Read as paper').click()
        paper = main.get_by_role('article')
        expect(paper.locator('section').first.get_by_role('link', name='[1]')).to_have_attribute('href', '#research-references')
        expect(paper.get_by_role('link', name='Log')).to_have_attribute('href', 'https://example.invalid/log')
        capture(f'research-paper-{width}')
        page.emulate_media(media='print')
        expect(button('Print / PDF')).to_be_hidden()
        assert paper.evaluate("a => a.closest('[data-scroll-root]').scrollHeight <= a.closest('[data-scroll-root]').clientHeight+1")
        assert len(re.findall(rb'/Type\s*/Page\b', page.pdf(format='A4', print_background=True))) > 2
        page.emulate_media(media='screen')
        mode['role'] = 'viewer'
        page.goto(root + '/research', wait_until='domcontentloaded')
        expect(main.get_by_text('No shared research yet.')).to_be_visible()
        expect(button('Start research')).to_have_count(0)
        assert not errors, errors
        page.close()
    browser.close()
    print('PASS research defaults, template retry and removal, private links, role checks and report actions')

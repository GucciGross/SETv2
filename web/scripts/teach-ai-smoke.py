"""Local, synthetic teaching workspace. No real screen capture, provider or approval."""
import os
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
assert urlparse(base).hostname in {'localhost', '127.0.0.1'}
space = '10000000-0000-4000-8000-000000000001'
root = f'{base}/app/space/{space}/notebooks?teach=1'
shots = os.environ.get('SET_DESIGN_SCREENSHOTS')
notebook = {'id': 'manual', 'title': 'Front desk'}
source = {'id': 'how-to', 'name': 'Shift checklist', 'kind': 'txt', 'status': 'ready'}
step = {'title': 'Review the log', 'action': 'Check the open items.', 'expected': 'A list of open items.',
        'verify': 'Compare the list with the log.', 'evidence': [{'sourceId': 'how-to', 'quote': 'Check the open items.'}]}
draft = {'id': 'skill', 'input': {'name': 'shift-handover'}, 'status': 'draft', 'content_hash': 'fixture',
         'plan': {'steps': [step], 'prerequisites': ['Access to the log'], 'description': 'Prepare the next shift handover.',
                  'outputs': ['Handover note'], 'checks': ['All open items are listed.'], 'pitfalls': [], 'gaps': []},
         'evidence': [source]}


def capture(name):
    assert main.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    if shots:
        Path(shots).mkdir(parents=True, exist_ok=True)
        page.evaluate('document.fonts.ready')
        page.screenshot(path=Path(shots) / f'{name}-{width}.png', animations='disabled')


def transport(route):
    request = route.request
    url = urlparse(request.url)
    if url.netloc != urlparse(base).netloc:
        return route.abort()
    if not url.path.startswith('/api/'):
        return route.continue_()
    if url.path.endswith('/skill-drafts'):
        if mode['offline']:
            return route.fulfill(status=503, json={'error': 'Offline'})
        if request.method == 'POST':
            if mode.pop('failed_create', False):
                return route.fulfill(status=409, json={'error': 'Check your provider.'})
            creates.append(request.post_data_json)
            return route.fulfill(status=201, json={'draft': draft})
        return route.fulfill(json={'drafts': [{'id': 'skill', 'name': 'shift-handover', 'status': 'draft' if mode['edit'] else 'approved'}] if creates else [],
                                   'canEdit': mode['edit'], 'canDemonstrate': mode['edit']})
    if url.path.endswith('/notebooks/manual'):
        reads.append(url.path)
        return route.fulfill(json={'sources': [dict(source, status='embedding' if len(reads) == 1 else 'ready')]})
    if url.path.endswith('/skill-drafts/skill') and request.method == 'GET' and not mode['edit']:
        return route.fulfill(json={'draft': dict(draft, status='approved')})
    if '/skill-drafts/' in url.path or request.method == 'POST' and url.path.endswith('/sources'):
        raise AssertionError('Opening the form must not submit or approve any work')
    return route.fulfill(json={
        'user': {'id': 'demo', 'name': 'Sam', 'email': 'sam@example.invalid', 'onboarding': {'welcomed': True}},
        'spaces': [{'id': space, 'name': 'Field guide', 'kind': 'team', 'role': 'owner' if mode['edit'] else 'viewer'}],
        'settings': {}, 'pages': [], 'notifications': [], 'notebooks': [notebook] if mode['book'] else [],
        'presets': [], 'providers': [], 'available': False, 'subjects': [], 'databases': [],
    })


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    for width in (1360, 360):
        errors, reads, creates = [], [], []
        mode = {'offline': True, 'edit': True, 'book': False}
        page = browser.new_page(service_workers='block', viewport={'width': width, 'height': 940}, reduced_motion='reduce')
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.route('**/*', transport)
        page.route_web_socket('**/*', lambda socket: None)
        page.add_init_script("localStorage.setItem('set_token','fixture-only')")
        page.goto(root, wait_until='domcontentloaded')
        main = page.get_by_role('main')
        def button(label):
            return main.get_by_role('button', name=label, exact=True)
        expect(main.get_by_role('alert')).to_contain_text('Couldn’t load skills', timeout=45000)
        expect(main.get_by_text('No skill drafts yet.')).to_have_count(0)
        mode['offline'] = False
        button('Try again').click()
        expect(main.get_by_role('link', name='Create a notebook')).to_have_attribute('href', f'/app/space/{space}/notebooks')
        expect(button('Record a demonstration')).to_have_count(0)
        capture('teach-empty')
        mode['book'] = True
        page.reload(wait_until='domcontentloaded')
        source_control = main.get_by_role('checkbox', name='Shift checklist')
        expect(source_control).to_be_disabled()
        expect(source_control).to_be_enabled(timeout=15000)
        expect(source_control).not_to_be_checked()
        assert len(reads) >= 2
        source_control.check()
        main.get_by_label('Skill name').fill('Shift handover')
        expect(main.get_by_text('shift-handover/SKILL.md')).to_be_visible()
        main.get_by_label('Goal and success criteria').fill('Prepare a note for the next shift. Include each open item.')
        main.get_by_text('MCP requirements', exact=False).first.click()
        button('Add server').click()
        main.get_by_label('Server name').fill('notes')
        create = button('Create skill draft')
        expect(create).to_be_disabled()
        main.get_by_label('Purpose').fill('Read the shift log')
        expect(create).to_be_enabled()
        expect(main.get_by_text('Creating a draft sends selected sources', exact=False)).to_be_visible()
        assert not creates
        create.scroll_into_view_if_needed()
        capture('teach-setup')
        mode['failed_create'] = True
        create.click()
        expect(main.get_by_role('alert')).to_be_in_viewport()
        expect(source_control).to_be_checked()
        expect(main.get_by_label('Skill name')).to_have_value('Shift handover')
        create.click()
        preview = main.get_by_role('article', name='shift-handover')
        expect(preview).to_be_focused()
        expect(preview.get_by_role('heading', name='shift-handover')).to_be_in_viewport()
        assert len(creates) == 1
        assert creates[0]['sourceIds'] == ['how-to'] and creates[0]['name'] == 'shift-handover'
        assert creates[0]['mcpRequirements'] == [{'server': 'notes', 'purpose': 'Read the shift log'}]
        expect(button('Approve instructions')).to_be_disabled()
        expect(button('Download Codex skill ZIP')).to_have_count(0)
        preview.get_by_text('Inspect source evidence').click()
        expect(preview.locator('blockquote')).to_contain_text(step['evidence'][0]['quote'])
        capture('teach-preview')
        mode['edit'] = False
        page.reload(wait_until='domcontentloaded')
        main.get_by_role('button', name='shift-handover', exact=False).click()
        expect(button('Download Codex skill ZIP')).to_be_enabled()
        expect(button('Create skill draft')).to_have_count(0)
        expect(button('Approve instructions')).to_have_count(0)
        expect(button('Record a demonstration')).to_have_count(0)
        assert not errors, errors
        page.close()
    browser.close()
    print('PASS skill setup, retry, indexing, explicit selection, MCP requirements, preview, review and viewer permissions')

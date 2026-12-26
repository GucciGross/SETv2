"""Check Studio player styling and access using a same-origin synthetic game."""
import os
import re
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a disposable loopback Vite server')
space = '10000000-0000-4000-8000-000000000001'
game = '40000000-0000-4000-8000-000000000001'
endpoint = f'/api/h5p/activities/{game}'
sequence = 'H5P.SortParagraphs 0.11'
cards = 'H5P.Dialogcards 1.9'
fixture = """<!doctype html>
<html data-set-h5p="true"><body><div class="h5p-content"><div class="h5p-container">
<div class="h5p-dialogcards"><div class="h5p-dialogcards-card-content">Test</div></div>
<button class="h5p-question-check-answer h5p-question-button">Check</button>
</div></div>
<script>
window.H5PIntegration = {contents: {'cid-1': {library: 'LIBRARY'}}};
document.querySelector('button').onclick = event => event.target.dataset.checked = 'yes';
window.addEventListener('load', () => {
  parent.postMessage({source: 'set-h5p', nonce: 'fixture-only', type: 'ready', canResume: !'LIBRARY'.includes('Unknown')}, location.origin);
});
</script></body></html>"""


def add_to_path(page, studio, writes):
    # The author has already tested the draft. Publishing alone touches
    # neither the path nor its assignment.
    studio.get_by_role('button', name='Publish saved draft').press('Enter')
    place = studio.get_by_role('button', name='Add to learning path')
    expect(place).to_be_enabled()
    assert not writes
    place.press('Enter')
    dialog = page.get_by_role('dialog')
    expect(dialog).to_have_accessible_name('Add to learning path')
    search = dialog.get_by_role('searchbox')
    expect(dialog.get_by_role('listitem')).to_have_count(1)
    search.fill('no such path')
    expect(dialog.get_by_text('No matching paths.', exact=False)).to_be_visible()
    dialog.get_by_role('button', name='Clear search').click()
    expect(search).to_have_value('')
    dialog.get_by_role('button', name='Add to Lending').click()
    expect(dialog.get_by_role('alert')).to_contain_text('Couldn’t confirm the change')
    dialog.get_by_role('button', name='Retry adding to Lending').press('Enter')
    expect(dialog).to_have_accessible_name('Added to learning path')
    link = dialog.get_by_role('link', name='Open learning path')
    expect(link).to_be_focused()
    expect(link).to_have_attribute('href', f'/app/space/{space}/paths#{course}')
    assert dialog.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    page.keyboard.press('Escape')
    expect(place).to_be_focused()
    place.click()
    expect(dialog.get_by_role('link', name='Open Lending')).to_be_visible()
    expect(dialog.get_by_role('button', name='Add to Lending')).to_have_count(0)
    search.fill('stale')
    expect(dialog.get_by_role('alert')).to_contain_text('The publication changed')
    expect(dialog.get_by_role('button', name='Review activity')).to_be_focused()
    assert writes == [dict(kind='path', id=course, expectedPublishedRevision=1)] * 2


course = '20000000-0000-4000-8000-000000000001'


def review_cards(page, studio, source, publication):
    # The original came from an agent. No excerpt from a previous successful
    # request may stay on screen when access changes on the next one.
    page.reload(wait_until='domcontentloaded')
    status = studio.get_by_role('complementary', name='Card source')
    expect(status).to_contain_text('Source changed')
    updates = status.get_by_role('button', name='Watch changes')
    updates.press('Enter')
    watch = page.get_by_role('dialog', name='Page updates')
    expect(watch).to_contain_text('Couldn’t check agent access.')
    source['ready'] = True
    watch.get_by_role('button', name='Retry', exact=True).click()
    expect(watch.get_by_role('button', name='Connect and watch')).to_be_enabled()
    expect(watch).to_contain_text('can’t edit pages or approve requests')
    assert watch.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    page.keyboard.press('Escape')
    expect(updates).to_be_focused()
    publish = studio.get_by_role('button', name='Publish saved draft')
    publish.press('Enter')
    modal = page.get_by_role('dialog', name='Review before publishing')
    expect(modal).to_contain_text('Use the blue tray.')
    expect(modal.locator('h2')).to_be_focused()
    assert modal.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    page.keyboard.press('Escape')
    expect(publish).to_be_focused()
    assert not publication

    source['status'] = 403
    publish.click()
    expect(modal.get_by_role('alert')).to_contain_text('no longer accessible')
    expect(modal).not_to_contain_text('blue tray')
    expect(modal.get_by_role('button', name='Start separate draft')).to_have_count(0)
    source['status'] = 200
    modal.get_by_role('button', name='Retry check').press('Enter')
    modal.get_by_role('button', name='Start separate draft').click()
    form = page.get_by_role('form', name='Make recall cards')
    expect(form.get_by_role('textbox', name='Answer 1')).to_have_value('Use the blue tray.')
    form.get_by_role('button', name='Cancel').click()
    expect(status).to_contain_text('Source changed')
    assert not publication
    publish.press('Enter')
    modal.get_by_role('button', name='Publish saved cards').press('Enter')
    expect(studio.get_by_role('button', name='Add to learning path')).to_be_visible()
    assert publication == [dict(expectedRevision=1, expectedSource=dict(
        source=dict(kind='page', id=course), revision='b' * 64))]
    expect(status).to_contain_text('Source unchanged since publishing')
    status.get_by_role('button', name='Review source').click()
    reviewed = page.get_by_role('dialog', name='Card source')
    reviewed.get_by_text('Source revision', exact=True).click()
    expect(reviewed).to_contain_text('At publication · Revision 1')
    expect(reviewed.locator('code')).to_have_text(['a' * 64, 'b' * 64])
    page.keyboard.press('Escape')
    source['revision'] = 'c' * 64
    status.get_by_role('button', name='Review source').click()
    expect(reviewed).to_contain_text('The source changed.')
    expect(status).to_contain_text('Source changed')
    page.keyboard.press('Escape')


def exercise(browser, mobile, role, library):
    editor = role == 'editor'
    page = browser.new_page(viewport={'width': 320 if mobile else 1280, 'height': 844},
                            has_touch=mobile, is_mobile=mobile, reduced_motion='reduce', service_workers='block')
    page.add_init_script("localStorage.setItem('set_token', 'fixture-only')")
    page.route_web_socket('**/*', lambda socket: None)
    launches, errors, pending = [], [], []
    revisions, scores, writes = [], [], []
    source, publication = {}, []
    original = dict(kind='page', id=course, title='Returns', revision='a' * 64, releaseId=None)
    page.on('pageerror', lambda error: errors.append(str(error)))

    def transport(route):
        req, url = route.request, urlparse(route.request.url)
        if url.netloc != urlparse(base).netloc:
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.continue_()
        if url.path == f'/api/spaces/{space}/mcp/reading-list':
            assert editor and source and req.method == 'GET'
            assert parse_qs(url.query) == {'refs': ['page:' + course]}
            if not source.get('ready'):
                return route.fulfill(status=503)
            return route.fulfill(json=dict(copilot='setup', mcp='enabled', clients=[],
                sources=[dict(kind='page', id=course, approved=False)], localSearch=dict(agents=[], canConnect=True)))
        if url.path == f'/api/spaces/{space}/h5p/card-source':
            assert editor and source and req.method == 'GET'
            assert parse_qs(url.query) == {'kind': ['page'], 'id': [course]}
            if source['status'] != 200:
                return route.fulfill(status=source['status'], json={'error': 'Denied'})
            return route.fulfill(json=dict(origin={**original, 'revision': source.get('revision', 'b' * 64)}, truncated=False,
                excerpt='Use the blue tray.', cards=[dict(question='Which tray?', answer='Use the blue tray.')]))
        if url.path == endpoint + '/publish' and req.method == 'POST':
            assert editor
            if source:
                publication.append(req.post_data_json)
            else:
                assert req.post_data_json == {'expectedRevision': 1}
            return route.fulfill(json={'activity': {
                'id': game, 'spaceId': space, 'title': 'Desk handover', 'library': library, 'canEdit': True,
                'draftRevision': 1, 'publishedRevision': 1, 'hasUnpublishedChanges': False,
                **({'cardSource': original, 'publishedSourceRevision': 'b' * 64} if source else {}),
            }})
        if url.path == f'/api/spaces/{space}/h5p/activities/{game}/paths':
            assert editor and req.method == 'GET'
            term = parse_qs(url.query).get('search', [''])[0]
            rows = [] if term else [dict(pathId=course, title='Lending', createdAt='2026-03-05T16:32:00Z',
                                          attached=bool(writes), lessonCount=3)]
            return route.fulfill(json={'paths': rows, 'publishedRevision': 2 if term == 'stale' else 1})
        if url.path == endpoint + '/placements':
            assert editor and req.method == 'PUT'
            writes.append(req.post_data_json)
            if len(writes) == 1:
                return route.fulfill(status=503, json={'error': 'Lost reply'})
            return route.fulfill(json={'ok': True})
        if url.path == endpoint + '/launch' and req.method == 'POST':
            launches.append(req.post_data_json)
            return route.fulfill(json={'url': '/api/fixture-frame', 'nonce': 'fixture-only',
                                       'recallCards': library == cards and not editor,
                                       'expiresAt': (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat()})
        if req.method != 'GET':
            errors.append((req.method, url.path))
            return route.fulfill(status=403, json={'error': 'Unexpected write'})
        if url.path == '/api/fixture-frame':
            return route.fulfill(content_type='text/html', body=fixture.replace('LIBRARY', library))
        if url.path == endpoint + '/revisions':
            assert editor
            revisions.append(True)
            if len(revisions) == 1:
                return route.fulfill(status=503)
            return route.fulfill(json={'revisions': [dict(title='Desk handover', revision=1, author='Pat',
                                                          created_at='2026-01-02T13:30:00Z')]})
        if url.path == endpoint + '/results':
            scores.append(True)
            if len(scores) == 1:
                pending.append(route)
                return page.evaluate('window.scoresRequested = true')
            return route.fulfill(json={'results': [] if len(scores) == 2 else [
                dict(learner='Pat', revision=1, score=3, max_score=4, updated_at='2026-01-02T13:30:00Z')]})
        if url.path == endpoint:
            return route.fulfill(json={'activity': {
                'id': game, 'spaceId': space, 'title': 'Desk handover', 'library': library, 'canEdit': editor,
                'draftRevision': 1, 'publishedRevision': None if editor else 1, 'hasUnpublishedChanges': editor,
                **({'cardSource': original} if source else {}),
                'sourcePath': {'id': 'original-path', 'changed': True},
                'builder': {'name': 'Fixture model', 'assisted': False,
                            'review': {'status': 'flagged', 'reason': 'unsupported_rule', 'item': 2}},
            }})
        route.fulfill(json={
            'user': {'id': 'tester', 'name': 'Tester', 'email': 'tester@example.invalid',
                     'onboarding': {'welcomed': True}, 'mascot': {'enabled': False}},
            'spaces': [{'id': space, 'name': 'Library', 'kind': 'team', 'role': role}],
            'settings': {'surfaces': {'paths': True}}, 'paths': [], 'pages': [], 'members': [], 'tasks': [],
            'activities': [], 'databases': [], 'notebooks': [], 'subjects': [], 'notifications': [],
            'providers': [], 'presets': [], 'available': False, 'agents': {'set_guide': {'name': 'set_guide'}},
        })

    # A viewer following an editor's preview URL must still launch only the published revision.
    page.route('**/*', transport)
    page.goto(base + f'/app/space/{space}/h5p/{game}?preview=1', wait_until='domcontentloaded', timeout=60000)
    heading = page.get_by_role('heading', name='Desk handover')
    expect(heading).to_be_visible(timeout=60000)
    studio = page.get_by_role('region', name='Desk handover', exact=True)
    expect(page.get_by_role('main')).to_have_count(1)
    preview = studio.get_by_role('button', name='Preview draft')
    edit = studio.get_by_role('button', name='Edit', exact=True)
    publish = studio.get_by_role('button', name='Publish saved draft')
    if editor:
        expect(preview).to_have_attribute('aria-pressed', 'true')
        expect(edit).to_be_enabled()
        expect(publish).to_be_enabled()
        report = studio.get_by_role('complementary', name='Game review')
        expect(report).to_contain_text('flagged item 2')
        expect(report).to_contain_text('an unsupported rule')
        expect(report).to_contain_text('source lessons have changed')
        expect(report.get_by_role('link')).to_have_attribute('href', f'/app/space/{space}/paths#original-path')
    else:
        expect(studio).not_to_contain_text(re.compile(r'\bdraft\b', re.I))
        expect(studio.get_by_role('complementary', name='Game review')).to_have_count(0)
        expect(studio.get_by_role('button', name='Published activity')).to_have_attribute('aria-pressed', 'true')
        for control in (preview, edit, publish):
            expect(control).to_have_count(0)

    frame = studio.locator('iframe[title="Play Desk handover"]')
    player = frame.content_frame
    check = player.get_by_role('button', name='Check')
    expect(check).to_be_visible()
    expect(studio.get_by_text('Loading interactive content…')).to_have_count(0)
    expect(studio.get_by_text('This activity can’t save your place.', exact=False)).to_have_count(int('Unknown' in library))
    assert launches and all(body == {'mode': 'preview' if editor else 'play'} for body in launches)
    count = len(launches)
    check.press('Enter')
    expect(check).to_have_attribute('data-checked', 'yes')
    if editor:
        phone = studio.get_by_role('button', name='Phone-width preview')
        phone.press('Enter')
        expect(phone).to_have_attribute('aria-pressed', 'true')
    if editor or mobile:
        assert 0 < frame.bounding_box()['width'] <= 375
    for document in (studio, player.locator('html')):
        assert document.evaluate('el => el.scrollWidth <= el.clientWidth + 1')

    if library == cards:
        expect(player.locator('html')).to_have_attribute('data-set-game', 'cards')
        expect(player.locator('[data-set-recall]')).to_have_count(int(not editor))
        if not editor:
            face = player.locator('.h5p-dialogcards-card-content')
            expect(face).to_have_css('background-color', 'rgb(255, 241, 214)')
            face.evaluate("el => el.classList.add('h5p-dialogcards-turned')")
            expect(face).to_have_css('background-color', 'rgb(21, 30, 53)')
    for light in (True, False):
        page.evaluate("value => document.documentElement.classList.toggle('light', value)", light)
        if library == sequence:
            expect(player.locator('html')).to_have_attribute('data-set-game', 'sequence')
            page.wait_for_function("""() => {
              const root = document.querySelector('iframe[title="Play Desk handover"]').contentDocument.documentElement;
              const text = el => getComputedStyle(el).getPropertyValue('--set-text').trim();
              return !!text(root) && text(root) === text(document.documentElement);
            }""", timeout=5000)
        elif library != cards:
            expect(player.locator('[data-set-game]')).to_have_count(0)
        expect(check).to_have_attribute('data-checked', 'yes')
    if editor:
        studio.get_by_role('button', name='Revisions').click()
        expect(studio.get_by_text('Save a draft to create', exact=False)).to_have_count(0)
        studio.get_by_role('button', name='Retry', exact=True).click()
        expect(studio.get_by_role('heading', name='Revision 1 · Desk handover')).to_be_visible()
        expect(studio.get_by_role('button', name='Restore as draft')).to_be_disabled()
    else:
        expect(studio.get_by_role('button', name='Revisions')).to_have_count(0)
    studio.get_by_role('button', name='Practice results').click()
    results = studio.get_by_role('region', name='Practice results')
    expect(results.get_by_text('Loading scores…')).to_be_visible()
    expect(results.get_by_text('No scores yet.', exact=False)).to_have_count(0)
    page.wait_for_function('() => window.scoresRequested')
    pending.pop().fulfill(status=503)
    results.get_by_role('button', name='Retry', exact=True).click()
    expect(results.get_by_text('No scores yet.', exact=False)).to_be_visible()
    results.get_by_role('button', name='Refresh results').click()
    expect(results.get_by_text('3 / 4')).to_be_visible()
    expect(results.get_by_text('Pat', exact=False)).to_have_count(int(editor))
    assert len(launches) == count and not errors, (launches, errors)
    expect(studio.get_by_role('button', name='Add to learning path')).to_have_count(0)
    if editor and library == cards:
        add_to_path(page, studio, writes)
        source['status'] = 200
        review_cards(page, studio, source, publication)
    assert not errors, errors
    page.close()


with sync_playwright() as p:
    for engine in [p.chromium, p.webkit]:
        executable = os.environ.get('SET_BROWSER_EXECUTABLE') if engine.name == 'chromium' else None
        browser = engine.launch(executable_path=executable)
        for role, library in [('editor', sequence), ('viewer', sequence), ('viewer', 'H5P.Unknown 1.0'),
                              ('editor', cards), ('viewer', cards)]:
            exercise(browser, engine.name == 'webkit', role, library)
        browser.close()
        print('PASS', engine.name, 'Studio preview, publication, path placement, retries, theme changes and phone width')

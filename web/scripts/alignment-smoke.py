"""Exercise alignment and owner review in Chromium with synthetic HTTP and no server writes."""
import os
from pathlib import Path
from urllib.parse import quote, urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
assert urlparse(base).hostname in ('localhost', '127.0.0.1')
space, user, path_a, path_b, release, other, source, edition, copy, quiz, game, replacement, cards, audio, guide = [
    f'20000000-0000-4000-8000-{i:012}' for i in range(15)]
root = f'/app/space/{space}/paths'
endpoint = f'/api/spaces/{space}/alignment'
empty = dict(submitted=0, eligible=0, total=0, correct=0, missed=0)
first = dict(releaseId=release, pathId=path_a, pageId=source, editionId=edition, title='Returns',
             approvedAt='2026-06-07T15:00:00Z', workingCopy=True, agentReady=True, onboardViewers=True,
             assigned=5, acknowledged=4, assessed=True, delayed=empty,
             immediate=dict(submitted=2, eligible=5, correct=3, total=4, missed=1))
second = dict(first, releaseId=other, pathId=path_b, title='Special orders', assigned=0, acknowledged=0,
              workingCopy=False, agentReady=False, onboardViewers=False, assessed=False, immediate=empty)
paused = dict(releaseId=release, pathId=path_a, kind='page', id=copy, title='Counter guide', reason='Old timing')
held = [paused, dict(paused, pathId=path_b, releaseId=other), dict(paused, kind='quiz', id=quiz, title='Cart quiz'),
        dict(paused, kind='activity', id=game, title='Cart game'),
        dict(paused, kind='flashcards', id=cards, title='Cart cards'),
        dict(paused, kind='audio', id=audio, title='Cart audio'),
        dict(paused, kind='studyguide', id=guide, title='Cart notes')]
study = {cards: dict(kind='flashcards', cards=[dict(front='Where?', back='Cart A')]),
         audio: dict(kind='audio', segments=[dict(speaker='Host', text='Cart A')]),
         guide: dict(kind='studyguide', markdown='Cart A')}
item = dict(question='Which cart?', options=['Cart A', 'Cart B'], answerIndex=0)
target = f'{release}/page/{copy}'


def exercise(browser, role):
    page = browser.new_page(viewport={'width': 320 if role == 'owner' else 1440, 'height': 860},
                            reduced_motion='reduce', service_workers='block')
    page.add_init_script("localStorage.setItem('set_token', 'fixture-only')")
    page.route_web_socket('**/*', lambda _: None)
    errors, reads, details, writes = [], [], [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    failed, corrected, stale = role == 'owner', False, False
    materials = held.copy()
    waiting, delayed = False, []

    def transport(route):
        req, url = route.request, urlparse(route.request.url)
        if url.netloc != urlparse(base).netloc:
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.continue_()
        if url.path == endpoint and req.method == 'GET':
            reads.append(url.path)
            if waiting:
                delayed.append(route)
                return
            if failed:
                return route.fulfill(status=503, json={'error': 'Unavailable'})
            return route.fulfill(json=dict(
                canApprove=role == 'owner', procedures=[first, second], materials=materials, truncated=True,
                pending=[dict(id='proposal', title='Returns', pathId=path_a, author='Editor')],
                conflicts=[dict(pathId=path_a, title='Returns', otherPathId=path_b,
                                otherTitle='Special orders', reason='Different deadlines')]))
        if url.path == endpoint + '/' + release + '/guidance' and req.method == 'GET':
            return route.fulfill(json=dict(byId=True, byTitle=role == 'owner'))
        if url.path.startswith(endpoint + '/') and role == 'owner':
            key = url.path[len(endpoint) + 1:]
            if req.method == 'GET':
                details.append(key)
                data = dict(digest=('b' if stale else 'a') * 64, approved='Use cart B after 24 hours.',
                            material='Cart B' if corrected else 'Cart A', instruction='Check the cart.',
                            action='restore' if corrected else None)
                if key.endswith(quiz):
                    data.update(quiz=[item], action='restore')
                if key.split('/')[-1] in study:
                    data.update(study=study[key.split('/')[-1]], action='restore')
                if key.endswith(game):
                    data.update(action='retire')
                return route.fulfill(json=data)
            if req.method == 'POST':
                writes.append((key, req.post_data_json))
                if key == target and not stale:
                    return route.fulfill(status=409, json={'error': 'The saved copy changed.'})
                if key.endswith(quiz) and sum(k == key for k, _ in writes) == 1:
                    return route.fulfill(status=503, json={'error': 'Response lost'})
                materials[:] = [m for m in materials if key != '/'.join((m['releaseId'], m['kind'], m['id']))]
                replacing = 'study' in req.post_data_json or key.endswith(quiz)
                return route.fulfill(json=dict(ok=True, replacementId=replacement) if replacing else dict(ok=True))
        if req.method != 'GET' or url.path.startswith(endpoint):
            errors.append((req.method, url.path))
            return route.fulfill(status=403, json={'error': 'Unexpected request'})
        if url.path.endswith(f'/procedure-tasks/{release}/report'):
            return route.fulfill(json=dict(report=dict(assigned=5, acknowledged=4, checks=[])))
        route.fulfill(json={
            'user': dict(id=user, name='Reader', email='reader@example.invalid',
                         onboarding={'welcomed': True}, mascot={'enabled': False}),
            'spaces': [dict(id=space, name='Workspace', kind='team', role=role, permissions=['paths'])],
            'settings': {'surfaces': {'paths': True}}, 'paths': [], 'drafts': [], 'tasks': [],
            'pages': [], 'members': [], 'activities': [], 'databases': [], 'notebooks': [], 'subjects': [],
            'providers': [], 'presets': [], 'available': False, 'notifications': [],
            'agents': {'set_guide': {'name': 'set_guide'}},
        })

    def capture(name):
        assert page.locator('.set-view').evaluate('el => el.scrollWidth <= el.clientWidth + 1')
        if os.getenv('SET_DESIGN_SCREENSHOTS'):
            folder = Path(os.environ['SET_DESIGN_SCREENSHOTS'])
            folder.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(folder / f'alignment-{role}-{name}.png'))

    def decide(label):
        button(label).click()
        page.get_by_role('dialog').get_by_role('button', name=label, exact=True).click()

    page.route('**/*', transport)
    link = lambda label: page.get_by_role('link', name=label)
    button = lambda label: page.get_by_role('button', name=label, exact=True)
    forged = '?alignment=materials&review=' + quote(target, safe='')
    page.goto(base + root + (forged if role == 'viewer' else ''), wait_until='domcontentloaded')
    expect(page.get_by_role('heading', name='Learning Paths')).to_be_visible(timeout=60000)
    if role == 'viewer':
        expect(link('Alignment overview')).to_have_count(0)
        assert not reads and not details and not writes and not errors
        page.close()
        return
    link('Alignment overview').press('Enter')
    if failed:
        expect(page.get_by_text('Could not load procedures.', exact=False)).to_be_visible()
        capture('failed')
        failed, waiting = False, True
        with page.expect_request(lambda req: urlparse(req.url).path == endpoint):
            button('Retry').click()
        expect(page.get_by_text('Checking approved procedures…')).to_be_visible()
        capture('loading')
        waiting = False
        assert len(delayed) == 1
        delayed.pop().fulfill(json=dict(canApprove=True, procedures=[], materials=[],
                                        pending=[], conflicts=[], truncated=False))
        expect(page.get_by_text('No approved procedures yet.', exact=False)).to_be_visible()
        expect(link('Open Learning Paths')).to_have_attribute('href', root)
        expect(page.get_by_text('How scores work')).to_have_count(0)
        capture('empty')
        button('Refresh').click()
    row = page.get_by_role('article', name='Returns')
    for text in ['4 of 5', '3 of 4 correct', '2 of 5 submitted', '1 missed', 'Not due yet', 'Available']:
        expect(row.get_by_text(text, exact=True)).to_be_visible()
    expect(page.get_by_text('Withheld', exact=True)).to_be_visible()
    expect(page.get_by_text('Other conflicts may exist.', exact=False)).to_be_visible()
    expect(link('Live edit differs')).to_have_attribute('href', f'/app/space/{space}/page/{source}')
    scoring = page.get_by_text('How scores work', exact=True)
    rules = page.get_by_text('Scores use the first submission', exact=False)
    expect(rules).not_to_be_visible()
    expect(row.get_by_role('link', name='Follow up on Returns')).to_be_visible()
    capture('overview')
    scoring.press('Enter')
    expect(rules).to_be_visible()
    scoring.press('Enter')
    expect(rules).not_to_be_visible()
    row.get_by_role('button', name='View report for Returns').click()
    expect(row.get_by_text('4 of 5 acknowledged')).to_be_visible()
    lookup = 'Title and ID both returned' if role == 'owner' else 'Only the ID returned'
    expect(row.get_by_text(lookup, exact=False)).to_be_visible()
    row.get_by_role('button', name='Check again').click()
    expect(row.get_by_text(lookup, exact=False)).to_be_visible()
    link('Pending decisions').click()
    expect(link('Review proposal' if role == 'owner' else 'View proposal')).to_have_attribute('href', root + '?procedure=' + path_a)
    link('Conflicts').click()
    expect(link('Approved edition')).to_have_count(2)
    expect(page.get_by_text('Different deadlines')).to_be_visible()
    link('Paused materials').click()
    expect(link('Open page')).to_have_count(2)
    capture('materials')
    search = page.get_by_role('searchbox', name='Filter paused materials')
    search.fill('not in these results')
    expect(page.get_by_text('No matches.', exact=False)).to_be_visible()
    button('Clear filter').press('Enter')
    expect(search).to_be_focused()
    expect(link('Open page')).to_have_count(2)
    if role == 'editor':
        expect(link('Review Counter guide')).to_have_count(0)
        page.goto(base + root + forged, wait_until='domcontentloaded')
        expect(page.get_by_text('This review is unavailable.', exact=False)).to_be_visible()
        assert not details and not writes
    else:
        link('Review Counter guide for Returns').click()
        expect(page.get_by_text('Cart A', exact=True)).to_be_visible()
        expect(button('Restore page')).to_have_count(0)
        corrected = True
        button('Recheck saved changes').click()
        expect(page.get_by_text('Cart B', exact=True)).to_be_visible()
        button('Restore page').press('Enter')
        page.get_by_role('dialog').get_by_role('button', name='Cancel').click()
        expect(button('Restore page')).to_be_focused()
        assert not writes
        decide('Restore page')
        expect(page.get_by_text('The saved copy changed.')).to_be_focused()
        expect(button('Restore page')).to_have_count(0)
        stale = True
        button('Recheck saved changes').click()
        decide('Restore page')
        expect(page.get_by_text('Restoration approved', exact=False)).to_be_visible()
        assert writes == [(target, dict(digest=char * 64, action='restore')) for char in 'ab']
        link('Back to paused materials').click()
        expect(link('Review Counter guide')).to_have_count(1)
        link('Review Cart quiz').click()
        expect(button('Create replacement quiz')).to_be_disabled()
        page.get_by_label('Choice 2 is correct').check()
        capture('quiz')
        decide('Create replacement quiz')
        expect(page.get_by_label('Choice 2 is correct')).to_be_disabled()
        button('Retry decision').click()
        expect(link('Open replacement quiz')).to_have_attribute('href', f'/app/space/{space}/notebook/none/deck/{replacement}')
        assert writes[-1] == writes[-2] == (f'{release}/quiz/{quiz}', dict(
            digest='b' * 64, action='restore', quiz=[dict(item, answerIndex=1)]))
        link('Back to paused materials').click()
        link('Review Cart game').click()
        expect(link('Open in H5P Studio')).to_be_visible()
        decide('Close review')
        expect(page.get_by_text('Review closed.', exact=False)).to_be_visible()
        assert len(writes) == 5 and writes[-1] == (f'{release}/activity/{game}', dict(digest='b' * 64, action='retire'))
        for title, field, uid, result in [
            ('Cart cards', 'Card 1 · Back', cards, dict(kind='flashcards', cards=[dict(front='Where?', back='Cart B')])),
            ('Cart audio', '1. Host', audio, dict(kind='audio', segments=[dict(speaker='Host', text='Cart B')])),
            ('Cart notes', 'Study guide in Markdown', guide, None),
        ]:
            link('Back to paused materials').click()
            link('Review ' + title).click()
            expect(button('Create replacement')).to_be_disabled()
            page.get_by_label(field).fill('Cart B')
            expect(button('Create replacement')).to_be_enabled()
            capture(study[uid]['kind'])
            key = f"{release}/{study[uid]['kind']}/{uid}"
            if result:
                decide('Create replacement')
                expect(link('Open replacement')).to_have_attribute('href', f'/app/space/{space}/notebook/none/deck/{replacement}')
                assert writes[-1] == (key, dict(digest='b' * 64, action='restore', study=result))
            else:
                decide('Retire without replacement')
                expect(page.get_by_text('Review closed.', exact=False)).to_be_visible()
                assert writes[-1] == (key, dict(digest='b' * 64, action='retire'))
        assert len(writes) == 8
    assert not errors, errors
    page.close()


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('SET_BROWSER_EXECUTABLE'))
    for role in ['viewer', 'editor', 'owner']:
        exercise(browser, role)
    browser.close()
    print('PASS alignment roles, evidence, conflicts, restoration, quiz, cards, audio, study guide, retries and retirement')

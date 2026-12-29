"""Exercise Home, release mastery, study material and follow-up with fictional HTTP responses."""
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
assert urlparse(base).hostname in ('localhost', '127.0.0.1')
space, user, path, release, edition, guide, course, peer, version, quiz, old, card = [
    f'30000000-0000-4000-8000-{i:012}' for i in range(12)]
root = f'/app/space/{space}'
api = f'/api/spaces/{space}'
roster = f'{api}/alignment/{release}/learners'
link = f'{root}/paths?alignment&learners={release}'
now = datetime.now(timezone.utc)


def at(hours):
    return (now + timedelta(hours=hours)).isoformat()


def checks(age):
    stages = [('immediate', 0, 48), ('practice', 48, 156), ('delayed', 156, 180)]
    return [dict(stage=stage, opensAt=at(start-age), closesAt=at(end-age),
                 state='missed' if age >= end else ('open' if age >= start else 'upcoming'))
            for stage, start, end in stages]


def exercise(browser, role, width):
    page = browser.new_page(viewport={'width': width, 'height': 920}, reduced_motion='reduce', service_workers='block')
    page.set_default_timeout(10000)
    theme = 'dark' if width < 400 else 'light'
    page.add_init_script(f"""localStorage.setItem('set_token','fixture-only');
        localStorage.setItem('set_theme','{theme}');""")
    page.route_web_socket('**/*', lambda _: None)
    errors, writes, reads = [], [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    details = dict(releaseId=release, pathId=path, title='Returns at closing', editionId=edition,
                   number=3, assessed=True, approvedAt=at(-240))
    learner = dict(userId=user, role='viewer', name='Erin Harper', assignedAt=at(-160),
                   acknowledgedAt=at(-159), checks=checks(160))
    learner['checks'][0].update(state='done', correct=1, total=3, submittedAt=at(-158))
    waiting = dict(userId=guide, role='viewer', name='Maya Rivera', assignedAt=at(-24),
                   acknowledgedAt=None, checks=checks(24))
    missing = dict(userId=peer, role='viewer', name='Morgan Chen', assignedAt=None,
                   acknowledgedAt=None, checks=[], version=version)
    learners = [learner, waiting]
    if role == 'owner':
        learners.append(missing)
    task = dict(details, active=True, assignedAt=learner['assignedAt'], acknowledgedAt=learner['acknowledgedAt'],
                checks=learner['checks'])
    tasks = [task, dict(task, releaseId=old, active=False, title='Outdated returns', checks=[])]
    retired = False
    guide_open = False
    fail = False

    def transport(route):
        req, url = route.request, urlparse(route.request.url)
        if url.netloc != urlparse(base).netloc:
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.continue_()
        if url.path == api + '/graph':
            return route.fulfill(json=dict(nodes=[dict(id=guide, title='Returns at closing', icon=None)], edges=[]))
        if url.path == api + '/mastery':
            evidence = dict(releaseId=release, editionId=edition, number=3, assigned=True, assessed=True,
                            acknowledged=True, immediate=dict(correct=1, total=3), delayed=None)
            history = dict(lessons=1, cards=3, checkpoints=1, quizzes=1, bestRatio=1,
                           releases=1, acknowledged=1, mastered=1)
            return route.fulfill(json=dict(mastery={guide: dict(state='decaying', source='procedure',
                signals=dict(procedure=evidence), history=history)}))
        if url.path == api + '/procedure-tasks':
            if fail:
                return route.fulfill(status=503, json=dict(error='Try later'))
            return route.fulfill(json=dict(tasks=tasks, serverTime=at(0)))
        if url.path == api + '/procedure-tasks/' + release:
            return route.fulfill(json=dict(task=dict(task, form=dict(stage='delayed', items=[
                dict(question='Where do the returns go?', options=['Cart A', 'Cart B'])]))))
        if url.path == api + '/mytasks':
            training = dict(rule=course, pathId=path, editionId=course, title='Opening checklist',
                            cycle=2, due=at(26), quiz=quiz, passed=False, score=None,
                            lessonsDone=2, lessonCount=2, number=2)
            training['pass'] = 80
            return route.fulfill(json=dict(paths=[], started=[], tasks=[], completedToday=0, training=[training]))
        if url.path == roster:
            if req.method == 'POST':
                writes.append(req.post_data_json)
                if len(writes) == 1:
                    return route.fulfill(status=503, json=dict(error='Lost response'))
                missing.update(assignedAt=at(0), checks=checks(0), version=None)
                return route.fulfill(json=dict(added=0, unchanged=1))
            reads.append(role)
            return route.fulfill(json=dict(release=details, canAssign=role == 'owner', learners=learners, serverTime=at(0)))
        if url.path in (f'/api/decks/{card}', f'/api/decks/{guide}'):
            if retired:
                return route.fulfill(status=404, json=dict(error='Deck not found'))
            deck = dict(id=card, space_id=space, title='Before opening', kind='flashcards',
                        items=dict(cards=[dict(front='Which cart?', back='Cart A')]))
            if guide_open:
                deck.update(id=guide, kind='studyguide', items=dict(markdown='Read the label for **Cart A**.'))
            return route.fulfill(json=dict(deck=deck, reviews=[], attempts=[]))
        if url.path == f'/api/decks/{card}/review':
            assert req.post_data_json == dict(itemIndex=0, grade=2)
            return route.fulfill(status=409, json=dict(error='Retired'))
        return route.fulfill(json={
            'user': dict(id=user, name='Alex Morgan', email='learner@example.invalid',
                         onboarding={'welcomed': True}, mascot={'enabled': False}),
            'spaces': [dict(id=space, name='Field guide', kind='team', role=role)],
            'settings': {'surfaces': {'paths': True}}, 'paths': [], 'drafts': [], 'tasks': [],
            'pages': [], 'members': [], 'activities': [], 'databases': [], 'notebooks': [], 'subjects': [],
            'providers': [], 'presets': [], 'available': False, 'notifications': [],
            'agents': {'set_guide': {'name': 'set_guide'}}, 'output': 'pages: 3 notebooks: 0 databases: 0',
        })

    def capture(label):
        expect(page.locator('.set-view')).to_be_visible()
        assert page.locator('.set-view').evaluate('el => el.scrollWidth <= el.clientWidth + 1'), (label, width)
        if os.environ.get('SET_DESIGN_SCREENSHOTS'):
            folder = Path(os.environ['SET_DESIGN_SCREENSHOTS'])
            folder.mkdir(parents=True, exist_ok=True)
            page.evaluate('document.fonts.ready')
            page.screenshot(path=str(folder / f'work-{role}-{width}-{label}.png'), animations='disabled')

    page.route('**/*', transport)
    button = lambda name: page.get_by_role('button', name=name, exact=True)
    if role == 'viewer':
        page.goto(base + root, wait_until='domcontentloaded')
        required = page.get_by_role('region', name='Next required task')
        expect(required).to_contain_text('Day seven check', timeout=60000)
        expect(required).to_contain_text('Closes')
        expect(page.get_by_role('region', name='Also required')).to_contain_text('Opening checklist')
        expect(page.get_by_role('region', name='Missed checks')).to_contain_text('Day two practice')
        expect(page.get_by_text('Outdated returns')).to_have_count(0)
        expect(page.get_by_role('link', name='Team follow-up')).to_have_count(0)
        capture('home')
        required.get_by_role('link', name='Start check').press('Enter')
        expect(page).to_have_url(base + root + '/tasks?release=' + release)
        expect(page.get_by_role('radio', name='Cart B')).to_be_visible()
        page.get_by_role('link', name='Back to My Tasks', exact=True).press('Enter')
        expect(page).to_have_url(base + root + '/tasks')
        expect(page.get_by_role('link', name='Open exam')).to_have_attribute('href', root + '/notebook/none/deck/' + quiz)
        page.goto(base + link)
        expect(page.get_by_role('heading', name='Learning Paths')).to_be_visible()
        assert not reads and not writes
        fail = True
        page.goto(base + root)
        expect(page.get_by_text('Couldn’t load procedure updates.', exact=False)).to_be_visible()
        fail = False
        button('Retry').click()
        expect(required).to_contain_text('Returns at closing')
        page.goto(base + root + '/notebook/none/deck/' + card)
        page.get_by_text('Which cart?', exact=True).click()
        expect(page.get_by_text('Cart A', exact=True)).to_be_visible()
        button('Good').click()
        expect(page.get_by_text('This card is no longer available.', exact=False)).to_be_visible()
        expect(page.get_by_text('Cart A', exact=True)).to_have_count(0)
        guide_open = True
        page.goto(base + root + '/notebook/none/deck/' + guide)
        expect(page.get_by_text('Cart A', exact=True)).to_be_visible()
        retired = True
        page.evaluate("window.dispatchEvent(new CustomEvent('set:remote-page-update',{detail:{pathId:'changed'}}))")
        expect(page.get_by_text('This deck could not be opened.', exact=False)).to_be_visible()
        expect(page.get_by_text('Cart A', exact=True)).to_have_count(0)
        page.goto(base + root + '/graph')
        button('Mastery').click()
        search = page.get_by_label('Search the map')
        search.fill('Returns')
        search.press('Enter')
        note = page.get_by_role('status').filter(has_text='Earlier achievements')
        expect(note).to_contain_text('First decisions · 1 of 3 correct')
        expect(note).to_contain_text('Previous best quiz · 100%')
        expect(note).to_contain_text('1 acknowledged, 1 mastered')
        expect(note.get_by_role('link', name='View current assignment')).to_have_attribute(
            'href', root + '/tasks?release=' + release)
        note.get_by_role('link', name='View previous assignments').click()
        expect(page.get_by_role('link', name='History · Outdated returns')).to_be_visible()
    else:
        page.goto(base + link, wait_until='domcontentloaded')
        expect(page.get_by_role('heading', name='Learner follow-up')).to_be_visible(timeout=60000)
        expect(page.get_by_text('Erin Harper')).to_be_visible()
        capture('follow-up')
        button('Missed checks 1').click()
        expect(page.get_by_text('Maya Rivera')).to_have_count(0)
        expect(page.get_by_text('Missed', exact=True)).to_be_visible()
        button('Needs review 1').click()
        expect(page.get_by_text('1 of 3 correct')).to_be_visible()
        button('Awaiting acknowledgement 1').click()
        expect(page.get_by_text('Maya Rivera')).to_be_visible()
        if role == 'editor':
            expect(button('Assign learners')).to_have_count(0)
            expect(page.get_by_text('Morgan Chen')).to_have_count(0)
            assert not writes
        else:
            button('Assign learners').click()
            search = page.get_by_role('searchbox', name='Search learners')
            search.fill('maYA')
            expect(page.get_by_text('No names match your search.')).to_be_visible()
            search.fill('CHEN')
            page.get_by_role('checkbox', name='Morgan Chen').check()
            capture('choose')
            button('Review assignment').press('Enter')
            page.keyboard.press('Escape')
            expect(button('Review assignment')).to_be_focused()
            assert not writes
            button('Review assignment').click()
            button('Assign and notify').click()
            button('Retry assignment').click()
            expect(page.get_by_text('Already assigned.', exact=False)).to_be_visible()
            expect(page.get_by_text('Morgan Chen', exact=True)).to_be_visible()
            assert writes == [dict(members=[dict(userId=peer, version=version)])] * 2
    assert not errors, errors
    page.close()


with sync_playwright() as playwright:
    chromium = playwright.chromium.launch()
    for kind, size in [('viewer', 1440), ('viewer', 320), ('editor', 1280), ('owner', 1440), ('owner', 320)]:
        exercise(chromium, kind, size)
    chromium.close()
print('PASS Home priorities, deadlines, stale study, manager filters, access, selection and retry')

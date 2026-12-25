"""Exercise the learner's short scheduled challenge against synthetic responses."""
import os
import re
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qsl, urlparse

from playwright.sync_api import expect, sync_playwright
from training_fixture import serve_training_read

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
if urlparse(base).hostname not in {'localhost', '127.0.0.1'}:
    raise RuntimeError('Use a disposable loopback Vite server')
space = '10000000-0000-4000-8000-000000000001'
course = '20000000-0000-4000-8000-000000000001'
other = '20000000-0000-4000-8000-000000000002'
desk = '30000000-0000-4000-8000-000000000001'
root = f'/app/space/{space}'
queue = f'/api/spaces/{space}/practice'
private = 'OnlyInThisTab'
steps = ['Count loan kits.', 'Compare with the previous shift.', 'Log any difference.']
sequence = '\n'.join(f'{n + 1}. {step}' for n, step in enumerate(steps))
cards = [{
    'index': i, 'pathId': course if i < 6 else other, 'pathTitle': 'Orientation' if i < 6 else 'Returns',
    'pageId': desk, 'pageTitle': 'Library desk', 'question': f'Where does form {i} go?' if i != 5 else 'How do you open the desk?',
    'answer': f'Reference answer for form {i}.' if i != 5 else sequence,
    'intervals': {'again': 10, 'good': 1440, 'easy': 4320}, 'version': f'fixture-{i}',
} for i in range(7)]


def exercise(browser, mobile):
    page = browser.new_page(viewport={'width': 320 if mobile else 1240, 'height': 840}, is_mobile=mobile,
                            has_touch=mobile, service_workers='block', reduced_motion='reduce' if mobile else 'no-preference')
    page.add_init_script("localStorage.setItem('set_token', 'fixture-only')")
    page.route_web_socket('**/*', lambda socket: None)
    saved, posts, errors, reads = set(), [], [], []
    suggestions = []
    adaptive = {}
    page.on('pageerror', lambda error: errors.append(str(error)))

    def transport(route):
        req, url = route.request, urlparse(route.request.url)
        if private in req.url or private.encode() in (req.post_data_buffer or b''):
            errors.append('Private draft sent over the network')
        # WebKit routes even the local SVG and PNG object URLs through here.
        if req.url.startswith('blob:' + base + '/'):
            return route.continue_()
        if url.netloc != urlparse(base).netloc:
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.continue_()
        if serve_training_read(route, url, space):
            return
        if req.method == 'POST' and url.path == f'/api/paths/{course}/practice':
            body = req.post_data_json
            posts.append(body)
            if len(posts) == 1:
                return route.fulfill(status=503, json={'error': 'Retry'})
            saved.add(body['index'])
            if body['index'] == 4:
                return route.fulfill(status=409, json={'error': 'Already reviewed'})
            delay = cards[body['index']]['intervals'][body['rating']]
            return route.fulfill(json={'dueAt': (datetime.now(timezone.utc) + timedelta(minutes=delay)).isoformat()})
        if req.method != 'GET':
            errors.append((req.method, url.path))
        if url.path == f'/api/spaces/{space}/mytasks':
            suggestions.append(url.path)
            return route.fulfill(json={'paths': [], 'tasks': [], 'practice': {'due': 1}})
        if url.path in (queue, queue + '/plan'):
            path = dict(parse_qsl(url.query)).get('path')
            reads.append((url.path, path))
            rows = [c for c in cards if c['index'] not in saved and (not path or c['pathId'] == path)]
            if adaptive:
                rows = [adaptive] if adaptive['index'] not in saved else []
            result = {'due': len(rows), 'upcoming': len(saved), 'nextDueAt': None}
            if path:
                result['path'] = {'id': course, 'title': 'Orientation'}
            if url.path == queue:
                return route.fulfill(json={**result, 'cards': rows})
            if path:
                return route.fulfill(status=503, json={'error': 'No hints'})
            items = [{**card, 'answer': 'Plan answer', 'ready': True,
                      'lastRating': 'again' if card['index'] == 5 else None} for card in rows]
            return route.fulfill(json={**result, 'items': items})
        route.fulfill(json={
            'user': {'id': 'learner', 'name': 'Learner', 'email': 'learner@example.invalid',
                     'onboarding': {'welcomed': True}, 'mascot': {
                        'species': 'owl', 'name': 'Maple', 'bodyColor': '#ffc659', 'accentColor': '#df612c',
                        'eyes': 'stars', 'accessory': 'headphones', 'scene': 'orbit', 'milestones': mobile}},
            'spaces': [{'id': space, 'name': 'Workshop', 'kind': 'team', 'role': 'viewer'}],
            'settings': {'surfaces': {'paths': True}}, 'paths': [], 'tasks': [], 'completedToday': 0,
            'practice': {'due': len(cards), 'upcoming': 0, 'nextDueAt': None}, 'pages': [], 'activities': [],
            'databases': [], 'notebooks': [], 'subjects': [], 'notifications': [], 'providers': [], 'presets': [],
            'available': False, 'agents': {'set_guide': {'name': 'set_guide'}},
        })

    def button(name):
        return page.get_by_role('button', name=name, exact=True)

    def reveal():
        button('Show answer').tap() if mobile else button('Show answer').press('Enter')

    def fits():
        assert page.locator('[data-scroll-root]').evaluate('el => el.scrollWidth <= el.clientWidth + 1')

    page.route('**/*', transport)
    page.goto(base + root + '/tasks', wait_until='domcontentloaded', timeout=60000)
    challenge = page.get_by_role('link', name=re.compile('^Daily challenge'))
    expect(challenge).to_have_attribute('href', root + '/practice?view=challenge', timeout=60000)
    fits()
    challenge.press('Enter')
    for turn, i in enumerate([5, 0, 1, 2, 3]):
        card = cards[i]
        expect(page.get_by_role('heading', name=card['question'])).to_be_focused()
        expect(page.get_by_text(f'Question {turn + 1} of 5')).to_be_visible()
        if turn == 0:
            suggestions.clear()  # Ignore reads from the My Tasks launch page.
            expect(page.get_by_text('You rated this one Again last time.', exact=False)).to_be_visible()
        if turn == 1:
            expect(page.get_by_text('You can retry it at the end.', exact=False)).to_be_visible()
        expect(page.get_by_text('Reference answer', exact=False)).to_have_count(0)
        expect(page.get_by_text('Plan answer', exact=False)).to_have_count(0)
        expect(page.get_by_text(steps[0], exact=False)).to_have_count(0)
        expect(page.get_by_text(cards[6]['question'])).to_have_count(0)
        fits()
        page.get_by_role('textbox', name='Your answer').fill(private)
        reveal()
        expect(page.get_by_text(card['answer'])).to_be_visible()
        expect(page.get_by_role('link', name='Review lesson')).to_have_attribute(
            'href', f'{root}/page/{desk}?path={course}&step={i}')
        rating = 'again' if i == 5 else 'good'
        page.get_by_role('button', name=re.compile('^' + rating, re.I)).press('Enter')
        if not turn:
            expect(button('Retry review')).to_be_focused()
            expect(page.get_by_text(private)).to_be_visible()
            button('Retry review').press('Enter')
        expect(page.get_by_text(private)).to_have_count(0)
        assert posts[-1] == {'index': i, 'rating': rating, 'pageId': desk, 'version': card['version']}
    assert posts[0] == posts[1] and len(posts) == 6
    summary = page.get_by_role('heading', name='Round complete')
    milestone = page.get_by_role('complementary', name='Learning milestone')

    def expect_saved_round(scoped=True):
        expect(summary).to_be_focused()
        # A saved round loads the next task after focusing the summary.
        # Let both reads finish before leaving the results or starting a retry.
        if mobile:
            expect(milestone).to_contain_text('Maple')
            expect(milestone).to_contain_text('1 review due')
            if scoped:
                expect(milestone.get_by_role('link')).to_have_attribute('href', root + '/practice')
                expect(page.get_by_role('link', name='Continue path practice')).to_have_attribute('href', root + f'/practice?path={course}')
            else:
                expect(milestone.get_by_role('link')).to_have_count(0)
                expect(page.get_by_role('link', name='Continue practice')).to_have_attribute('href', root + '/practice')
            expect(page.locator('main a[href="' + root + '/practice"]')).to_have_count(1)
        else:
            expect(milestone).to_have_count(0)
            assert not suggestions

    expect_saved_round(scoped=False)
    fits()
    if mobile:
        stamp = milestone.get_by_role('button', name='Download stamp')
        expect(stamp).to_be_visible()
        assert not stamp.evaluate('e => e.getAnimations({subtree:true}).length')
        # A failed export can only retry the file, never another review.
        page.evaluate("""() => {
          const original = HTMLCanvasElement.prototype.toBlob;
          HTMLCanvasElement.prototype.toBlob = function (callback) {
            HTMLCanvasElement.prototype.toBlob = original;
            callback(null);
          };
        }""")
        stamp.tap()
        expect(milestone.get_by_role('alert')).to_contain_text('Couldn’t create the PNG')
        with page.expect_download() as stamp_file:
            button('Retry download').tap()
        expect(milestone.get_by_role('alert')).to_have_count(0)
        assert stamp_file.value.suggested_filename == 'SET-daily-stamp.png'
        assert stamp_file.value.path().read_bytes()[:8] == b'\x89PNG\r\n\x1a\n'
        assert len(posts) == 6
    if folder := os.environ.get('SET_DESIGN_SCREENSHOTS'):
        from pathlib import Path
        Path(folder).mkdir(parents=True, exist_ok=True)
        if mobile:
            stamp_file.value.save_as(Path(folder) / 'daily-stamp.png')
            page.screenshot(path=str(Path(folder) / 'daily-milestone.png'), animations='disabled')
    button('Retry 1 question').press('Enter')
    expect(page.get_by_role('heading', name=cards[5]['question'])).to_be_focused()
    expect(page.get_by_text(steps[0], exact=False)).to_have_count(0)
    reveal()
    button('Got it').press('Enter')
    expect(summary).to_be_focused()
    expect(milestone).to_have_count(0)
    button('Rebuild the steps').press('Enter')
    button(steps[2]).press('Enter')
    expect(page.get_by_text('That step comes later.', exact=False)).to_be_visible()
    fits()
    for step in steps:
        button(step).press('Enter')
    expect(page.get_by_text('Sequence complete')).to_be_visible()
    button('Back to results').press('Enter')
    expect(summary).to_be_focused()
    assert len(posts) == 6
    assert private not in page.evaluate('JSON.stringify([localStorage, sessionStorage])')
    page.get_by_role('link', name='Continue practice').press('Enter')
    expect(page.get_by_role('heading', name=cards[4]['question'])).to_be_focused()

    # A path-scoped launch works without plan metadata. A stale rating must
    # clear this question without jumping to a different path's queue.
    page.goto(base + root + f'/practice?path={course}', wait_until='domcontentloaded')
    expect(challenge).to_have_attribute('href', root + f'/practice?path={course}&view=challenge')
    challenge.press('Enter')
    expect(page.get_by_text('Question 1 of 1')).to_be_visible()
    expect(page.get_by_text(cards[6]['question'])).to_have_count(0)
    reveal()
    page.get_by_role('button', name=re.compile('^easy', re.I)).press('Enter')
    expect(page.get_by_text('No questions due', exact=True)).to_be_visible()
    expect(page.get_by_text('This question changed', exact=False)).to_be_visible()
    expect(page.get_by_text(cards[6]['question'])).to_have_count(0)
    assert all(path == course for _, path in reads[-4:]), reads
    assert len(posts) == 7 and not errors, (posts, errors)

    # Each new version stands in for a later scheduled occurrence. Only a
    # rating may be sent, including after local cue or bonus-round attempts.
    adaptive.update(cards[2], mode='retry', version='first-return', answer='Use the ledger.')
    saved.discard(2)
    page.goto(base + root + f'/practice?path={course}&view=challenge', wait_until='domcontentloaded')
    button('Show a cue').press('Enter')
    gap = page.get_by_role('textbox', name=re.compile('Fill the gap'))
    expect(gap).to_be_focused()
    button('Skip cue').press('Enter')
    draft = page.get_by_role('textbox', name='Your answer')
    expect(draft).to_be_focused()
    reveal()
    page.get_by_role('button', name=re.compile('^again', re.I)).press('Enter')
    expect_saved_round()
    button('Retry 1 question').press('Enter')
    expect(page.get_by_text('Guided recall')).to_be_visible()
    gap.fill(private)
    gap.press('Enter')
    expect(page.get_by_text('The lesson uses “ledger”', exact=False)).to_be_focused()
    fits()
    button('Try from memory').press('Enter')
    expect(draft).to_be_focused()
    expect(page.get_by_text('ledger', exact=False)).to_have_count(0)
    reveal()
    button('Got it').press('Enter')
    expect(summary).to_be_focused()
    assert len(posts) == 8 and posts[-1]['rating'] == 'again'

    adaptive.update(mode='guided', version='second-return')
    saved.discard(2)
    page.reload(wait_until='domcontentloaded')
    expect(gap).to_be_visible()
    expect(page.get_by_text('ledger', exact=False)).to_have_count(0)
    expect(gap).to_have_value('')
    fits()
    gap.fill('LEDGER')
    button('Check wording').tap() if mobile else gap.press('Enter')
    expect(draft).to_be_focused()
    expect(page.get_by_text('That matches the lesson.', exact=False)).to_be_visible()
    expect(gap).to_have_count(0)
    expect(page.get_by_text('ledger', exact=False)).to_have_count(0)
    assert len(posts) == 8
    draft.fill(private)
    reveal()
    page.get_by_role('button', name=re.compile('^good', re.I)).press('Enter')
    expect_saved_round()
    assert posts[-1] == {'index': 2, 'rating': 'good', 'pageId': desk, 'version': 'second-return'}

    adaptive.update(mode='apply', version='later-success')
    saved.discard(2)
    page.goto(base + root + f'/practice?path={course}', wait_until='domcontentloaded')
    expect(page.get_by_text('Put it to work.')).to_be_visible()
    expect(button('Show a cue')).to_have_count(0)
    expect(gap).to_have_count(0)
    expect(draft).to_have_value('')
    fits()
    reveal()
    expect(page.get_by_text('Which detail from the lesson guided your example?')).to_be_visible()
    assert private not in page.evaluate('JSON.stringify([localStorage, sessionStorage])')
    assert len(posts) == 9 and not errors, (posts, errors)
    page.close()


with sync_playwright() as p:
    for engine in [p.chromium, p.webkit]:
        executable = os.environ.get('SET_BROWSER_EXECUTABLE') if engine.name == 'chromium' else None
        browser = engine.launch(executable_path=executable)
        exercise(browser, engine.name == 'webkit')
        browser.close()
        print('PASS', engine.name, 'daily challenge, adaptive cues, scoped ratings, retry, sequence and privacy')

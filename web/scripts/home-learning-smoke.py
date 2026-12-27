"""Synthetic Home, one-step assistance and API checks. Never contact a provider."""
import os
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
assert urlparse(base).hostname in {'localhost', '127.0.0.1'}
space = '10000000-0000-4000-8000-000000000001'
page_id = '20000000-0000-4000-8000-000000000002'
path_id = '30000000-0000-4000-8000-000000000003'
root = '/app/space/' + space
lesson = root + '/page/' + page_id + '?path=' + path_id + '&step=1'
step = dict(kind='assigned_path', title='First week', lesson='Shift handover', done=1, total=4, dueDate=None, url=lesson)
preview = dict(myTasksUrl=root + '/tasks', step=step)
question = 'What should I learn next? Call only get_next_learning_step on SET.'
path = dict(id=path_id, title=step['title'], done=1, total=4, due_date=None, nextPageId=page_id,
            nextPageTitle=step['lesson'], nextIndex=1)
fixture = base + '/scripts/fixtures/copilot-controls.html?dashboard=1&viewer=1'
now = datetime.now(timezone.utc)
errors = []


def exercise(browser, width):
    page = browser.new_page(viewport=dict(width=width, height=810), reduced_motion='reduce', service_workers='block')
    page.route_web_socket('**/*', lambda socket: None)
    page.on('pageerror', lambda error: errors.append(str(error)))
    calls = []
    home_briefs = []
    state = dict(offline=True, connections=True, work='assignment', priorities=False, connected=False)
    sends = []
    install = dict(id=path_id, name='SET agent', native=True, pickup=dict(id=page_id, mode='set', listening=False))
    grants = []
    writes = []
    token = 'synthetic-credential'

    def transport(route):
        req = route.request
        url = urlparse(req.url)
        if url.netloc != urlparse(base).netloc:
            return route.abort()
        if url.path.startswith('/.well-known/'):
            return route.fulfill(status=503)
        if not url.path.startswith('/api/'):
            return route.continue_()
        if url.path.endswith('/mcp/mine'):
            check = dict(ok=state.get('checked', True), at=now.isoformat())
            agent = dict(id='study-partner', mcpScope='mcp:read', name='Test agent', policy='observe',
                         canCheck=True, canSuggest=True, permissionCheck=check)
            paused = dict(agent, id='paused-installation', policy='paused', canSuggest=False, canCheck=False)
            return route.fulfill(json=dict(mcpEnabled=True, connections=[agent, paused] if state['connections'] else []))
        if url.path.endswith('/mcp/learning'):
            calls.append(req.method)
            if state['offline']:
                return route.fulfill(status=503)
            return route.fulfill(json=dict(copilot='workspace' if state['connections'] else 'setup',
                                            clients=['Test agent'] if state['connections'] else [],
                                            mcp='enabled', preview=preview, question=question,
                                            priorities=dict(agents=[install] if state['connected'] else [],
                                                            canConnect=not state['connected']) if state['priorities'] else None))
        if url.path.endswith('/mcp/mine/background'):
            assert state['priorities'] and req.method == 'POST' and req.post_data_json == {}
            state['connected'] = True
            # A lost acknowledgement must not prevent safe recovery.
            return route.abort()
        if url.path.endswith('/tools/create_handoff'):
            assignment = req.post_data_json['arguments']
            assert assignment['requireMcpReply'] and assignment['agentId'] == path_id and assignment['pickupId'] == page_id
            assert 'questionSources' not in assignment and 'searchIn' not in assignment
            assert assignment['instructions'].startswith('Prepare my top three open tasks' if install.get('canBrief')
                                                         else 'List up to three of my open SET tasks')
            assert assignment['watch'] is True and 'privateDraft' not in assignment
            sends.append(assignment)
            return route.abort()
        if url.path.endswith('/handoffs') and state['priorities']:
            if install.get('canBrief') and sends:
                return route.fulfill(json=dict(more=False, items=[dict(
                    **sends[-1], id=page_id, version=3, state='completed', backgroundRun=True, native=True,
                    reply='Current brief', results=dict(tool='prepare_my_tasks', priorities=[
                        dict(kind='path', title='First week', lesson='Shift handover', due=None, id=path_id,
                             pageId=page_id, index=1), None,
                        dict(kind='page', title='Check the log', page='Desk', due=None, id=page_id, index=0)],
                        references=[dict(kind='page', title='Shift handover', id=page_id, excerpt='Start at the desk.'),
                                    None, dict(kind='notebook', unavailable=True)])
                )]))
            return route.fulfill(json=dict(more=False, items=[dict(
                **sends[0], id=page_id, version=3, state='completed', backgroundRun=True, native=True,
                reply='First week', results=dict(tool='list_my_tasks', priorities=[
                    dict(kind='path', title='First week', lesson='Shift handover', due=None, id=path_id,
                         pageId=page_id, index=1), None,
                    dict(kind='page', title='Check the log', page='Desk', due=None, id=page_id, index=0, revision='3' * 32)])
            )] if sends else []))
        if url.path.endswith('/mytasks'):
            if state['work'] == 'practice':
                return route.fulfill(json=dict(paths=[], tasks=[], practice=dict(due=2, upcoming=0, nextDueAt=None)))
            if state['work'] == 'started':
                return route.fulfill(json=dict(paths=[], tasks=[], started=[path], pinnedPlan=True))
            return route.fulfill(json=dict(paths=[path], tasks=[]))
        if url.path.endswith('/brief'):
            return route.fulfill(json=dict(brief=dict(next=[dict(pageId=page_id, pathId=path_id,
                index=1, title='Duplicate lesson', reason='Next step')])))
        if url.path.endswith('/grants'):
            grants.append(req.post_data_json)
            return route.fulfill(json=dict(token=token, installationId='fixture',
                                           expiresAt=(now + timedelta(minutes=15)).isoformat()))
        if url.path.endswith('/tools/prepare_my_tasks'):
            if state.get('viewerBrief'):
                assert req.headers.get('authorization') != 'Bearer ' + token
                home_briefs.append(req.method)
            else:
                assert req.headers.get('authorization') == 'Bearer ' + token
            assert req.post_data_json == {'arguments': {}}
            if state.get('denyBrief'):
                return route.fulfill(status=403, json={'error': 'denied'})
            return route.fulfill(json={'result': dict(myTasksUrl=root + '/tasks', priorities=[
                dict(kind='path', title='Desk tour', due=None, lesson='Shift handover', url=lesson,
                     reference=dict(kind='page', id=page_id, title='Shift handover', excerpt='Start at the desk.',
                                    url=root + '/page/' + page_id))
            ])})
        if url.path.endswith('/tools/get_next_learning_step'):
            assert req.headers.get('authorization') == 'Bearer ' + token
            assert req.post_data_json == {'arguments': {}}
            return route.fulfill(json={'result': preview})
        if url.path.endswith('/fixture/revoke'):
            return route.fulfill(json={'ok': True})
        if req.method != 'GET':
            writes.append(url.path)
        return route.fulfill(json=dict(settings=dict(surfaces=dict(paths=True)), tasks=[], pages=[], notebooks=[],
            subjects=[], members=[], presets=[], providers=[], databases=[], notifications=[], connections=[], available=False))

    def button(name):
        return page.get_by_role('button', name=name, exact=True)

    def reload_work(work):
        state['work'] = work
        page.evaluate("window.dispatchEvent(new CustomEvent('set:space-meta-changed'))")

    page.route('**/*', transport)
    theme = 'light' if width > 768 else 'dark'
    page.add_init_script(f"localStorage.setItem('set_theme', '{theme}')")
    page.add_init_script("""Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async text => { if (window.deny) throw Error(); window.copied = text; }
    }});""")
    page.goto(fixture, wait_until='domcontentloaded')
    resume = page.get_by_role('link', name='Resume Shift handover')
    expect(resume).to_have_attribute('href', lesson, timeout=50000)
    expect(page.get_by_text('Duplicate lesson')).to_have_count(0)
    expect(resume).to_have_text('Resume')
    expect(page.get_by_role('region', name='Next required task').get_by_text('Shift handover', exact=True)).to_be_visible()
    page.keyboard.press('Tab')
    expect(button('Skip to content')).to_be_focused()
    page.keyboard.press('Enter')
    for _ in range(8):
        page.keyboard.press('Tab')
        if resume.evaluate('el => el === document.activeElement'):
            break
    expect(resume).to_be_focused()
    assert not calls and not home_briefs
    state.update(viewerBrief=True, denyBrief=True)
    show = button('Task brief')
    show.press('Enter')
    priorities = page.get_by_role('dialog', name='Task brief', exact=True)
    expect(priorities.get_by_role('alert')).to_contain_text('Couldn’t load your task brief')
    state['denyBrief'] = False
    button('Retry brief').press('Enter')
    expect(priorities.get_by_role('link', name='Desk tour')).to_have_attribute('href', lesson)
    expect(priorities.get_by_role('button', name='Connect and watch')).to_have_count(0)
    expect(priorities.get_by_role('button', name='Watch task brief')).to_have_count(0)
    assert home_briefs == ['POST', 'POST'] and not sends and not grants
    page.keyboard.press('Escape')
    expect(show).to_be_focused()
    trigger = button('Ask an agent')
    trigger.press('Enter')
    dialog = page.get_by_role('dialog', name='What should I learn next?')
    expect(dialog.get_by_role('heading', level=2)).to_be_focused()
    expect(dialog.get_by_role('alert')).to_be_visible()
    state['offline'] = False
    dialog.get_by_role('button', name='Retry').click()
    expect(dialog.get_by_role('link', name='Shift handover')).to_have_attribute('href', lesson)
    expect(dialog).to_contain_text('Test agent')
    expect(button('Prioritize my tasks')).to_have_count(0)
    expect(button('Connect only')).to_have_count(0)
    expect(button('Connect and prioritize')).to_have_count(0)
    assert dialog.evaluate('e => e.scrollWidth <= e.clientWidth + 1')
    page.evaluate('window.deny=true')
    button('Copy question').click()
    expect(dialog).to_contain_text('Copy the selected text manually.')
    page.evaluate('window.deny=false')
    button('Copy question').click()
    page.wait_for_function('window.copied !== undefined')
    assert page.evaluate('window.copied') == question
    assert not page.evaluate('window.controlsFixture.calls.length')
    page.keyboard.press('Escape')
    expect(trigger).to_be_focused()

    show.press('Enter')
    priorities.get_by_text('Lesson preview').press('Enter')
    reload_work('practice')
    expect(page.locator('a[href$="/practice"]').first).to_be_visible()
    expect(priorities.get_by_role('link', name='Open source')).to_be_visible()
    assert priorities.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    button('Close task brief').press('Enter')
    state['viewerBrief'] = False
    expect(show).to_have_count(0)
    expect(page.get_by_role('link', name='Open practice')).to_have_attribute('href', root + '/practice')
    expect(page.get_by_role('link', name='Daily challenge')).to_have_count(1)
    expect(page.get_by_role('link', name='My plan', exact=True)).to_have_count(0)
    reload_work('started')
    expect(show).to_be_visible()
    expect(page.get_by_role('link', name='My plan', exact=True)).to_have_attribute('href', root + '/workflows')
    expect(page.get_by_role('link', name='Resume Shift handover')).to_have_attribute('href', lesson)
    expect(page.get_by_text('Duplicate lesson')).to_have_count(0)
    state['connections'] = False
    trigger.click()
    expect(dialog.get_by_role('link', name='Set up Copilot')).to_be_visible()
    expect(button('Send to Copilot')).to_have_count(0)
    button('Close question').click()
    state['connections'] = True
    trigger.click()
    page.evaluate("window.controlsFixture.nextRun='one-step'")
    button('Send to Copilot').click()
    expect(dialog).to_have_count(0)
    result = page.locator('[data-copilot-popup]').get_by_role('region', name='Next learning step')
    expect(result.get_by_role('link', name='Shift handover')).to_have_attribute('href', lesson)
    sent = page.locator('[data-copilot-popup] .copilotKitUserMessage').last
    expect(sent.get_by_text('What should I learn next?', exact=True)).to_be_visible()
    expect(sent.get_by_text(question, exact=True)).not_to_be_visible()
    sent.get_by_text('Full prompt', exact=True).click()
    expect(sent.get_by_text(question, exact=True)).to_be_visible()
    sent.get_by_text('Full prompt', exact=True).click()
    assert page.evaluate('theme => document.documentElement.classList.contains(theme) && !document.documentElement.classList.contains(theme === "light" ? "dark" : "light")', theme)
    assert result.evaluate("""el => {
      const reference = document.createElement('div');
      reference.style.color = 'rgb(var(--set-text))';
      reference.style.backgroundColor = 'rgb(var(--set-panel))';
      document.body.append(reference);
      const expected = getComputedStyle(reference);
      const title = el.querySelector('a span.font-semibold');
      const chat = el.closest('[data-copilotkit]');
      const correct = getComputedStyle(title).color === expected.color &&
        getComputedStyle(chat).getPropertyValue('--background').trim() ===
          'rgb(' + expected.getPropertyValue('--set-panel').trim() + ')';
      reference.remove();
      return correct;
    }""")
    assert page.evaluate('window.controlsFixture.calls.length') == 1
    assert page.evaluate('window.controlsFixture.calls[0].messages.filter(m=>m.role==="user").at(-1).content') == question
    assert all(call == 'GET' for call in calls) and not writes, writes
    result.get_by_role('link', name='Shift handover').click()
    if width < 768:
        expect(page.locator('[data-copilot-popup]')).not_to_be_visible()
    else:
        expect(result).to_be_visible()
    page.goto(base + '/scripts/fixtures/copilot-controls.html?settings&viewer', wait_until='domcontentloaded')
    sections = page.get_by_role('navigation', name='Settings sections')
    expect(sections).to_be_visible(timeout=50000)
    picker = sections.locator('button[aria-controls="settings-sections"]')
    if picker.is_visible():
        picker.click()
    expect(sections.get_by_role('button', name='Channels', exact=True)).to_have_count(0)
    sections.get_by_role('button', name='AI Providers', exact=True).click()
    expect(page.get_by_text('No workspace providers.', exact=False)).to_be_visible()
    expect(button('Test and save')).to_have_count(0)
    expect(button('Save caps')).to_have_count(0)
    expect(page.get_by_role('region', name='Voice setup')).to_be_visible()
    if picker.is_visible():
        picker.click()
    sections.get_by_role('button', name='Connections & MCP', exact=True).click()
    check = page.get_by_role('region', name='Agent check')
    expect(check).to_contain_text('Choose an installation to see its permission check.')
    expect(check).not_to_contain_text('Permission check passed')
    page.get_by_label('Check installation').select_option('study-partner')
    expect(check).to_contain_text('Permission check passed')
    page.get_by_label('Check installation').select_option('paused-installation')
    expect(check).to_contain_text('Paused.')
    expect(button('Ask an agent')).to_have_count(0)
    page.get_by_label('Check installation').select_option('study-partner')
    before = len(calls)
    state['checked'] = False
    button('Refresh connections').click()
    expect(check).to_contain_text('Permission check failed')
    state['checked'] = True
    page.evaluate("window.dispatchEvent(new Event('focus'))")
    expect(check).to_contain_text('Permission check passed')
    assert len(calls) == before
    button('Ask an agent').click()
    expect(dialog.get_by_role('link', name='Shift handover')).to_have_attribute('href', lesson)
    button('Close question').click()
    state['connections'] = False
    button('Refresh connections').click()
    expect(check).to_contain_text('No agent signed in here yet.')
    page.get_by_role('navigation', name='Connection options').get_by_role('link', name='API').click()
    page.get_by_label('Key access').select_option('learning')
    button('Create read-only key').click()
    button('Test key').click()
    expect(page.get_by_role('link', name='Shift handover')).to_have_attribute('href', lesson)
    assert grants == [dict(scopes=['tools:call'], toolNames=['get_next_learning_step'])]
    assert token not in page.locator('body').inner_text()
    button('Revoke key').click()
    page.get_by_role('dialog').get_by_role('button', name='Revoke key').click()
    expect(page.get_by_role('link', name='Shift handover')).to_have_count(0)
    page.get_by_label('Key access').select_option('brief')
    expect(page.get_by_text('5 allowed tools')).to_be_visible()
    page.get_by_text('5 allowed tools').press('Enter')
    expect(page.get_by_text('search_knowledge', exact=True)).to_be_visible()
    button('Create read-only key').press('Enter')
    button('Test key').press('Enter')
    brief = page.get_by_role('region', name='Task brief')
    expect(brief.get_by_role('link', name='Desk tour')).to_have_attribute('href', lesson)
    assert grants[-1] == dict(scopes=['tools:call'], toolNames=[
        'prepare_my_tasks', 'list_my_tasks', 'search_workspace', 'read_page', 'search_knowledge'])
    brief.get_by_text('Lesson preview').press('Enter')
    expect(brief).to_contain_text('Start at the desk.')
    expect(brief.get_by_role('link', name='Open source')).to_have_attribute('target', '_blank')
    assert brief.evaluate('e => e.scrollWidth <= e.clientWidth + 1')
    state['denyBrief'] = True
    button('Test key').press('Enter')
    expect(page.get_by_role('alert')).to_contain_text('Access denied')
    expect(brief).to_have_count(0)
    state['denyBrief'] = False
    button('Test key').press('Enter')
    expect(brief).to_be_visible()
    assert token not in page.locator('body').inner_text()
    button('Revoke key').click()
    page.get_by_role('dialog').get_by_role('button', name='Revoke key').click()
    expect(brief).to_have_count(0)
    state.update(priorities=True, connections=False, work='assignment')
    page.goto(fixture.replace('&viewer=1', ''), wait_until='domcontentloaded')
    button('Ask about learning').click()
    expect(dialog.get_by_role('link', name='Shift handover')).to_have_attribute('href', lesson)
    references = dialog.get_by_role('checkbox', name='Include references from pages and notebooks')
    expect(references).not_to_be_checked()
    references.press('Space')
    expect(button('Connect and prepare')).to_be_enabled()
    references.press('Space')
    expect(button('Connect and prioritize')).to_be_enabled()
    button('Connect only').press('Enter')
    expect(button('Prioritize my tasks')).to_be_enabled()
    assert not sends
    expect(references).to_have_count(0)
    expect(button('Run once')).to_have_attribute('aria-pressed', 'true')
    button('Watch for changes').press('Enter')
    assert not sends
    button('Watch priorities').press('Enter')
    results = dialog.get_by_role('list', name='Task priorities')
    expect(results.get_by_role('link', name='First week')).to_have_attribute('href', lesson)
    expect(results.get_by_role('link', name='Check the log')).to_have_attribute('href', root + '/page/' + page_id + '#task-0-' + '3' * 32)
    expect(dialog).to_contain_text('Your priorities changed.')
    assert len(sends) == 1 and not page.evaluate('window.copied')
    assert dialog.evaluate('e => e.scrollWidth <= e.clientWidth + 1')
    results.get_by_role('link', name='First week').press('Enter')
    expect(dialog).to_have_count(0)
    install['canBrief'] = True
    page.goto(fixture.replace('&viewer=1', ''), wait_until='domcontentloaded')
    button('Ask about learning').press('Enter')
    expect(references).not_to_be_checked()
    references.press('Space')
    expect(button('Prepare my tasks')).to_be_enabled()
    button('Watch for changes').press('Enter')
    button('Watch task brief').press('Enter')
    expect(results).to_contain_text('Lesson preview')
    expect(results).to_contain_text('Start at the desk.')
    expect(results).to_contain_text('Source changed or unavailable.')
    expect(results.get_by_role('button')).to_have_count(1)
    assert len(sends) == 2 and dialog.evaluate('e => e.scrollWidth <= e.clientWidth + 1')
    page.close()


with sync_playwright() as p:
    for engine, width in [('chromium', 1280), ('webkit', 320)]:
        browser = getattr(p, engine).launch()
        exercise(browser, width)
        browser.close()
        print('PASS', engine, 'Home, retry, privacy, clipboard, Copilot, one-step key, revocation and priority links')
assert not errors, errors

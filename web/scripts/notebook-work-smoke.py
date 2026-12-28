"""Notebook recovery and local shortcuts. All data, accounts and responses are synthetic."""
import os
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

base = os.getenv('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
assert urlsplit(base).hostname in {'localhost', '127.0.0.1'}
space = '10000000-0000-4000-8000-000000000001'
book = '20000000-0000-4000-8000-000000000002'
other = '30000000-0000-4000-8000-000000000003'
source = '40000000-0000-4000-8000-000000000004'
item = '50000000-0000-4000-8000-000000000005'
team = base + '/app/space/' + space
path = team + '/notebook/' + book


def exercise(browser, width):
    tab = browser.new_page(viewport={'width': width, 'height': 820}, reduced_motion='reduce', service_workers='block')
    tab.route_web_socket('**/*', lambda socket: None)
    tab.add_init_script("localStorage.setItem('set_token', 'fictional-session')")
    tab.add_init_script("""Object.defineProperty(navigator, 'clipboard', {value: {writeText: async value => {
      if (!window.permitCopy) throw new Error('clipboard blocked')
      window.copied = value
    }}})""")
    tab.set_default_timeout(20000)
    issues, writes, pending = [], [], []
    memo_attempts = []
    tab.on('pageerror', lambda error: issues.append(str(error)))
    user = dict(id='reader', name='Robin', email='reader@example.invalid',
                onboarding=dict(welcomed=True, checklistHidden=True), mascot=dict(enabled=False))
    workspace = dict(id=space, name='Library', kind='team', role='viewer', permissions=[])
    spaces = [dict(id=other, name='Private', kind='personal', role='owner'), workspace]
    notebook = dict(id=book, space_id=space, title='Visitor desk', source_count=1, chunk_count=1)
    chunk = dict(id=item, idx=1, content='Check the return tray.')
    books = [notebook]
    question = dict(copilot='denied', mcp='enabled', clients=['Library agent'],
                    source=dict(kind='notebook', id=book, readySources=1))
    faults = {'save', 'source', 'edit', 'embed'}
    assigned, watches, first_attempts, match_attempts = [], [], [], []
    practice = []
    card = dict(before='Check the ', word='return', after=' tray.', source=dict(kind='notebook',
                id=book, sourceId=source, title='Visitor desk', source='Desk notes', locator='p. 1'))
    original = '# Sorting returns\n\nCheck the return tray.\n\n![no network](https://example.invalid/photo)\n\n[External](https://example.invalid/)\n\n<img src=x onerror="alert(1)">'
    original += '\n\n' + 'Two short sentences. ' * 1300 + '\n\nEnd of the guide.'

    def transport(route):
        request = route.request
        url = urlsplit(request.url)
        if url.netloc != urlsplit(base).netloc:
            issues.append('unexpected external request')
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.continue_()
        p = url.path[4:]
        method = request.method
        if p == '/v1/spaces/' + space + '/tools/preview_voice_memo':
            if request.post_data_json['arguments'] == {'transcript': 'Create a notebook for Maps.'}:
                action = dict(kind='notebook', title='Maps', available=True)
                return route.fulfill(json=dict(result=dict(tasks=[dict(text='Create a notebook for Maps.', line=1, action=action)], skipped=0)))
            assert request.post_data_json['arguments'] == {'transcript': 'Please count the maps.'}
            return route.fulfill(json=dict(result=dict(tasks=[dict(text='count the maps.', line=1)], skipped=0)))
        if p == '/v1/spaces/' + space + '/tools/import_voice_memo':
            args = request.post_data_json['arguments']
            memo_attempts.append(args)
            if len(memo_attempts) == 1:
                return route.fulfill(status=503)
            assert args == memo_attempts[0]
            assert args['requestId'] and args['notebookId'] == book and args['origin'] == 'plaud'
            assert args['tasks'] == ['Count the maps at 9.'] and args['tags'] == ['Desk', 'Maps']
            assert not args.get('actions')
            return route.fulfill(json=dict(result=dict(sourceId=source, notebookId=book, pageId=item, taskCount=1, repeated=True)))
        if p == '/spaces/' + space + '/mcp/ask/notebook/' + book and method == 'GET':
            if 'question' in faults:
                return route.fulfill(status=503)
            return route.fulfill(json=question)
        if p == '/spaces/' + space + '/mcp/practice':
            body = request.post_data_json
            assert method == 'POST' and not url.query
            assert body == dict(sources=[dict(kind='notebook', id=book)], topic='tray')
            practice.append(body)
            if 'round' in faults:
                return route.fulfill(status=503)
            if 'no-round' in faults:
                return route.fulfill(json=dict(cards=[]))
            return route.fulfill(json=dict(cards=[card]))
        mine = '/spaces/' + space + '/mcp/mine'
        if p == mine + '/source-watch':
            body = request.post_data_json
            assert method == 'POST' and workspace['role'] == 'editor' and not url.query
            assert body == dict(agentId=item, pickupId=other, requestId=body['requestId'],
                                sources=[dict(kind='notebook', id=book)])
            watches.append(body)
            if len(watches) == 1:
                return route.fulfill(status=503)
            assert watches[1] == watches[0]
            question['localSearch']['watch'] = dict(requestId=body['requestId'], agentId=item)
            return route.abort()  # The original watch should reappear, never be submitted again.
        if p == mine + '/background':
            assert method == 'POST' and workspace['role'] == 'editor'
            if 'first' in request.post_data_json:
                first = request.post_data_json['first']
                first_attempts.append(first)
                selected = [dict(kind='notebook', id=book)]
                assert set(request.post_data_json) == {'first'}
                if first['tool'] == 'find_passages':
                    expected = dict(requestId=first['requestId'], tool='find_passages', keywords='tray', questionSources=selected)
                    if len(first_attempts) == 2:
                        expected['watch'] = True
                    assert first == expected
                    return route.fulfill(status=409, json=dict(error='Check your sources.'))
                assert first == dict(requestId=first['requestId'], tool='watch_sources', sources=selected)
                return route.fulfill(status=403, json=dict(error='Check agent access.'))
            assert request.post_data_json == {}
            question.update(localSearch=dict(canConnect=False, agents=[dict(id=item, name='SET agent', native=True,
                pickup=dict(id=other, mode='set', listening=False))]))
            return route.fulfill(json=dict(id=item))
        if p == '/v1/spaces/' + space + '/tools/create_handoff':
            args = request.post_data_json['arguments']
            assert method == 'POST' and args['instructions'] == 'tray' and args['searchIn'] == 'notebooks'
            assert args['questionSources'] == [dict(kind='notebook', id=book)]
            assert args['agentId'] == item and args['pickupId'] == other and args['requireMcpReply']
            if args.get('watch'):
                assert args['watch'] is True and 'privateDraft' not in args
                match_attempts.append(args)
                return route.fulfill(status=409, json=dict(error='Already watching this request.'))
            assert args['privateDraft'] is True and 'watch' not in args
            assigned.append(args)
            return route.abort()  # The server committed the request before the connection dropped.
        if p == mine + '/' + item + '/handoffs':
            assert method == 'GET' and url.query == 'requestId=' + assigned[0]['requestId']
            work = dict(assigned[0], id='demo', canAssign=True, version=3, request='', native=True, backgroundRun=True,
                        draftRequested=True, replyDraft=dict(exists=True, id=source, published=False),
                        state='completed', reply='Check the return tray.', results=dict(tool='find_passages', practice=[card], hits=[
                            dict(kind='notebook', id=book, title='Visitor desk', sourceId=source, source='Desk notes',
                                 excerpt='Check the return tray.')]))
            return route.fulfill(json=dict(items=[work], more=False))
        if p.startswith('/sources/') and p.split('/')[2] != source:
            issues.append('unverified source request')
            return route.fulfill(status=404)
        if p == '/spaces/' + other + '/notebooks':
            pending.append(route)
            return
        if p == '/spaces/' + space + '/notebooks':
            if method == 'POST':
                writes.append('create')
                books.append(dict(notebook, id=item, title=request.post_data_json['title']))
                return route.abort()
            return route.fulfill(json=dict(notebooks=books))
        if p == '/notebooks/' + book:
            if method == 'PATCH':
                writes.append('save')
                if 'save' in faults:
                    faults.remove('save')
                    return route.fulfill(status=503)
                notebook.update(request.post_data_json)
            return route.fulfill(json=dict(notebook=notebook, sources=[
                dict(id=source, name='Desk notes', status='ready', kind='text', chunk_count=1)]))
        if p == '/sources/' + source:
            if 'source' in faults:
                return route.fulfill(status=503)
            return route.fulfill(json=dict(source=dict(id=source, notebook_id=book, name='Desk notes', text_content=original)))
        if p == '/sources/' + source + '/chunks':
            return route.fulfill(json={'chunks': [chunk]})
        if p in ['/chunks/' + item, '/chunks/' + item + '/reembed']:
            action = 'edit' if method == 'PATCH' else 'embed'
            writes.append(action)
            if action in faults:
                faults.remove(action)
                return route.fulfill(status=503)
            if action == 'edit':
                chunk.update(request.post_data_json)
            return route.fulfill(json={'ok': True})
        if method != 'GET':
            issues.append(p)
        return route.fulfill(json=dict(user=user, spaces=spaces, settings=dict(surfaces=dict(paths=False)), pages=[],
            tasks=[], paths=[], notebooks=[], databases=[], members=[], subjects=[dict(id=source, title='Training')],
            notifications=[], providers=[], presets=[], available=False, activities=[], connections=[],
            agents={'set_guide': {'name': 'set_guide', 'description': 'Guide'}}, version='1.0'))

    tab.route('**/*', transport)
    main = tab.locator('main')
    region = main.get_by_role('region', name='Continue your work')

    def button(name):
        return main.get_by_role('button', name=name, exact=True)

    def open_url(url):
        tab.goto(url, wait_until='domcontentloaded')
        expect(main).to_be_visible(timeout=55000)

    def go_home():
        nav = tab.get_by_role('navigation', name='Workspace sections' if width > 1000 else 'Workspace navigation')
        nav.get_by_role('link', name='Home', exact=True).click()
        expect(tab).to_have_url(team)

    def assert_size():
        assert tab.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
        assert main.evaluate('el => el.scrollWidth <= el.clientWidth + 1')

    # The other workspace responds after switching teams.
    with tab.expect_request('**/spaces/' + other + '/notebooks', timeout=55000):
        open_url(base + '/app/space/' + other)
    main.get_by_role('link', name='Open Library').click()
    expect(tab).to_have_url(team)
    for route in pending:
        route.fulfill(json={'notebooks': [dict(notebook, title='Previous workspace', space_id=other)]})
    if width > 1000:
        expect(tab.get_by_role('link', name='Visitor desk', exact=False).first).to_be_attached()
    expect(tab.get_by_text('Previous workspace')).to_have_count(0)

    open_url(team + '/notebooks')
    expect(main.get_by_text('Visitor desk', exact=True)).to_be_visible()
    expect(main.get_by_label('New notebook title')).to_have_count(0)
    expect(button('New subject')).to_have_count(0)
    main.get_by_text('Visitor desk', exact=True).click()
    expect(tab).to_have_url(path)
    expect(main.get_by_role('heading', name='Visitor desk')).to_be_visible()
    expect(main.get_by_label('Notebook title')).to_have_count(0)
    for label in ['Voice memo', 'Chat', 'Remove Desk notes', 'Paste text', 'Ask an agent']:
        expect(button(label)).to_have_count(0)
    expect(main.locator('input[type="file"]')).to_have_count(0)
    button('Read Desk notes').click()
    expect(main.get_by_role('alert')).to_contain_text('Couldn’t load this source.')
    faults.remove('source')
    button('Retry').click()
    reader = tab.get_by_role('dialog', name='Desk notes')
    expect(reader.get_by_role('heading', name='Sorting returns')).to_have_count(1)
    expect(reader.locator('article img,article a,article script')).to_have_count(0)
    expect(reader.get_by_text(chunk['content'], exact=True)).to_be_visible()
    reading = button('Reading preferences')
    assert reading.locator('span').first.evaluate('e => e.offsetHeight <= parseFloat(getComputedStyle(e).lineHeight) + 1')
    reading.click()
    expect(reader.get_by_role('slider', name='Text size')).to_be_visible()
    button('Close reading preferences').click()
    button('Show plain text').click()
    expect(reader.locator('article')).to_contain_text('# Sorting returns')
    button('Next section').click()
    expect(reader.locator('article')).to_contain_text('End of the guide.')
    button('Previous section').click()
    expect(reader.locator('article')).to_contain_text('# Sorting returns')
    assert reader.evaluate('node => node.scrollWidth <= node.clientWidth + 1')
    tab.keyboard.press('Escape')
    expect(reader).to_have_count(0)
    expect(button('Read Desk notes')).to_be_focused()
    button('Chunks').click()
    expect(main.get_by_text(chunk['content'])).to_be_visible()
    expect(button('Edit')).to_have_count(0)
    expect(button('Re-embed')).to_have_count(0)
    assert_size()
    assert not writes

    # A member can be delegated just source editing.
    workspace.update(permissions=['sources'])
    open_url(path)
    button('Voice memo').click()
    memo = tab.get_by_role('dialog', name='Voice memo', exact=True)
    expect(memo).to_contain_text('Audio transcription is off')
    memo.get_by_label('Transcript', exact=True).fill('Please count the maps.')
    button('Review memo').click()
    expect(button('Save transcript')).to_be_visible()
    expect(tab.get_by_text('Follow-up tasks')).to_have_count(0)
    tab.keyboard.press('Escape')
    tab.get_by_role('button', name='Discard memo').click()
    expect(memo).to_have_count(0)
    button('Chunks').click()
    expect(main.get_by_label('Notebook title')).to_have_count(0)
    button('Edit').click()
    text = main.get_by_label('Chunk 1')
    text.fill('Check the blue return tray.')
    button('Sources').click()
    button('Read Desk notes').click()
    expect(reader.get_by_text('Check the return tray.', exact=True)).to_be_visible()
    tab.keyboard.press('Escape')
    button('Return to edit').click()
    expect(text).to_have_value('Check the blue return tray.')
    assert not writes
    button('Save').click()
    expect(main.get_by_role('alert')).to_contain_text('Couldn’t save')
    button('Study').click()
    button('Chunks').click()
    expect(text).to_have_value('Check the blue return tray.')
    button('Save').click()
    expect(main.get_by_text('Saved. Re-embed', exact=False)).to_be_visible()
    button('Re-embed').click()
    expect(main.get_by_role('alert')).to_contain_text('Couldn’t confirm')
    button('Re-embed').click()
    expect(main.get_by_text('Embedding updated for this chunk.')).to_be_visible()
    assert writes == ['edit', 'edit', 'embed', 'embed']
    assert_size()

    workspace.update(role='editor', permissions=['aiUse'])
    open_url(path)
    button('Voice memo').press('Enter')
    memo.locator('input[type=file]').set_input_files(dict(name='PLAUD desk.txt', mimeType='text/plain', buffer=b'Please count the maps.'))
    expect(memo.get_by_label('Transcript', exact=True)).to_have_value('Please count the maps.')
    button('Review memo').press('Enter')
    review = tab.get_by_role('dialog', name='Review memo')
    review.get_by_label('Task 1', exact=True).fill('Create a notebook for Maps.')
    button('Check edited tasks').press('Enter')
    effect = review.get_by_label('When saving task 1', exact=True)
    expect(effect).to_have_value('task')
    effect.select_option('run')
    expect(button('Save & run 1 action')).to_be_visible()
    for field in ['Title', 'Tags']:
        review.get_by_label(field, exact=True).press('Enter')
        expect(review.get_by_label(field, exact=True)).to_be_focused()
    assert not memo_attempts
    review.get_by_label('Task 1', exact=True).fill('Count the maps at 9.')
    expect(effect).to_have_count(0)
    review.get_by_label('Tags').fill('Desk, Maps')
    button('Clear selection').click()
    expect(button('Save transcript')).to_be_visible()
    button('Select all').click()
    assert review.evaluate('node => node.scrollWidth <= node.clientWidth + 1')
    button('Save & create 1 task').click()
    expect(review.get_by_role('alert')).to_contain_text('retry without duplicating')
    expect(review.get_by_role('alert')).to_be_focused()
    expect(review.get_by_role('alert')).to_be_in_viewport()
    expect(review.get_by_label('Task 1', exact=True)).to_have_value('Count the maps at 9.')
    button('Save & create 1 task').click()
    receipt = tab.get_by_role('dialog', name='Already saved')
    expect(receipt.get_by_role('link', name='Open tasks')).to_have_attribute('href', '/app/space/' + space + '/page/' + item)
    assert len(memo_attempts) == 2
    tab.keyboard.press('Escape')
    expect(button('Voice memo')).to_be_focused()
    name = main.get_by_label('Notebook title')
    name.fill('New visitor desk')
    name.press('Enter')
    expect(main.get_by_role('alert')).to_contain_text('Couldn’t confirm the notebook change.')
    expect(name).to_have_value('New visitor desk')
    button('Retry save').click()
    expect(main.get_by_text('Notebook saved')).to_be_visible()
    assert writes[-2:] == ['save', 'save'] and notebook['title'] == 'New visitor desk'
    go_home()
    recent = region.get_by_role('link', name='New visitor desk', exact=False)
    expect(recent).to_have_attribute('href', '/app/space/' + space + '/notebook/' + book)
    assert tab.evaluate("space => localStorage.getItem('set_recent:reader:' + space)", space) == 'notebook/' + book
    assert_size()
    chat = tab.locator('[data-copilot-popup]')
    if width > 900:
        tab.get_by_role('button', name='Type to Copilot', exact=True).first.click()
        expect(chat.get_by_role('link', name='Reopen New visitor desk')).to_have_attribute('href', '/app/space/' + space + '/notebook/' + book)
        chat.get_by_role('link', name='Reopen New visitor desk').click()
        expect(chat).to_have_count(0)
        expect(name).to_be_visible()

    user.update(id='different-account')
    open_url(team)
    expect(main.get_by_role('link', name='Open notebooks', exact=True)).to_be_visible()
    expect(region).to_have_count(0)
    if width > 900:
        tab.get_by_role('button', name='Type to Copilot', exact=True).first.click()
        expect(chat.get_by_role('button', name='Find a source')).to_be_visible()
        expect(chat).not_to_contain_text('New visitor desk')
    user.update(id='reader')
    open_url(team)
    button('On this device').click()
    button('Clear and turn off').click()
    expect(button('Turn on')).to_be_visible()
    open_url(path)
    expect(name).to_be_visible()
    go_home()
    expect(region).to_have_count(0)
    button('Turn on').click()
    open_url(path)
    expect(name).to_be_visible()
    go_home()
    expect(recent).to_be_visible()
    button('On this device').click()
    button('Remove New visitor desk from recently opened').click()
    expect(recent).to_have_count(0)
    assert tab.evaluate("key => localStorage.getItem(key)", 'set_recent:reader:' + space) is None

    open_url(team + '/notebooks')
    button('New notebook').press('Enter')
    title = main.get_by_label('New notebook title')
    expect(title).to_be_focused()
    title.fill('Book cart')
    button('Create').click()
    expect(main.get_by_role('alert')).to_contain_text('Couldn’t confirm notebook creation.')
    expect(main.get_by_text('Book cart', exact=True)).to_be_visible()
    expect(title).to_have_value('Book cart')
    assert writes.count('create') == 1
    assert_size()

    # Only a source in this notebook can be opened by a shared result link.
    workspace.update(role='viewer', permissions=['mcpUse'])
    open_url(path + '?source=' + other)
    expect(main.get_by_role('alert')).to_contain_text('no longer available')
    expect(reader).to_have_count(0)
    button('Dismiss').click()
    expect(tab).to_have_url(path)
    open_url(path + '?source=' + source)
    expect(reader.locator('article')).to_contain_text('Sorting returns')
    tab.keyboard.press('Escape')
    expect(tab).to_have_url(path)

    # No AI permission is needed to prepare a question for an authorized MCP
    # client. Opening or copying must never invoke chat, search or a write.
    faults.add('question')
    button('Ask an agent').click()
    ask = tab.get_by_role('dialog', name='Ask about this notebook')
    expect(ask.get_by_role('alert')).to_be_visible()
    faults.remove('question')
    button('Retry').click()
    expect(ask).to_contain_text('Library agent')
    expect(button('Search text')).to_have_count(0)
    expect(button('Watch changes')).to_have_count(0)
    expect(button('Send to Copilot')).to_have_count(0)
    expect(button('Copy question')).to_be_disabled()
    ask.get_by_role('textbox').fill('Which tray for holds?')
    button('Checklist').click()
    review = ask.get_by_role('link', name='Review access')
    expect(review).to_have_attribute('target', '_blank')
    expect(review).to_have_attribute('rel', 'noopener noreferrer')
    tab.evaluate("window.dispatchEvent(new Event('focus'))")
    expect(ask.get_by_role('textbox')).to_have_value('Which tray for holds?')
    expect(button('Checklist')).to_have_attribute('aria-pressed', 'true')
    button('Copy question').click()
    expect(ask).to_contain_text('Copy the selected text manually.')
    tab.evaluate('window.permitCopy = true')
    button('Copy question').click()
    tab.wait_for_function('window.copied !== undefined')
    value = tab.evaluate('window.copied')
    assert book in value and 'search_knowledge' in value and 'Make a checklist' in value
    assert 'Which tray for holds?' in value and 'Desk notes' not in value and 'New visitor desk' not in value
    expect(ask.locator('code')).to_have_text(value)
    assert ask.evaluate('node => node.scrollWidth <= node.clientWidth + 1')
    ask.get_by_role('textbox').fill('Where is the desk?')
    expect(ask.get_by_text('Copied', exact=True)).to_have_count(0)
    tab.keyboard.press('Escape')
    expect(ask).to_have_count(0)
    question['source']['id'] = other
    button('Ask an agent').click()
    expect(ask.get_by_role('alert')).to_be_visible()
    expect(button('Copy question')).to_have_count(0)
    question['source'].update(id=book, readySources=0)
    button('Retry').click()
    expect(ask).to_contain_text('No searchable sources yet')
    expect(button('Copy question')).to_have_count(0)
    assert_size()

    # Search watches, all-source watches and connecting without sending are distinct.
    workspace.update(role='editor', permissions=['mcpUse', 'drafts'])
    question.update(practice=True, clients=[], localSearch=dict(canConnect=True, agents=[]))
    question['source']['readySources'] = 1
    open_url(path)
    button('Ask an agent').click()
    field = ask.get_by_role('searchbox', name='Search this notebook')
    expect(button('Connect and find')).to_be_disabled()
    field.fill('tray')
    field.press('Enter')
    expect(ask).to_contain_text('Check your sources.')
    expect(field).to_have_value('tray')
    expect(button('Run once')).to_have_attribute('aria-pressed', 'true')
    button('Watch matches').press('Enter')
    expect(button('Connect and watch')).to_be_enabled()
    expect(ask).to_contain_text('once a minute')
    assert len(first_attempts) == 1
    field.press('Enter')
    expect(ask).to_contain_text('Check your sources.')
    button('Watch changes').press('Enter')
    button('Connect and watch').press('Enter')
    expect(ask).to_contain_text('Check agent access.')
    assert len(first_attempts) == len({a['requestId'] for a in first_attempts}) == 3
    button('Search text').press('Enter')
    field.fill('tray')
    button('Connect only').click()
    expect(button('Find passages')).to_be_enabled()
    expect(field).to_have_value('tray')
    save = ask.get_by_role('checkbox', name='Save reply as a private draft')
    expect(save).not_to_be_checked()
    save.press('Space')
    expect(ask).to_contain_text('Nothing is published.')
    button('Watch matches').press('Enter')
    expect(save).to_have_count(0)
    expect(ask).not_to_contain_text('Nothing is published.')
    button('Watch search').press('Enter')
    expect(ask).to_contain_text('Already watching this request.')
    expect(ask.get_by_role('link', name='Open Watching')).to_have_attribute(
        'href', '/app/space/' + space + '/inbox?view=agents&filter=watching&forAgent=' + item)
    expect(field).to_have_value('tray')
    assert len(match_attempts) == 1
    button('Run once').press('Enter')
    expect(save).not_to_be_checked()
    save.press('Space')
    assert not assigned
    field.press('Enter')
    match = ask.get_by_role('link', name='Notebook source Desk notes')
    expect(match).to_have_attribute('href', '/app/space/' + space + '/notebook/' + book + '?source=' + source)
    assert len(assigned) == 1
    expect(ask.get_by_role('link', name='Open private draft')).to_have_attribute('href', '/app/space/' + space + '/pages?draft=' + source)
    expect(button('Create private draft')).to_have_count(0)
    button('Practice these passages').click()
    game = tab.get_by_role('dialog', name='Quick practice')
    expect(game.get_by_role('textbox', name='Missing word')).to_be_visible()
    button('Show word').click()
    expect(game.get_by_role('link', name='Open source Desk notes')).to_have_attribute(
        'href', '/app/space/' + space + '/notebook/' + book + '?source=' + source)
    tab.keyboard.press('Escape')
    expect(game).to_have_count(0)
    expect(ask).to_be_visible()
    assert not practice
    button('Refine search').click()
    expect(field).to_be_focused()
    expect(field).to_have_value('tray')
    button('Watch changes').press('Enter')
    expect(ask).to_contain_text('No AI needed.')
    expect(button('Watch notebook')).to_be_enabled()
    assert not watches
    button('Watch notebook').press('Enter')
    expect(ask).to_contain_text('Couldn’t confirm this watch')
    button('Watch notebook').press('Enter')
    expect(ask).to_contain_text('Watching with SET agent')
    assert len(watches) == 2 and len(assigned) == 1
    expect(ask.get_by_role('link', name='Open watch')).to_have_attribute(
        'href', '/app/space/' + space + '/inbox?view=agents&requestId=' + watches[0]['requestId'] + '&filter=watching')
    expect(button('Watch notebook')).to_have_count(0)
    assert_size()
    button('Ask a question').click()
    button('Quiz me').click()
    keywords = ask.get_by_role('searchbox', name='Keywords')
    keywords.fill('!')
    expect(button('Start practice')).to_be_disabled()
    keywords.fill('tray')
    faults.add('round')
    button('Start practice').press('Enter')
    expect(game.get_by_role('alert')).to_be_visible()
    faults.remove('round')
    faults.add('no-round')
    button('Retry').click()
    expect(game).to_contain_text('No complete sentences matched')
    button('Go back').click()
    expect(keywords).to_have_value('tray')
    faults.remove('no-round')
    button('Start practice').click()
    guess = game.get_by_role('textbox', name='Missing word')
    button('Hint').click()
    expect(game).to_contain_text('Starts with r')
    guess.fill('private guess')
    guess.press('Enter')
    expect(game).to_contain_text('The source uses “return”')
    button('Try again').click()
    expect(guess).to_have_value('')
    guess.fill(' RETURN ')
    guess.press('Enter')
    expect(game).to_contain_text('Exact match')
    button('Finish').click()
    expect(game).to_contain_text('1 card reviewed')
    button('Practice again').click()
    expect(guess).to_have_value('')
    assert game.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    button('End practice').click()
    expect(ask).to_be_visible()
    assert len(assigned) == 1 and len(practice) == 3
    assert_size()
    tab.close()
    assert not issues, issues


with sync_playwright() as p:
    for engine, width in [('chromium', 1280), ('webkit', 320)]:
        browser = getattr(p, engine).launch()
        exercise(browser, width)
        browser.close()
        print('PASS', engine, 'device history, notebook access, retries, delegation, private practice and isolation')

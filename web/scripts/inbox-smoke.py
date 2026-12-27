"""Workspace inbox with synthetic accounts, a lost write response and unavailable services."""
import os
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get('SET_WEB_TEST_BASE', 'http://127.0.0.1:5173').rstrip('/')
assert urlparse(base).hostname in {'localhost', '127.0.0.1'}
space = '10000000-0000-4000-8000-000000000001'
other = '10000000-0000-4000-8000-000000000002'
notice_id = '30000000-0000-4000-8000-000000000001'
root = '/app/space/' + space
api = '/api/spaces/' + space
now = datetime.now(timezone.utc)


def exercise(browser, width, owner):
    page = browser.new_page(viewport={'width': width, 'height': 895}, reduced_motion='reduce', service_workers='block')
    page.route_web_socket('**/*', lambda socket: None)
    page.add_init_script("localStorage.setItem('set_token', 'test-only')")
    page.add_init_script("localStorage.setItem('set_theme', '" + ('light' if owner else 'dark') + "')")
    page.add_init_script("""Object.defineProperty(navigator, 'clipboard', {value: {writeText: async value => {
        if (window.blockCopy) throw Error('Unavailable')
        window.copied = value
    }}})""")
    errors, writes, requests = [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    user = dict(id='reader', name='Casey', email='casey@example.invalid', onboarding=dict(welcomed=True))
    spaces = [dict(id=space, name='Robotics lab', role='owner' if owner else 'viewer', kind='team', permissions=[]),
              dict(id=other, name='Independent team', role='viewer', kind='team', permissions=[])]
    path = dict(id='lesson', title='First week in the lab', due_date=(date.today() + timedelta(days=1)).isoformat(),
                done=1, total=3, nextPageId='materials', nextPageTitle='Safety and supplies', nextIndex=1)
    notices = [
        dict(id=notice_id, type='mention', read=False, payload=dict(pageId='testing', spaceId=space,
             pageTitle='Prototype checklist', fromName='Robin'), createdAt=(now - timedelta(minutes=12)).isoformat()),
        dict(id='assigned', type='assigned', read=False, payload=dict(spaceId=space, pathId='lesson',
             title=path['title'], fromName='Morgan'), createdAt=(now - timedelta(hours=2)).isoformat()),
        dict(id='comment', type='comment', read=True, payload=dict(pageId='parts', spaceId=space,
             pageTitle='Workshop schedule', fromName='Sam'), createdAt=(now - timedelta(days=1)).isoformat()),
    ]
    held, sent, delivery_checks = [], [], []
    agent = dict(id='desk', name='Safety desk', policy='granted', mcpScope='mcp:read mcp:reply',
                 canAssign=True, hasAssignments=True, canCheck=True, questionKinds=['page'],
                 permissionCheck=dict(ok=True, at=now.isoformat()),
                 tasks=[dict(name='set/my-tasks', tool='list_my_tasks', title='Prioritize my tasks')])
    state = dict(fail=False, tasks=True, empty=False, agent_error=0)
    lab = '40000000-0000-4000-8000-000000000001'
    work = [
        dict(id='one', requestId='a', summary='Where do returned tools go?', agentName='Lab assistant',
             agentId=lab, state='completed', version=3, unread=True, saved=False, replyDraft=dict(id=None, exists=False, published=False),
             reply='Use the return shelf by the door. See “Workshop checklist”.',
             instructions='Check the latest workshop checklist. Include a citation.',
             links=[dict(kind='page', id=notice_id, title='Workshop checklist', changed=True),
                    dict(kind='notebook', id=other, title='Weekend shifts')]),
        dict(id='two', requestId='b', summary='Find the latest inspection sheet', agentName='Safety desk',
             agentId='desk', state='pending', instructions='Find the latest inspection sheet'),
        dict(id='three', requestId='c', summary='Review the packing list', agentName='Lab assistant',
             agentId='lab', state='declined', reply='<b>Access changed</b>', instructions='Check the packing list.',
             links=[dict(kind='page', unavailable=True)]),
    ]

    def transport(route):
        req = route.request
        url = urlparse(req.url)
        if url.netloc != urlparse(base).netloc:
            return route.abort()
        if not url.path.startswith('/api/'):
            return route.continue_()
        p = url.path
        requests.append(p)
        if p == api + '/mcp/reading-list':
            assert owner and req.method == 'GET'
            assert parse_qs(url.query) == {'refs': ['page:' + notice_id + ',notebook:' + other]}
            return route.fulfill(json=dict(copilot='denied', mcp='enabled', clients=['Second agent'],
                assignees=[dict(id='40000000-0000-4000-8000-000000000002', name='Second agent')],
                sources=[dict(kind='page', id=notice_id, approved=False), dict(kind='notebook', id=other, readySources=1)]))
        if p == api + '/mcp/mine':
            assert owner and req.method == 'GET'
            if state.get('link_offline'):
                return route.fulfill(status=503, json=dict(error='Unavailable'))
            return route.fulfill(json=dict(connections=state.get('installations', [agent]), mcpEnabled=True))
        if p == '/api/v1/spaces/' + space + '/tools/create_handoff':
            assert owner and req.method == 'POST'
            payload = req.post_data_json['arguments']
            if 'reviewing' in state:
                assert payload['agentId'] == lab and payload['recipientId'] == 'reader' and payload['requireMcpReply']
                assert payload['pickupId'] == notice_id and payload['watch'] is True
                assert payload['instructions'].startswith('Prepare my top three open tasks')
                assert 'privateDraft' not in payload and 'questionSources' not in payload
                state['reviewing'].append(payload)
                return route.fulfill(status=403, json=dict(error='Access changed.'))
            assert payload['agentId'] == 'desk' and payload['recipientId'] == 'reader' and payload['requireMcpReply']
            if payload.get('repeatOf'):
                assert payload['repeatOf'] == sent[0]['requestId'] and payload['repeatOf'] != payload['requestId']
                assert payload['instructions'] == 'Check my next shift.' and 'questionSources' not in payload
                assert not payload.get('privateDraft') and not payload.get('pickupId')
                state['repeated'] = payload
                return route.fulfill(status=409, json={'error': 'Refresh'})
            sent.append(payload)
            if len(sent) == 1:
                return route.abort()
            assert sent[0] == payload
            work.insert(0, dict(payload, id='new', agentName=agent['name'], state='pending'))
            return route.fulfill(json={'result': {'id': 'new', 'state': 'pending'}})
        if p == '/api/v1/spaces/' + space + '/tools/cancel_handoff':
            assert owner and req.method == 'POST'
            args = req.post_data_json['arguments']
            assert args['id'] == 'two' and args['version'] == work[1]['version']
            state['cancel'] = state.get('cancel', 0) + 1
            if state['cancel'] == 1:
                work[1].update(version=3, pickup='picked', state='accepted')
                return route.fulfill(status=409, json=dict(error='Already picked up.'))
            work[1].update(version=4, state='cancelled')
            return route.abort()  # The next read must reconcile the lost response.
        if p == api + '/mcp/mine/handoffs/new/checklist':
            payload = req.post_data_json
            progress = work[0]['checklist']
            change = state.pop('list_change')
            assert req.method == 'PUT' and payload == dict(version=10, revision=progress['revision'], **change)
            if state.pop('list_conflict', False):
                progress.update(checked=[], revision=progress['revision']+1)
                return route.fulfill(status=409, json=dict(error='Stale'))
            if state.pop('list_offline', False):
                return route.fulfill(status=503, json=dict(error='Unavailable'))
            progress.update(revision=progress['revision']+1)
            if 'listed' in change:
                progress.update(listed=change['listed'])
            else:
                assert change['checked']
                progress['checked'].append(change['index'])
            return route.fulfill(json=progress)
        if p == api + '/mcp/mine/handoffs/one/marks':
            assert owner and req.method == 'PUT'
            mark = req.post_data_json
            assert mark['version'] == work[0]['version']
            if 'seen' in mark:
                assert mark == dict(seen=True, version=3)
                state['reads'] = state.get('reads', 0) + 1
                work[0]['unread'] = False
            else:
                assert mark == dict(saved=True, version=3)
                state['saves'] = state.get('saves', 0) + 1
                if state['saves'] == 1:
                    return route.fulfill(status=503)
                work[0]['saved'] = mark['saved']
            return route.fulfill(json=dict(saved=work[0]['saved'], seen=not work[0]['unread']))
        if p.startswith(api + '/mcp/mine/handoffs/new/cards/'):
            assert owner and req.method == 'GET'
            query = parse_qs(url.query)
            assert query['version'] == ['6']
            if p.endswith('/1'):
                return route.fulfill(json=dict(items=[], more=False))
            assert p.endswith('/0')
            if not state.get('cards_online'):
                return route.fulfill(status=503)
            if query['offset'] == ['6']:
                return route.fulfill(json=dict(items=[], more=False))
            assert query['offset'] == ['0']
            return route.fulfill(json=dict(items=[dict(id=lab, published=True, unavailable=False,
                title='Return <i>labels</i>')], more=True))
        if p == api + '/mcp/mine/handoffs/new/changes/0':
            assert req.method == 'GET' and parse_qs(url.query) == {'version': ['6']}
            if not state.get('compare_online'):
                return route.fulfill(status=503)
            return route.fulfill(json=dict(
                before=dict(title='Old checklist', markdown='First line\nOld entry', at=now.isoformat()),
                after=dict(title='Workshop checklist', markdown='First line\nNew <i>entry</i>', at=now.isoformat())))
        if p == api + '/mytasks/checklists/' + notice_id:
            assert req.method == 'GET'
            return route.fulfill(json=dict(title='Checklist', version=lab, source='d' * 32, revision=0,
                steps=['Dry supplies', 'Store tools'], after='Check the date.', listed=False, checked=[]))
        if p.startswith(api + '/mcp/mine/handoffs/new/passages/'):
            assert req.method == 'GET' and parse_qs(url.query) == {'version': [str(work[0]['version'])]}
            part = int(p.rsplit('/', 1)[1])
            assert part in (0, 1)
            if not state.get('read_online'):
                return route.abort()
            if part == 1:
                if state.pop('private_preview', False):
                    return route.fulfill(json=dict(title='Checklist', kind='page', id=notice_id, pageRevision='d' * 32,
                        before='', focus='- Dry supplies\n- Store tools\n', after='Check the date.'))
                return route.fulfill(status=409, json={'error': 'Source changed.'})
            hit = work[0]['results']['hits'][part]
            return route.fulfill(json=dict(hit, before='Read the next step. ', focus=hit['excerpt'], after=' Dry tools before storage.'))
        if p == api + '/mcp/mine/handoffs/new/marks':
            assert owner and req.method == 'PUT'
            assert req.post_data_json == dict(earlierUpdates=True, version=6)
            state['earlier'] = state.get('earlier', 0) + 1
            if state['earlier'] == 1:
                return route.fulfill(status=503)
            work[0]['watch']['earlierUnread'] = 0
            return route.abort()  # The server received it. Refresh once without resending.
        if p == api + '/mcp/mine/handoffs/new/watch':
            assert owner
            if req.method == 'GET':
                state['history'] = state.get('history', 0) + 1
                if not state.get('history_online'):
                    return route.fulfill(status=503)
                if url.query:
                    assert parse_qs(url.query) == {'from': [lab]}
                    return route.fulfill(json=dict(items=[
                        dict(requestId=lab, deliveredAt=now.isoformat(), unread=False, initial=True)]))
                return route.fulfill(json=dict(items=[
                    dict(requestId=work[0]['requestId'], deliveredAt=now.isoformat(), unread=False, initial=False,
                         changes=dict(kind='passages', added=2, updated=1, gone=1)),
                    dict(requestId=other, deliveredAt=now.isoformat(), unread=True, initial=False,
                         changes=dict(kind='passages', added=1, updated=0, gone=0))], next=lab))
            if req.method == 'PUT':
                if 'pinned' in req.post_data_json:
                    home = work[0]['watch']['home']
                    assert req.post_data_json == dict(homeVersion=home['version'], generation=other, pinned=not home['pinned'])
                    if state.pop('pin_offline', False):
                        return route.fulfill(status=503)
                    home.update(pinned=not home['pinned'], version=home['version'] + 1)
                    if home['pinned']:
                        return route.abort()  # A lost pin response is settled by reloading the reply.
                    return route.fulfill(json=home)
                enabled = not work[0]['watch']['enabled']
                assert req.post_data_json == dict(previous=None if enabled else other, version=6, pickupId=lab, enabled=enabled)
                work[0].update(watching=enabled, watchStopped=not enabled, watch=dict(enabled=enabled, generation=other if enabled else notice_id,
                    checkedAt=None, latestRequest=work[0]['requestId'] if enabled else None, pickupId=lab,
                    home=dict(pinned=False, version=1) if enabled else None))
                if enabled:
                    return route.abort()  # The new watch survives a dropped acknowledgement.
                return route.fulfill(json=dict(enabled=False))
            assert req.method == 'POST' and req.post_data_json == dict(generation=other)
            state['checks'] = state.get('checks', 0) + 1
            if state['checks'] == 1:
                return route.fulfill(status=503)
            work[0]['watch'].update(checkedAt=now.isoformat())
            return route.fulfill(json=dict(enabled=True, changed=False, checkedAt=now.isoformat(), requestId=work[0]['requestId']))
        if p == api + '/mcp/mine/handoffs/one/draft':
            assert owner and req.method == 'POST'
            assert req.post_data_json == {'previous': None, 'version': 3}
            work[0]['replyDraft'].update(id=notice_id, exists=True)
            return route.abort()  # The server saved one draft, but the response never arrived.
        if p == api + '/mcp/mine/desk/handoffs/two/pickup':
            assert owner and req.method == 'POST'
            if req.post_data_json.get('enableInSet'):
                assert req.post_data_json == dict(enableInSet=True, previous=lab, version=2)
                work[1].pop('enableInSet')
                work[1].update(pickup='queued')
                return route.fulfill(status=409, json=dict(error='Listener connected.'))
            assert req.post_data_json == dict(pickupId=lab, version=1)
            state['queued'] = state.get('queued', 0) + 1
            if state['queued'] == 1:
                return route.fulfill(status=503)
            work[1].pop('queueId')
            work[1].update(version=2, pickup='waiting')
            return route.abort()  # Refresh must find the queued item after an uncertain response.
        if p == api + '/mcp/mine/desk/handoffs':
            assert sent and req.method == 'GET'
            assert parse_qs(url.query) == {'requestId': [sent[0]['requestId']]}
            if state.get('repeat'):
                if state['repeat'] == 'fail':
                    return route.fulfill(status=503)
                return route.fulfill(json=dict(items=work[:1], more=False))
            delivery_checks.append(sent[0]['requestId'])
            return route.fulfill(json=dict(items=[], more=False))
        if req.method == 'PUT':
            writes.append((p, req.post_data_json))
            if len(writes) == 1:
                return route.fulfill(status=503, json=dict(error='Try again'))
            notices[0]['read'] = req.post_data_json['read']
            return route.fulfill(json=dict(read=notices[0]['read']))
        if req.method != 'GET' and p != api + '/mcp/mine/handoffs/search':
            writes.append((req.method, p))
        if p == api + '/mytasks':
            if not state['tasks']:
                return route.fulfill(status=503)
            return route.fulfill(json=dict(tasks=[], paths=[] if state['empty'] else [path], completedToday=0))
        if p in (api + '/mcp/mine/handoffs', api + '/mcp/mine/handoffs/search'):
            search = p.endswith('/search')
            assert owner and req.method == ('POST' if search else 'GET')
            if state['agent_error']:
                return route.fulfill(status=state['agent_error'], json=dict(error='Unavailable'))
            args = parse_qs(url.query)
            preview = 'preview' in args
            rows = [] if state['empty'] else [
                dict(row, updatedAt=now.isoformat(), dueAt=(now + timedelta(days=1)).isoformat(),
                     request='Read your SET inbox.', canAssign=state.get('assign', True)) for row in work]
            scoped = {}
            if 'forAgent' in args:
                if args['forAgent'] != [lab]:
                    return route.fulfill(status=404, json=dict(error='Connection unavailable.'))
                rows = [r for r in rows if r['agentId'] == lab]
                scoped = dict(agent=dict(id=lab, name='Lab assistant', native=False,
                                         usage=dict(watching=0, queued=1, limit=5)))
            if state.get('hold'):
                held.append((route, rows))
                return
            if 'requestId' not in args:
                rows = [{k: v for k, v in r.items() if k not in {'instructions', 'request', 'reply', 'links', 'replyDraft'}} for r in rows]
            if search:
                assert 'query' not in args
                term = req.post_data_json['query'].lower()
                rows = [r for r in rows if term in r['summary'].lower() or term in r['agentName'].lower()]
            counts = dict(all=len(rows), unread=sum(r.get('unread', False) for r in rows),
                          attention=sum(r['state'] == 'declined' for r in rows),
                          saved=sum(r.get('saved', False) for r in rows),
                          stopped=sum(r.get('watchStopped', False) for r in rows),
                          watching=sum(r.get('watching', False) for r in rows),
                          active=sum(r['state'] == 'pending' for r in rows))
            active_filter = args.get('filter', ['all'])[0]
            if active_filter != 'all':
                rows = [r for r in rows if r.get('watchStopped' if active_filter == 'stopped' else active_filter)]
            if active_filter == 'watching' and not preview and 'requestId' not in args:
                for row in rows:
                    active = row.pop('watch')
                    row['changes'] = dict(kind='passages', added=0, updated=0, gone=1)
                    row['watchControl'] = dict(kind='search', generation=active['generation'],
                        checkedAt=active['checkedAt'], pickupId=active['pickupId'], home=active['home'])
            if preview:
                if 'home' in args:
                    assert args == {'preview': ['1'], 'home': ['1']} and req.method == 'GET'
                    scoped['pins'] = [dict(id=f'pin-{n}', requestId=f'pin-{n}', summary=f'Watch {n}',
                        updatedAt=now.isoformat(), agentName='Lab assistant', unread=True, tool='find_passages',
                        changes=dict(kind='passages', added=n, updated=1, gone=0) if n != 2 else None)
                        for n in range(1, 4)] if state.get('pins') else []
                rows = rows[:2]
            elif 'requestId' in args:
                rows = [r for r in rows if r['requestId'] == args['requestId'][0]]
            elif args.get('offset') == ['10']:
                rows = rows[2:]
            else:
                return route.fulfill(json=dict(items=rows[:2], more=len(rows) > 2, counts=counts, **scoped))
            return route.fulfill(json=dict(items=rows, more=False, counts=counts, **scoped))
        if p == api + '/agent/receipts':
            assert owner
            action = dict(callId='a', runId='run', tool='create_notebook', status='pending', execution='waiting',
                          requestedAt=int(now.timestamp() * 1000), expiresAt=int(now.timestamp() * 1000) + 60000)
            return route.fulfill(json=dict(receipts=[] if state['empty'] else [action, dict(action, callId='b',
                tool='update_page', status='approved', execution='uncertain')]))
        if p == '/api/notifications':
            query = parse_qs(url.query)
            feed = dict(notifications=notices, unread=sum(not n['read'] for n in notices))
            if 'agentSpaceId' in query:
                assert owner and query['agentSpaceId'] == [space]
                if state.get('multiple'):
                    feed.update(agents=dict(unread=3, requestId=None))
                elif work[0].get('unread'):
                    feed.update(agents=dict(unread=1, requestId=work[0]['requestId']))
            return route.fulfill(json=feed)
        if p == api + '/inbox':
            if state['fail']:
                return route.fulfill(status=503)
            if 'before=' in url.query:
                return route.fulfill(json=dict(notifications=[dict(notices[2], payload=dict(spaceId=space,
                    pageId='past', pageTitle='Last term', fromName='Avery'))], next=None))
            items = [n for n in notices if 'unread=1' not in url.query or not n['read']]
            return route.fulfill(json=dict(notifications=[] if state['empty'] else items,
                                           next=None if state['empty'] or 'unread=1' in url.query else notice_id))
        library = p.startswith(api + '/')
        return route.fulfill(json=dict(user=user, spaces=spaces, settings=dict(surfaces=dict(paths=library)),
            pages=[dict(id='quick', title='Inbox', parent_id=None),
                   dict(id=notice_id, title='Workshop checklist', parent_id=None)] if library else [],
            activities=[], tasks=[], notifications=[],
            notebooks=[dict(id=other, title='Weekend shifts', source_count=1, chunk_count=1)] if library else [], subjects=[], databases=[], providers=[], presets=[], available=False, agents=dict(set_guide={})))

    page.route('**/*', transport)
    page.goto(base + root + '/inbox', wait_until='domcontentloaded')
    main = page.locator('main')

    def button(name):
        return main.get_by_role('button', name=name, exact=True)

    def shot(suffix):
        assert main.evaluate('e => e.scrollWidth <= e.clientWidth + 1')
        if folder := os.environ.get('SET_DESIGN_SCREENSHOTS'):
            Path(folder).mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(Path(folder) / ('inbox-' + suffix + '-' + str(width) + '.png')), animations='disabled')

    expect(main.get_by_text('First week in the lab', exact=False)).to_have_count(1, timeout=45000)
    expect(main.get_by_role('link', name='Quick captures')).to_have_attribute('href', root + '/page/quick')
    expect(main.get_by_text('Prototype checklist', exact=False)).to_be_visible()
    resume = main.get_by_role('link').filter(has_text='Safety and supplies')
    expect(resume).to_have_attribute('href', root + '/page/materials?path=lesson&step=1')
    # overflow-wrap can split the verb into letters without horizontal overflow.
    assert resume.get_by_text('Resume', exact=True).evaluate(
        'el => el.offsetHeight <= parseFloat(getComputedStyle(el).lineHeight) + 1')
    if owner:
        expect(main).to_contain_text('lost confirmation')
        expect(main).to_contain_text('Return to the tab or device')
        expect(button('Approve')).to_have_count(0)
    else:
        expect(button('Approvals')).to_have_count(0)
        assert not any(p.endswith('/agent/receipts') for p in requests)
        expect(button('Agent work')).to_have_count(0)
        expect(button('Cancel assignment')).to_have_count(0)
        assert not any(p.endswith('/mcp/mine/handoffs') for p in requests)
    shot('all')
    if owner:
        expect(main).not_to_contain_text(work[0]['reply'])
        assert 'reads' not in state
        bell = page.get_by_role('button', name='Notifications', exact=True)
        panel = page.get_by_role('region', name='Notifications')
        expect(bell).to_contain_text('3')
        bell.press('Enter')
        update = panel.get_by_role('link', name='1 unread agent update')
        expect(update).to_have_attribute('href', root + '/inbox?view=agents&requestId=a')
        expect(panel).not_to_contain_text(work[0]['summary'])
        expect(panel).not_to_contain_text(work[0]['reply'])
        expect(panel.get_by_role('button', name='Mark notices read')).to_be_visible()
        assert panel.evaluate('e => e.scrollWidth <= e.clientWidth + 1')
        # At twice the normal text size, keep the bell and the complete menu
        # in view. Test the phone and the desktop sidebar breakpoint.
        page.evaluate("document.documentElement.style.fontSize = '200%'")
        page.set_viewport_size({'width': 320 if width < 768 else 1024, 'height': 895})
        bar = main.locator(':scope > header')
        for part in (bar, bell, panel, update):
            assert part.evaluate('''e => {
                const rect = e.getBoundingClientRect()
                return rect.left >= -1 && rect.right <= innerWidth + 1 && e.scrollWidth <= e.clientWidth + 1
            }''')
        if width < 768:
            assert bar.locator('button:visible').evaluate_all(
                'nodes => nodes.every(n => n.offsetWidth >= 44 && n.offsetHeight >= 44)')
        page.keyboard.press('Escape')
        expect(bell).to_be_focused()
        page.evaluate("document.documentElement.style.fontSize = ''")
        page.set_viewport_size({'width': width, 'height': 895})
        bell.press('Enter')
        expect(update).to_be_visible()
        state['hold'] = True
        update.press('Enter')
        expect(panel).to_have_count(0)
        expect(main).to_contain_text('Checking your inbox')
        shot('loading')
        state['hold'] = False
        held[0][0].fulfill(json=dict(items=held[0][1][:1], more=False))
        expect(main.get_by_text(work[0]['reply'])).to_be_visible()
        expect(button('Agent work')).to_have_attribute('aria-pressed', 'true')
        expect(main.get_by_role('link', name='Manage assignments')).to_have_attribute(
            'href', root + '/settings?tab=mcp&connect=agents&assigned=' + lab)
        sources = main.get_by_role('region', name='Selected sources')
        expect(sources.get_by_role('link', name='Page Workshop checklist')).to_have_attribute('href', root + '/page/' + notice_id)
        expect(sources.get_by_role('link', name='Notebook Weekend shifts')).to_have_attribute('href', root + '/notebook/' + other)
        expect(sources).to_contain_text('Changed since assignment')
        reuse = button('New question with these sources')
        expect(reuse).to_have_count(0)
        shot('reply')
        button('Save for later').click()
        expect(main).to_contain_text('Update failed. Try again.')
        button('Save for later').click()
        expect(button('Saved · Remove from saved')).to_have_attribute('aria-pressed', 'true')
        assert state['reads'] == 1 and state['saves'] == 2
        expect(bell).to_contain_text('2')
        state['multiple'] = True
        bell.press('Enter')
        expect(panel.get_by_role('link', name='3 unread agent updates')).to_have_attribute(
            'href', root + '/inbox?view=agents&filter=unread')
        expect(bell).to_contain_text('5')
        bell.press('Escape')
        expect(panel).to_have_count(0)
        state['multiple'] = False
        button('Create private draft').press('Enter')
        expect(main).to_contain_text('Couldn’t confirm the save.')
        button('Refresh').click()
        expect(main.get_by_role('link', name='Open private draft')).to_have_attribute(
            'href', root + '/pages?draft=' + notice_id)
        button('Copy reply').click()
        expect(button('Copy reply')).to_have_text('Copied')
        assert page.evaluate('window.copied') == work[0]['reply']
        page.evaluate('window.blockCopy = true')
        button('Copy reply').click()
        expect(main).to_contain_text('Copy the selected reply manually.')
        assert page.evaluate('String(window.getSelection())') == work[0]['reply']
        page.evaluate('window.blockCopy = false')
        work[0]['links'][0]['changed'] = False
        state['assign'] = False
        button('Refresh').click()
        expect(main.get_by_role('link', name='Review access')).to_be_visible()
        expect(reuse).to_have_count(0)
        state['assign'] = True
        button('Refresh').click()
        reuse.press('Enter')
        expect(page).to_have_url(base + root + '/workflows?view=agent')
        expect(main.get_by_role('heading', name='Your question')).to_be_focused()
        expect(button('Remove Workshop checklist')).to_be_visible()
        expect(button('Remove Weekend shifts')).to_be_visible()
        question = main.get_by_role('textbox', name='What should the agent look for?', exact=False)
        expect(question).to_have_value('')
        question.fill('Which shift returns the tools?')
        expect(main).to_contain_text('This agent can’t answer from all selected sources')
        expect(button('Assign to agent')).to_be_disabled()
        assert not sent and not writes
        formats = main.get_by_role('group', name='Answer format')
        assert formats.evaluate("""el => [...el.querySelectorAll('button')].every(b => {
            const range = document.createRange()
            range.selectNodeContents(b)
            return range.getClientRects().length === 1 && b.scrollWidth <= b.clientWidth + 1
        })""")
        shot('reuse')
        page.go_back()
        expect(reuse).to_be_visible()
        main.get_by_text('Original instructions').click()
        expect(main.get_by_text(work[0]['instructions'])).to_be_visible()
        button('All agent work').click()
        main.get_by_role('link').filter(has_text=work[1]['summary']).click()
        expect(button('Copy agent prompt')).to_be_visible()
        expect(button('Copy reply')).to_have_count(0)
        expect(reuse).to_have_count(0)
        shot('pending')
        work[1].update(queueId=lab, version=1)
        button('Refresh').click()
        expect(button('Queue for pickup')).to_be_visible()
        expect(button('Copy agent prompt')).not_to_be_visible()
        button('Queue for pickup').press('Enter')
        expect(main).to_contain_text('Couldn’t confirm pickup')
        button('Queue for pickup').click()
        expect(main).to_contain_text('Waiting for the listener')
        assert state['queued'] == 2
        expect(button('Queue for pickup')).to_have_count(0)
        main.get_by_text('Pick up manually', exact=True).click()
        expect(button('Copy agent prompt')).to_be_visible()
        shot('pickup-offline')
        enable = button('Enable and run')
        expect(enable).to_have_count(0)
        work[1].update(enableInSet=dict(previous=lab), instructions=
                       'Can you edit pages here? Check your SET permissions and reply without opening or changing a page.')
        button('Refresh').click()
        expect(enable).to_be_visible()
        expect(main).to_contain_text('Other queued tasks need manual pickup.')
        expect(main).to_contain_text('Custom AI replies stay off.')
        task_preview = main.get_by_text('Check page editing access without opening a page', exact=True)
        expect(main.get_by_text(work[1]['instructions'])).not_to_be_visible()
        task_preview.press('Enter')
        expect(main.get_by_text(work[1]['instructions']).first).to_be_visible()
        task_preview.press('Enter')
        shot('switch-pickup')
        enable.press('Enter')
        expect(main).to_contain_text('Queued for automatic pickup')
        expect(enable).to_have_count(0)
        assert state['queued'] == 2
        cancel = button('Cancel assignment')
        confirm = page.get_by_role('dialog', name='Cancel this assignment?')
        cancel.press('Enter')
        expect(confirm.get_by_role('button', name='Keep assignment')).to_be_focused()
        page.keyboard.press('Enter')
        expect(confirm).not_to_be_visible()
        assert 'cancel' not in state
        cancel.click()
        confirm.get_by_role('button', name='Cancel assignment').click()
        expect(main).to_contain_text('Couldn’t confirm cancellation')
        expect(main).to_contain_text('Picked up automatically')
        assert state['cancel'] == 1
        cancel.click()
        expect(confirm).to_contain_text('can’t undo work')
        shot('cancel')
        confirm.get_by_role('button', name='Cancel assignment').click()
        expect(main).to_contain_text('Cancelled')
        expect(main).not_to_contain_text('Couldn’t confirm cancellation')
        expect(cancel).to_have_count(0)
        assert state['cancel'] == 2
        button('All agent work').click()
        filters = main.get_by_role('group', name='Filter assignments')
        results = main.get_by_role('region', name='Recent assignments')
        filters.get_by_role('button', name='Saved assignments').click()
        expect(results.get_by_role('listitem')).to_have_count(1)
        search = main.get_by_role('searchbox', name='Search assignments by title or agent')
        search.fill('not-in-a-summary')
        expect(main).to_contain_text('No matching assignments')
        assert 'not-in-a-summary' not in page.url
        search.fill('Lab assistant')
        expect(results).to_contain_text(work[0]['summary'])
        shot('saved')
        search.press('Escape')
        expect(search).to_have_value('')
        filters.get_by_role('button', name='All assignments').click()
        button('Older assignments').click()
        main.get_by_role('link').filter(has_text=work[2]['summary']).click()
        expect(main.get_by_text('<b>Access changed</b>')).to_be_visible()
        expect(sources).to_contain_text('Page unavailable')
        expect(sources.get_by_role('link')).to_have_count(0)
        page.go_back()
        button('Newer assignments').click()
        expect(main).to_contain_text(work[0]['summary'])
        scoped = base + root + '/inbox?view=agents&forAgent='
        page.goto(scoped + lab, wait_until='domcontentloaded')
        expect(main).to_contain_text('1 of 5 watches · 1 queued')
        expect(results.get_by_role('listitem')).to_have_count(1)
        expect(results).not_to_contain_text(work[1]['summary'])
        filters.get_by_role('button', name='Saved assignments').press('Enter')
        search.fill('unlisted')
        expect(main).to_contain_text('No matching assignments')
        expect(main).to_contain_text('1 of 5 watches')
        search.press('Escape')
        results.get_by_role('link').press('Enter')
        assert 'forAgent=' + lab in page.url
        button('Back to results').click()
        expect(results.get_by_role('listitem')).to_have_count(1)
        assert 'filter=saved' in page.url and 'forAgent=' + lab in page.url
        page.goto(scoped + other, wait_until='domcontentloaded')
        expect(main).to_contain_text('This connection is unavailable')
        expect(main).not_to_contain_text(work[0]['summary'])
        main.get_by_role('link', name='All agents').press('Enter')
        expect(main).to_contain_text(work[0]['summary'])
        state['agent_error'] = 503
        button('Refresh').click()
        expect(main).to_contain_text('Couldn’t check agent work')
        expect(main).not_to_contain_text(work[0]['summary'])
        shot('agent-error')
        state['agent_error'] = 403
        button('Retry').click()
        expect(main).to_contain_text('Check your workspace access')
        state['agent_error'] = 0
        button('Refresh').click()
        expect(main).to_contain_text(work[0]['summary'])
        button('All').click()
        expect(button('Older updates')).to_be_visible()
    assert not writes, writes
    button('Unread').click()
    expect(main.get_by_text('Workshop schedule', exact=False)).to_have_count(0)
    mark = button('Mark read').first
    mark.click()
    expect(main.get_by_role('alert')).to_contain_text('Save failed')
    mark.click()
    expect(main.get_by_text('Prototype checklist', exact=False)).to_have_count(0)
    button('All').click()
    expect(main.get_by_text('Workshop schedule', exact=False)).to_be_visible()
    button('Mark unread').first.click()
    expect(button('Mark read')).to_have_count(2)
    assert writes == [(api + '/inbox/' + notice_id, {'read': value}) for value in (True, True, False)], writes
    button('Older updates').click()
    expect(main).to_contain_text('Last term')
    expect(main).not_to_contain_text('First week')
    button('Back to latest updates').click()
    expect(main).to_contain_text('First week')
    state['tasks'] = False
    button('Refresh').click()
    expect(main).to_contain_text('Couldn’t check assignments')
    expect(main).to_contain_text('Workshop schedule')
    expect(main).not_to_contain_text('You’re caught up')
    state['tasks'] = True
    button('Retry').click()
    expect(main).to_contain_text('Safety and supplies')
    state.update(fail=True, empty=True)
    button('Refresh').click()
    expect(main).to_contain_text('Couldn’t check updates')
    expect(main).not_to_contain_text('You’re caught up')
    state['fail'] = False
    button('Retry').click()
    expect(main).to_contain_text('You’re caught up')
    if owner:
        button('Agent work').click()
        expect(main).to_contain_text('No agent assignments yet')
        expect(main.get_by_role('link', name='Agent connections')).to_be_visible()
        shot('no-agent-work')
        state['empty'] = False
        page.goto(base + root, wait_until='domcontentloaded')
        expect(button('Ask about learning')).to_be_visible(timeout=30000)
        mailbox = main.get_by_role('region', name='Agent work')
        expect(mailbox.get_by_role('listitem')).to_have_count(2)
        recent = mailbox.get_by_role('link').filter(has_text=work[0]['summary'])
        expect(recent).to_have_attribute('href', root + '/inbox?view=agents&requestId=a')
        expect(mailbox).not_to_contain_text(work[0]['instructions'])
        expect(mailbox).not_to_contain_text(work[0]['reply'])
        expect(mailbox).not_to_contain_text(work[2]['summary'])
        shot('mailbox')
        pinned = main.get_by_role('region', name='Pinned watches')
        expect(pinned).to_have_count(0)
        state['pins'] = True
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        expect(pinned.get_by_role('listitem')).to_have_count(2)
        expect(pinned.get_by_role('link').filter(has_text='Watch 1')).to_contain_text('1 new match · 1 match updated')
        expect(pinned.get_by_role('link').filter(has_text='Watch 2')).not_to_contain_text('Latest update')
        expect(pinned.get_by_role('link', name='All watches')).to_have_attribute('href', root + '/inbox?view=agents&filter=watching')
        expect(pinned.get_by_role('link').filter(has_text='Watch 1')).to_have_attribute(
            'href', root + '/inbox?view=agents&requestId=pin-1&filter=watching')
        pinned.locator('summary').press('Enter')
        expect(pinned.get_by_role('listitem')).to_have_count(3)
        expect(pinned).not_to_contain_text(work[0]['reply'])
        shot('pinned-watches')
        state['agent_error'] = 503
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        expect(mailbox.get_by_role('alert')).to_contain_text('Couldn’t refresh')
        expect(pinned).to_have_count(0)
        expect(recent).to_have_count(0)
        state['agent_error'] = 0
        mailbox.get_by_role('button', name='Retry').click()
        expect(recent).to_be_visible()
        expect(pinned).to_be_visible()
        state['agent_error'] = 403
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        expect(mailbox).to_have_count(0)
        expect(pinned).to_have_count(0)
        state['pins'] = False
        state['agent_error'] = 0
        main.get_by_role('link', name='Assign to agent').click()
        field = main.get_by_role('textbox', name='Instructions for Safety desk')
        expect(field).to_be_visible()
        expect(button('Find pages')).to_have_count(0)
        sources_link = main.get_by_role('link', name='Ask about sources')
        expect(sources_link).to_have_attribute('href', root + '/workflows?view=agent')
        shot('compose')
        button('Can you edit pages?').press('Enter')
        expect(field).to_be_focused()
        assert 'without opening or changing a page' in field.input_value()
        assert not sent and not delivery_checks
        field.fill('')
        agent['canCheck'] = False
        button('Refresh connections').click()
        expect(button('Can you edit pages?')).to_have_count(0)
        button('Prioritize my tasks').click()
        expect(field).to_be_focused()
        expect(sources_link).to_have_count(0)
        assert 'earliest deadline' in field.input_value()
        assert not sent and not delivery_checks
        field.fill('What should I do before my next shift?')
        button('Assign to agent').click()
        expect(main).to_contain_text('Couldn’t confirm delivery')
        expect(field).to_have_value('What should I do before my next shift?')
        button('Retry assignment').click()
        assert len(sent) == 2 and sent[0] == sent[1] and delivery_checks == [sent[0]['requestId']]
        expect(main).to_contain_text('Waiting for agent')
        expect(main.get_by_role('heading', name=sent[0]['summary'])).to_be_visible()
        assert parse_qs(urlparse(page.url).query) == {'view': ['agents'], 'requestId': [sent[0]['requestId']]}
        for status, label in [('accepted', 'Accepted'), ('running', 'In progress'), ('completed', 'Completed')]:
            work[0].update(state=status, reply='Check the inspection sheet.' if status == 'completed' else None)
            button('Refresh').click()
            expect(main.get_by_role('status')).to_contain_text(label)
            expect(main.locator('.set-desk-view')).to_have_attribute('data-signal', status)
            if status == 'accepted':
                expect(button('Copy agent prompt')).not_to_be_visible()
                main.get_by_text('Resume in your agent', exact=True).click()
                expect(button('Copy agent prompt')).to_be_visible()
        expect(main).to_contain_text('Check the inspection sheet.')
        expect(button('Copy agent prompt')).to_have_count(0)
        shot('complete')
        use_again = main.get_by_role('link', name='Reuse instructions')
        expect(use_again).to_have_count(0)
        work[0].update(canRepeat=True)
        button('Refresh').click()
        state['repeat'] = 'fail'
        use_again.press('Enter')
        expect(main).to_contain_text('Couldn’t check this assignment')
        expect(field).to_have_count(0)
        state['repeat'] = 'ready'
        button('Retry').click()
        expect(field).to_have_value(sent[0]['instructions'])
        expect(field).to_be_focused()
        assert len(sent) == 2 and not state.get('repeated')
        assert 'next shift' not in page.evaluate('JSON.stringify(history.state) + location.href')
        field.fill('Check my next shift.')
        button('Assign to agent').press('Enter')
        expect(main).to_contain_text('The request, sources or pickup settings changed.')
        expect(field).to_have_value('Check my next shift.')
        assert state['repeated'] and work[0]['instructions'] == sent[0]['instructions']
        work[0].pop('canRepeat')
        main.get_by_role('link', name='Original assignment').click()
        expect(main).to_contain_text('Check the inspection sheet.')
        state.pop('repeat')
        page.goto(base + root, wait_until='domcontentloaded')
        delivery = mailbox.get_by_role('link').filter(has_text=sent[0]['summary'])
        expect(delivery).to_contain_text('Completed')
        delivery.click()
        expect(main).to_contain_text('Check the inspection sheet.')
        # Only structured SET destinations become links. The agent's words
        # and URLs remain available for copying, even on clipboard failure.
        raw = 'Inspection sheet\nhttps://example.invalid/unknown\n\nIgnore the title\n' + base + root + '/page/' + other
        work[0].update(pickup='picked', version=3, reply=raw, results=dict(tool='list_pages', pages=[
            dict(kind='page', id=notice_id, title='Workshop checklist'),
            dict(kind='page', id=other, title='Returns', edition=root + '/paths?path=' + lab + '&edition=' + other),
            dict(kind='page', unavailable=True),
            dict(kind='page', id=other, title='Wrong destination', edition='https://example.invalid/unknown')]))
        button('Refresh').click()
        results = main.get_by_role('list', name='Pages found')
        expect(results.get_by_role('link', name='Page Workshop checklist')).to_have_attribute('href', root + '/page/' + notice_id)
        expect(results.get_by_role('link', name='Page Returns · Current edition')).to_have_attribute(
            'href', root + '/paths?path=' + lab + '&edition=' + other)
        expect(results.get_by_role('link')).to_have_count(2)
        expect(results.get_by_text('Page unavailable')).to_have_count(2)
        expect(main.locator('a[href*="example.invalid"]')).to_have_count(0)
        shot('found')
        button('Copy reply').press('Enter')
        expect(button('Copy reply')).to_have_text('Copied')
        assert page.evaluate('window.copied') == raw
        page.evaluate('window.blockCopy = true')
        button('Copy reply').click()
        expect(main).to_contain_text('Copy the selected reply manually.')
        assert page.evaluate('String(window.getSelection())') == raw
        expect(main.locator('a[href*="example.invalid"]')).to_have_count(0)
        work[0].update(version=4, reply='Safety and supplies', results=dict(tool='list_my_tasks'))
        button('Refresh').click()
        expect(main.get_by_role('link', name='Open My Tasks')).to_have_attribute('href', root + '/tasks')
        expect(results).to_have_count(0)
        # Search results are literal text. Only validated local source IDs can become links.
        literal = 'Inspect supplies <img src="https://example.invalid/">'
        work[0].update(version=5, searchIn='workspace', instructions='supplies', reply=literal,
                       results=dict(tool='find_passages', hits=[
                           dict(kind='notebook', id=other, title='Lab notes', sourceId=lab, source='Desk', excerpt=literal),
                           dict(kind='page', id=notice_id, title='Checklist',
                                excerpt='## Closing shift\n- [x] Close\n- [ ] Keep supplies dry.\n' +
                                        '[Do not follow](https://example.invalid/) <b>store</b>'),
                           dict(kind='notebook', id=other, title='Wrong target', sourceId='../secret'),
                           dict(kind='page', unavailable=True)]))
        button('Refresh').click()
        passages = main.get_by_role('list', name='Matching passages')
        expect(passages.get_by_role('link', name='Notebook source Desk')).to_have_attribute(
            'href', root + '/notebook/' + other + '?source=' + lab)
        expect(passages.get_by_role('link', name='Page Checklist')).to_have_attribute('href', root + '/page/' + notice_id)
        expect(passages.get_by_role('link')).to_have_count(2)
        expect(passages.get_by_text('Source changed or unavailable.')).to_have_count(2)
        expect(passages.locator('mark')).to_have_count(2)
        expect(passages.locator('strong')).to_have_text('Closing shift')
        expect(passages).to_contain_text('Checked task')
        expect(passages).to_contain_text('Open task')
        expect(passages).to_contain_text('<b>store</b>')
        expect(passages.locator('a[href*=example], b, input')).to_have_count(0)
        expect(passages).to_contain_text(literal)
        expect(passages.locator('img')).to_have_count(0)
        read_in_place = passages.get_by_role('button', name='Read in context')
        expect(read_in_place).to_have_count(2)
        read_in_place.first.press('Enter')
        reader = page.get_by_role('dialog', name='Passage in context')
        expect(reader).to_contain_text('Couldn’t load')
        state['read_online'] = True
        reader.get_by_role('button', name='Retry').click()
        expect(reader).to_contain_text('Dry tools before storage.')
        expect(reader.get_by_role('link', name='Open original source')).to_have_attribute(
            'href', root + '/notebook/' + other + '?source=' + lab)
        reader.get_by_role('button', name='Jump to match').press('Enter')
        expect(reader.locator('mark')).to_have_text('supplies')
        expect(reader.locator('mark')).to_be_in_viewport()
        expect(reader.locator('img')).to_have_count(0)
        expect(reader).to_contain_text(literal)
        assert reader.evaluate('e => e.scrollWidth <= e.clientWidth + 1')
        shot('context')
        state['private_preview'] = True
        reader.get_by_role('button', name='Next', exact=True).press('Enter')
        launch = reader.get_by_role('button', name='Private checklist', exact=True)
        launch.press('Enter')
        activity = page.get_by_role('dialog', name='Page checklist')
        expect(activity.get_by_role('button', name='Start checklist')).to_be_visible()
        expect(activity).to_contain_text('Check the date.')
        page.keyboard.press('Escape')
        expect(activity).to_have_count(0)
        expect(launch).to_be_focused()
        reader.get_by_role('button', name='Previous', exact=True).press('Enter')
        expect(reader).to_contain_text('Dry tools before storage.')
        reader.get_by_role('button', name='Next', exact=True).press('Enter')
        expect(reader).to_contain_text('This source changed')
        expect(reader.get_by_role('button', name='Refresh assignment')).to_be_visible()
        expect(reader).not_to_contain_text('Dry tools before storage.')
        expect(reader.get_by_role('link')).to_have_count(0)
        reader.get_by_role('button', name='Previous', exact=True).press('Enter')
        expect(reader).to_contain_text('Dry tools before storage.')
        page.keyboard.press('Escape')
        expect(reader).to_have_count(0)
        expect(read_in_place.first).to_be_focused()
        button('Copy reply').click()
        expect(main).to_contain_text('Copy the selected reply manually.')
        assert page.evaluate('String(window.getSelection())') == literal
        expect(button('Watch search')).to_have_count(0)
        work[0].update(version=6, reply='No matching passages.', results=dict(tool='find_passages', hits=[]), backgroundRun=True,
                       draftRequested=True,
                       watch=dict(enabled=False, generation=None, pickupId=lab, checkedAt=None, latestRequest=None))
        button('Refresh').click()
        expect(main).to_contain_text('No matching passages.')
        expect(main).to_contain_text('No matches to save.')
        work[0].update(draftRequested=False)
        expect(passages).to_have_count(0)
        expect(button('Copy reply')).to_have_count(0)
        expect(button('Create private draft')).to_have_count(0)
        button('Watch search').press('Enter')
        expect(button('Stop watching')).to_be_visible()
        expect(main).not_to_contain_text('Couldn’t confirm this change')
        expect(main.locator('.set-desk-view')).to_have_attribute('data-signal', 'watching')
        button('Check now').click()
        expect(main).to_contain_text('Couldn’t check for changes')
        button('Check now').click()
        expect(main).to_contain_text('No changes.')
        expect(main).not_to_contain_text('Couldn’t check for changes')
        state['pin_offline'] = True
        button('Pin watch to Home').press('Enter')
        expect(main).to_contain_text('Couldn’t confirm the pin')
        button('Pin watch to Home').press('Enter')
        expect(button('Unpin from Home')).to_be_visible()
        expect(main).not_to_contain_text('Couldn’t confirm the pin')
        shot('watch')
        button('All agent work').click()
        filters.get_by_role('button', name='Watching assignments').click()
        watched = main.get_by_role('region', name='Recent assignments')
        expect(watched.get_by_role('link')).to_have_count(1)
        expect(watched).to_contain_text('Checked')
        expect(watched.get_by_role('link')).to_contain_text('1 no longer listed')
        expect(main.get_by_role('heading', name='1 watch', exact=True)).to_be_visible()
        expect(main.locator('.set-watch-radar')).to_have_count(1)
        watched.get_by_role('button', name='Check now').press('Enter')
        expect(watched).to_contain_text('No changes.')
        expect(watched.get_by_role('button', name='Stop watching')).to_be_enabled()
        watched.get_by_role('button', name='Unpin from Home').press('Enter')
        expect(watched.get_by_role('button', name='Pin watch to Home')).to_be_enabled()
        assert work[0]['watch']['home'] == dict(version=3, pinned=False) and work[0]['watch']['enabled']
        shot('watching')
        main.get_by_role('link').filter(has_text=work[0]['summary']).click()
        button('Stop watching').press('Enter')
        expect(button('Watch search')).to_be_visible()
        expect(main).to_contain_text('Watch stopped')
        expect(button('Pin watch to Home')).to_have_count(0)
        button('Back to results').click()
        filters.get_by_role('button', name='Stopped watches').press('Enter')
        expect(main.get_by_role('heading', name='1 stopped watch', exact=True)).to_be_visible()
        expect(watched.get_by_role('link')).to_have_count(1)
        expect(watched).to_contain_text(work[0]['summary'])
        expect(watched).not_to_contain_text('Watch stopped')
        expect(watched.get_by_role('button', name='Check now')).to_have_count(0)
        shot('stopped')
        watched.get_by_role('link').press('Enter')
        expect(button('Watch search')).to_be_enabled()
        assert 'filter=stopped' in page.url
        assert state['checks'] == 3
        previous_link = main.get_by_role('link', name='Previous reply')
        expect(previous_link).to_have_count(0)
        work[0]['watch']['earlierUnread'] = 2
        work[0]['watch']['diff'] = dict(kind='passages', changes=['new', 'updated', 'new'],
                                       gone=1, previousRequest=other)
        work[0].update(watchUpdate=True, reply='Found three passages.', results=dict(tool='find_passages', hits=[
            dict(kind='page', id=notice_id, title='Intake', excerpt='Keep supplies dry.'),
            dict(kind='notebook', id=other, title='Lab notes', sourceId=lab, source='Desk', excerpt='Store supplies.'),
            dict(kind='page', unavailable=True)]))
        button('Refresh').click()
        expect(previous_link).to_have_attribute('href', root + '/inbox?view=agents&requestId=' + other)
        expect(main).to_contain_text('2 new · 1 updated · 1 no longer listed')
        expect(passages.get_by_text('New match', exact=True)).to_have_count(1)
        expect(passages.get_by_text('Updated', exact=True)).to_have_count(1)
        expect(passages.get_by_role('link')).to_have_count(2)
        shot('watch-changes')
        history = main.get_by_role('region', name='Watch history')
        assert not state.get('history')
        button('Watch history').press('Enter')
        expect(history).to_contain_text('Couldn’t load watch history.')
        state['history_online'] = True
        button('Retry history').press('Enter')
        expect(history).to_contain_text('2 new matches · 1 match updated · 1 no longer listed')
        expect(history.locator('[aria-current=page]')).to_contain_text('Viewing')
        expect(history.get_by_role('link', name='1 new match')).to_have_attribute(
            'href', root + '/inbox?view=agents&requestId=' + other)
        expect(history.get_by_role('link')).to_contain_text('Unread')
        shot('watch-history')
        button('Older replies').press('Enter')
        expect(history).to_contain_text('First reply')
        expect(history).to_be_focused()
        button('Newer replies').press('Enter')
        expect(history).to_contain_text('Viewing')
        button('Watch history').press('Enter')
        expect(history).to_have_count(0)
        assert state['history'] >= 4 and not state.get('earlier')
        catch_up = button('Mark 2 earlier updates as read')
        expect(catch_up).to_be_visible()
        catch_up.press('Enter')
        expect(main).to_contain_text('Couldn’t confirm. Try again.')
        catch_up.press('Enter')
        expect(main).to_contain_text('Earlier updates marked as read')
        expect(catch_up).to_have_count(0)
        assert state['earlier'] == 2
        work[0]['watch']['diff'] = dict(kind='priorities', changes=[None, 'different'], fewer=1, previousRequest=other)
        work[0].update(searchIn=None, reply='Review your priorities.', results=dict(tool='list_my_tasks',
            priorities=[None, dict(kind='page', id=lab, title='Count the books', page='Shift', index=2, due=None)]))
        button('Refresh').click()
        expect(main).to_contain_text('1 new or updated · 1 fewer')
        expect(main.get_by_role('list', name='Task priorities')).to_contain_text('New or updated')
        work[0]['watch']['diff'] = dict(kind='lesson', step='none', previousRequest=other)
        work[0].update(reply='No lesson due.', results=dict(tool='get_next_learning_step', current=None))
        button('Refresh').click()
        expect(main).to_contain_text('No next step in this update')
        work[0]['watch']['diff'] = dict(kind='sources', changes=[None, 'updated'], previousRequest=other)
        work[0].update(sourceWatch=True, results=None, reply='Selected sources changed.', links=[
            dict(kind='page', id=notice_id, title='Workshop checklist'),
            dict(kind='notebook', id=other, title='Weekend shifts')])
        button('Refresh').click()
        expect(main).to_contain_text('1 source changed')
        watched = main.get_by_role('region', name='Sources in this update')
        expect(watched.get_by_role('listitem').first).not_to_contain_text('Updated')
        expect(watched.get_by_role('listitem').last).to_contain_text('Updated')
        expect(button('Watch changes')).to_be_visible()
        expect(button('Copy reply')).to_have_count(0)
        expect(button('Create private draft')).to_have_count(0)
        compare = watched.get_by_role('button', name='View changes to Workshop checklist')
        expect(compare).to_have_count(0)
        work[0]['watch']['diff'].update(changes=['updated', None], compare=[0])
        button('Refresh').click()
        expect(watched).to_contain_text('Couldn’t check linked cards.')
        state['cards_online'] = True
        watched.get_by_role('button', name='Retry check').press('Enter')
        links = watched.get_by_role('group', name='Cards to review')
        expect(links).to_contain_text('Published · Source changed')
        expect(links.locator('i')).to_have_count(0)
        expect(links.get_by_role('link', name='Return <i>labels</i>')).to_have_attribute('href', root + '/h5p/' + lab + '?preview=1')
        links.get_by_role('button', name='Older activities').click()
        expect(links).to_contain_text('No changes on this page.')
        links.get_by_role('button', name='Newer activities').click()
        expect(links).to_contain_text('Published · Source changed')
        compare.press('Enter')
        versions = page.get_by_role('dialog', name='Page changes')
        expect(versions).to_contain_text('Couldn’t load both versions.')
        state['compare_online'] = True
        versions.get_by_role('button', name='Retry').click()
        expect(versions).to_contain_text('1 line added · 1 removed')
        expect(versions).to_contain_text('Previously “Old checklist”')
        expect(versions).to_contain_text('New <i>entry</i>')
        expect(versions.locator('i')).to_have_count(0)
        versions.get_by_role('button', name='Before', exact=True).press('Enter')
        expect(versions).to_contain_text('Old entry')
        expect(versions).not_to_contain_text('New <i>entry</i>')
        versions.get_by_role('button', name='After', exact=True).click()
        expect(versions).to_contain_text('New <i>entry</i>')
        expect(versions).not_to_contain_text('Old entry')
        page.keyboard.press('Escape')
        expect(versions).to_have_count(0)
        expect(compare).to_be_focused()
        work[0].update(watchUpdate=False, sourceWatch=False, links=[])
        # Quotes are a server-only branch. Plain reply text or external
        # result metadata can never create a quote link or a watch.
        work[0].update(version=7, searchIn=None, watch=None, backgroundRun=False, instructions='Where do supplies go?',
                       reply='Check the desk. https://example.invalid/claims',
                       results=dict(tool='source_quotes', unmatched=True, hits=[
                           dict(kind='notebook', id=other, title='Lab notes', sourceId=lab, source='Desk', excerpt=literal),
                           dict(kind='page', unavailable=True)]))
        button('Refresh').click()
        expect(main).to_contain_text('Check the desk.')
        summary = main.get_by_text('Source quotes · 2', exact=True)
        expect(summary).to_have_count(0)
        work[0].update(version=8, backgroundRun=True)
        button('Refresh').click()
        expect(main).to_contain_text('Some quotes didn’t match')
        summary.press('Enter')
        quotes = main.get_by_role('list', name='Source quotes')
        expect(quotes.locator('blockquote')).to_have_text(literal)
        expect(quotes.get_by_role('link')).to_have_count(1)
        expect(quotes.locator('img')).to_have_count(0)
        expect(main.locator('a[href*="example.invalid"]')).to_have_count(0)
        expect(quotes).to_contain_text('Source changed or unavailable.')
        quotes.get_by_role('button', name='Read in context').press('Enter')
        expect(reader).to_contain_text('Dry tools before storage.')
        expect(reader.locator('mark')).to_have_count(0)
        reader.get_by_role('button', name='Close passage').click()
        expect(reader).to_have_count(0)
        expect(button('Watch search')).to_have_count(0)
        work[0].update(version=9, results=dict(tool='source_quotes', unmatched=False, hits=[]))
        button('Refresh').click()
        expect(main).to_contain_text('No matching quote.')
        expect(quotes).to_have_count(0)
        expect(button('Use as checklist')).to_have_count(0)
        steps = ['Charge the scanner.', 'Scan <b>one</b> book.']
        work[0].update(version=10, results=None, reply='1. ' + steps[0] + '\n2. ' + steps[1],
                       checklist=dict(steps=steps, checked=[], listed=False, revision=0))
        expect(button('Refresh')).to_be_enabled()
        button('Refresh').press('Enter')
        state.update(list_change=dict(listed=True), list_offline=True)
        button('Use as checklist').press('Enter')
        expect(main).to_contain_text('Couldn’t confirm the save.')
        listing = main.get_by_role('list', name='Private checklist')
        expect(listing).to_have_count(0)
        state.update(list_change=dict(listed=True))
        main.get_by_role('alert').get_by_role('button', name='Retry').press('Enter')
        check = listing.get_by_role('checkbox', name=steps[0])
        expect(check).to_be_focused()
        expect(listing.locator('b')).to_have_count(0)
        state.update(list_change=dict(index=0, checked=True))
        check.press('Space')
        expect(main).to_contain_text('1 of 2 done')
        expect(check).to_be_checked()
        state.update(list_change=dict(index=1, checked=True))
        listing.get_by_role('checkbox', name=steps[1]).press('Space')
        expect(main).to_contain_text('All steps done')
        state.update(list_change=dict(listed=False), list_conflict=True)
        button('Remove from My Tasks').press('Enter')
        expect(main).to_contain_text('The checklist changed.')
        expect(check).not_to_be_checked()
        state.update(list_change=dict(listed=False))
        button('Remove from My Tasks').press('Enter')
        expect(button('Resume checklist')).to_be_focused()
        expect(listing).to_have_count(0)
        work[0]['checklist'].update(blocked='source', listed=True, revision=6)
        expect(button('Refresh')).to_be_enabled()
        button('Refresh').press('Enter')
        expect(check).to_be_disabled()
        expect(main).to_contain_text('A source changed or is unavailable.')
        expect(main.locator('.set-step-trail')).to_have_count(0)

        # A link from an MCP app names one live installation. A duplicate
        # label, a failed read or revocation must never redirect the send.
        count = len(sent)
        linked = dict(agent, id=lab, canCheck=True)
        state.update(installations=[agent, linked], link_offline=True)
        launch = base + root + '/inbox?view=agents&new=1&connection=' + lab
        page.goto(launch + '&instructions=ignored&send=true', wait_until='domcontentloaded')
        expect(main).to_contain_text('Couldn’t check this connection.')
        expect(field).to_have_count(0)
        state.update(link_offline=False)
        button('Refresh connections').press('Enter')
        expect(field).to_have_value('')
        expect(button('Can you edit pages?')).to_be_visible()
        expect(main.get_by_label('Check installation')).to_have_count(0)
        expect(main.get_by_text(lab[:8], exact=True)).to_be_visible()
        shot('linked')
        state.update(installations=[agent])
        button('Refresh connections').press('Enter')
        expect(main).to_contain_text('This connection can’t receive assignments.')
        expect(field).to_have_count(0)
        main.get_by_role('link', name='Choose another agent').press('Enter')
        expect(field).to_have_value('')
        expect(button('Can you edit pages?')).to_have_count(0)
        assert len(sent) == count

        # A review URL is never a send, a watch opt-in or a source of task text.
        state.update(reviewing=[], installations=[agent, linked])
        offered = launch + '&setTask=prepare_my_tasks'
        page.goto(offered, wait_until='domcontentloaded')
        expect(main).to_contain_text('This agent can’t run the linked task in SET.')
        expect(field).to_have_count(0)
        linked.update(canPickUp=True, pickup=dict(mode='set', id=notice_id, listening=False),
                      canBrief=True, searchIn='workspace')
        button('Refresh connections').press('Enter')
        expect(main.get_by_role('button', name='Prepare my tasks')).to_be_enabled()
        expect(button('Prioritize my tasks')).to_have_count(0)
        expect(button('Find passages')).to_have_count(0)
        expect(field).to_have_count(0)
        expect(button('Run once')).to_have_attribute('aria-pressed', 'true')
        linked.update(briefWatch=notice_id)
        button('Refresh connections').press('Enter')
        latest = main.get_by_role('link', name='Already watching · Open latest reply')
        expect(latest).to_have_attribute('href', root + '/inbox?view=agents&requestId=' + notice_id)
        expect(main.get_by_role('button', name='Prepare my tasks')).to_be_enabled()
        button('Watch for changes').press('Enter')
        expect(main.get_by_role('link', name='Task brief Open latest reply')).to_have_attribute(
            'href', root + '/inbox?view=agents&requestId=' + notice_id)
        expect(main.get_by_role('button', name='Watch task brief')).to_have_count(0)
        expect(main).not_to_contain_text('First reply due')
        expect(main).not_to_contain_text('Slack gets a card')
        assert not state['reviewing']
        linked.pop('briefWatch')
        button('Refresh connections').press('Enter')
        expect(main.get_by_role('button', name='Watch task brief')).to_be_visible()
        shot('review-task')
        assert not state['reviewing']
        main.get_by_role('button', name='Watch task brief').press('Enter')
        expect(main).to_contain_text('Access changed.')
        assert len(state['reviewing']) == 1
        linked.update(canBrief=False)
        button('Refresh connections').press('Enter')
        expect(main).to_contain_text('This agent can’t run the linked task in SET.')
        expect(main.get_by_role('button', name='Watch task brief')).to_have_count(0)
        expect(button('Prioritize my tasks')).to_have_count(0)
        main.get_by_role('link', name='All tasks for this agent').press('Enter')
        expect(button('Prioritize my tasks')).to_be_visible()
        expect(button('Run once')).to_have_attribute('aria-pressed', 'true')
        page.goto(launch + '&setTask=find_passages&instructions=ignored&watch=true&send=1', wait_until='domcontentloaded')
        expect(main.get_by_role('searchbox')).to_have_value('')
        expect(button('Find passages')).to_be_disabled()
        expect(button('Run once')).to_have_attribute('aria-pressed', 'true')
        expect(button('Check access')).to_have_count(0)
        assert len(state.pop('reviewing')) == 1 and len(sent) == count
    else:
        page.goto(base + root, wait_until='domcontentloaded')
        expect(main.get_by_role('navigation', name='Workspace shortcuts')).to_be_visible(timeout=30000)
        expect(main.get_by_role('region', name='Agent work')).to_have_count(0)
        page.goto(base + root + '/inbox?view=agents&new=1&connection=' + lab, wait_until='domcontentloaded')
        expect(main.get_by_role('heading', name='Inbox')).to_be_visible(timeout=30000)
        expect(main.get_by_role('link', name='Assign to agent')).to_have_count(0)
        expect(main.get_by_role('region', name='New agent assignment')).to_have_count(0)
        assert not any('/mcp/mine' in p for p in requests) and not sent
    page.get_by_role('button', name='Notifications', exact=True).click()
    expect(page.get_by_role('link', name='Open workspace inbox')).to_have_attribute('href', root + '/inbox')
    page.goto(base + '/app/space/' + other + '/inbox', wait_until='domcontentloaded')
    expect(main).to_contain_text('You’re caught up', timeout=30000)
    expect(main).not_to_contain_text('Prototype checklist')
    expect(button('Learning')).to_have_count(0)
    expect(button('Approvals')).to_have_count(0)
    assert not errors, errors
    page.close()


with sync_playwright() as pw:
    for engine, width, owner in [('chromium', 1340, True), ('webkit', 320, True), ('webkit', 390, False)]:
        client = getattr(pw, engine).launch()
        exercise(client, width, owner)
        client.close()
        print('PASS', engine, 'inbox filters, scope, read retries, deduplication and partial failures')

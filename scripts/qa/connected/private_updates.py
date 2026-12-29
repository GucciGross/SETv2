"""Test owner-only WebSocket changes, safe refresh and recovery on a real SET stack."""
import json
import re
from time import monotonic
from playwright.sync_api import sync_playwright, expect
from lab import register, browser_user, skip_guide, uid, origin
from illustration import snap


def run():
    owner, editor = register('Loading bay coordinator'), register('Project editor')
    sid = owner.workspace()
    owner.invite(sid, editor, 'editor')
    root = '/spaces/'+sid+'/notes'
    original = 'Use the north door.'
    note = owner.post(root, dict(requestId=uid(),title='Shipment route',markdown=original))['note']
    path = root+'/'+note['id']
    agent = owner.grant(sid, ['read_private_note','edit_private_note','create_private_note'])
    owner.put(path+'/access', dict(expected='none',permission='edit',agentId=agent.installation))
    base = origin+'/app/space/'+sid
    current = note

    def change(text):
        nonlocal current
        args = dict(requestId=uid(), noteId=note['id'], baseId=current['baseId'], markdown=text)
        current = agent.tool(sid, 'edit_private_note', args)
        return args

    with sync_playwright() as p:
        browser = p.chromium.launch()
        tab = browser_user(browser, owner)
        peer = browser_user(browser, editor)
        skip_guide(tab)
        skip_guide(peer)
        events, others, wires, errors = [], [], [], []
        def monitor(screen, output):
            def observe(socket):
                server = socket.connect_to_server()
                def forward(message):
                    output.append(json.loads(message))
                    socket.send(message)
                server.on_message(forward)
                if screen == tab:
                    wires.append((socket,server))
            screen.route_web_socket(re.compile(r'/ws\?'),observe)
            screen.on('pageerror',lambda e:errors.append(str(e)[:100]))
        monitor(tab, events)
        monitor(peer, others)
        tab.goto(base+'/notes/'+note['id'])
        peer.goto(base+'/notes')
        expect(peer.get_by_role('heading', name='My notes')).to_be_visible()
        expect(tab.locator('.ProseMirror')).to_contain_text(original)
        def wait_until(condition):
            deadline = monotonic()+9
            while not condition():
                assert monotonic() < deadline
                tab.wait_for_timeout(50)
        joined = lambda log: sum(m.get('type') == 'joined' and m.get('spaceId') == sid for m in log)
        wait_until(lambda: joined(events) and joined(others))
        calls = []
        tab.on('request',lambda r:calls.append(r.method) if r.url.endswith('/notes/search') else None)
        latest = tab.get_by_role('button',name='Open latest')
        receipt = change('Use the south door.')
        expect(latest).to_be_visible()
        expect(tab.locator('.ProseMirror')).to_contain_text(original)
        event = next(m['event'] for m in events if m.get('event',{}).get('type')=='private_notes_changed')
        assert event['payload'] == dict(noteId=note['id'],baseId=current['baseId'])
        assert not calls and not any('private_notes_changed' in str(m) or note['id'] in str(m) for m in others)
        def fail_once(route):
            route.abort()
        tab.route('**/api'+path, fail_once,times=1)
        latest.click()
        expect(tab.get_by_text('Couldn’t open the latest version.',exact=False)).to_be_visible()
        latest.click()
        expect(tab.locator('.ProseMirror')).to_contain_text('south door')
        assert agent.tool(sid,'edit_private_note',receipt) == current
        print('PASS agent edit signalled only to the owner, no full index request, unchanged view until explicit refresh')
        socket,server = wires[-1]
        count = joined(events)
        socket.close()
        server.close()
        change('Use the east door.')
        wait_until(lambda:joined(events)>count)
        expect(latest).to_be_visible()
        latest.click()
        expect(tab.locator('.ProseMirror')).to_contain_text('east door')
        print('PASS reconnect discovered the change made in the gap')
        tab.route('**/api'+path,lambda r:r.abort() if r.request.method=='PATCH' else r.continue_())
        content = tab.get_by_role('textbox',name='Note content')
        content.fill('Use the loading bay.')
        retry = tab.get_by_role('button',name='Retry save')
        expect(retry).to_be_visible()
        change('Use the west door.')
        expect(latest).to_have_count(0)
        tab.unroute('**/api'+path)
        retry.click()
        compare = tab.locator('.note-compare')
        expect(compare).to_contain_text('west door')
        expect(compare).to_contain_text('loading bay')
        snap(tab, 'private-conflict')
        tab.get_by_role('button',name='Apply my edits to latest').click()
        expect(tab.locator('.note-status')).to_have_text('Saved')
        persisted = owner.request(path)['note']
        assert 'loading bay' in persisted['markdown']
        versions = owner.request(path+'/history')['versions']
        assert len(versions) == 5
        owner.patch(path,dict(requestId=uid(),baseId=persisted['baseId'],changes={'archived':True}))
        expect(latest).to_be_visible()
        latest.click()
        expect(tab.get_by_role('heading', name='Trash', exact=True)).to_be_visible()
        tab.locator('.note-list li').filter(has_text='Shipment route').get_by_role('button').click()
        expect(tab.get_by_role('button', name='Restore note')).to_be_visible()
        agent.tool(sid, 'read_private_note', {'noteId':note['id']}, 404)
        assert not any('private_notes_changed' in str(m) or note['id'] in str(m) for m in others)
        assert not errors, errors
        print('PASS failed local edit survived remote update, explicit comparison, history, remote Trash and grant removal')
        browser.close()


if __name__ == '__main__':
    run()

"""Human and agent walkthrough. Use a new isolated SET installation. See README.md."""
import json
import os
from io import BytesIO
from pathlib import Path
import re
import subprocess
import sys
from time import perf_counter
from zipfile import ZipFile

from playwright.sync_api import sync_playwright, expect
from agents import authorize, await_change, uri
from evidence_ui import still
from excerpts import share
import fieldwork_ui as ui
from lab import origin, uid
from notes import pixel
from procedures import current, replacement, scenario, prepare, activate
from recovery import actor, archive
from work import handoff

passage = 'The intake desk now has one orange tray for orchard samples.'
private = 'Personal reminder to call the bicycle shop.'
front = '---\ntags: [intake, fieldwork]\nsource: Field visit\n---\n'
required = [
    'get_agent_permissions', 'read_page', 'list_sops', 'observation_source', 'inspect_observation',
    'recall_observations', 'prepare_sop_update', 'read_sop_suggestion', 'propose_observation_correction',
    'read_observation_proposal', 'create_private_note', 'link_private_note', 'find_private_notes',
    'read_private_note', 'edit_private_note', 'create_page', 'read_canvas', 'list_canvas_sources',
    'preview_canvas_patch', 'apply_canvas_patch', 'find_issue_sources', 'create_issue', 'read_issue',
    'update_issue', 'handoff_issue', 'list_workspace_agents', 'create_handoff', 'sync_surface_changes',
    'h5p_list_activities',
]


def consume(sender, space, action, **fields):
    payload = dict(token=sender.token, workspaceId=space, installationId=sender.installation,
                   request=dict(action=action, **fields))
    env = {k: os.environ[k] for k in ['SystemRoot', 'PATH', 'SET_DISPOSABLE_TEST', 'SET_TEST_PORT'] if k in os.environ}
    reply = subprocess.run([os.getenv('SET_NODE22', 'node'), '--experimental-strip-types',
                            str(Path(__file__).with_name('consumer.mts'))],
                           input=json.dumps(payload), text=True, encoding='utf8',
                           capture_output=True, timeout=35, env=env)
    if reply.returncode:
        raise AssertionError(action + ' ' + reply.stderr.replace(sender.token, '[redacted]')[-1400:])
    return json.loads(reply.stdout)


def vault():
    stream = BytesIO()
    with ZipFile(stream, 'w') as z:
        z.writestr('Field/Visits/East counter.md',
                   front + passage + '\n\n' + private + '\n\n[[Inventory]]\n\n![[layout.png]]')
        z.writestr('Field/Visits/Inventory.md', 'See [counter visit](East%20counter.md).')
        z.writestr('Field/Visits/layout.png', pixel)
    return stream.getvalue()


def respond(owner, space):
    worker = authorize(owner, space)
    policy = '/spaces/' + space + '/mcp/agents/' + worker.installation
    enabled = [*handoff, 'list_issues', 'read_issue', 'submit_issue', 'get_agent_permissions', 'sync_surface_changes',
               'list_sops', 'read_page', 'observation_source', 'read_canvas', 'list_canvas_sources']
    owner.patch(policy, {'policy': 'granted', 'allowedTools': enabled, 'label': 'Field checker'})
    init = worker.rpc('initialize', {'protocolVersion': '2025-11-25', 'capabilities': {},
                                    'clientInfo': {'name': 'Field checker', 'version': '1'}})
    assert init['capabilities']['resources']['subscribe']
    catalog = {t['name'] for t in worker.rpc('tools/list')['tools']}
    assert set(enabled) == catalog
    access = worker.call('get_agent_permissions', {})
    assert access['workspaceId'] == space and access['id'] == worker.installation
    worker.rpc('resources/subscribe', {'uri': uri})
    return worker, policy


def capture(writer, author, space, sender):
    root = '/spaces/' + space
    data = vault()
    preview = archive(writer, root, data)
    assert preview['review']['attachments'] == 1
    archive(writer, root, data, requestId=uid(), digest=preview['digest'])
    note, = [n for n in writer.request(root + '/notes')['notes'] if n['title'] == 'East counter']
    sender.tool(space, 'read_private_note', dict(noteId=note['id']), 404)
    receipt, observation = share(author, writer, space, note, passage, 'Intake inspection', prefix='field-')
    proof = sender.tool(space, 'inspect_observation', dict(sourceKind='page', observationId=observation['observationId']))
    assert proof['observation']['data']['evidence'] == passage
    assert proof['observation']['sourceId'] == receipt['pageId'] and private not in str(proof)
    page = sender.tool(space, 'read_page', dict(ref=receipt['pageId']))
    assert page['markdown'] == passage and note['id'] not in str(page)
    return dict(note=note['id'], noteVersion=note['baseId'], witness=receipt['pageId'],
                witnessVersion=proof['observation']['data']['revision'], memory=observation['observationId'])


def learn(browser, owner, writer, learner, author, reviewer, base, sender, state):
    space, path, page = (state[key] for key in ('space', 'course', 'page'))
    tasks = '/spaces/' + space + '/procedure-tasks/'
    _, command = prepare(owner, learner, path)
    initial = activate(owner, path, command)
    first = initial['id']
    learner.put(tasks + first, dict(stage='ack', index=0))
    learner.put(tasks + first, dict(stage='immediate', answers=[1, 1]))
    source = dict(sourceId=page, sourceKind='page')
    original = owner.tool(space, 'observation_source', source)
    instruction = owner.tool(space, 'retain_observation', dict(
        **source, requestId=uid(), kind='instruction', scope='workspace', topic='Tray selection',
        evidence=current, statement=current, releaseId=first, revision=original['revision']))
    proposal = dict(pageId=page, releaseId=first, markdown=replacement, requestId=uid(),
                    reason='Match the tray installed at the intake desk.',
                    evidence=dict(observationId=state['memory'], version=1))
    submitted = consume(sender, space, 'suggest', oldPassage=current, command=proposal)
    assert submitted['revision'] == original['revision']
    print('PASS API 1.2, named grant, exact approved passage and repeated source-backed proposal')
    final = ui.approve(author, reviewer, base + '/paths?procedure=' + path, passage, submitted['suggestionId'])
    assert final['id'] != first
    reading = learner.request('/v1/spaces/' + space + '/courses/' + path + '/procedure')['procedure']
    assert reading['releaseId'] == final['id'] and reading['markdown'] == replacement
    phone = ui.screen(browser, learner, 390, 844)
    ui.learn(phone, base, final['id'])
    report = owner.request(tasks + final['id'] + '/report')['report']
    assert report['checks'][0]['correct'] == 2 and report['checks'][2]['completed'] == 0
    print('PASS editor review and decision questions, owner approval, phone interruption, recovery and 2/2')
    approval = dict(pageId=page, releaseId=final['id'], passage=replacement)
    correction = consume(sender, space, 'correct', requestId=proposal['requestId'], proposalKey=uid(),
                         observationId=instruction['observationId'], approval=approval)
    ui.correct(reviewer, base, final['id'])
    state.update(first=first, second=final['id'], edition=final['editionId'], request=proposal['requestId'],
                 suggestion=submitted['suggestionId'], correction=correction['proposalId'],
                 instruction=instruction['observationId'])
    print('PASS accepted request lookup, withheld previous guidance and human-approved memory correction')
    return approval


def diagram(writer, owner, reviewer, base, sender, state, approval):
    space, page = state['space'], state['page']
    path = '/spaces/' + space
    source = writer.request(path + '/h5p/card-source?kind=page&id=' + page)['origin']
    game = writer.post(path + '/h5p/from-source', dict(
        requestId=uid(), source=dict(kind='page', id=page), revision=source['revision'], title='Choose a tray',
        cards=[dict(question='Which tray receives a fresh orchard sample?', answer='Orange')]))['activity']
    # Bind the activity publication to the source actually reviewed by the owner.
    ref = dict(source=dict(kind='page', id=page), revision=source['revision'])
    reviewed = owner.request(path + '/h5p/card-source?kind=page&id=' + page)['origin']
    assert reviewed == source and reviewed['releaseId'] == state['second']
    published = owner.post('/h5p/activities/' + game['id'] + '/publish', {
        'expectedRevision': 1, 'expectedSource': ref})['activity']
    assert published['publishedSourceRevision'] == source['revision']
    state['practiceSource'] = source['revision']
    frame, start, end = uid(), uid(), uid()
    result = consume(sender, space, 'diagram', approval=approval, witness=state['witness'], activity=game['id'],
                     frame=frame, requestId=uid(), to=end, label=uid(), **{'from': start})
    assert result['version'] == 1
    reviewer.goto(base + '/canvas?object=' + end)
    panel = reviewer.get_by_role('group', name='Canvas properties')
    panel.get_by_text('Release ' + state['second'][:8] + ' · Current', exact=True).click()
    expect(panel.get_by_text(state['second'], exact=True)).to_be_visible()
    expect(panel.get_by_text(result['revision'], exact=True)).to_be_visible()
    assert state['edition'] != state['second']
    assert state['edition'] in panel.get_by_role('link', name='Orchard sample intake').first.get_attribute('href')
    still(reviewer, 'field-diagram')
    state.update(frame=frame, start=start, card=end, game=game['id'], canvasEvent=result['eventId'],
                 approvedRevision=result['revision'])
    print('PASS H5P published from current source, diagram preview, replay and three pinned links')


def seed(browser, owner, writer, learner):
    space, page, course = scenario(owner, writer, learner)
    state = dict(space=space, page=page, course=course)
    base = origin + '/app/space/' + space
    sender = writer.grant(space, required)
    worker, policy = respond(owner, space)
    state.update(sender=sender.installation, recipient=worker.installation)
    author = ui.screen(browser, writer, 1024, 920)
    reviewer = ui.screen(browser, owner, 1366, 940)
    state.update(capture(writer, author, space, sender))
    print('PASS nested import, selected passage, workspace observation and private source denial')
    approval = learn(browser, owner, writer, learner, author, reviewer, base, sender, state)
    diagram(writer, owner, reviewer, base, sender, state, approval)
    follow_up(owner, writer, author, reviewer, base, sender, worker, policy, state, approval)
    return state


def follow_up(owner, writer, author, reviewer, base, sender, worker, policy, state, approval):
    space = state['space']
    root = '/spaces/' + space
    replay = {'stream': 'issues', 'cursor': worker.call('sync_surface_changes', {'stream': 'issues'})['cursor']}
    with worker.stream() as events:
        await_change(events)
        result = consume(sender, space, 'handoff', approval=approval, object=state['card'],
                         witness=state['witness'], recipient=worker.installation, createId=uid(),
                         handoffId=uid(), noteKey=uid(), documentKey=uid())
        await_change(events)
    diff = worker.call('sync_surface_changes', replay)
    assert diff['events'] == worker.call('sync_surface_changes', replay)['events']
    assert len(diff['events']) == 2 and diff['events'][-1]['eventId'] == result['handoffEvent']
    assert not worker.call('sync_surface_changes', dict(stream='issues', cursor=diff['cursor']))['events']
    key = {'issueId': result['issueId']}
    detail = worker.call('read_issue', key)
    item, = worker.call('get_agent_inbox', {})['items']
    work = dict(id=item['id'])
    assert detail['issue']['handoffId'] == work['id']
    assert worker.call('get_handoff_history', work)['work']['detail']['issue'] == {'id': key['issueId'], 'version': 2}
    note = result['note']
    access = root + '/notes/' + note['noteId'] + '/access'
    writer.put(access, dict(expected='none', permission='edit', agentId=sender.installation))
    link = dict(noteId=note['noteId'], baseId=note['baseId'], requestId=uid(), action='add',
                target=dict(kind='issue', id=key['issueId']))
    linked = consume(sender, space, 'link', link=link)
    writer.put(access, dict(expected='edit', permission='none', agentId=sender.installation))
    worker.call('read_private_note', {'noteId': note['noteId']}, True)
    owner.request(root + '/notes/' + note['noteId'], status=404)
    assert private not in str(detail) and note['noteId'] not in str(detail)
    print('PASS company page, private deposit, explicit per-note link and removal, one handoff and replay')
    worker.call('accept_handoff', dict(**work, version=1, note='Checking the page card and its release.'))
    live = worker.call('observation_source', dict(sourceId=state['page'], sourceKind='page'))
    assert live['releaseId'] == approval['releaseId'] and live['markdown'] == replacement
    pins = worker.call('list_canvas_sources', dict(kind='page', version=1, objectId=state['card']))
    pin, = pins['sources']
    assert pin['status'] == 'current' and pin['recorded']['revision'] == live['revision'] == state['approvedRevision']
    assert pin['recorded']['releaseId'] == live['releaseId'] and pin['sourceId'] == state['page']
    assert all(ref['status'] == 'current' for ref in detail['sources'])
    evidence = detail['issue']['sources'][:2]
    assert [ref['id'] for ref in evidence] == [state['page'], state['card']]
    command = dict(**key, requestId=uid(), version=2, evidence=evidence,
                   summary='The diagram links to the current intake lesson. Its recorded release and revision both match.')
    output = worker.call('submit_issue', command)
    assert output == worker.call('submit_issue', command)
    worker.call('review_issue', dict(**key, version=3, requestId=uid(), decision='accept', reason='Checked.'), True)
    ui.accept(author, base, key['issueId'])
    accepted = consume(sender, space, 'result', **key, proposalId=state['correction'],
                       requestId=state['request'], noteId=note['noteId'])
    state.update(issue=key['issueId'], plan=result['plan'], personal=note['noteId'], personalVersion=linked['baseId'],
                 assigned=result['handoffEvent'], submitted=output['eventId'], accepted=accepted['eventId'])
    print('PASS MCP actual diagram check, submitted evidence, denied self-approval and independent human review')

    doc = '/v1' + root + '/documents/' + state['witness']
    writer.patch(doc, {'revision': writer.request(doc)['revision'], 'markdown': 'The counter is closed for a second inspection.'})
    assert sender.tool(space, 'read_sop_suggestion', {'requestId': state['request']})['evidence']['status'] == 'withheld'
    reviewer.goto(base + '/paths?procedure=' + state['course'])
    support = reviewer.get_by_role('region', name='Supporting evidence')
    expect(support).to_contain_text('The source has changed.')
    still(reviewer, 'field-impact')
    reviewer.goto(base + '/memory')
    ui.click(reviewer, 'Workspace')
    reviewer.get_by_role('searchbox', name='Search memory').fill('Intake inspection')
    expect(reviewer.get_by_role('heading', name='No current memories match')).to_be_visible()
    ui.click(reviewer, 'Review memory')
    expect(reviewer.locator('.memory-row')).to_contain_text('Source changed')
    author.goto(base + '/canvas?object=' + state['start'])
    author.get_by_text('Page changed', exact=True).click()
    still(author, 'field-changed')
    with worker.stream() as events:
        await_change(events)
        owner.post(policy + '/revoke', {})
        assert events.read().count(b'notifications/resources/updated') == 0
    worker.rpc('tools/list', status=401)
    rotated = writer.grant(space, ['get_agent_permissions'], rotate=sender)
    sender.tool(space, 'read_issue', key, 401)
    rotated.tool(space, 'read_issue', key, 403)
    print('PASS changed evidence flagged, stream closed, revoked OAuth and rotated or narrowed API grant refused')


def check(owner, writer, learner, state):
    space = state['space']
    root = '/spaces/' + space
    path = root + '/notes/' + state['note']
    note = writer.request(path)['note']
    assert note['baseId'] == state['noteVersion'] and note['markdown'].startswith(passage) and private in note['markdown']
    assert 'field/visits/inventory' in note['targets']
    excerpt, = writer.request(path + '/excerpts')['excerpts']
    assert excerpt['noteRevision'] == note['baseId'] and excerpt['author'] == writer.user['id']
    assert excerpt['pageId'] == state['witness'] and excerpt['status'] == 'changed'
    assert excerpt['characters'] == len(passage) and excerpt['start'] == 0
    owner.request(path + '/excerpts', status=404)
    asset = re.search(r'/api(/files/notes/[a-f0-9-]+)', note['markdown'])[1]
    assert writer.request(asset, raw=True) == pixel
    owner.request(asset, status=404)
    export = ZipFile(BytesIO(writer.request(root + '/notes/export', raw=True)))
    assert export.read('Field/Visits/East counter.md').decode().startswith(front + passage)
    assert any(export.read(name) == pixel for name in export.namelist() if name.endswith('.png'))
    link = dict(linkedTo=dict(kind='issue', id=state['issue']))
    linked, = writer.tool(space, 'find_private_notes', link)['notes']
    assert linked['id'] == state['personal']
    assert writer.request(root + '/notes/' + linked['id'])['note']['baseId'] == state['personalVersion']
    assert not owner.tool(space, 'find_private_notes', link)['notes']
    print('PASS private bytes, frontmatter, nested links, passage offsets, actor, revision and private issue link')
    evidence = owner.request('/paths/' + state['course'] + '/procedure')['active']['evidence']
    assert evidence['status'] == 'changed' and evidence['sourceRevision'] == state['witnessVersion']
    assert evidence['acceptedReleaseId'] == state['second'] and evidence['agentId'] == state['sender']
    assert private not in str(evidence)
    source = {'scope': 'workspace', 'sourceKind': 'page'}
    assert not writer.tool(space, 'recall_observations', dict(**source, sourceId=state['witness']))['observations']
    live, = writer.tool(space, 'recall_observations', dict(**source, sourceId=state['page']))['observations']
    assert live['authority'] == 'approved_quote' and live['data']['statement'] == replacement
    instruction = dict(observationId=state['instruction'], sourceKind='page')
    latest, prior = owner.tool(space, 'inspect_observation', instruction)['history']
    assert prior['supersededBy'] == 2 and prior['data']['releaseId'] == state['first']
    assert latest['data']['releaseId'] == state['second'] and latest['data']['revision'] == state['approvedRevision']
    assert latest['suggestion']['agentId'] == state['sender'] and latest['suggestion']['decision'] == 'accepted'
    correction = owner.tool(space, 'read_observation_proposal', {'proposalId': state['correction']})
    assert correction['decision'] == 'accepted' and correction['resultVersion'] == 2
    for key in ['first', 'second']:
        task = learner.request(root + '/procedure-tasks/' + state[key])['task']
        assert task['active'] == (key == 'second') and task['checks'][0]['correct'] == 2
    report = owner.request(root + '/procedure-tasks/' + state['second'] + '/report')['report']
    assert report['checks'][0]['completed'] == 1 and report['checks'][2]['completed'] == 0
    learner.post('/h5p/activities/' + state['game'] + '/launch', dict(mode='play'))
    activity, = writer.tool(space, 'h5p_list_activities')['activities']
    practice, = learner.tool(space, 'h5p_list_activities')['activities']
    assert activity['id'] == practice['id'] == state['game'] and not practice['canEdit']
    assert not {'cardSource', 'sourceDeckId', 'publishedSourceRevision'}.intersection(practice)
    if 'practiceSource' in state:
        assert activity['publishedSourceRevision'] == activity['cardSource']['revision'] == state['practiceSource']
        assert activity['cardSource']['releaseId'] == state['second']
    print('PASS stale supporting memory withheld, approved instruction, correction attribution, both scores and H5P')
    result = owner.tool(space, 'read_issue', dict(issueId=state['issue']))
    assert result['issue']['state'] == 'done' and result['issue']['decision'] == 'accepted'
    assert result['issue']['assignee']['id'] == state['recipient']
    assert [h['eventId'] for h in result['history'][:3]] == [state[k] for k in ('accepted', 'submitted', 'assigned')]
    assert [h['agentId'] for h in result['history']] == [None, state['recipient'], state['sender'], state['sender']]
    assert result['history'][0]['userId'] == writer.user['id']
    assert [s['status'] for s in result['sources']] == ['current', 'current', 'changed', 'current']
    assert result['sources'][-1]['ref']['id'] == state['plan']
    assert result['sources'][1]['title'] == 'Card · Orchard sample intake'
    assert result['evidence'][0]['ref']['releaseId'] == state['second']
    pins = owner.tool(space, 'list_canvas_sources', dict(version=1, kind='page'))['sources']
    assert {p['objectId']: p['status'] for p in pins} == {state['card']: 'current', state['start']: 'changed'}
    assert all(p['recorded']['agentId'] == state['sender'] for p in pins)
    game, = owner.tool(space, 'list_canvas_sources', dict(version=1, kind='activity'))['sources']
    assert game['objectId'] == state['frame'] and game['sourceId'] == state['game'] and game['status'] == 'current'
    assert all(a['id'] != state['recipient'] for a in owner.tool(space, 'list_workspace_agents', {'issues': True})['agents'])
    other = next(w['id'] for w in writer.request('/spaces')['spaces'] if w['id'] != space)
    writer.tool(other, 'read_issue', dict(issueId=state['issue']), 404)
    writer.tool(other, 'inspect_observation', instruction, 404)
    print('PASS canvas pins, H5P frame, named agent handoff, completed outcome, changed source and human review')


def main():
    mode, target = sys.argv[1:]
    assert mode in ['seed', 'check']
    path = Path(target).resolve()
    assert not path.is_relative_to(Path(__file__).resolve().parents[3])
    if mode == 'seed':
        assert not path.exists()
    started = perf_counter()
    accounts = [('lead', 'Mara Chen'), ('field', 'Sofia Diaz'), ('pupil', 'Reed Kim')]
    people = [actor(n, mode == 'seed', display) for n, display in accounts]
    if mode == 'seed':
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            records = seed(browser, *people)
            browser.close()
        with path.open('x', encoding='utf8') as file:
            json.dump(records, file, indent=2)
    check(*people, json.loads(path.read_text(encoding='utf8')))
    print(f'PASS fieldwork {mode} in {perf_counter() - started:.1f}s')


if __name__ == '__main__':
    main()

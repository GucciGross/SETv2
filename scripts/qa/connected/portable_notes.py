"""Real browser + disposable HTTP consumer. No remote callback or model."""
import json
import os
from pathlib import Path
import subprocess

from playwright.sync_api import expect, sync_playwright
from evidence_ui import still
from lab import browser_user, origin, register, skip_guide, uid

tools = ['get_agent_permissions', 'create_private_note', 'find_private_notes', 'read_private_note',
         'edit_private_note', 'observation_source', 'retain_observation', 'recall_observations',
         'create_issue', 'read_issue']


def call(agent, space, action, args, status=200):
    payload = dict(token=agent.token, installationId=agent.installation, workspaceId=space, action=action, args=args)
    result = subprocess.run([os.environ.get('SET_NODE22', 'node'), '--experimental-strip-types',
                             str(Path(__file__).with_name('note-consumer.mts'))],
                            input=json.dumps(payload), capture_output=True, text=True, timeout=25)
    if result.returncode:
        raise RuntimeError('Consumer failed during ' + action)
    data = json.loads(result.stdout)
    assert data.get('status', 200) == status, (action, data.get('status'), status)
    return data.get('result')


def exercise(browser):
    sponsor, other = register('Survey coordinator'), register('Separate company')
    space, foreign = sponsor.workspace(), other.workspace()
    agent, outsider = sponsor.grant(space, tools), other.grant(foreign, tools)
    command = dict(title='Route decision', markdown='Use the east gate.', requestId=uid())
    receipt = call(agent, space, 'deposit', command)
    assert call(agent, space, 'deposit', command) == receipt
    call(agent, space, 'deposit', dict(command, title='Different payload'), 409)
    call(agent, space, 'deposit', dict(command, requestId=uid(), title=''), 400)
    ref = dict(noteId=receipt['noteId'])
    query = dict(query='Route decision')
    assert not call(agent, space, 'search', query)['notes']
    call(agent, space, 'read', ref, 404)
    print('PASS deposit replay, mismatched request, invalid title and no implicit read')

    root = '/spaces/' + space
    path = root + '/notes/' + ref['noteId']
    page = browser_user(browser, sponsor)
    skip_guide(page)
    page.goto(origin + '/app/space/' + space + '/notes/' + ref['noteId'])
    expect(page.get_by_label('Note title', exact=True)).to_have_value(command['title'])

    def action(name):
        page.get_by_role('button', name='Note actions', exact=True).click()
        page.get_by_role('button', name=name, exact=True).click()

    action('Agent access')
    access = page.get_by_role('combobox', name=agent.installation[:8])
    expect(access).to_have_value('none')
    with page.expect_response(lambda r: r.url.endswith('/access') and r.request.method == 'PUT') as grant:
        access.select_option('edit')
    assert grant.value.ok
    expect(access).to_have_value('edit')
    still(page, 'consumer-access')
    page.keyboard.press('Escape')
    match, = call(agent, space, 'search', query)['notes']
    assert match['id'] == ref['noteId'] and match['baseId'] == receipt['baseId']
    draft = dict(**ref, baseId=match['baseId'], requestId=uid(), addition='Confirm at reception.')
    prepared = call(agent, space, 'prepare', draft)
    assert agent.token not in json.dumps(prepared)
    call(outsider, foreign, 'send', prepared, 'scope')
    call(agent, space, 'send', dict(prepared, installationId=uid()), 'scope')
    call(agent, space, 'send', dict(prepared, origin='https://different.example'), 'scope')
    call(agent, space, 'send', dict(prepared, version='unknown'), 'scope')
    saved = call(agent, space, 'send', prepared)
    assert saved['matchesProposal'] and saved == call(agent, space, 'send', prepared)
    assert saved['baseId'] != match['baseId']
    note = call(agent, space, 'read', ref)
    assert note['markdown'] == command['markdown'] + '\n\n' + draft['addition']
    assert note['baseId'] == saved['baseId']
    print('PASS native consent, scoped search, append and replay from a fresh process')

    source = dict(sourceKind='note', sourceId=ref['noteId'])
    pin = agent.tool(space, 'observation_source', source)
    decision = dict(**source, requestId=uid(), scope='agent', kind='decision', topic='Arrival',
                    statement=command['markdown'], evidence=command['markdown'],
                    revision=pin['revision'], releaseId=pin['releaseId'])
    held = agent.tool(space, 'retain_observation', decision)
    assert held == agent.tool(space, 'retain_observation', decision)
    recall = dict(**source, scope='agent', kind='decision')
    current, = agent.tool(space, 'recall_observations', recall)['observations']
    assert current['observationId'] == held['observationId']
    # A public task gets its own explicitly supplied title, never private source text.
    task = dict(requestId=uid(), fields=dict(title='Review visitor directions'))
    issue = agent.tool(space, 'create_issue', task)
    assert issue == agent.tool(space, 'create_issue', task) and issue['agentId'] == agent.installation
    assert agent.tool(space, 'read_issue', dict(issueId=issue['issueId']))['issue']['version'] == issue['version']
    print('PASS pinned decision, current recall and attributed issue receipt')

    page.reload()
    action('Edit Markdown')
    body = page.get_by_role('textbox', name='Markdown', exact=True)
    expect(body).to_have_value(note['markdown'])
    correction = 'Use the west gate.\n\nCheck in at the desk.'
    body.fill(correction)
    expect(page.locator('.note-status')).to_have_text('Saved')
    still(page, 'consumer-correction')
    latest = call(agent, space, 'read', ref)
    assert latest['markdown'] == correction and latest['baseId'] != saved['baseId']
    call(agent, space, 'send', prepared, 409)
    stale = dict(**ref, baseId=saved['baseId'], requestId=uid(), markdown='Overlapping replacement')
    agent.tool(space, 'edit_private_note', stale, 409)
    assert not agent.tool(space, 'recall_observations', recall)['observations']
    version, = [v for v in sponsor.request(path + '/history')['versions'] if v['id'] == saved['baseId']]
    assert version['agent']
    print('PASS human correction, revision history, stale retry, conflict and stale recall withheld')

    for name, args in [('read_private_note', ref), ('edit_private_note', stale)]:
        outsider.tool(space, name, args, 403)
        outsider.tool(foreign, name, args, 404)
    assert not outsider.tool(foreign, 'find_private_notes', query)['notes']
    outsider.tool(space, 'read_issue', dict(issueId=issue['issueId']), 403)
    outsider.tool(foreign, 'read_issue', dict(issueId=issue['issueId']), 404)
    rotated = sponsor.grant(space, tools, rotate=agent)
    call(agent, space, 'read', ref, 401)
    assert call(rotated, space, 'read', ref)['baseId'] == latest['baseId']
    sponsor.post(root + '/mcp/agents/' + rotated.installation + '/revoke', {})
    call(rotated, space, 'read', ref, 401)
    rotated.tool(space, 'edit_private_note', stale, 401)
    page.reload()
    expect(page.get_by_role('textbox', name='Note title')).to_have_value(command['title'])
    assert sponsor.request(path)['note']['markdown'] == correction
    print('PASS two-company isolation, rotation, revocation and independent human reopen')

    # This second, independent installation has no private note permissions.
    shared = sponsor.grant(space, ['search_workspace', 'read_page', 'get_page_details',
                                   'create_page', 'append_to_page'])
    document = dict(title='Reception schedule', markdown='Weekdays', requestId=uid())
    entry = shared.tool(space, 'create_page', document)
    assert entry == shared.tool(space, 'create_page', document)
    shared.tool(space, 'read_private_note', ref, 403)
    found, = shared.tool(space, 'search_workspace', {'query': 'Reception schedule'})['pages']
    assert found['id'] == entry['pageId']
    target = {'id': found['id']}
    before = shared.tool(space, 'get_page_details', target)['page']
    change = dict(ref=found['id'], baseId=before['history_id'], requestId=uid(), markdown='Open at nine.')
    assert shared.tool(space, 'append_to_page', change) == shared.tool(space, 'append_to_page', change)
    after = shared.tool(space, 'get_page_details', target)['page']
    assert after['history_id'] != before['history_id']
    assert after['markdown'] == 'Weekdays\n\nOpen at nine.'
    assert shared.tool(space, 'read_page', {'ref': found['id']})['markdown'] == after['markdown']
    sponsor.post(root + '/mcp/agents/' + shared.installation + '/revoke', {})
    print('PASS independent shared-page search, revision-bound append and replay')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        exercise(browser)
        browser.close()

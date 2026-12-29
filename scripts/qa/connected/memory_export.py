"""Server-checked, filtered memory export on an isolated SET stack."""
import json
import tempfile
from pathlib import Path
from time import monotonic

from playwright.sync_api import sync_playwright, expect
from lab import skip_guide, register, browser_user, origin, uid, assert_width


def run():
    user, peer = register('Survey author'), register('Survey observer')
    space = user.workspace()
    user.invite(space, peer, 'editor')
    root = '/spaces/'+space
    path = root+'/observations/export'
    line = 'Read the garden thermometer at noon.'
    note = user.post(root+'/notes', dict(requestId=uid(), title='Field log', markdown=line))['note']
    note_ref = dict(sourceKind='note', sourceId=note['id'], revision=note['baseId'], releaseId=None)
    match = dict(scope='personal', kind='observation', project='Garden', query='temperature')

    def add(n, project='Garden'):
        return user.tool(space, 'retain_observation', dict(
            **note_ref, requestId=uid(), statement='Temperature recorded at plot '+str(n), kind='observation',
            topic='Plot '+str(n), evidence=line, scope='personal', project=project))['observationId']

    ids = {add(i) for i in range(105)}
    add(190, 'Other project')
    assert user.post(path, dict(match, offset=1), 400)
    assert not peer.post(path, match)['observations']
    assert not user.post(path, dict(match, scope='workspace'))['observations']
    agent = user.grant(space, ['read_private_note','recall_observations'])
    agent.post(path, match, 401)
    access = user.request(root+'/access')
    grant = dict(id=peer.user['id'], roles=[], overrides=dict(export=False))
    user.put(root+'/access', dict(version=access['version'], policy=access['policy'], assignments=[grant]))
    peer.post(path, match, 404)
    print('PASS caller, tenant policy, agent, project and scope checks')
    with sync_playwright() as pw, tempfile.TemporaryDirectory() as temp:
        browser = pw.chromium.launch()
        page = browser_user(browser, user, 390, 844)
        button = lambda name: page.get_by_role('button', name=name, exact=True)
        skip_guide(page)
        page.wait_for_load_state('networkidle')
        page.goto(origin+'/app/space/'+space+'/memory')
        button('Filter memories').click()
        page.get_by_role('searchbox', name='Project').fill(match['project'])
        page.get_by_role('searchbox', name='Search memory').fill(match['query'])
        expect(page.locator('.memory-row')).to_have_count(25)
        button('Next').click()
        expect(button('Previous')).to_be_visible()
        downloads = []
        page.on('download', lambda event: downloads.append(event))
        page.route('**/observations/export', lambda route: route.fulfill(
            status=200, content_type='application/json', body='{"format":1,"observations":['), times=1)
        button('Export matches').click()
        expect(page.get_by_role('alert')).to_contain_text('Download interrupted')
        assert not downloads
        assert_width(page)
        start = monotonic()
        with page.expect_download() as export:
            button('Retry export').click()
        file = Path(temp)/'observation-export.json'
        export.value.save_as(file)
        elapsed = round(monotonic()-start, 3)
        archive = json.loads(file.read_text(encoding='utf-8'))
        assert archive['format'] == 1 and archive['scope'] == 'personal' and archive['count'] == len(ids)
        rows = archive['observations']
        assert len(rows) == len(ids) and {r['observationId'] for r in rows} == ids
        assert all(r['sourceId']==note['id'] and r['data']['revision']==note['baseId'] and
                   r['data']['project']=='Garden' and r['authority']=='member' for r in rows)
        print('PASS one complete download from page two after a truncated response,',
              len(rows), 'observations in', elapsed, 's')
        browser.close()


if __name__ == '__main__':
    run()

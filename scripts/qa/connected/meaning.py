"""Opt-in local retrieval and lexical fallback, never using an external provider."""
from time import perf_counter
import sys
from concurrent.futures import ThreadPoolExecutor
from playwright.sync_api import sync_playwright, expect
from lab import skip_guide, browser_user, origin, register, assert_width, uid
from illustration import snap


def run(down=False):
    user, teammate = register('Bicycle owner'), register('Field teammate')
    space = user.workspace()
    user.invite(space, teammate, 'editor')
    root = '/spaces/' + space + '/notes'
    endpoint = root + '/similarity'

    def write(client, name, markdown):
        return client.post(root, {'title': name, 'markdown': markdown, 'requestId': uid()})['note']

    note = write(user, 'Workshop log', 'Change a flat tire. Fix a punctured wheel using a pump, patch kit and spare inner tube.')
    write(teammate, 'Other workshop', note['markdown'])
    write(user, 'Bed preparation', 'Citrus trees need several hours of sunlight a day.')
    write(user, 'Field trip', 'Catch the next train at 11 AM.')
    query = 'bicycle repair'
    start = user.request(endpoint)
    assert start == {'available': True, 'id': None, 'enabled': False, 'stored': False}
    assert user.post(root + '/search', {'search': query})['notes'] == []
    assert [x['id'] for x in user.post(root + '/search', {'search': 'flat tire'})['notes']] == [note['id']]
    user.post(endpoint + '/advance', {'indexId': uid()}, 409)

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        view = browser_user(browser, user, 390, 844)
        skip_guide(view)
        view.goto(origin + '/app/space/'+space+'/notes')
        find = view.get_by_role('textbox', name='Search your notes')
        find.fill(query)
        expect(view.get_by_text('No text matches.', exact=True)).to_be_visible()
        view.get_by_role('button', name='Search by meaning', exact=True).click()
        snap(view, 'meaning-consent')
        before = perf_counter()
        view.get_by_role('button', name='Turn on for my notes').click()
        if down:
            expect(view.get_by_text('Meaning search is unavailable.', exact=False)).to_be_visible(timeout=30000)
            find.fill('flat tire')
            expect(view.get_by_text('Workshop log', exact=True).last).to_be_visible()
            assert user.request(root+'/'+note['id'])['note']['markdown'] == note['markdown']
            browser.close()
            print('PASS stopped local inference container, visible text search and reads remained available')
            return
        expect(view.get_by_text('Suggested by meaning')).to_be_visible(timeout=30000)
        print('PASS user-authorized local matching in %.2fs including debounce and indexing' % (perf_counter()-before))
        section = view.get_by_role('region', name='Meaning search')
        expect(section.locator('li')).to_have_count(1)
        expect(section.get_by_text('Workshop log', exact=True)).to_be_visible()
        assert_width(view)
        snap(view, 'meaning-hits')
        state = user.request(endpoint)
        req = {'indexId': state['id']}
        assert state['enabled']
        other = teammate.put(endpoint, {'expected': None, 'enabled': True})
        teammate.post(endpoint+'/advance', req, 409)
        teammate.post(endpoint, {**req, 'query': query}, 409)
        assert user.post(endpoint, {**req, 'query': query})['matches'][0]['revision'] == note['baseId']
        user.post(endpoint + '/advance', {'indexId': other['id']}, 409)
        changed = user.patch(root+'/'+note['id'], {'requestId': uid(), 'baseId': note['baseId'],
                             'changes': {'markdown': 'Order garden seeds in January.'}})['note']
        assert not user.post(endpoint, {**req, 'query': query})['matches']
        assert not user.post(endpoint+'/advance', req)['more']
        assert not user.post(endpoint, {**req, 'query': query})['matches']
        assert user.post(endpoint, {**req, 'query': 'garden supplies'})['matches'][0]['revision'] == changed['baseId']
        user.patch(root+'/'+note['id'], {'requestId': uid(), 'baseId': changed['baseId'], 'changes': {'archived': True}})
        assert not user.post(endpoint, {**req, 'query': 'garden supplies'})['matches']
        print('PASS separate member indexes and invalidation on edit and trash')
        write(user, 'Long journal', ('Our library opens every day. ' * 1100) + note['markdown'])
        with ThreadPoolExecutor(max_workers=2) as pool:
            work = pool.submit(user.post, endpoint+'/advance', req)
            view.get_by_role('button', name='Meaning search settings').click()
            view.get_by_role('button', name='Turn off and delete index').click()
            expect(view.get_by_role('button', name='Search by meaning')).to_be_visible()
            try:
                work.result()
            except AssertionError as e:
                assert e.args[0][2] == 409
        assert not user.request(endpoint)['stored']
        user.post(endpoint+'/advance', req, 409)
        user.put(endpoint, {'expected': None, 'enabled': True}, 409)
        user.post(endpoint, {**req, 'query': query}, 409)
        browser.close()
        print('PASS opt-out with concurrent indexing, stale settings, query and batch replay denied')


if __name__ == '__main__':
    run('--offline' in sys.argv)

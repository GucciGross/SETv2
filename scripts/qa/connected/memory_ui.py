"""Retain, inspect, correct, withhold, export and forget in a real browser."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json
from playwright.sync_api import sync_playwright, expect
from lab import skip_guide, register, browser_user, assert_width, origin, uid


def run():
    owner = register('Jade River')
    sid = owner.workspace()
    base = origin + '/app/space/' + sid
    notes = '/spaces/' + sid + '/notes'
    note = owner.post(notes, {'requestId': uid(), 'title': 'River survey',
                              'markdown': 'Start north of the orchard.\n\nMap the entire bank.'})['note']
    tools = ['read_private_note', 'recall_observations']
    agent = owner.grant(sid, tools)
    owner.put(notes + '/' + note['id'] + '/access', {'agentId': agent.installation,
              'expected': 'none', 'permission': 'read'})
    with sync_playwright() as pw, TemporaryDirectory() as temp:
        browser = pw.chromium.launch()
        screen = browser_user(browser, owner)
        errors = []
        screen.on('pageerror', lambda e: errors.append(str(e)[:150]))
        role = screen.get_by_role

        def click(name):
            role('button', name=name, exact=True).click()

        def field(name):
            return role('textbox', name=name, exact=True)

        def check():
            assert_width(screen)
            assert screen.evaluate("""() => Array.from(document.querySelectorAll('dialog[open],.memory-shelf,.memory-controls'))
                .every(el=>el.scrollWidth<=el.clientWidth+2)""")

        skip_guide(screen)
        screen.goto(base + '/notes/' + note['id'])
        click('Note actions')
        click('Save to memory')
        click('Use first paragraph')
        expect(screen.get_by_label('Who can use this')).to_have_value('personal')
        assert not screen.get_by_role('option', name='Workspace members and authorized agents').count()
        field('What to remember').fill('Begin by the north gate.')
        screen.get_by_text('Project and dates', exact=True).click()
        field('Project').fill('Bank survey')
        click('Save memory')
        click('View')
        dialog = role('dialog', name='Memory details')
        expect(dialog).to_contain_text('Only you')
        expect(dialog).to_contain_text('Start north of the orchard.')
        for width in (1440, 820, 390, 320):
            screen.set_viewport_size({'width': width, 'height': 820})
            check()
        second = screen.context.new_page()
        second.set_default_timeout(10000)
        second.goto(screen.url)
        second.locator('.memory-row').click()
        second.get_by_role('button', name='Remove', exact=True).click()
        confirm = second.get_by_role('button', name='Remove memory', exact=True)
        expect(confirm).to_be_visible()
        click('Correct memory')
        check()
        field('What to remember').fill('Start at the north bank.')
        click('Save correction')
        expect(screen.get_by_role('status').filter(has_text='Correction saved')).to_be_visible()
        click('View')
        second.get_by_role('button', name='Review changes', exact=True).click()
        expect(confirm).to_have_count(0)
        expect(second.get_by_role('dialog')).to_contain_text('Start at the north bank.')
        second.close()
        print('PASS a correction in a second window invalidates the old removal confirmation')
        dialog.get_by_text('History · v2').click()
        expect(dialog).to_contain_text('Superseded by v2')
        expect(dialog).to_contain_text('Begin by the north gate.')
        click('Close')
        click('Filter memories')
        field_search = role('searchbox', name='Search memory')
        field_search.fill('north bank')
        role('searchbox', name='Project').fill('Bank survey')
        expect(screen.locator('.memory-row')).to_have_count(1)
        check()
        with screen.expect_download() as d:
            click('Export matches')
        out = Path(temp) / 'memories.json'
        d.value.save_as(out)
        exported, = json.loads(out.read_text(encoding='utf-8'))['observations']
        assert exported['data']['revision'] == note['baseId']
        assert exported['version'] == 2 and exported['why'] == ['Statement match', 'Project match']
        assert not agent.tool(sid, 'recall_observations', {'scope': 'agent', 'sourceKind': 'note'})['observations']
        print('PASS private note to Memory, phone correction, source trail, actual filtered export and audience check')
        click('Add memory')
        click('River survey')
        click('Use first paragraph')
        screen.get_by_label('Who can use this').select_option('agent')
        role('combobox', name='Connection', exact=True).select_option(agent.installation)
        click('Save for agent')
        expect(screen.locator('.memory-row')).to_have_count(1)
        expect(screen.get_by_role('button', name='Agent', exact=True)).to_have_attribute('aria-pressed', 'true')
        def recall():
            return agent.tool(sid, 'recall_observations', {'scope': 'agent', 'sourceKind': 'note'})['observations']
        original, = recall()
        passage = 'Begin at the south bank.'
        revised = owner.patch(notes + '/' + note['id'], {'baseId': note['baseId'], 'requestId': uid(),
                              'changes': {'markdown': passage}})['note']
        assert not recall()
        owner.tool(sid, 'correct_observation', {
            'observationId': original['observationId'], 'sourceKind': 'note', 'version': 1, 'requestId': uid(),
            **original['data'], 'revision': revised['baseId'], 'evidence': passage
        }, 422)
        click('Review memory')
        expect(screen.locator('.memory-row')).to_contain_text('Source changed')
        screen.locator('.memory-row').click()
        click('Correct memory')
        click('Change passage')
        click('Use first paragraph')
        expect(field('What to remember')).to_have_value('')
        click('Save correction')
        expect(screen.get_by_role('status').filter(has_text='Correction saved')).to_be_visible()
        corrected, = recall()
        assert corrected['data']['evidence'] == corrected['data']['statement'] == passage
        assert corrected['version'] == 2 and corrected['data']['revision'] == revised['baseId']
        print('PASS replacing a direct quote updates the statement and evidence together for agent recall')
        click('Just me')
        click('Review memory')
        expect(screen.locator('.memory-row')).to_contain_text('Source changed')
        screen.locator('.memory-row').click()
        expect(dialog).to_contain_text('Withheld from recall')
        click('Correct memory')
        click('Change passage')
        click('Use first paragraph')
        expect(field('What to remember')).to_have_value('Start at the north bank.')
        click('Close')
        screen.locator('.memory-row').click()
        click('Remove')
        click('Remove memory')
        expect(screen.get_by_text('Memory removed.')).to_be_visible()
        assert owner.request(notes + '/' + note['id'])['note']['markdown'] == 'Begin at the south bank.'
        assert len(recall()) == 1
        assert not errors, errors
        print('PASS scoped agent selection, changed-source review and removal without mutating the note')
        browser.close()


if __name__ == '__main__':
    run()

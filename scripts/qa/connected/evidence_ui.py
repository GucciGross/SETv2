"""Suggest from a shared memory, approve with an explicit evidence trail and recheck it."""
from playwright.sync_api import sync_playwright, expect
from lab import register, browser_user, origin, uid, skip_guide, assert_width
from procedures import scenario, prepare, activate, replacement
from illustration import snap


def still(page, name):
    page.evaluate("""async () => {
      await document.fonts.ready;
      await Promise.allSettled(document.getAnimations().filter(a=>a.effect?.getComputedTiming().endTime<500)
        .map(a=>a.finished));
    }""")
    assert_width(page)
    snap(page, name)


def click(tab, label):
    tab.get_by_role('button', name=label, exact=True).click()


def run():
    owner, editor, learner = register('Mara Chen'), register('Sofia Diaz'), register('Reed Kim')
    space, lesson, course = scenario(owner, editor, learner)
    _, command = prepare(owner, learner, course)
    first = activate(owner, course, command)
    quote = 'The east counter now has a single orange tray.'
    document = editor.tool(space, 'create_page', {'title': 'Refit inspection', 'markdown': quote, 'requestId': uid()})
    source = {'sourceId': document['pageId'], 'sourceKind': 'page'}
    ref = editor.tool(space, 'observation_source', source)
    fields = dict(**source, statement=quote, evidence=quote, topic='Counter location',
                  revision=ref['revision'], scope='workspace', releaseId=None, kind='observation')
    receipt = editor.tool(space, 'retain_observation', {**fields, 'requestId': uid()})
    base = origin + '/app/space/' + space
    review = base + '/paths?procedure=' + course
    detail = base + '/memory?shared=' + receipt['observationId']
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        author = browser_user(browser, editor, 1024, 880)
        skip_guide(author)
        author.goto(detail)
        click(author, 'Suggest a procedure change')
        sheet = author.get_by_role('dialog')
        sheet.get_by_role('button', name='Orchard sample intake').click()
        sheet.get_by_label('Suggested wording').fill(replacement)
        sheet.get_by_label('Reason for the change').fill('Match the tray installed at the east counter.')
        still(author, 'change-from-memory')
        click(sheet, 'Save suggestion')
        sheet.get_by_role('link', name='Review suggestion').click()
        expect(author.get_by_role('region', name='Supporting evidence')).to_contain_text(quote)
        click(author, 'Use wording in draft')
        expect(author.get_by_label('Proposed procedure')).to_have_value(replacement)
        click(author, 'Preview update')
        expect(author.get_by_role('heading', name='Affected materials')).to_be_visible()
        if author.get_by_role('checkbox', name='Exclude Refit inspection').count():
            author.get_by_role('checkbox', name='Exclude Refit inspection').check()
            click(author, 'Refresh preview')
        click(author, 'Send for owner review')
        expect(author.get_by_role('heading', name='Sent for owner review')).to_be_visible()
        reviewer = browser_user(browser, owner, 1366, 920)
        skip_guide(reviewer)
        reviewer.goto(review)
        evidence = reviewer.get_by_role('region', name='Supporting evidence')
        expect(evidence).to_contain_text(quote)
        still(reviewer, 'evidence-approval')
        with reviewer.expect_popup() as memory:
            evidence.get_by_text('View memory', exact=True).click()
        expect(memory.value.get_by_role('dialog')).to_contain_text(quote)
        memory.value.close()
        expect(reviewer.get_by_role('heading', name='Pending owner review')).to_be_visible()
        with reviewer.expect_response('**/procedure/activate') as approved:
            click(reviewer, 'Approve and assign')
        assert approved.value.ok
        final = approved.value.json()
        assert final['id'] != first['id']
        reading = learner.request('/v1/spaces/' + space + '/courses/' + course + '/procedure')['procedure']
        assert reading['releaseId'] == final['id'] and reading['markdown'] == replacement
        reviewer.goto(review)
        expect(evidence).to_contain_text('Evidence at approval')
        uses = editor.tool(space, 'inspect_observation', {'sourceKind': 'page', 'observationId': receipt['observationId']})['uses']
        assert uses['releases'][0]['releaseId'] == final['id']
        trail = editor.request('/pages/' + source['sourceId'] + '/backlinks?references=1')['trail']
        assert trail['uses'] == uses
        print('PASS tablet suggestion, verified source popup, desktop owner review, same learner edition and reciprocal links')
        doc = '/v1/spaces/' + space + '/documents/' + source['sourceId']
        editor.patch(doc, {'revision': editor.request(doc)['revision'], 'markdown': 'The counter is being rebuilt.'})
        reviewer.set_viewport_size({'width': 390, 'height': 844})
        reviewer.reload()
        expect(evidence).to_contain_text('The source has changed.')
        still(reviewer, 'evidence-stale')
        reviewer.goto(detail)
        uses = reviewer.get_by_role('region', name='Cited in procedures')
        expect(uses).to_contain_text('Evidence changed')
        still(reviewer, 'evidence-backlinks')
        uses.get_by_role('link', name='Orchard sample intake Approved edition').click()
        expect(reviewer).to_have_url(base + '/paths?path=' + course + '&edition=' + final['editionId'])
        expect(reviewer.get_by_text(replacement, exact=True).first).to_be_visible()
        reviewer.go_back()
        expect(uses).to_contain_text('Evidence changed')
        uses.get_by_role('link', name='Review procedure').click()
        expect(reviewer).to_have_url(review)
        expect(evidence).to_contain_text('The source has changed.')
        reviewer.go_back()
        expect(uses).to_contain_text('Evidence changed')
        click(reviewer, 'Close')
        expect(reviewer.get_by_role('group', name='Memory scope').get_by_role(
            'button', name='Workspace')).to_have_attribute('aria-pressed', 'true')
        reviewer.locator('.memory-row').first.click()
        uses.get_by_role('link', name='Review procedure').click()
        expect(reviewer).to_have_url(review)
        reviewer.go_back()
        expect(uses).to_contain_text('Evidence changed')
        author.goto(detail)
        author.get_by_role('link', name='Review procedure').click()
        expect(author).to_have_url(review)
        expect(author.get_by_role('region', name='Supporting evidence')).to_contain_text('The source has changed.')
        student = browser_user(browser, learner, 390, 844)
        skip_guide(student)
        student.goto(detail)
        trail = student.get_by_role('region', name='Cited in procedures')
        expect(trail).to_contain_text('Evidence changed')
        expect(trail.get_by_role('link', name='Review procedure')).to_have_count(0)
        trail.get_by_role('link', name='Orchard sample intake Approved edition').click()
        expect(student.get_by_text(replacement, exact=True).first).to_be_visible()
        print('PASS editor and owner review, Back to the same memory, learner access to fixed edition only')
        browser.close()
        print('PASS later change flagged on phone, prior approval and evidence retained')


if __name__ == '__main__':
    run()

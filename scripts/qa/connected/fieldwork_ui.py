"""Browser roles for the fieldwork example. All decisions use synthetic identities."""
from playwright.sync_api import expect

from evidence_ui import click, still
from lab import browser_user, skip_guide
from procedures import replacement


def screen(browser, actor, width, height):
    page = browser_user(browser, actor, width, height)
    skip_guide(page)
    return page


def approve(author, owner, review, passage, suggestion):
    author.goto(review)
    support = author.get_by_role('region', name='Supporting evidence')
    expect(support).to_contain_text(passage)
    still(author, 'field-suggestion')
    click(author, 'Use wording in draft')
    expect(author.get_by_label('Proposed procedure')).to_have_value(replacement)
    author.get_by_role('checkbox', name='Reed Kim').check()
    author.get_by_label('Add decision checks').check()
    question = author.get_by_label('What should the learner do?')
    if question.count() == 2:
        click(author, 'Add scenario for initial check')
    expect(question).to_have_count(3)
    for index, prompt in enumerate([
        'Two trays sit on the counter. Which one receives a fresh orchard sample?',
        'A colleague points to the old green tray. Which tray should you use?',
        'The trays have moved since last week. Where do orchard samples go?',
    ]):
        question.nth(index).fill(prompt)
        group = ['Initial check 1', 'Initial check 2', 'Day seven 1'][index]
        item = author.get_by_role('group', name=group, exact=True)
        if item.get_by_label('Choice 3', exact=True).count() == 0:
            click(item, 'Add choice')
        colors = ['Blue', 'Green', 'Orange'] if index == 0 else ['Orange', 'Blue', 'Green']
        for n, color in enumerate(colors, start=1):
            item.get_by_label('Choice ' + str(n), exact=True).fill(color)
        item.get_by_label('Choice ' + str(colors.index('Orange') + 1) + ' is correct').check()
        item.get_by_label('Explain the decision').fill('The current intake procedure uses the orange tray.')
    click(author, 'Preview update')
    expect(author.get_by_role('heading', name='Affected materials')).to_be_visible()
    exclude = author.get_by_role('checkbox', name='Exclude Intake inspection')
    if exclude.count():
        exclude.check()
        click(author, 'Refresh preview')
    with author.expect_response('**/procedure/submit') as sent:
        click(author, 'Send for owner review')
    assert sent.value.ok and sent.value.request.post_data_json['plan']['suggestionId'] == suggestion
    expect(author.get_by_role('heading', name='Sent for owner review')).to_be_visible()
    owner.goto(review)
    evidence = owner.get_by_role('region', name='Supporting evidence')
    expect(evidence).to_contain_text(passage)
    expect(owner.get_by_role('heading', name='Pending owner review')).to_be_visible()
    still(owner, 'field-approval')
    with owner.expect_response('**/procedure/activate') as response:
        click(owner, 'Approve and assign')
    assert response.value.ok
    expect(owner.get_by_role('heading', name='Update approved')).to_be_visible()
    return response.value.json()


def learn(phone, base, release):
    phone.goto(base + '/tasks?release=' + release)
    click(phone, 'Acknowledge this update')
    answer = phone.get_by_role('radio', name='Orange', exact=True)
    answer.first.check()
    expect(phone.get_by_text('Draft saved', exact=True)).to_be_visible()
    phone.reload()
    expect(phone.get_by_text('Saved choices restored.', exact=False)).to_be_visible()
    expect(answer.first).to_be_checked()
    expect(answer.last).not_to_be_checked()
    still(phone, 'field-learner')
    phone.context.set_offline(True)
    answer.last.check()
    expect(phone.get_by_text('Draft not saved.', exact=False)).to_be_visible()
    expect(phone.get_by_role('button', name='Submit decisions')).to_be_disabled()
    still(phone, 'field-offline')
    phone.context.set_offline(False)
    click(phone, 'Retry draft')
    expect(phone.get_by_text('Draft saved', exact=True)).to_be_visible()
    click(phone, 'Submit decisions')
    expect(phone.get_by_text('First decisions recorded')).to_be_focused()
    expect(phone.get_by_role('heading', name='Orchard sample intake')).to_be_in_viewport(ratio=1)
    still(phone, 'field-score')


def correct(owner, base, release):
    owner.goto(base + '/memory')
    click(owner, 'Workspace')
    owner.get_by_role('button', name='Review suggestion').click()
    panel = owner.get_by_role('dialog')
    expect(panel.get_by_role('blockquote')).to_have_text(replacement)
    expect(panel).to_contain_text('Approved release · ' + release[:8])
    still(owner, 'field-correction')
    click(panel, 'Apply correction')
    expect(owner.get_by_text('Correction saved.', exact=False)).to_be_visible()
    click(owner, 'View')
    panel.get_by_text('History · v2').click()
    still(owner, 'field-history')


def accept(author, base, issue):
    author.set_viewport_size({'width': 1320, 'height': 940})
    author.goto(base + '/work/' + issue)
    expect(author.get_by_role('button', name='Accept result')).to_be_visible()
    still(author, 'field-review')
    click(author, 'Accept result')
    decision = author.get_by_role('dialog', name='Accept result')
    decision.get_by_label('What did you verify?').fill(
        'The card opens the approved intake lesson. The edition matches the inspection and the practice activity.')
    click(decision, 'Accept result')
    expect(author.get_by_role('heading', name='Accepted result')).to_be_visible()
    still(author, 'field-accepted')

"""Inspect graph links as a learner with a separate author and workspace."""
from playwright.sync_api import sync_playwright, expect
from lab import skip_guide, register, browser_user, origin, uid, assert_width
from procedures import scenario, prepare, activate


def run(engine):
    owner, author, member = register('School owner'), register('Map author'), register('Field worker')
    space, source, course = scenario(owner, author, member)
    root = '/spaces/'+space
    owner.patch(root+'/settings', {'settings': {'surfaces': {'graph': True, 'paths': True, 'canvas': True}}})
    _, command = prepare(owner, member, course)
    release = activate(owner, course, command)
    api = '/v1'+root+'/documents/'+source

    def document(title, md):
        return author.post('/pages', dict(title=title, markdown=md, spaceId=space))['page']

    areas = document('Sampling areas', 'South and north slopes.')
    sample = document('Orchard sampling', 'Start at [[Sampling areas]]. Check [[Orchard sample intake]].')
    survey = document('Apricot survey', 'Follow [[Orchard sampling]].')
    course = author.post(root+'/paths', {'title': 'Field guide', 'items': [{'pageId': sample['id']}]})['path']
    author.patch(api, {'revision': author.request(api)['revision'], 'markdown': 'A working copy for next spring.'})
    ref = owner.tool(space, 'find_issue_sources', {'sourceId': sample['id']})['sources'][0]['ref']
    issue = owner.tool(space, 'create_issue', {'requestId': uid(), 'fields': {
        'title': 'Schedule sample collection', 'sources': [ref]}})['issueId']
    author.post(root+'/notes', dict(requestId=uid(), title='Private survey', markdown='[[Orchard sampling]]'))
    route = '/pages/'+sample['id']+'/backlinks?references=1'
    lookup = member.request(route)
    assert {n['id'] for n in lookup['backlinks']} == {survey['id']}
    assert {n['id'] for n in lookup['outgoing']} == {areas['id'], source}
    assert lookup['trail']['lessons'][0]['pathId'] == course['id']
    assert lookup['connections']['references'][0]['id'] == issue
    assert 'Private survey' not in str(member.request(root+'/graph'))
    assert 'trail' not in member.request(route.split('?')[0])
    edition = member.request('/pages/'+source+'/backlinks?references=1')['trail']
    assert edition['workingCopy'] and release['editionId'] in edition['editionUrl']
    print('PASS outgoing links, backlinks, course, issue, current edition and private-note isolation')
    browser = engine.launch()
    page = browser_user(browser, member, 1280, 840)
    skip_guide(page)
    page.wait_for_load_state('networkidle')
    page.goto(origin+'/app/space/'+space+'/graph')
    field = page.get_by_label('Search the map')
    field.fill(sample['title'])
    expect(page.locator('[data-match]').first).to_be_visible()
    field.press('Enter')
    card = page.locator('[data-node-sheet]')
    expect(card.get_by_role('link', name='Field guide', exact=False)).to_have_attribute(
        'href', '/app/space/'+space+'/page/'+sample['id']+'?path='+course['id']+'&step=0')
    expect(card.get_by_role('region', name='Links to')).to_contain_text(areas['title'])
    expect(card.get_by_role('region', name='Backlinks')).to_contain_text(survey['title'])
    expect(card.get_by_role('link', name='Schedule sample collection', exact=False)).to_be_visible()
    canvas = page.get_by_label('Page connections', exact=True)
    for width in [1280, 768, 390, 320]:
        page.set_viewport_size(dict(width=width, height=820))
        assert_width(page)
        page.wait_for_function("""id=>{
          const c=document.querySelector('canvas[aria-label="Page connections"]')
          const node=c?.__graphNodes?.find(n=>n.id===id)
          if (!node) return false
          const {x,y,k}=c.__graphViewport.transform
          return c.clientHeight>60 && Math.abs(x+k*node.x-c.clientWidth/2)<2 && Math.abs(y+k*node.y-c.clientHeight/2)<2
        }""", arg=sample['id'])
    # The force simulation can still center the node between Playwright calls.
    # Measure from keydown, before the canvas's own non-capturing listener.
    canvas.evaluate("""c=>c.addEventListener('keydown',()=>{
      c.panStart=c.__graphViewport.transform.x
    },{capture:true,once:true})""")
    canvas.press('ArrowLeft')
    assert canvas.evaluate('c=>c.__graphViewport.transform.x===c.panStart+32')
    card.get_by_role('button', name='Orchard sample intake').click()
    expect(card.get_by_role('link', name='Open approved edition', exact=False)).to_have_attribute('href', edition['editionUrl'])
    expect(card.get_by_role('button', name='Open working copy')).to_be_visible()
    page.keyboard.press('Escape')
    expect(field).to_be_focused()
    expect(card).to_have_count(0)
    print('PASS visible selection from desktop to phone, keyboard pan, approved read and Escape focus')
    browser.close()


if __name__ == '__main__':
    with sync_playwright() as p:
        run(p.chromium)
        run(p.webkit)

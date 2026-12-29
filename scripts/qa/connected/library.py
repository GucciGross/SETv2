"""Measure a multi-page index and exercise nested folders without an AI service."""
from io import BytesIO
from time import perf_counter
from zipfile import ZIP_DEFLATED, ZipFile

from playwright.sync_api import sync_playwright, expect

from lab import skip_guide, assert_width, browser_user, origin, register


def archive():
    result = BytesIO()
    with ZipFile(result, 'w', ZIP_DEFLATED) as z:
        for i in range(476):
            folder = f'Greenhouse {chr(65+i%4)}/Season {2022+i%5}/Week {1+i%7}'
            subject = f'Planting {i:03}'
            keyword = 'Oriole marker' if i == 0 else 'North window'
            z.writestr(f'{folder}/{subject}.md', f'{keyword}. Check the trays before closing.')
    return result.getvalue()


def run(engine):
    user = register('Field writer')
    space = user.workspace()
    app = origin + '/app/space/' + space + '/notes'
    browser = engine.launch()
    page = browser_user(browser, user)
    role = page.get_by_role
    button = lambda name: role('button', name=name, exact=True)
    skip_guide(page)
    role('link', name='Notes', exact=True).click()
    button('Import notes').click()
    page.locator('input[type=file][accept*=".zip"]').set_input_files(
        {'name': 'Fieldwork.zip', 'mimeType': 'application/zip', 'buffer': archive()})
    button('Review files').click()
    review = role('dialog', name='Import private notes')
    expect(review).to_contain_text('476 notes')
    review.get_by_role('button', name='Import notes', exact=True).click()
    expect(role('textbox', name='Note title')).to_be_visible(timeout=30000)

    calls = []
    page.on('response', lambda r: calls.append(r) if r.url.endswith('/notes/search') else None)
    start = perf_counter()
    page.goto(app)
    items = page.locator('.note-list li')
    expect(items).to_have_count(476, timeout=15000)
    seconds = perf_counter() - start
    assert len(calls) >= 5
    print(f'PASS {engine.name} loaded 476 notes in {seconds:.2f}s', flush=True)
    calls.clear()
    nav = role('navigation', name='Private notes')
    assert nav.get_by_role('button').count() < 40
    root = button('Greenhouse A')
    root.press('ArrowRight')
    root.press('ArrowRight')
    season = button('Greenhouse A/Season 2022')
    expect(season).to_be_focused()
    season.press('ArrowRight')
    week = button('Greenhouse A/Season 2022/Week 1')
    week.click()
    expect(items.filter(has_text='Planting 000')).to_have_count(1)
    assert items.count() < 10
    items.filter(has_text='Planting 000').get_by_role('button').click()
    title = role('textbox', name='Note title')
    content = role('textbox', name='Note content')
    expect(title).to_have_value('Planting 000')
    for i in range(3):
        with page.expect_response(lambda r: r.request.method == 'PATCH' and '/notes/' in r.url) as saved:
            content.press('Control+End')
            page.keyboard.type(f' Count {i}.')
        assert saved.value.status == 200
        expect(page.get_by_text('Saved', exact=True)).to_be_visible()
    title.fill('Oriole journal')
    button('Back to notes').click()
    row = items.filter(has_text='Oriole journal')
    expect(row).to_contain_text('Count 2.')
    assert not calls, 'A confirmed save should update the index without fetching it again.'
    print('PASS three saves plus immediate navigation after rename, no full library refresh', flush=True)
    button('All notes').click()
    page.keyboard.press('Control+k')
    search = role('textbox', name='Search private notes')
    search.fill('Planting 01')
    dialog = role('dialog')
    expect(dialog.locator('li')).to_have_count(10)
    search.press('ArrowDown')
    page.keyboard.press('ArrowDown')
    expect(dialog.locator('li button').nth(1)).to_be_focused()
    page.keyboard.press('ArrowUp')
    page.keyboard.press('ArrowUp')
    expect(search).to_be_focused()
    search.fill('Oriole marker')
    expect(dialog.locator('li')).to_have_count(1)
    search.press('Enter')
    expect(title).to_have_value('Oriole journal')
    expect(content).to_contain_text('Count 2.')
    page.set_viewport_size({'width': 320, 'height': 680})
    page.wait_for_function("document.querySelector('main').clientWidth === 320")
    assert_width(page)
    browser.close()
    print('PASS folder disclosure, keyboard search and persisted text on a narrow screen')


if __name__ == '__main__':
    with sync_playwright() as p:
        run(p.chromium)
        run(p.webkit)

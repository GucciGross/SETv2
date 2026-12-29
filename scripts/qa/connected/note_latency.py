"""Measure keyboard input to next task. This is a local diagnostic, not a paint or device benchmark."""
from math import ceil
from statistics import median

from playwright.sync_api import sync_playwright, expect
from lab import skip_guide, register, browser_user, uid, origin


def run(engine):
    user = register('Botany writer')
    space = user.workspace()
    notes = '/spaces/' + space + '/notes'
    base = origin + '/app/space/' + space + '/notes/'
    paragraph = 'Compare **leaf veins** and [samples](https://example.test/plot) with [[Spring log]] in the summer. ' * 2
    browser = engine.launch()
    tab = browser_user(browser, user)
    skip_guide(tab)
    tab.wait_for_load_state('networkidle')
    for size in [150, 320]:
        md = '\n\n'.join('Station '+str(i)+'. '+paragraph.strip() for i in range(size))
        note = user.post(notes, dict(requestId=uid(), title=f'Samples {size}', markdown=md))['note']
        tab.goto(base+note['id'])
        editor = tab.get_by_role('textbox', name='Note content')
        expect(editor.locator('p').first).to_contain_text('Station 0')
        tab.wait_for_timeout(300)
        editor.locator('p').first.click()
        tab.keyboard.press('End')
        tab.evaluate("""() => {
          const e=document.querySelector('[contenteditable=true]');
          window.latency=[];
          e.addEventListener("beforeinput",()=>{
             const start=performance.now()
             queueMicrotask(()=>setTimeout(()=>window.latency.push(performance.now()-start),0))
          })
        }""")
        text = 'Measure evenly over twenty key presses.'
        tab.keyboard.type(text, delay=22)
        tab.wait_for_function('len => window.latency.length >= len', arg=len(text))
        measures = tab.evaluate('window.latency')
        expect(tab.locator('.note-status')).to_have_text('Saved', timeout=8000)
        final = user.request(notes+'/'+note['id'])['note']['markdown']
        assert text in final and final.replace(text, '') == md
        print('PASS', len(md), 'characters', len(measures), 'inputs, ms median', round(median(measures), 1),
              'p95', round(sorted(measures)[ceil(len(measures)*.95)-1], 1), 'max', round(max(measures), 1))
    browser.close()


if __name__ == '__main__':
    with sync_playwright() as p:
        run(p.chromium)

"""An actual learner draft is private, cross-device and distinct from a score."""
import json
from playwright.sync_api import sync_playwright, expect
from lab import skip_guide, browser_user, origin, register, assert_width
from procedures import scenario, prepare, activate, replacement


def run():
    owner, editor, learner = register('Learning owner'), register('Lesson author'), register('Rowan Lee')
    space, _, course = scenario(owner, editor, learner)
    _, command = prepare(owner, learner, course)
    editor.post('/paths/' + course + '/procedure/activate', command, 403)
    release = activate(owner, course, command)
    rid = release['id']
    root = '/spaces/' + space
    path = root + '/procedure-tasks/' + rid
    url = origin + '/app/space/' + space + '/tasks?release=' + rid

    def read():
        return learner.request(path)['task']

    def report():
        return owner.request(path + '/report')['report']

    early = {'stage': 'immediate', 'draft': {'version': 0, 'choices': [1, None]}}
    assert 'form' not in read()
    learner.put(path, early, 409)
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        phone = browser_user(browser, learner, 390, 844)
        click = lambda n: phone.get_by_role('button', name=n, exact=True).click()
        skip_guide(phone)
        phone.goto(url)
        click('Acknowledge this update')
        green = phone.get_by_role('radio', name='Green')
        green.first.check()
        expect(phone.get_by_text('Draft saved', exact=True)).to_be_visible()
        draft = read()['form']['draft']
        assert draft == {'version': 1, 'choices': [1, None]}
        assert learner.put(path, early)['draft'] == draft
        learner.put(path, {'stage': 'delayed', 'draft': {'version': 0, 'choices': [1]}}, 409)
        learner.put(path, {'stage': 'immediate', 'draft': {'version': 0, 'choices': [0, None]}}, 409)
        learner.put(path, {'stage': 'immediate', 'answers': [0, 0], 'draftVersion': 0}, 409)
        editor.request(path, status=404)
        assert report()['acknowledged'] == 1 and report()['checks'][0]['completed'] == 0
        assert 'choices' not in json.dumps(learner.request(root + '/procedure-tasks'))
        assert 'choices' not in json.dumps(report()) and 'answerIndex' not in json.dumps(read())
        print('PASS acknowledgement, one private choice, stale version, future form and manager privacy')
        phone.set_viewport_size({'width': 1280, 'height': 820})
        surfaces = phone.get_by_role('navigation', name='Work surfaces')
        surfaces.get_by_role('link', name='Notes', exact=True).click()
        expect(phone.get_by_role('heading', name='My notes', exact=True)).to_be_visible()
        surfaces.get_by_role('link', name='SET', exact=True).click()
        expect(phone).to_have_url(url)
        expect(green.first).to_be_checked()
        expect(green.last).not_to_be_checked()
        print('PASS switching to Notes and back reopens this release and its saved choices')
        phone.close()
        phone = browser_user(browser, learner, 320, 720)
        phone.goto(url)
        expect(phone.get_by_text('Saved choices restored.', exact=False)).to_be_in_viewport()
        expect(phone.get_by_role('link', name='Back to My Tasks')).to_be_in_viewport()
        expect(phone.get_by_role('button', name='Open Copilot')).to_have_count(0)
        green = phone.get_by_role('radio', name='Green')
        expect(green.first).to_be_checked()
        expect(green.last).not_to_be_checked()
        assert_width(phone)
        phone.context.set_offline(True)
        green.last.check()
        expect(phone.get_by_text('Draft not saved.', exact=False)).to_be_visible()
        expect(phone.get_by_role('button', name='Submit decisions')).to_be_disabled()
        phone.context.set_offline(False)
        click('Retry draft')
        expect(phone.get_by_text('Draft saved', exact=True)).to_be_visible()
        assert report()['checks'][0]['completed'] == 0
        click('Submit decisions')
        expect(phone.get_by_text('First decisions recorded')).to_be_visible()
        task = read()
        assert 'draft' not in task and 'form' not in task and task['checks'][0]['correct'] == 2
        assert task == learner.put(path, {'stage': 'immediate', 'answers': [1, 1], 'draftVersion': 2})['task']
        learner.put(path, {'stage': 'immediate', 'answers': [0, 1]}, 409)
        learner.put(path, early, 409)
        check = report()['checks'][0]
        assert (check['correct'], check['total'], check['completed']) == (2, 2, 1)
        assert report()['checks'][2]['completed'] == 0
        print('PASS fresh phone context, interrupted save, retry without grading, one final score and separate delayed check')
        _, next_change = prepare(owner, learner, course, replacement, 2)
        latest = activate(owner, course, next_change)['id']
        assert not read()['active']
        next_task = learner.request(root + '/procedure-tasks/' + latest)['task']
        assert not next_task.get('acknowledgedAt') and next_task['lessonsDone'] == 0
        assert not next_task.get('form') and report()['checks'][0] == check
        print('PASS new release starts clean and earlier results remain intact')
        browser.close()


if __name__ == '__main__':
    run()

"""A fictional release and distinct learner identity for local integration checks."""
from lab import uid

old = 'Move the orchard sample to the blue tray.'
current = 'Move the orchard sample to the green tray.'
replacement = 'Move the orchard sample to the orange tray.'


def assessment(answer=1):
    def question(prompt, n, reason):
        return {'question': prompt, 'options': ['Blue', 'Green', 'Orange'], 'answerIndex': n, 'explanation': reason}
    return {
        'immediate': [question('Which tray receives a fresh sample?', answer, 'Use the current tray.'),
                      question('A fresh batch arrives after lunch. Where does it go?', answer, 'Use the same tray.')],
        'delayed': [question('The trays have moved. Which color do you use now?', answer, 'Match the active label.')],
    }


def scenario(owner, editor, learner):
    space = owner.post('/spaces', {'name': 'Field school'})['space']['id']
    root = '/spaces/' + space
    owner.patch(root + '/settings', {'settings': {'surfaces': {'canvas': True, 'paths': True}}})
    owner.invite(space, editor, 'editor')
    owner.invite(space, learner, 'viewer')
    source = editor.post('/v1' + root + '/documents', {'title': 'Orchard sample intake', 'markdown': old})
    course = editor.post(root + '/paths', {'title': 'Tray selection', 'items': [{'pageId': source['id']}]})['path']
    return space, source['id'], course['id']


def prepare(owner, learner, course, text=current, answer=1):
    path = '/paths/' + course + '/procedure'
    plan = {'markdown': text, 'forms': assessment(answer), 'assignees': [learner.user['id']], 'excludeIds': []}
    preview = owner.post(path + '/preview', plan)
    return preview, {'plan': plan, 'digest': preview['digest'], 'requestId': uid()}


def activate(owner, course, command):
    path = '/paths/' + course + '/procedure/activate'
    result = owner.post(path, command)
    assert result == owner.post(path, command)
    return result

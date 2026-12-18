"""Synthetic response for the read-only exam lookup on My Tasks."""


def serve_training_read(route, url, space):
    # Tool calls use POST for reads too. Keep every other POST under the test's write checks.
    if (url.path == f'/api/v1/spaces/{space}/tools/get_my_training' and not url.query
            and route.request.method == 'POST' and route.request.post_data_json == {'arguments': {}}):
        route.fulfill(json={'result': {'assignments': []}})
        return True
    return False

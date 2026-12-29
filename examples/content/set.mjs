// Small, framework-independent client. Use a grant from the application's
// trusted backend. No session in URLs, storage, cookies or DOM attributes.
export class SetError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function contentClient(origin, spaceId, token) {
  const url = new URL(origin);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
    throw new TypeError('Use HTTPS or a loopback test server.');
  }
  const id = value => {
    if (!/^[a-f0-9-]{36}$/i.test(value)) throw new TypeError('Expected a SET identifier.');
    return value;
  };
  const base = url.origin + '/api/v1/spaces/' + id(spaceId);
  async function request(path, method = 'GET', body) {
    const response = await fetch(base + path, {
      method, credentials: 'omit', redirect: 'error', cache: 'no-store',
      headers: { authorization: 'Bearer ' + token, ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
    const data = await response.json().catch(() => null);
    if (!data || typeof data !== 'object') throw new SetError(response.status, 'SET returned no readable result. Check the saved state before retrying.');
    if (!response.ok) throw new SetError(response.status, data.error || 'SET request failed.');
    return data;
  }
  const editions = path => '/courses/' + id(path) + '/editions';
  const item = (path, edition) => editions(path) + '/' + id(edition);
  const drafts = '/page-drafts';
  const draft = key => drafts + '/' + id(key);
  return {
    // Navigate on the configured origin. Never pass this grant to a media URL.
    editionUrl: (path, edition) =>
      url.origin + '/app/space/' + id(spaceId) + '/paths?path=' + id(path) + '&edition=' + id(edition),
    taskUrl: release => url.origin + '/app/space/' + id(spaceId) + '/tasks?release=' + id(release),
    async tool(name, args = {}) {
      if (!/^[a-z0-9_]{1,64}$/.test(name)) throw new TypeError('Expected a SET tool name.');
      const data = await request('/tools/' + name, 'POST', { arguments: args });
      if (!Object.hasOwn(data, 'result')) throw new SetError(502, 'Missing tool result. Check the saved state before retrying.');
      return data.result;
    },
    drafts: {
      config: () => request(drafts + '/config'),
      open: key => request(drafts + '/open', 'POST', key ? { id: id(key) } : {}),
      list: async () => (await request(drafts)).drafts,
      read: async key => (await request(draft(key))).draft,
      pages: async ids => (await request(drafts + '/pages', 'POST', { ids: ids.map(id) })).sources,
      googleSources: async sources => (await request(drafts + '/google-sources', 'POST', { sources })).sources,
      file: async (filename, base64) => (await request(drafts + '/upload', 'POST', { filename, base64 })).source,
      combine: async (sources, text = '') => (await request(drafts + '/combine', 'POST', { sources, text })).text,
      // A suggestion can send document text to the displayed provider.
      // Ask the author first. It is never automatically applied or published.
      suggest: ({ provider, mode, instruction = '', sources = [], text = '' }) =>
        request(drafts + '/suggest', 'POST', { provider, mode, instruction, sources, text }),
      save: async (key, version, { title, text, sources }) =>
        (await request(draft(key), 'PUT', { version, title, text, sources })).draft,
      review: async (key, version) => (await request(draft(key) + '/preview', 'POST', { version })).draft,
      decisions: (key, decisions) => request(draft(key) + '/decisions', 'POST', decisions),
      googleCopy: async (key, version, kind) => (await request(draft(key) + '/review', 'POST', { version, kind })).draft,
      publish: (key, version) => request(draft(key) + '/publish', 'POST', { version }),
      discard: (key, version) => request(draft(key) + '?version=' + encodeURIComponent(version), 'DELETE'),
    },
    createDocument: (title, markdown) => request('/documents', 'POST', { title, markdown }),
    document: page => request('/documents/' + id(page)),
    impact: page => request('/documents/' + id(page) + '/impact'),
    save: (page, revision, markdown) => request('/documents/' + id(page), 'PATCH', { revision, markdown }),
    createCourse: (course, requestId) => request('/courses', 'POST', { ...course, requestId }),
    review: path => request('/courses/' + id(path) + '/review'),
    publish: (path, digest) => request(editions(path), 'POST', { digest }),
    list: (path, before) => request(editions(path) + (before ? '?before=' + encodeURIComponent(before) : '')),
    procedure: path => request('/courses/' + id(path) + '/procedure'),
    read: (path, edition) => request(item(path, edition)),
    listAssignments: (path, edition) => request(item(path, edition) + '/assignments'),
    // Append members. Sending an earlier roster again never removes later assignments.
    assign: (path, edition, assignees) => request(item(path, edition) + '/assignments', 'PUT', { assignees }),
    acknowledge: (path, edition, index) => request(item(path, edition) + '/receipts', 'PUT', { index }),
  };
}

// Both exports omit page IDs, receipts and grants. Literal links may contain
// workspace references. Only a validated text package can be imported.
export function exportCourse({ snapshot }) {
  const { title, description, lessons } = snapshot;
  return { format: 'set-course-text/1', course: { title, description,
    lessons: lessons.map(({ title, markdown, note, recall }) => ({
      title, markdown, ...(note !== undefined && { note }), ...(recall && { recall }),
    })) } };
}
export function exportFormattedCourse(edition) {
  const { course } = exportCourse(edition);
  for (const [i, lesson] of edition.snapshot.lessons.entries()) {
    if (lesson.content) course.lessons[i].content = lesson.content;
  }
  return { format: 'set-course-rich/1', course };
}
export function importCourse(client, pkg, requestId) {
  if (pkg?.format !== 'set-course-text/1' || !Array.isArray(pkg.course?.lessons)) throw new TypeError('Expected a SET text course.');
  return client.createCourse(pkg.course, requestId);
}

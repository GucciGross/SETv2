import { afterEach, expect, it, vi } from 'vitest';
import { savedWorkspaceLink, saveWorkspaceLink, workspaceLink } from './workspaceLink';

const space = '/app/space/10000000-0000-4000-8000-000000000001';
const page = '20000000-0000-4000-8000-000000000002';
const path = '30000000-0000-4000-8000-000000000003';
const lesson = space + '/page/' + page + '?path=' + path + '&step=0';

it('retains only a named review destination from a transcript handoff', () => {
  const review = space + '/paths?procedure=' + path;
  expect(workspaceLink(review + '#suggestion-' + page)).toBe(review + '#suggestion-' + page);
  expect(workspaceLink(review + '&approve=1#suggestion-send')).toBe(review);
  expect(workspaceLink(space + '/paths?draft=' + path + '&publish=1')).toBe(space + '/paths?draft=' + path);
});

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('keeps the specific workspace, occurrence, release and safe view options', () => {
  for (const view of ['', '/page/' + page, '/paths#' + path, '/tasks?release=' + page,
    '/paths?path=' + path + '&edition=' + page, '/practice?path=' + path + '&view=plan&filter=again',
    '/notebook/none/deck/' + page, '/notebook/' + page, '/notebook/' + page + '?source=' + path, '/paths?alignment', '/h5p/' + page,
    '/settings?tab=mcp&connect=api', '/settings?tab=health', '/inbox', '/learning', '/knowledge-health',
    '/workflows', '/workflows?view=agent']) {
    expect(workspaceLink(space + view)).toBe(space + view);
  }
  expect(workspaceLink(lesson + '&extra=ignored')).toBe(lesson);
  expect(workspaceLink(lesson.replace('step=0', 'step=3'))).toBe(lesson.replace('step=0', 'step=3'));
});

it('opens a member’s brief without restoring connection, watch or task parameters', () => {
  const tasks = space + '/tasks';
  const brief = tasks + '?brief=1';
  expect(workspaceLink(brief)).toBe(brief);
  expect(workspaceLink(brief + '&watch=1&agentId=' + page + '&instructions=private#auto')).toBe(brief);
  expect(workspaceLink(brief + '&brief=1')).toBe(tasks);
  expect(workspaceLink(tasks + '?brief=true')).toBe(tasks);
  expect(workspaceLink(brief + '&release=' + page)).toBe(tasks + '?release=' + page);
  expect(workspaceLink(space + '/pages?brief=1')).toBe(space + '/pages');
});

it('restores an empty agent draft, a reply or its connection without bringing back content or actions', () => {
  const inbox = space + '/inbox?view=agents';
  const settings = space + '/settings?tab=mcp&connect=agents';
  const cards = space + '/h5p?fromReply=' + page;
  expect(workspaceLink(cards + '&source=' + path + '&token=ignored#demo')).toBe(cards);
  expect(workspaceLink(space + '/h5p?fromReply=private')).toBe(space + '/h5p');
  expect(workspaceLink(space + '/h5p/' + path + '?fromReply=' + page)).toBe(space + '/h5p/' + path);
  for (const route of [inbox, inbox + '&new=1', inbox + '&requestId=' + page, settings, settings + '&assigned=' + path]) {
    expect(workspaceLink(route + '&instructions=private&pickupId=' + page + '&token=ignored#secret')).toBe(route);
  }
  expect(workspaceLink(inbox + '&new=1&requestId=' + path)).toBe(inbox + '&requestId=' + path);
  expect(workspaceLink(inbox + '&new=1&requestId=unknown')).toBe(inbox);
  expect(workspaceLink(inbox + '&new=true')).toBe(inbox);
  expect(workspaceLink(space + '/inbox?requestId=' + path)).toBe(space + '/inbox');
  expect(workspaceLink(settings + '&assigned=not-an-id')).toBe(settings);
  expect(workspaceLink(space + '/settings?tab=mcp&connect=api&assigned=' + page)).toBe(space + '/settings?tab=mcp&connect=api');
});

it('keeps an indexed passage only with its notebook source', () => {
  const notebook = space + '/notebook/' + page, source = notebook + '?source=' + path;
  expect(workspaceLink(source + '&chunk=' + page + '&edit=1')).toBe(source + '&chunk=' + page);
  expect(workspaceLink(source + '&chunk=unknown')).toBe(source);
  expect(workspaceLink(notebook + '?chunk=' + page)).toBe(notebook);
});

it('returns to an activity preview without carrying launch parameters or editor actions', () => {
  const activity = space + '/h5p/' + path;
  expect(workspaceLink(activity + '?preview=1&publish=1&token=ignored#draft')).toBe(activity + '?preview=1');
  expect(workspaceLink(activity + '?preview=true&draft=1')).toBe(activity);
  expect(workspaceLink(space + '/h5p?preview=1')).toBe(space + '/h5p');
});

it('returns to the chosen agent setup or Inbox filter without starting work', () => {
  const inbox = space + '/inbox?view=agents';
  const mcp = space + '/settings?tab=mcp';
  for (const route of [inbox + '&new=1&setup=set', mcp + '&setup=app', mcp + '&connect=agents&setup=app',
    inbox + '&filter=watching', inbox + '&filter=stopped', inbox + '&requestId=' + page + '&filter=unread'])
    expect(workspaceLink(route + '&task=edit&query=private&connectNow=1&watch=true#secret')).toBe(route);
  expect(workspaceLink(inbox + '&new=1&setup=app')).toBe(inbox + '&new=1');
  expect(workspaceLink(inbox + '&setup=set&filter=unknown')).toBe(inbox);
  expect(workspaceLink(inbox + '&new=1&setup=set&requestId=' + page)).toBe(inbox + '&requestId=' + page);
  expect(workspaceLink(mcp + '&setup=set')).toBe(mcp);
  expect(workspaceLink(mcp + '&connect=agents&setup=app&assigned=' + page)).toBe(mcp + '&connect=agents&assigned=' + page);
  expect(workspaceLink(mcp + '&connect=api&setup=app')).toBe(mcp + '&connect=api');
});

it('restores an exact task link without carrying extra query or fragment data', () => {
  const url = space + '/page/' + page;
  const target = '#task-4-' + 'a'.repeat(32);
  expect(workspaceLink(url + '?token=ignored' + target)).toBe(url + target);
  expect(workspaceLink(url + target + '&other')).toBe(url);
  expect(workspaceLink(lesson + target)).toBe(lesson);
});

it('rejects non-workspace destinations and rebuilds known routes without activation parameters', () => {
  for (const input of [null, {}, '/app', '//example.invalid', 'https://example.invalid' + space, '/oauth/consent',
    space + '/../tasks', space + '/%2e%2e/tasks', space + '/unknown', '/app/space/xyz', space + '/page/nope']) {
    expect(workspaceLink(input)).toBeNull();
  }
  expect(workspaceLink(space + '/paths?import&token=demo')).toBe(space + '/paths');
  expect(workspaceLink(space + '/workflows?view=agent&question=private')).toBe(space + '/workflows?view=agent');
  expect(workspaceLink(space + '/inbox?token=demo')).toBe(space + '/inbox');
  const book = space + '/notebook/' + page;
  expect(workspaceLink(book + '?source=../other')).toBe(book);
  expect(workspaceLink(book + '?source=' + path + '&token=ignored')).toBe(book + '?source=' + path);
  expect(workspaceLink(book + '/deck/' + path + '?source=' + page)).toBe(book + '/deck/' + path);
  expect(workspaceLink(space + '/settings?tab=mcp&connect=unknown')).toBe(space + '/settings?tab=mcp');
  expect(workspaceLink(lesson + 'abc')).toBe(space + '/page/' + page);
});

it('limits a redirect across a full page reload to this tab and fifteen minutes', () => {
  const values = new Map<string, string>();
  vi.useFakeTimers();
  vi.stubGlobal('sessionStorage', { setItem: values.set.bind(values), getItem: values.get.bind(values),
    removeItem: values.delete.bind(values) });
  saveWorkspaceLink(lesson);
  expect(savedWorkspaceLink()).toBe(lesson);
  vi.advanceTimersByTime(15 * 60_000);
  expect(savedWorkspaceLink()).toBeNull();
  saveWorkspaceLink('//example.invalid');
  expect(savedWorkspaceLink()).toBeNull();
  saveWorkspaceLink(null);
  expect(values.size).toBe(0);
  vi.stubGlobal('sessionStorage', undefined);
  saveWorkspaceLink(lesson);
  expect(savedWorkspaceLink()).toBeNull();
});

it('retains just one connection ID on a blank assignment and drops action arguments', () => {
  const inbox = space + '/inbox?view=agents';
  const form = inbox + '&new=1';
  const link = form + '&connection=' + path;
  expect(workspaceLink(link + '&setup=set&agentId=other&recipientId=' + page +
    '&instructions=hidden&watch=true&send=true&pickupId=' + page + '#lost')).toBe(link);
  expect(workspaceLink(link + '&connection=' + path)).toBe(inbox);
  expect(workspaceLink(link + '&connection=' + page)).toBe(inbox);
  expect(workspaceLink(form + '&connection=wrong')).toBe(inbox);
  expect(workspaceLink(inbox + '&connection=' + path)).toBe(inbox);
  expect(workspaceLink(link + '&requestId=' + page)).toBe(inbox + '&requestId=' + page);
});

it('keeps one personal Inbox filter without copying a search, watch action or assignment', () => {
  const inbox = space + '/inbox?view=agents';
  const list = inbox + '&filter=watching&forAgent=' + path;
  const detail = inbox + '&requestId=' + page + '&filter=watching&forAgent=' + path;
  expect(workspaceLink(list + '&query=secret&watch=true&pickupId=' + page)).toBe(list);
  expect(workspaceLink(detail + '&stop=true&generation=' + page)).toBe(detail);
  expect(workspaceLink(list + '&forAgent=' + page)).toBe(inbox + '&filter=watching');
  expect(workspaceLink(detail + '&forAgent=' + path)).toBe(inbox);
  expect(workspaceLink(inbox + '&forAgent=wrong')).toBe(inbox);
  expect(workspaceLink(list + '&new=1')).toBe(inbox + '&new=1');
});

it('keeps a fixed task on the right connection through login, without any action arguments', () => {
  const form = space + '/inbox?view=agents&new=1';
  const link = form + '&connection=' + path;
  for (const task of ['list_my_tasks', 'get_next_learning_step', 'get_agent_permissions', 'list_pages', 'prepare_my_tasks', 'find_passages']) {
    const review = link + '&setTask=' + task;
    expect(workspaceLink(review + '&keywords=secret&instructions=change&watch=1&send=1&pickupId=' + page)).toBe(review);
    expect(workspaceLink(review + '&setTask=' + task)).toBe(link);
    expect(workspaceLink(form + '&setTask=' + task)).toBe(form);
  }
  for (const task of ['__proto__', 'constructor', 'toString', 'create_page', 'list_pages%20', 'find_passages%26send=1']) {
    expect(workspaceLink(link + '&setTask=' + task)).toBe(link);
  }
});

it('carries a pickup review for one installation, never a provider, a mode change or a second action', () => {
  const form = space + '/inbox?view=agents&new=1';
  const link = form + '&connection=' + path;
  const review = link + '&review=pickup';
  expect(workspaceLink(review + '&mode=set&enabled=true&previous=' + page + '&providerConfirmation=secret')).toBe(review);
  expect(workspaceLink(form + '&review=pickup')).toBe(form);
  expect(workspaceLink(review + '&review=pickup')).toBe(link);
  expect(workspaceLink(link + '&review=enable')).toBe(link);
  expect(workspaceLink(review + '&setTask=list_pages')).toBe(link + '&setTask=list_pages');
  expect(workspaceLink(review + '&connection=' + page)).toBe(space + '/inbox?view=agents');
});

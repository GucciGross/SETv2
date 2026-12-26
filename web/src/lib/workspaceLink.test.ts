import { afterEach, expect, it, vi } from 'vitest';
import { savedWorkspaceLink, saveWorkspaceLink, workspaceLink } from './workspaceLink';

const space = '/app/space/10000000-0000-4000-8000-000000000001';
const page = '20000000-0000-4000-8000-000000000002';
const path = '30000000-0000-4000-8000-000000000003';
const lesson = space + '/page/' + page + '?path=' + path + '&step=0';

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

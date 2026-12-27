import { isRunningInExpoGo } from 'expo';
import type { Assignment } from '../web/src/lib/learningCalendar';

export const go = isRunningInExpoGo();
export const demoOrigin = 'demo://local';
export const demoSpace = { id: 'demo', name: 'Demo workspace', role: 'owner' as const };
const page = (id: string, title: string, markdown: string) => ({
  id,
  title,
  markdown,
  space_id: 'demo',
  revision: '1',
  updated_at: new Date().toISOString(),
  is_template: false,
});
const lessons = [
  page(
    'workshop',
    'Set up the tables',
    'Put a map and two pencils on each table. Leave the route cards face down until everyone has a partner.\n\nKeep a spare map by the door for late arrivals.',
  ),
  page(
    'guide',
    'Lead the first round',
    'Give one person the route card. Ask them to guide their partner from the pier to the lookout without pointing at the map.\n\nSwitch roles and try a different route.',
  ),
];
let notes = lessons;
let done = 0;

function assignment(): Assignment {
  const next = lessons[done];
  return {
    id: 'one', title: 'Run a map workshop', due_date: null, done, total: lessons.length,
    nextPageId: next?.id ?? null, nextIndex: next ? done : null, nextPageTitle: next?.title ?? null,
  };
}

// This progress belongs only to the in-memory example. A repeated tap
// on the previous lesson must never complete the next one.
export function finishDemoLesson(id: string) {
  if (!go || !lessons[done] || lessons[done].id !== id) return false;
  done++;
  return true;
}

function event(note: typeof notes[number], type: 'page_created' | 'page_updated' | 'agent_edit') {
  const agent = type === 'agent_edit';
  return {
    id: note.id + '/' + note.revision, type, created_at: note.updated_at,
    actor_name: agent ? 'Demo' : 'You',
    payload: { pageId: note.id, title: note.title, agentName: agent ? 'Codex' : undefined },
  };
}
const sample = event(lessons[0], 'agent_edit');
let activity = [sample];

export function preview(path: string, body: any, method: string) {
  if (path === '/auth/logout') {
    notes = lessons;
    done = 0;
    activity = [sample];
    return {};
  }
  if (path.endsWith('/pages')) return { pages: notes };
  if (path.endsWith('/mytasks')) return { paths: [assignment()] };
  if (path.endsWith('/procedure-tasks')) return { tasks: [] };
  if (path.endsWith('/mcp/agents'))
    return {
      agents: [
        { id: 'a', label: 'Hermes', policy: 'observe', sponsor: 'Demo' },
        { id: 'b', label: 'Codex', policy: 'pages', sponsor: 'Demo' },
      ],
    };
  if (path.includes('/activity')) {
    const agents = new URLSearchParams(path.split('?')[1]).get('type') === 'agent_edit';
    return { activities: agents ? [sample] : activity.slice(0, 100) };
  }
  if (path.endsWith('/capture')) {
    if (notes.some(n => n.id === body.requestId)) return {};
    const created = page(body.requestId, body.title, body.markdown);
    notes = [created, ...notes];
    activity = [event(created, 'page_created'), ...activity];
    return {};
  }
  const current = notes.find((n) => path.split('?')[0] === '/pages/' + n.id);
  if (!current) throw Error('Unavailable in preview.');
  if (method !== 'PATCH') return { page: current };
  if (body.revision !== current.revision) throw Error('Reopen this page to see changes.');
  const saved = {
    ...current,
    markdown: body.markdown,
    revision: String(Number(current.revision) + 1),
    updated_at: new Date().toISOString(),
  };
  notes = [saved, ...notes.filter((n) => n.id !== current.id)];
  activity = [event(saved, 'page_updated'), ...activity];
  return { page: saved };
}

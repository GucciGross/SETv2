import { briefTools, parseTaskBrief, type TaskBrief } from './taskBrief';
import { parseLearningStep, type LearningStep } from './learningStep';

export const resources = {
  permissions: 'Check permissions only',
  learning: 'Read my next learning step',
  brief: 'Task brief and workspace search',
  page: 'Read one page',
  course: 'Read one course',
  memos: 'Voice memos and tasks',
  actions: 'Voice memo actions',
};
export type Resource = keyof typeof resources;
export type Syntax = 'PowerShell' | 'curl' | 'JavaScript' | 'Python';
export type Grant = { installationId: string; expiresAt: string; token: string };

const imports = ['preview_voice_memo', 'import_voice_memo', 'add_notebook_source', 'create_page'];
const effects = ['create_notebook', 'prepare_course_draft', 'list_sops', 'read_page', 'prepare_sop_update'];

export function readRequest(spaceId: string, kind: Resource, id = '') {
  const root = '/api/v1/spaces/' + encodeURIComponent(spaceId);
  const target = encodeURIComponent(id);
  if (kind === 'brief') return {
    path: root + '/tools/prepare_my_tasks',
    grant: { scopes: ['tools:call'], toolNames: [...briefTools] },
    valid: (data: {result?: unknown}) => parseTaskBrief(spaceId, data?.result),
  };
  if (kind === 'learning') return {
    path: root + '/tools/get_next_learning_step',
    grant: { scopes: ['tools:call'], toolNames: ['get_next_learning_step'] },
    valid: (data: {result?: unknown}) => parseLearningStep(spaceId, data?.result),
  };
  if (kind === 'page') return {
    path: root + '/documents/' + target, grant: { scopes: ['documents:read'], resourceId: id },
    valid: (data: {id?: string}) => data?.id === id,
  };
  if (kind === 'course') return {
    path: root + '/courses/' + target + '/editions', grant: { scopes: ['courses:read'], resourceId: id },
    valid: (data: {editions?: unknown[]}) => Array.isArray(data?.editions),
  };
  const tools = kind === 'actions' ? [...imports, ...effects] : kind === 'memos' ? imports : [];
  return {
    path: root + '/tools/get_agent_permissions', grant: { scopes: ['tools:call'], toolNames: ['get_agent_permissions', ...tools] },
    valid: (data: {result?: {id?: string}}, installation: string) => data?.result?.id === installation,
  };
}
export type ReadRequest = ReturnType<typeof readRequest>;
const args = '{"arguments":{}}';

// Test the new grant itself. Using the interactive API helper would send the
// user's broader session and sign them out if only this grant expired.
export async function checkGrant(request: ReadRequest, grant: Grant, signal: AbortSignal, preview?: (data: LearningStep | TaskBrief) => void) {
  const body = request.grant.toolNames ? args : undefined;
  const response = await fetch(request.path, {
    method: body ? 'POST' : 'GET', body, signal, cache: 'no-store', redirect: 'error', credentials: 'omit',
    headers: { Authorization: 'Bearer ' + grant.token, ...(body && { 'Content-Type': 'application/json' }) },
  });
  if (response.status === 401) return 'expired';
  if (response.status === 403 || response.status === 404) return 'denied';
  if (!response.ok) throw new Error('Check failed');
  const valid = request.valid(await response.json(), grant.installationId);
  if (!valid) throw new Error('Check failed');
  if (typeof valid === 'object') preview?.(valid);
  return 'verified';
}

// Templates contain a variable reference only, even after a key is issued.
export function example(origin: string, request: ReadRequest, syntax: Syntax) {
  const url = origin + request.path;
  const tool = !!request.grant.toolNames;
  switch (syntax) {
    case 'PowerShell':
      return '$headers = @{ Authorization = "Bearer $env:SET_API_KEY" }\n' +
        'Invoke-RestMethod -Uri "' + url + '" -Headers $headers' +
        (tool ? ' -Method Post -ContentType "application/json" -Body \'' + args + '\'' : '');
    case 'curl':
      return 'curl -fsS "' + url + '" -H "Authorization: Bearer $SET_API_KEY"' +
        (tool ? ' -H "Content-Type: application/json" -d \'' + args + '\'' : '');
    case 'JavaScript':
      return 'const response = await fetch("' + url + '", {\n' +
        (tool ? '  method: "POST", body: JSON.stringify({ arguments: {} }),\n' : '') +
        '  headers: { Authorization: "Bearer " + process.env.SET_API_KEY' +
        (tool ? ', "Content-Type": "application/json"' : '') + ' },\n  redirect: "error"\n});\n' +
        'if (!response.ok) throw new Error(String(response.status));\nconst data = await response.json();';
    case 'Python':
      return 'import json, os, urllib.request\n' +
        'request = urllib.request.Request(\n    "' + url + '",\n' +
        (tool ? '    data=b\'' + args + '\',\n' : '') +
        (tool ? '    headers={"Content-Type": "application/json"}\n' : '') + ')\n' +
        'request.add_unredirected_header("Authorization", "Bearer " + os.environ["SET_API_KEY"])\n' +
        'with urllib.request.urlopen(request, timeout=15) as result:\n    data = json.load(result)';
  }
}

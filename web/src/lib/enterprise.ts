export type Company = {
  id: string; name: string; slug: string; invoiceRef: string; url: string | null;
  createdAt: string; ownerEmail: string | null; workspaces: number;
};
export type Directory = { accounts: Company[]; domain: string; mail: boolean };
type Row = { spaceId: string | null; metric: string };
export type Usage = {
  account: Pick<Company, 'id' | 'name' | 'invoiceRef'> & { since: string; generatedAt: string };
  month: string;
  spaces: { id: string; name: string }[];
  resources: (Row & { opening: number; added: number; removed: number; peak: number; closing: number; hours: number })[];
  activity: (Row & { count: number })[];
  models: { spaceId: string | null; kind: string; model: string; requests: number; pending: number;
    inputTokens: number; outputTokens: number; costUsd: string }[];
};

export function companySlug(name: string) {
  return name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+/, '').slice(0, 40).replace(/-+$/, '');
}

export const metrics: Record<string, string> = {
  workspaces: 'Workspaces', seats: 'Member seats', storage_bytes: 'Stored files and sources',
  pages: 'Pages', notebooks: 'Notebooks', sources: 'Notebook sources', courses: 'Learning paths',
  agents: 'Unrevoked installations', mcp_calls: 'MCP calls', mcp_errors: 'Failed MCP calls',
  api_requests: 'Content API requests', api_errors: 'Failed API requests', work_requests: 'Agent work requests',
  live_completions: 'Live lesson completions', editions: 'Editions published', assignments: 'Edition assignments',
  lesson_receipts: 'Edition lesson receipts', sop_releases: 'SOP releases',
  plaud_imports: 'Plaud transcripts', other_memo_imports: 'Other voice memos',
  memo_tasks: 'Memo checklist items', memo_creations: 'Pages and notebooks from memos',
  memo_reviews: 'Drafts and suggestions from memos', workspace_setups: 'Workspace setups',
  tag_edits: 'Tag edits', training_drafts: 'Training drafts created',
  sop_suggestions: 'SOP suggestions', sop_proposals: 'SOP proposals submitted', sop_decisions: 'SOP decisions',
  sop_enrollments: 'SOP enrollments', sop_lesson_receipts: 'SOP lesson receipts',
  sop_acknowledgements: 'SOP acknowledgements', sop_responses: 'SOP checks submitted',
  transcriptions: 'Audio transcriptions', transcription_bytes: 'Audio processed',
};

export function reportWorkspaces(report: Usage) {
  const ids = new Set([...report.resources, ...report.activity, ...report.models].map(row => row.spaceId));
  const names = new Map(report.spaces.map(s => [s.id, s.name]));
  for (const id of ids) if (id && !names.has(id)) names.set(id, 'Former workspace · ' + id.slice(0, 8));
  return names;
}

function csvCell(value: string | number) {
  if (typeof value === 'number') return String(value);
  const prefix = /^[\s\p{Cf}]*[=+@-]/u.test(value) ? "'" : '';
  return '"' + prefix + value.replaceAll('"', '""') + '"';
}

// Detail rows only. Mixing rollups and detail would double count a column
// when imported into a spreadsheet. Keep units and precise USD amounts intact.
export function usageCsv(report: Usage) {
  const { account, month } = report;
  const names = reportWorkspaces(report);
  const rows: (string | number)[][] = [[
    'month_utc', 'invoice_ref', 'account_id', 'company', 'workspace_id', 'workspace', 'metric',
    'opening', 'added', 'removed', 'peak', 'closing', 'unit_hours', 'count', 'model', 'input_tokens',
    'output_tokens', 'confirmed_cost_usd', 'pending_requests',
  ]];
  const put = (id: string, ...cells: (string | number)[]) => {
    const line = [month, account.invoiceRef, account.id, account.name, id, names.get(id) || '', ...cells];
    while (line.length < rows[0].length) line.push('');
    rows.push(line);
  };
  for (const r of report.resources) if (r.spaceId) put(r.spaceId, r.metric, r.opening, r.added, r.removed, r.peak, r.closing, r.hours);
  for (const r of report.activity) if (r.spaceId) put(r.spaceId, r.metric, '', '', '', '', '', '', r.count);
  for (const r of report.models) if (r.spaceId) put(r.spaceId, 'ai_' + r.kind, '', '', '', '', '', '',
    r.requests, r.model, r.inputTokens, r.outputTokens, r.costUsd, r.pending);
  return rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

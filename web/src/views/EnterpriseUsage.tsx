import { useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { useApiResource } from '../lib/useApiResource';
import { metrics, reportWorkspaces, usageCsv, type Company, type Usage } from '../lib/enterprise';

function format(metric: string, value: number) {
  if (!metric.endsWith('_bytes')) return value.toLocaleString();
  const index = Math.min(4, Math.max(0, Math.floor(Math.log(Math.max(value, 1)) / Math.log(1024))));
  return (value / 1024 ** index).toLocaleString(undefined, { maximumFractionDigits: 2 }) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][index];
}
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 6 });

function download(report: Usage, slug: string) {
  const url = URL.createObjectURL(new Blob([usageCsv(report)], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `SET-${slug}-${report.month}.csv`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Breakdown({ report }: { report: Usage }) {
  const [space, setSpace] = useState('');
  const workspaces = reportWorkspaces(report);
  const current = workspaces.has(space) ? space : null;
  const active = (row: { spaceId: string | null }) => row.spaceId === current;
  const resources = report.resources.filter(active);
  const events = report.activity.filter(active);
  const models = report.models.filter(active);
  const pending = models.reduce((sum, item) => sum + item.pending, 0);
  const seats = resources.find(row => row.metric === 'seats');
  const total = models.reduce((sum, item) => sum + Number(item.costUsd), 0);
  if (!workspaces.size) return <p className="my-6 text-sm text-set-dim">No usage recorded in this month.</p>;
  return <div className="text-sm tabular-nums">
    {workspaces.size > 1 && <select className="set-input mt-4 min-h-11 w-full sm:max-w-xs" aria-label="Show workspace"
      value={current || ''} onChange={e => setSpace(e.target.value)}>
      <option value="">All workspaces</option>
      {Array.from(workspaces, ([id, name]) => <option key={id} value={id}>{name}</option>)}
    </select>}
    {!!resources.length && <>
      <table className="mt-4 w-full text-right">
        <caption className="sr-only">Resource balances for {report.month} UTC</caption>
        <thead className="text-set-dim"><tr>
          <th scope="col" className="pb-2 text-left font-medium">Resource</th>
          <th scope="col" className="hidden pb-2 font-medium sm:table-cell">Opening</th>
          <th scope="col" className="pb-2 pl-3 font-medium">Peak</th>
          <th scope="col" className="pb-2 pl-3 font-medium">{report.month === report.account.generatedAt.slice(0, 7) ? 'Current' : 'Closing'}</th>
        </tr></thead>
        <tbody>{resources.map(r => <tr key={r.metric} className="border-t border-set-border">
          <th scope="row" className="py-2.5 text-left font-normal">{metrics[r.metric] || r.metric}</th>
          <td className="hidden text-set-dim sm:table-cell">{format(r.metric, r.opening)}</td>
          <td className="pl-3">{format(r.metric, r.peak)}</td>
          <td className="pl-3 font-semibold">{format(r.metric, r.closing)}</td>
        </tr>)}</tbody>
      </table>
      {seats && <p className="mt-1 text-xs leading-5 text-set-dim">{seats.hours.toLocaleString(undefined, { maximumFractionDigits: 2 })} seat-hours.
        {' '}A member in two workspaces uses two seats.</p>}
    </>}
    {!!events.length && <section className="mt-7">
      <h4 className="text-base font-semibold">Activity</h4>
      <dl className="mt-2 divide-y divide-set-border">{events.map(item => (
        <div key={item.metric} className="flex justify-between gap-3 py-2">
          <dt>{metrics[item.metric] || item.metric}</dt><dd className="font-medium">{format(item.metric, item.count)}</dd>
        </div>
      ))}</dl>
    </section>}
    <section className="mt-7">
      <h4 className="flex flex-wrap justify-between gap-2 text-base font-semibold">Managed AI <span>{usd.format(total)}</span></h4>
      {!models.length && <p className="mt-1 text-set-dim">No managed AI requests this month.</p>}
      {models.map(row => <div key={row.kind + ':' + row.model} className="mt-3 border-t border-set-border pt-2">
        <div className="flex flex-wrap justify-between gap-2">
          <p className="[overflow-wrap:anywhere]">{row.model} · {row.kind}</p>
          <span>{usd.format(Number(row.costUsd))}</span>
        </div>
        <div className="mt-1 text-xs text-set-dim">{row.requests.toLocaleString()} confirmed · {row.inputTokens.toLocaleString()} input tokens · {row.outputTokens.toLocaleString()} output tokens</div>
      </div>)}
      {pending > 0 && <p className="mt-3 font-medium">{pending} pending {pending === 1 ? 'request is' : 'requests are'} excluded from the cost.</p>}
    </section>
  </div>;
}

export default function EnterpriseUsage({ account }: { account: Company }) {
  const today = new Date().toISOString().slice(0, 7);
  const [month, setMonth] = useState(today);
  const report = useApiResource<Usage>(`/enterprise/accounts/${account.id}/usage?month=${month}`);
  const dates: string[] = [];
  const cursor = new Date(today + '-01T00:00:00Z');
  do {
    dates.push(cursor.toISOString().slice(0, 7));
    cursor.setUTCMonth(cursor.getUTCMonth() - 1);
  } while (cursor.toISOString().slice(0, 7) >= account.createdAt.slice(0, 7));
  return <section className="mt-7 border-t border-set-border pt-6" aria-labelledby="company-usage" aria-busy={report.loading}>
    <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
      <h3 id="company-usage" className="text-xl font-semibold tracking-tight">Usage</h3>
      <div className="flex flex-wrap items-center gap-1">
        <select className="set-input min-h-11 w-auto text-sm" aria-label="Month in UTC" value={month} onChange={e => setMonth(e.target.value)}>
          {dates.map(m => <option key={m} value={m}>{new Date(m + '-01T00:00:00Z').toLocaleDateString(undefined,
            { month: 'long', year: 'numeric', timeZone: 'UTC' })}</option>)}
        </select>
        <button className="set-btn-ghost grid size-11 place-items-center" aria-label="Refresh usage" disabled={report.loading} onClick={report.reload}>
          <RefreshCw size={16} aria-hidden />
        </button>
      </div>
    </div>
    {report.loading && <p role="status" className="my-3 text-sm text-set-dim">Loading usage…</p>}
    {report.error ? <p role="alert" className="mt-4 text-sm">Couldn’t load this month’s usage. <button className="set-btn min-h-11" onClick={report.reload}>Try again</button></p>
      : report.data && <>
        <Breakdown key={month} report={report.data} />
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-set-border pt-5">
          <p className="text-xs leading-5 text-set-dim">Updated {new Date(report.data.account.generatedAt).toLocaleString(undefined, {
            day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })} UTC</p>
          <button className="set-btn inline-flex min-h-11 items-center gap-2 text-sm" disabled={report.loading}
            onClick={() => download(report.data!, account.slug)}><Download size={16} aria-hidden /> Export all workspaces (CSV)</button>
        </div>
      </>}
  </section>;
}

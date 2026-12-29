import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, CircleCheck, CircleHelp, CircleMinus, Copy, RefreshCw, TriangleAlert } from 'lucide-react';
import { healthSummary, systemChecks, type Check, type SystemHealth as Report } from '../lib/systemHealth';
import { useApiResource } from '../lib/useApiResource';

const icons = { ok: CircleCheck, review: TriangleAlert, info: CircleMinus, unknown: CircleHelp };
const colors = { ok: 'text-set-ok', review: 'text-set-warn', info: 'text-set-dim', unknown: 'text-set-err' };

function Recovery() {
  return <details className="mt-1 text-sm leading-relaxed">
    <summary className="min-h-11 cursor-pointer py-3 font-medium text-set-accent">What to back up</summary>
    <p>In a standard Docker installation, protect both volumes for the same point in time.</p>
    <dl className="mt-3 space-y-3">
      <div><dt className="font-semibold">Database · <code>db_data</code></dt>
        <dd>Accounts, permissions, notes, memory, training records, issues and canvases.</dd></div>
      <div><dt className="font-semibold">Server files · <code>server_data</code></dt>
        <dd>Local uploads, H5P content and server keys in <code>/app/data</code>.</dd></div>
    </dl>
    <p className="mt-3">Include any external buckets across the installation. Store the original secrets and recovery key separately.</p>
    <p className="mt-3">Check that drafts have synced before the backup. An export of your notes covers only those notes and their files.</p>
    <p className="mt-3">The operator can check the actual locations and rehearse a restore with <code>docs/RECOVERY.md</code> in the SET installation.</p>
  </details>;
}

function Results({ title, items, spaceId }: { title: string; items: Check[]; spaceId: string }) {
  if (!items.length) return null;
  return <section className="mt-6" aria-label={title}>
    <h3 className="border-b border-set-border pb-2 text-lg font-semibold">{title}</h3>
    <ul className="divide-y divide-set-border">
      {items.map(item => {
        const Icon = icons[item.status];
        return <li key={item.label} className="flex items-start gap-3 py-4">
          <Icon aria-hidden size={18} className={'mt-1 shrink-0 ' + colors[item.status]}/>
          <div className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-x-5">
            <div className="min-w-0 flex-1 basis-72">
              <p className="flex flex-wrap items-baseline gap-x-2 font-semibold">
                {item.label}<span className={'text-sm font-medium ' + colors[item.status]}>{item.result}</span>
              </p>
              <p className="mt-1 text-sm leading-relaxed text-set-dim">{item.detail}</p>
              {item.recovery && <Recovery />}
            </div>
            {item.to && <Link className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-set-accent hover:underline"
              to={'/app/space/' + spaceId + item.to}>{item.action}<ArrowUpRight size={14} aria-hidden/></Link>}
          </div>
        </li>;
      })}
    </ul>
  </section>;
}

function Snapshot({ data, spaceId, refresh }: { data: Report; spaceId: string; refresh: () => void }) {
  const [copy, setCopy] = useState<'copied' | 'manual'>();
  const checks = systemChecks(data);
  const review = checks.filter(item => item.status === 'review' || item.status === 'unknown');
  const summary = healthSummary(data, checks);
  async function copySummary() {
    try { await navigator.clipboard.writeText(summary); setCopy('copied'); }
    catch { setCopy('manual'); }
  }
  return <>
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <div>
        <p className="font-medium" role="status">{review.length
          ? review.length + (review.length === 1 ? ' item needs review' : ' items need review')
          : 'No issues found in these checks'}</p>
        <p className="mt-1 text-sm text-set-dim">Checked <time dateTime={data.checkedAt}>{new Date(data.checkedAt).toLocaleString()}</time></p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="set-btn inline-flex min-h-11 items-center gap-2" onClick={refresh}>
          <RefreshCw size={15} aria-hidden/>Run again</button>
        <button type="button" className="set-btn-ghost inline-flex min-h-11 items-center gap-2" onClick={copySummary}>
          <Copy size={15} aria-hidden/>{copy === 'copied' ? 'Copied' : 'Copy summary'}</button>
      </div>
    </div>
    {copy === 'manual' && <label className="mt-3 block text-sm">Copy this summary manually
      <textarea readOnly className="set-input mt-2 w-full" rows={5} onFocus={e => e.target.select()} value={summary}/>
    </label>}
    <Results title="Needs review" items={review} spaceId={spaceId}/>
    <Results title="Service checks" items={checks.filter(item => item.status === 'ok')} spaceId={spaceId}/>
    <Results title="Configuration" items={checks.filter(item => item.status === 'info')} spaceId={spaceId}/>
  </>;
}

export default function SystemHealth({ spaceId }: { spaceId: string }) {
  const report = useApiResource<Report>('/spaces/' + spaceId + '/system-health');
  if (report.loading) return <p role="status" className="text-sm text-set-dim">Checking workspace services…</p>;
  if (report.error || !report.data?.mcp || !Number.isFinite(Date.parse(report.data.checkedAt))) return <p role="alert" className="text-sm">
    Couldn’t get a current report. Check your connection and owner access.{' '}
    <button type="button" className="min-h-11 font-medium text-set-accent underline" onClick={report.reload}>Retry</button>
  </p>;
  return <Snapshot data={report.data} spaceId={spaceId} refresh={report.reload}/>;
}

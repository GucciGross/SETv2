import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { displayCell, rowTitle, type Cell, type Cells, type Column, type Row } from '../../lib/database';
import { confirmDialog } from '../Confirm';
import WorkspaceDialog from '../WorkspaceDialog';

type Props = {
  column: Column; value?: Cell; label: string; disabled?: boolean;
  change: (value: Cell) => void; inline?: boolean;
};

/** Keep incomplete numbers and text local while the user types. A background read
 * must never replace the focused input or send a write for every character. */
export function CellInput({ column, label, value, change, disabled, inline }: Props) {
  const [draft, setDraft] = useState<string>();
  const cancel = useRef(false);
  const common = { 'aria-label': label, disabled, className: inline ? 'db-input' : 'set-input min-h-11 mt-1' };
  const options = column.config?.options ?? [];
  if (column.type === 'checkbox') return <label className="inline-flex min-h-11 min-w-11 items-center justify-center">
    <input type="checkbox" aria-label={label} disabled={disabled} checked={!!value}
      onChange={e => change(e.target.checked)} className="size-4" />
  </label>;
  if (column.type === 'select') return <select {...common} value={displayCell(value)} onChange={e => change(e.target.value)}>
    <option value="">—</option>
    {value && !options.some(o => o.value === value) && <option value={displayCell(value)}>{displayCell(value)}</option>}
    {options.map(o => <option key={o.value} value={o.value}>{o.value}</option>)}
  </select>;
  if (column.type === 'multiSelect' && options.length) {
    const selected = Array.isArray(value) ? value : value ? [displayCell(value)] : [];
    return <select {...common} multiple size={Math.min(4, Math.max(2, options.length))} value={selected}
      onChange={e => change(Array.from(e.target.selectedOptions, item => item.value))}>
      {Array.from(new Set([...options.map(option => option.value), ...selected])).map(item => <option key={item}>{item}</option>)}
    </select>;
  }
  const type = column.type === 'number' || column.type === 'date' ? column.type : 'text';
  const parse = (raw: string) => type === 'number' ? (raw ? Number(raw) : null)
    : column.type === 'multiSelect' ? raw.split(',').map(v => v.trim()).filter(Boolean) : raw;
  const original = displayCell(value);
  return <input {...common} type={type} step={type === 'number' ? 'any' : undefined}
    value={draft ?? original} onChange={e => {
      if (inline) setDraft(e.target.value);
      else change(parse(e.target.value));
    }}
    onKeyDown={e => {
      if (!inline || e.nativeEvent.isComposing) return;
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        cancel.current = e.key === 'Escape';
        e.currentTarget.blur();
      }
    }}
    onBlur={() => {
      if (inline && draft !== undefined && draft !== original && !cancel.current) change(parse(draft));
      cancel.current = false;
      setDraft(undefined);
    }} />;
}

export function PageLink({ spaceId, row }: { spaceId: string; row: Row }) {
  if (!row.page_id) return null;
  return <Link className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-set-accent hover:bg-set-panel2"
    aria-label={'Open linked page ' + row.page_title} title={'Open ' + row.page_title}
    to={'/app/space/' + spaceId + '/page/' + row.page_id}>
    <ArrowUpRight size={17} aria-hidden />
  </Link>;
}

export type RowDraft = { row?: Row; initial?: Cells };
export function RowDialog({ columns, spaceId, dbId, draft, editable, linkPage, close, refresh }: {
  columns: Column[]; spaceId: string; dbId: string; draft: RowDraft;
  editable: boolean; linkPage: boolean; close: () => void; refresh: () => void;
}) {
  const { row } = draft;
  const [changes, setChanges] = useState<Cells>(draft.initial ?? {});
  const [linked, setLinked] = useState(linkPage);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const cells = { ...row?.cells, ...changes };
  const title = rowTitle({ id: '', cells }, columns);

  async function save() {
    if (!editable || busy) return;
    setBusy(true);
    setError('');
    try {
      if (row) await api.patch('/rows/' + row.id, { cells: changes });
      else await api.post('/databases/' + dbId + '/rows', { cells, title, createPage: linked && linkPage });
      close();
    } catch {
      setError(row ? 'Couldn’t save this row. Your edits are still here.' : 'Couldn’t confirm the new row. Check the table before adding it again.');
    } finally {
      setBusy(false);
      refresh();
    }
  }

  async function remove() {
    if (!row || !editable || busy || !await confirmDialog({
      title: 'Delete “' + rowTitle(row, columns) + '”?', danger: true, confirmLabel: 'Delete row',
      body: row.page_id ? 'This permanently deletes the row and moves its linked page to Trash.' : 'This permanently deletes the row.',
    })) return;
    setBusy(true);
    try { await api.del('/rows/' + row.id); close(); }
    catch { setError('Couldn’t confirm deletion. Check the table before trying again.'); }
    finally { setBusy(false); refresh(); }
  }

  return <WorkspaceDialog title={row ? (editable ? 'Edit row' : 'Row details') : 'New row'} close={close} busy={busy}>
    <form onSubmit={e => { e.preventDefault(); void save(); }}>
      <div className="space-y-3">
        {columns.map(col => <div key={col.id} className="text-sm">
          <span className="font-medium">{col.name}</span>
          {editable ? <CellInput column={col} label={col.name} value={cells[col.id]} disabled={busy}
            change={value => setChanges(old => ({ ...old, [col.id]: value }))} />
            : <p className="mt-1 break-words text-set-dim">{displayCell(cells[col.id]) || '—'}</p>}
        </div>)}
        {!row && linkPage && <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={linked} disabled={busy} onChange={e => setLinked(e.target.checked)} /> Create a linked page
        </label>}
        {row?.page_id && <Link className="inline-flex min-h-11 items-center gap-2 break-words text-sm text-set-accent hover:underline"
          to={'/app/space/' + spaceId + '/page/' + row.page_id}><ArrowUpRight size={16} aria-hidden />{row.page_title || 'Open linked page'}</Link>}
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-set-err">{error}</p>}
      {editable && <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
        {row && <button type="button" className="set-btn-ghost mr-auto grid size-11 place-items-center text-set-err"
          aria-label="Delete row" title="Delete row" disabled={busy} onClick={remove}><Trash2 size={16} aria-hidden /></button>}
        <button type="button" className="set-btn-ghost min-h-11" disabled={busy} onClick={close}>Cancel</button>
        <button className="set-btn-primary min-h-11" disabled={busy || (row ? !Object.keys(changes).length : !Object.values(cells).some(v => displayCell(v).trim()))}>
          {busy ? 'Saving…' : row ? 'Save row' : 'Add row'}
        </button>
      </div>}
    </form>
  </WorkspaceDialog>;
}

import { useState } from 'react';
import { ChevronLeft, ChevronRight, MoreHorizontal, Plus } from 'lucide-react';
import { boardGroups, dayKey, datedRows, displayCell, rowTitle, type Cell, type Column, type Row, type View } from '../../lib/database';
import { CellInput, PageLink, type RowDraft } from './RowDialog';
import './DatabaseViews.css';

export type Change = { row: Row; column: Column; value: Cell };
type Props = {
  spaceId: string; columns: Column[]; rows: Row[]; view?: View; editable: boolean;
  open: (draft: RowDraft) => void; change: (change: Change) => void;
  pending: (row: Row, column: Column) => boolean;
};

export function Table({ spaceId, columns, rows, editable, open, change, pending }: Props) {
  return <>
    <div className="db-grid overflow-auto" role="region" aria-label="Database rows" tabIndex={0}>
      <table className="w-full border-collapse text-left text-sm">
        <thead><tr>
          <th scope="col" className="w-11"><span className="sr-only">Row details</span></th>
          {columns.map(col => <th key={col.id} scope="col" className="px-2 py-3 font-medium text-set-dim">{col.name}</th>)}
        </tr></thead>
        <tbody>{rows.map(row => {
          const title = rowTitle(row, columns);
          return <tr key={row.id} className="hover:bg-set-panel2/50">
            <td><button aria-label={'Open row ' + title} aria-haspopup="dialog" className="set-btn-ghost grid size-11 place-items-center p-0"
              onClick={() => open({ row })}><MoreHorizontal size={17} aria-hidden /></button></td>
            {columns.map((col, index) => (
              <td key={col.id}>
                <div className="flex items-center">
                  {editable ? <CellInput inline column={col} label={col.name + ' for ' + title}
                    value={row.cells[col.id]} disabled={pending(row, col)}
                    change={value => change({ row, column: col, value })} />
                    : <span className="min-w-0 flex-1 break-words px-2 py-3">{displayCell(row.cells[col.id]) || '—'}</span>}
                  {!index && <PageLink row={row} spaceId={spaceId} />}
                </div>
              </td>
            ))}
          </tr>;
        })}</tbody>
      </table>
    </div>
    <div className="db-compact divide-y divide-set-border border-y border-set-border">
      {rows.map(row => <div key={row.id} className="flex items-center">
        <button className="min-h-14 min-w-0 flex-1 break-words py-3 text-left hover:bg-set-panel2/60" aria-haspopup="dialog"
          onClick={() => open({ row })}>
          <span className="block font-semibold">{rowTitle(row, columns)}</span>
          <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-set-dim empty:hidden">
            {columns.slice(1).map(col => displayCell(row.cells[col.id]) && <span key={col.id}>
              {col.name} <span className="text-set-text">{displayCell(row.cells[col.id])}</span>
            </span>)}
          </span>
        </button>
        <PageLink row={row} spaceId={spaceId} />
      </div>)}
    </div>
  </>;
}

export function Board({ columns, rows, view, editable, open, change }: Props) {
  const column = columns.find(c => c.id === view?.config?.groupBy) ?? columns.find(c => c.type === 'select');
  const groups = boardGroups(rows, column);
  const [dragging, drag] = useState<Row>();
  const [over, setOver] = useState<string>();
  function clear() { setOver(undefined); drag(undefined); }
  if (!column) return <p className="py-5 text-sm text-set-dim">The board needs a select column.</p>;
  return <div className="db-board">
    {groups.map(({ value, items }) => {
      const label = value || 'Unassigned';
      return <section key={value} aria-label={label} className={'min-w-0 rounded-xl border bg-set-panel2/50 p-2 ' +
        (over === value ? 'border-set-accent' : 'border-transparent')}
        onDragOver={e => { if (editable && dragging) { e.preventDefault(); setOver(value); } }}
        onDrop={e => {
          e.preventDefault();
          if (editable && dragging && displayCell(dragging.cells[column.id]) !== value) change({ row: dragging, column, value });
          clear();
        }}>
        <h2 className="flex min-h-10 items-center gap-2 px-1.5 pb-1 text-sm font-semibold">
          <span className="min-w-0 flex-1 break-words">{label}</span>
          <span className="font-normal tabular-nums text-set-dim">{items.length}</span>
        </h2>
        <div className="space-y-2">
          {items.map(row => <button key={row.id} draggable={editable} aria-haspopup="dialog"
            onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', row.id); drag(row); }}
            onDragEnd={clear} onClick={() => open({ row })}
            className="block min-h-12 w-full break-words rounded-lg border border-set-border bg-set-panel p-3 text-left text-sm hover:border-set-accent">
            <span className="font-medium">{rowTitle(row, columns)}</span>
            {columns.filter(c => c.id !== column.id && ['select', 'date'].includes(c.type)).map(c =>
              row.cells[c.id] && <span key={c.id} className="mt-2 block text-xs text-set-dim">{displayCell(row.cells[c.id])}</span>)}
          </button>)}
        </div>
        {editable && <button className="set-btn-ghost mt-1 flex min-h-11 w-full items-center gap-2 text-sm"
          aria-label={'Add row to ' + label} aria-haspopup="dialog" onClick={() => open({ initial: { [column.id]: value } })}>
          <Plus size={15} aria-hidden /> Add row
        </button>}
      </section>;
    })}
  </div>;
}

export function Calendar({ columns, rows, view, open }: Props) {
  const column = columns.find(c => c.id === view?.config?.dateColumn) ?? columns.find(c => c.type === 'date');
  const [month, setMonth] = useState(() => new Date());
  if (!column) return <p className="py-5 text-sm text-set-dim">The calendar needs a date column.</p>;
  const year = month.getFullYear(), index = month.getMonth();
  const pad = (new Date(year, index, 1).getDay() + 6) % 7;
  const days = Array.from({ length: new Date(year, index + 1, 0).getDate() }, (_, i) => i + 1);
  const events = datedRows(rows, column);
  const today = new Date();
  const rowButton = (row: Row) => <button key={row.id} type="button" aria-haspopup="dialog" onClick={() => open({ row })}
    className="block w-full break-words rounded-md bg-set-accent/10 px-2 py-1.5 text-left text-xs font-medium text-set-text hover:bg-set-accent/20">
    {rowTitle(row, columns)}
  </button>;
  return <section>
    <div className="mb-3 flex flex-wrap items-center gap-1">
      <h2 aria-live="polite" className="mr-auto text-lg font-semibold">{month.toLocaleString(undefined, { month: 'long', year: 'numeric' })}</h2>
      <button className="set-btn-ghost grid size-11 place-items-center" aria-label="Previous month" onClick={() => setMonth(new Date(year, index - 1, 1))}>
        <ChevronLeft size={17} aria-hidden /></button>
      <button className="set-btn-ghost min-h-11 px-1.5" onClick={() => setMonth(new Date())}>Today</button>
      <button className="set-btn-ghost grid size-11 place-items-center" aria-label="Next month" onClick={() => setMonth(new Date(year, index + 1, 1))}>
        <ChevronRight size={17} aria-hidden /></button>
    </div>
    <div className="db-month">
      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => <div aria-hidden key={d} className="py-2 text-center text-xs text-set-dim">{d}</div>)}
      {days.map(day => {
        const key = dayKey(year, index, day);
        const items = events.get(key) ?? [];
        const current = key === dayKey(today.getFullYear(), today.getMonth(), today.getDate());
        return <div key={key} className={'db-day ' + (items.length ? '' : 'db-vacant')} style={day === 1 ? { gridColumnStart: pad + 1 } : undefined}>
          <time dateTime={key} className={'text-xs tabular-nums ' + (current ? 'font-bold text-set-accent' : 'text-set-dim')}>
            <span>{new Date(year, index, day).toLocaleDateString(undefined, { weekday: 'short' })} </span>{day}
          </time>
          <div className="min-w-0 flex-1 space-y-1">{items.map(rowButton)}</div>
        </div>;
      })}
      {!days.some(day => events.has(dayKey(year, index, day))) && <p className="db-empty-month py-6 text-sm text-set-dim">No rows this month.</p>}
    </div>
    {events.has('') && <div className="mt-5 space-y-2">
      <h3 className="text-sm font-semibold">No date</h3>
      {events.get('')!.map(rowButton)}
    </div>}
  </section>;
}

export function Gallery({ columns, rows, open }: Props) {
  return <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3">
    {rows.map(row => <button key={row.id} className="set-card flex min-w-0 flex-col gap-3 break-words p-4 text-left hover:border-set-accent"
      aria-haspopup="dialog" onClick={() => open({ row })}>
      <span className="text-base font-semibold">{rowTitle(row, columns)}</span>
      {columns.slice(1).map(col => displayCell(row.cells[col.id]) && <span key={col.id} className="flex w-full items-baseline justify-between gap-3 text-sm">
        <span className="text-xs text-set-dim">{col.name}</span><span className="min-w-0 text-right">{displayCell(row.cells[col.id])}</span>
      </span>)}
    </button>)}
  </div>;
}

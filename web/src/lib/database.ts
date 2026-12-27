import type { Space } from '../stores/app';

export type Column = {
  id: string; name: string;
  type: 'text' | 'number' | 'select' | 'multiSelect' | 'date' | 'checkbox' | 'person' | 'url';
  config?: { options?: { value: string; color?: string }[] };
};
export type Cell = string | string[] | boolean | number | null;
export type Cells = Record<string, Cell>;
export type Row = { id: string; page_id?: string; page_title?: string; cells: Cells };
export type View = {
  id: string; name: string; type: 'table' | 'kanban' | 'calendar' | 'gallery';
  config?: { groupBy?: string; dateColumn?: string };
};
export type DatabaseData = {
  database: { id: string; space_id: string; name: string; icon?: string; schema: Column[] };
  rows: Row[]; views: View[];
};

export const starterColumns: Column[] = [
  { id: 'title', name: 'Name', type: 'text' },
  { id: 'status', name: 'Status', type: 'select', config: { options: [
    { value: 'To do', color: 'grey' }, { value: 'In progress', color: 'amber' }, { value: 'Done', color: 'green' },
  ] } },
  { id: 'due', name: 'Due date', type: 'date' },
];

export function databaseAccess(space?: Space) {
  const granted = (name: string) => space?.role === 'owner' || space?.role === 'editor' || !!space?.permissions?.includes(name);
  return { database: granted('databases'), rows: granted('rows'), views: granted('views'), fill: granted('autofill'), pages: granted('pages') };
}

export function displayCell(value?: Cell) {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return Array.isArray(value) ? value.join(', ') : String(value ?? '');
}

export function rowTitle(row: Row, columns: Column[]) {
  return displayCell(row.cells.title) || displayCell(row.cells[columns[0]?.id]) || row.page_title || 'Untitled';
}

export function boardGroups(rows: Row[], column?: Column) {
  const groups = new Map<string, Row[]>();
  for (const option of column?.config?.options ?? []) groups.set(option.value, []);
  for (const row of rows) {
    const key = column ? displayCell(row.cells[column.id]) : '';
    // A value can outlive an option in an imported or edited schema.
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  return Array.from(groups, ([value, items]) => ({ value, items }));
}

/** Date cells already represent calendar days. Parsing them as UTC instants moves western users a day back. */
export function dayKey(year: number, month: number, day: number) {
  return [year, String(month + 1).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
}

export function datedRows(rows: Row[], column: Column) {
  const result = new Map<string, Row[]>();
  for (const row of rows) {
    const date = displayCell(row.cells[column.id]).slice(0, 10);
    const key = /^\d{4}-\d\d-\d\d$/.test(date) ? date : '';
    if (!result.has(key)) result.set(key, []);
    result.get(key)!.push(row);
  }
  return result;
}

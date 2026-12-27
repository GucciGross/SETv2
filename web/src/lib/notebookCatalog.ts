import { useOutletContext } from 'react-router-dom';
import type { useApiResource } from './useApiResource';

export type NotebookSummary = {
  id: string; title: string; description?: string; subject_id: string | null;
  source_count: number | string; chunk_count: number | string;
};
type Subject = { id: string; title: string; color: string };
export type NotebookList = { notebooks: NotebookSummary[] };
export type SubjectList = { subjects: Subject[] };
export type DatabaseList = { databases: { id: string; name: string; row_count: number | string }[] };
type Catalog = {
  databaseCount?: number;
  databases: ReturnType<typeof useApiResource<DatabaseList>>;
  refresh: () => void;
  notebooks: NotebookSummary[];
  allNotebooks: ReturnType<typeof useApiResource<NotebookList>>;
  topics: ReturnType<typeof useApiResource<SubjectList>>;
};

// Reuse the sidebar's workspace-scoped requests on Home and in Notebooks.
export function useNotebookCatalog() {
  return useOutletContext<Catalog>();
}

import { useEffect } from 'react';
import { useApiResource } from './useApiResource';
import type { AttemptSummary, QuizSettings } from './quiz';
import type { ProcedureLesson } from './procedureUpdate';

export type StudyDeck = {
  id: string; kind: string; title: string; items: any; space_id: string;
  notebook_id?: string | null; page_id?: string | null; settings?: QuizSettings; practiceOnly?: boolean;
  procedure?: { title: string; pathId: string; editionId: string; releaseId: string; number: number; lessons?: ProcedureLesson[] };
};

// A workspace approval may withdraw a deck even when its source page
// wasn't the page being edited. Recheck all open study surfaces.
export function useCurrentDeck(id?: string) {
  const { data, error, reload } = useApiResource<{ deck: StudyDeck; attempts?: AttemptSummary[] }>(id ? '/decks/' + encodeURIComponent(id) : null);
  useEffect(() => {
    const approval = (event: Event) => { if ((event as CustomEvent).detail?.pathId) reload(); };
    window.addEventListener('set:remote-page-update', approval);
    window.addEventListener('focus', reload);
    return () => {
      window.removeEventListener('set:remote-page-update', approval);
      window.removeEventListener('focus', reload);
    };
  }, [reload]);
  // useApiResource clears this snapshot on an access denial. A transient
  // refresh failure can keep a mounted attempt and its unsaved answers.
  return { deck: data?.deck, attempts: data?.attempts ?? [], error, reload };
}

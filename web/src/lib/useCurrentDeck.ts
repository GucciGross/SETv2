import { useEffect } from 'react';
import { useApiResource } from './useApiResource';
import type { ProcedureLesson } from './procedureUpdate';

// A workspace approval may withdraw a deck even when its source page
// wasn't the page being edited. Recheck all open study surfaces.
export function useCurrentDeck(id?: string) {
  const { data, error, reload } = useApiResource<{ deck: {
    id: string; kind: string; title: string; items: any; space_id: string;
    procedure?: {title:string; pathId:string; editionId:string; releaseId:string; number:number; lessons?:ProcedureLesson[]};
  } }>(id ? '/decks/' + encodeURIComponent(id) : null);
  useEffect(() => {
    const approval = (event: Event) => { if ((event as CustomEvent).detail?.pathId) reload(); };
    window.addEventListener('set:remote-page-update', approval);
    window.addEventListener('focus', reload);
    return () => {
      window.removeEventListener('set:remote-page-update', approval);
      window.removeEventListener('focus', reload);
    };
  }, [reload]);
  return { deck: error ? undefined : data?.deck, error, reload };
}

import { Link, useParams, useSearchParams } from 'react-router-dom';
import NotebookCollection from './NotebookCollection';
import SkillLabView from './SkillLabView';

export default function NotebookList() {
  const { spaceId } = useParams();
  const [search] = useSearchParams();
  if (search.get('teach') === '1') return <SkillLabView key={spaceId} />;
  return <div className="set-view !max-w-[64rem]">
    <NotebookCollection />
    <section className="mt-8 flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-1 basis-80">
        <h2 className="font-semibold">Teach your AI, too</h2>
        <p className="mt-1 text-sm leading-relaxed text-set-dim">Turn notebook evidence into reviewed skills for Codex and MCP workflows.</p>
      </div>
      <Link className="set-btn inline-flex min-h-11 items-center" to="?teach=1">Teach AI</Link>
    </section>
  </div>;
}

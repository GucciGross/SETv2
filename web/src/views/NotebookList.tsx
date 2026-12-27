import { Link, useParams, useSearchParams } from 'react-router-dom';
import NotebookCollection from './NotebookCollection';
import SkillLabView from './SkillLabView';
import { useApp } from '../stores/app';

export default function NotebookList() {
  const { spaceId } = useParams();
  const [search] = useSearchParams();
  const userId = useApp(s => s.user?.id);
  if (search.get('teach') === '1') return <SkillLabView key={spaceId} />;
  return <div className="set-view !max-w-[64rem]">
    <NotebookCollection key={userId + '/' + spaceId} />
    <Link className="mt-4 inline-flex min-h-11 items-center text-sm font-medium text-set-accent hover:underline" to="?teach=1">
      Teach AI
    </Link>
  </div>;
}

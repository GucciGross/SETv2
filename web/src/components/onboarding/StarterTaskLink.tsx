import { BookOpen } from 'lucide-react';
import { useApp, type Space } from '../../stores/app';

export function mayAddStarterTasks(space: Space) {
  return space.role === 'owner' || space.role === 'editor' ||
    !!(space.permissions?.includes('onboarding') && space.permissions.includes('tasks'));
}

export default function StarterTaskLink({ spaceId, onPreview }: { spaceId: string; onPreview?: () => void }) {
  const user = useApp(s => s.user);
  const space = useApp(s => s.spaces.find(item => item.id === spaceId));
  if (!user?.onboarding?.welcomed || user.onboarding.seededSpaces?.includes(spaceId) ||
      !space || !mayAddStarterTasks(space)) return null;

  return <button type="button" className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-set-accent hover:underline"
    aria-haspopup="dialog" onClick={() => {
      onPreview?.();
      useApp.setState({ guideOpenFor: { userId: user.id, tasksIn: spaceId } });
    }}>
    <BookOpen size={16} aria-hidden/> Preview starter tasks
  </button>;
}

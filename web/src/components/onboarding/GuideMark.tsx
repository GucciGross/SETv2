import type { GuideGoal } from '../../lib/guideGoals';
import './guide.css';

const marks = {
  tasks: 0, manage: 0,
  read: 1, write: 1, notebooks: 1,
  study: 2, train: 2, enable: 2,
  agent: 3, access: 3, api: 3,
  assign: 4,
};

export default function GuideMark({ goal }: { goal: GuideGoal['id'] }) {
  return <span className="set-guide-mark" aria-hidden style={{ backgroundPositionX: marks[goal] * 25 + '%' }}/>;
}

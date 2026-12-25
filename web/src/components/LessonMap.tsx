import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, MapPin, Unlink } from 'lucide-react';
import { Link } from 'react-router-dom';
import { lessonUrl, type LearningPath } from '../lib/learningPaths';
import { activeBot } from '../lib/botLooks';
import { useApp } from '../stores/app';
import Mascot from './Mascot';
import { useHomeScene } from './scenery/Landscape';
import './lessonMap.css';

type Props = {
  path: LearningPath;
  index: number;
  done: Set<number>;
  titles: Map<string, string>;
};

export default function LessonMap({ path, index, done, titles }: Props) {
  const bot = useApp(activeBot);
  const userId = useApp(s => s.user?.id ?? '');
  const { scene } = useHomeScene(userId, path.space_id);
  const track = useRef<HTMLOListElement>(null);
  const [edges, setEdges] = useState({ back: false, ahead: false });

  // Scroll just the folded-out map. Opening it never moves the reading page.
  function bounds() {
    const el = track.current!;
    const back = el.scrollLeft > 1;
    const ahead = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setEdges(last => last.back === back && last.ahead === ahead ? last : { back, ahead });
  }
  function center() {
    const el = track.current!;
    const here = el.children[index] as HTMLElement;
    el.scrollLeft = here.offsetLeft - (el.clientWidth - here.offsetWidth) / 2;
    bounds();
  }
  useLayoutEffect(() => {
    center();
    const watcher = new ResizeObserver(center);
    watcher.observe(track.current!);
    return () => watcher.disconnect();
  }, [index]);

  function move(direction: number) {
    const el = track.current!;
    const width = (el.firstElementChild as HTMLElement).offsetWidth;
    el.scrollLeft += direction * width * Math.max(1, Math.round(el.clientWidth / width));
  }
  return <nav aria-label="Lesson map" className="set-lesson-map" data-route={scene}>
    <ol ref={track} onScroll={bounds} role="list">
      {path.items.map(({ pageId }, i) => {
        const title = titles.get(pageId);
        const current = i === index;
        const contents = <>
          {scene !== 'off' && current && <span className="set-map-here" aria-hidden>
            {bot.enabled !== false ? <Mascot config={bot} size={62} still/> : <MapPin size={28}/>}
          </span>}
          <span className="set-map-stop">
            <span className="sr-only">Step </span>{i + 1}
            {done.has(i) ? <><Check size={14} strokeWidth={3} aria-hidden/><span className="sr-only">, complete</span></>
              : !title && <Unlink size={13} aria-hidden/>}
          </span>
          <span className="set-map-name">{title || 'Page unavailable'}</span>
        </>;
        return <li key={i} data-done={done.has(i)} data-here={current}>
          {title && !current ? <Link title={title} to={lessonUrl(path.space_id, path.id, pageId, i)}>{contents}</Link>
            : <span title={title} aria-current={current ? 'step' : undefined}>{contents}</span>}
        </li>;
      })}
    </ol>
    {(edges.back || edges.ahead) && <div className="flex justify-between gap-1 px-1">
      <button type="button" className="set-btn-ghost inline-flex min-h-11 items-center gap-1" aria-label="Earlier steps"
        onClick={() => move(-1)} disabled={!edges.back}><ArrowLeft size={17} aria-hidden/></button>
      <button type="button" className="set-btn-ghost min-h-11" onClick={center}>Current step</button>
      <button type="button" className="set-btn-ghost inline-flex min-h-11 items-center gap-1" aria-label="Later steps"
        onClick={() => move(1)} disabled={!edges.ahead}><ArrowRight size={17} aria-hidden/></button>
    </div>}
  </nav>;
}

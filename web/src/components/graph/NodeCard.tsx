import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X, ArrowUpRight, Crosshair, FileText } from 'lucide-react';
import { motion, useDragControls, useReducedMotion } from 'motion/react';
import type { Clique } from '../../lib/graph/cliques';
import type { GraphNode } from '../../lib/graph/types';

interface NodeCardProps {
  children?: ReactNode;
  node: GraphNode;
  neighbors: GraphNode[];
  /** The community this page belongs to, if any — shown as a colored badge. */
  clique?: Clique;
  onClose: () => void;
  onOpen: (id: string) => void;
  onSelect: (id: string) => void;
  /** Zoom the map to just this page's neighborhood (sets the search focus). */
  onFocusNeighborhood?: () => void;
}

/** Tracks a min-width breakpoint so the card can be a side panel on desktop
 * and a bottom sheet on phones. */
function useMinWidth(px: number) {
  const [wide, setWide] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(`(min-width: ${px}px)`).matches : true
  );
  useEffect(() => {
    const mq = window.matchMedia(`(min-width: ${px}px)`);
    const onChange = () => setWide(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [px]);
  return wide;
}

/**
 * The inspector for a selected graph node: what it is (title, badges, its
 * neighborhood) and what you can do (open it, jump to linked pages, focus the
 * map on this corner of the graph). Desktop docks it as a right side panel;
 * phones get a bottom sheet that swipes down to dismiss — drag is bound to the
 * header only so the linked-pages list can still scroll.
 */
export default function NodeCard({
  children,
  node,
  neighbors,
  clique,
  onClose,
  onOpen,
  onSelect,
  onFocusNeighborhood,
}: NodeCardProps) {
  const isDesktop = useMinWidth(768);
  const dragControls = useDragControls();
  const reduced = useReducedMotion();
  const open = useRef<HTMLButtonElement>(null);
  useEffect(() => { open.current?.focus({ preventScroll: true }); }, [node.id]);

  return (
    <div
      className={
        isDesktop
          ? 'pointer-events-none absolute inset-y-0 right-0 z-40'
          : 'pointer-events-none absolute inset-x-0 bottom-0 z-40 flex justify-center'
      }
    >
      <motion.div
        data-node-sheet role="region" aria-label={node.title}
        initial={isDesktop ? { x: '100%' } : { y: '100%' }}
        animate={isDesktop ? { x: 0 } : { y: 0 }}
        exit={isDesktop ? { x: '100%' } : { y: '100%' }}
        transition={reduced ? { duration: 0 } : { type: 'spring', damping: 34, stiffness: 420 }}
        drag={isDesktop ? false : 'y'}
        dragListener={false}
        dragControls={dragControls}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.5 }}
        onDragEnd={(_, info) => {
          if (info.offset.y > 90 || info.velocity.y > 550) onClose();
        }}
        className={
          isDesktop
            ? 'pointer-events-auto flex h-full w-80 flex-col overflow-y-auto rounded-l-2xl border border-set-border border-r-0 bg-set-panel shadow-pop'
            : 'pointer-events-auto max-h-[min(80dvh,100%)] w-full overflow-y-auto overscroll-contain rounded-t-2xl border border-set-border border-b-0 bg-set-panel shadow-pop'
        }
      >
        {!isDesktop && (
          <div
            className="cursor-grab touch-none select-none pb-1 pt-2 active:cursor-grabbing"
            onPointerDown={(e) => dragControls.start(e)}
          >
            <div className="mx-auto h-1 w-10 rounded-full bg-set-border" aria-hidden />
          </div>
        )}

        <div
          className="px-4 pt-3"
          style={{ paddingBottom: isDesktop ? '1rem' : 'max(0.75rem, env(safe-area-inset-bottom))' }}
        >
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 text-set-dim" aria-hidden>{node.icon || <FileText size={18} />}</span>
            <div className="min-w-0 flex-1">
              <h3 className="break-words text-[15px] font-medium leading-snug text-set-text">{node.title}</h3>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-set-dim">
                  {node.deg ?? 0} {node.deg === 1 ? 'link' : 'links'}
                </span>
                {node.is_daily && (
                  <span className="text-xs text-set-dim">
                    Daily note
                  </span>
                )}
                {clique && (
                  <span
                    className="inline-flex items-center gap-1.5 text-xs text-set-dim"
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ background: `hsl(${clique.hue} 80% 60%)` }}
                      aria-hidden
                    />
                    {clique.name}
                  </span>
                )}
              </div>
            </div>
            <button
              className="-mt-2 -mr-2 grid size-11 place-items-center rounded-lg text-set-dim hover:bg-set-panel2 hover:text-set-text"
              onClick={onClose}
              aria-label="Close"
            >
              <X size={16} />
            </button>
          </div>

          {children}
          <button ref={open} className="set-btn-primary mt-3 min-h-11 w-full" onClick={() => onOpen(node.id)}>
            <span className="inline-flex items-center gap-1.5">
              Open page <ArrowUpRight size={13} />
            </span>
          </button>

          {neighbors.length > 0 && onFocusNeighborhood && (
            <button
              className="mt-2 min-h-11 w-full rounded-lg border border-set-border px-3 py-2 text-sm text-set-dim transition-colors hover:bg-set-panel2 hover:text-set-text"
              onClick={onFocusNeighborhood}
              title="Search for this page — the map keeps only its neighborhood"
            >
              <span className="inline-flex items-center gap-1.5">
                <Crosshair size={13} /> Show only nearby pages
              </span>
            </button>
          )}

          {neighbors.length > 0 ? (
            <div className="mt-3">
              <div className="mb-1 text-sm font-medium text-set-dim">
                Linked pages · {neighbors.length}
              </div>
              <ul className="max-h-44 space-y-0.5 overflow-y-auto">
                {neighbors.map((n) => (
                  <li key={n.id}>
                    <button
                      className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-set-dim hover:bg-set-panel2 hover:text-set-text"
                      onClick={() => onSelect(n.id)}
                      title={n.title}
                    >
                      <span aria-hidden>{n.icon || <FileText size={15} />}</span>
                      <span className="truncate">{n.title}</span>
                      <span aria-hidden className="ml-auto shrink-0 text-xs text-set-dim">
                        {n.deg ?? 0} ↗
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="mt-3 text-sm leading-relaxed text-set-dim">
              No links yet — mention this page with{' '}
              <code className="rounded bg-set-panel2 px-1 py-0.5">[[{node.title}]]</code> anywhere to connect it.
            </p>
          )}
        </div>
      </motion.div>
    </div>
  );
}

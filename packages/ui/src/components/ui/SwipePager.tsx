import * as React from 'react';

import { cn } from '@/lib/utils';
import './SwipePager.css';

const SETTLE_MS = 220;
/** Travel before a touch is read as a swipe, a scroll or a tap. */
const AXIS_SLOP_PX = 8;
const COMMIT_SHARE = 0.32;
const FLICK_PX_PER_MS = 0.35;
/** A native video keeps its own scrubber along its bottom edge. */
const VIDEO_CONTROLS_PX = 64;

export type SwipeStep = -1 | 1;

export interface SwipePage {
  key: string | number;
  /** `isActive` is false for a neighbour, mounted ahead of the swipe. */
  render: (isActive: boolean) => React.ReactNode;
}

interface SwipePagerProps {
  current: SwipePage;
  previous?: SwipePage;
  next?: SwipePage;
  onStep: (step: SwipeStep) => void;
  /** Off while the page holds work a swipe would throw away. */
  disabled?: boolean;
  className?: string;
}

interface Drag {
  pointerId: number;
  startX: number;
  startY: number;
  isSwipe: boolean;
  samples: { x: number; at: number }[];
}

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia !== 'function' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** Whether a horizontal drag starting here already belongs to something else. */
function ownsHorizontalDrag(target: EventTarget, clientY: number): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('[role="slider"], input, textarea, select')) return true;
  const video = target.closest('video');
  return (
    video !== null &&
    clientY > video.getBoundingClientRect().bottom - VIDEO_CONTROLS_PX
  );
}

/**
 * One page with its neighbours mounted off either edge, so a swipe has
 * something to show under the finger and nothing to load when it lands.
 *
 * The height travels with the finger between the two pages. Pages are keyed,
 * so the neighbour that arrives is the same DOM that was waiting.
 */
const SwipePager: React.FC<SwipePagerProps> = ({
  current,
  previous,
  next,
  onStep,
  disabled = false,
  className,
}) => {
  const rootRef = React.useRef<HTMLDivElement>(null);
  const dragRef = React.useRef<Drag | null>(null);
  const settlingRef = React.useRef<{
    step: SwipeStep | 0;
    timer: number;
  } | null>(null);
  const swallowClickRef = React.useRef(false);

  const place = (offset: number) => {
    const root = rootRef.current;
    if (!root) return;
    root.style.setProperty('--swipe-pager-offset', `${offset}px`);
    const slot = (name: string) =>
      root.querySelector<HTMLElement>(`:scope > [data-slot="${name}"]`);
    const here = slot('current')?.offsetHeight ?? 0;
    const there = slot(offset < 0 ? 'next' : 'previous')?.offsetHeight;
    const share = Math.min(1, Math.abs(offset) / (root.clientWidth || 1));
    root.style.height =
      offset === 0 || there === undefined
        ? `${here}px`
        : `${here + (there - here) * share}px`;
  };

  const rest = () => {
    const root = rootRef.current;
    if (!root) return;
    delete root.dataset.settling;
    delete root.dataset.moving;
    root.style.removeProperty('--swipe-pager-offset');
    root.style.height = '';
  };

  const finish = () => {
    const settling = settlingRef.current;
    if (!settling) return;
    window.clearTimeout(settling.timer);
    settlingRef.current = null;
    if (settling.step === 0) rest();
    else onStep(settling.step);
  };

  const settle = (step: SwipeStep | 0) => {
    const root = rootRef.current;
    if (!root) return;
    root.dataset.moving = '';
    if (root.style.height === '') place(0);
    void root.offsetWidth;
    root.style.setProperty('--swipe-pager-settle', `${SETTLE_MS}ms`);
    root.dataset.settling = '';
    place(-step * root.clientWidth);
    settlingRef.current = {
      step,
      timer: window.setTimeout(
        () => finishRef.current(),
        prefersReducedMotion() ? 0 : SETTLE_MS,
      ),
    };
  };

  const finishRef = React.useRef(finish);
  React.useLayoutEffect(() => {
    finishRef.current = finish;
  });

  /* The arriving page takes the slot in the same commit the offset is
       dropped in, so nothing moves on screen. */
  React.useLayoutEffect(rest, [current.key]);
  React.useEffect(
    () => () => window.clearTimeout(settlingRef.current?.timer),
    [],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    swallowClickRef.current = false;
    if (disabled || e.pointerType === 'mouse' || !e.isPrimary) return;
    if (ownsHorizontalDrag(e.target, e.clientY)) return;
    finish();
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      isSwipe: false,
      samples: [{ x: e.clientX, at: e.timeStamp }],
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.isSwipe) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < AXIS_SLOP_PX) return;
      if (Math.abs(dx) <= Math.abs(dy)) {
        dragRef.current = null;
        return;
      }
      drag.isSwipe = true;
      drag.startX = e.clientX;
      if (rootRef.current) rootRef.current.dataset.moving = '';
    }
    drag.samples = [
      ...drag.samples.filter((s) => e.timeStamp - s.at < 90),
      { x: e.clientX, at: e.timeStamp },
    ];
    const travel = e.clientX - drag.startX;
    const hasPage = travel < 0 ? next : previous;
    place(hasPage ? travel : travel * 0.25);
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (!drag.isSwipe) return;
    swallowClickRef.current = true;
    const travel = e.clientX - drag.startX;
    const first = drag.samples[0];
    const speed = (e.clientX - first.x) / Math.max(1, e.timeStamp - first.at);
    const width = rootRef.current?.clientWidth ?? 1;
    const step: SwipeStep = travel < 0 ? 1 : -1;
    const isFlick = Math.abs(speed) > FLICK_PX_PER_MS && speed * travel > 0;
    const lands =
      e.type !== 'pointercancel' &&
      (step === 1 ? next : previous) !== undefined &&
      (isFlick || Math.abs(travel) > width * COMMIT_SHARE);
    settle(lands ? step : 0);
  };

  const slots = [
    { name: 'previous', page: previous },
    { name: 'current', page: current },
    { name: 'next', page: next },
  ];

  return (
    <div
      ref={rootRef}
      className={cn('swipe-pager', className)}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onClickCapture={(e) => {
        if (!swallowClickRef.current) return;
        swallowClickRef.current = false;
        e.stopPropagation();
        e.preventDefault();
      }}
    >
      {slots.map(
        ({ name, page }) =>
          page && (
            <div
              key={page.key}
              className="swipe-pager-slot"
              data-slot={name}
              aria-hidden={name !== 'current' || undefined}
              inert={name !== 'current'}
            >
              {page.render(name === 'current')}
            </div>
          ),
      )}
    </div>
  );
};

export { SwipePager };

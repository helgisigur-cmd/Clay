import { useEffect, useRef, useState } from 'preact/hooks';
import type { Viewport } from '../view/Viewport';

/**
 * A slider on the right edge of the view: slide it up to look at the head,
 * down to look at the feet. It moves the view, not the model, and follows
 * when the view is moved with two fingers.
 */
export function HeightSlider({ viewport }: { viewport: Viewport }) {
  const [f, setF] = useState(() => viewport.lookHeight);
  const track = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setF(viewport.lookHeight);
    return viewport.onCamera(() => setF(viewport.lookHeight));
  }, [viewport]);
  const setFrom = (clientY: number) => {
    const r = track.current!.getBoundingClientRect();
    viewport.lookHeight = 1 - Math.min(1, Math.max(0, (clientY - r.top) / r.height));
  };
  const shown = Math.min(1, Math.max(0, f));
  const where = shown > 0.8 ? 'top' : shown < 0.2 ? 'bottom' : 'middle';
  return (
    <div class="height-slider">
      <span class="height-end" aria-hidden="true">▲</span>
      <div
        ref={track}
        class="height-track"
        role="slider"
        tabIndex={0}
        aria-label="Move the view up and down the model"
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(shown * 100)}
        aria-valuetext={`Looking at the ${where}`}
        title="Slide up to look at the top (a face), down to look at the bottom (a foot)"
        onPointerDown={(e) => {
          e.stopPropagation();
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          setFrom(e.clientY);
        }}
        onPointerMove={(e) => {
          if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) setFrom(e.clientY);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp') viewport.lookHeight = Math.min(1, shown + 0.1);
          else if (e.key === 'ArrowDown') viewport.lookHeight = Math.max(0, shown - 0.1);
          else return;
          e.preventDefault();
        }}
      >
        <div class="height-thumb" style={{ bottom: `calc(${shown * 100}% - 14px)` }} />
      </div>
      <span class="height-end" aria-hidden="true">▼</span>
    </div>
  );
}

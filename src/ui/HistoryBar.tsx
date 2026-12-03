import { useEffect, useState } from 'preact/hooks';
import { stepLabel, type Clay } from '../core/clay';
import type { Viewport } from '../view/Viewport';

/** Turn the view round the model, like a turntable; follows the camera when you drag too. */
function TurnSlider({ viewport }: { viewport: Viewport }) {
  const [deg, setDeg] = useState(() => viewport.turnDegrees);
  useEffect(() => {
    viewport.onTurn = setDeg;
    setDeg(viewport.turnDegrees);
    return () => {
      if (viewport.onTurn === setDeg) viewport.onTurn = null;
    };
  }, [viewport]);
  const side = Math.abs(deg) <= 20 ? 'front' : Math.abs(deg) >= 160 ? 'back' : deg > 0 ? 'left side' : 'right side';
  return (
    <div class="turn-row">
      <span class="turn-label">Turn</span>
      <input
        type="range"
        min={-180}
        max={180}
        step={1}
        value={deg}
        aria-label="Turn the view round the model"
        aria-valuetext={`${deg} degrees, ${side}`}
        onInput={(e) => {
          viewport.turnDegrees = Number((e.target as HTMLInputElement).value);
        }}
      />
      <button class="turn-front" onClick={() => { viewport.turnDegrees = 0; }} title="Look at the front">Front</button>
    </div>
  );
}

/**
 * The visible history: scrub back through every step, and forward again.
 * Moving the slider is just undo and redo, so nothing is lost until you
 * make a new change from an earlier point.
 */
export function HistoryBar({ clay, viewport, onError }: { clay: Clay; viewport: Viewport | null; onError(message: string): void }) {
  const done = clay.project.steps;
  const ahead = clay.redoSteps;
  const current = done.length;
  const total = current + ahead.length;
  const label = current === 0 ? 'Start' : stepLabel(done[current - 1]);
  const checkpoint = [...clay.project.checkpoints].reverse().find((c) => c.step === current);

  const goTo = (target: number) => {
    try {
      if (target < current) clay.run('undo', { count: current - target });
      else if (target > current) clay.run('redo', { count: target - current });
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  };

  if (total === 0) return null;
  return (
    <div class="history" aria-label="Turn and history">
      {viewport && clay.model.mesh && <TurnSlider viewport={viewport} />}
      <input
        type="range"
        min={0}
        max={total}
        step={1}
        value={current}
        aria-label="Scrub through the history"
        onInput={(e) => goTo(Number((e.target as HTMLInputElement).value))}
      />
      <div class="history-label">
        <span>{current} / {total}</span> {label}
        {checkpoint && <em> · {checkpoint.label}</em>}
        {ahead.length > 0 && <span class="muted"> · a new change drops the {ahead.length} later step{ahead.length === 1 ? '' : 's'}</span>}
      </div>
    </div>
  );
}

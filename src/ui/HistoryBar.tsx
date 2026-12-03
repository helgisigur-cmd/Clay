import { stepLabel, type Clay } from '../core/clay';

/**
 * The visible history: scrub back through every step, and forward again.
 * Moving the slider is just undo and redo, so nothing is lost until you
 * make a new change from an earlier point.
 */
export function HistoryBar({ clay, onError }: { clay: Clay; onError(message: string): void }) {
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
    <div class="history" aria-label="History">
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

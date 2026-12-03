import { useRef } from 'preact/hooks';

interface Props {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  format(v: number): string;
  onChange(v: number): void;
}

/**
 * A tall slider for the screen edge: drag anywhere on it with a thumb or
 * stylus. Native range inputs are small and hard to stand upright on iPad.
 */
export function VSlider({ label, value, min, max, step = 0.01, format, onChange }: Props) {
  const track = useRef<HTMLDivElement>(null);
  const fraction = (value - min) / (max - min);

  const setFrom = (clientY: number) => {
    const r = track.current!.getBoundingClientRect();
    const f = 1 - Math.min(1, Math.max(0, (clientY - r.top) / r.height));
    const v = min + f * (max - min);
    onChange(Math.round(v / step) * step);
  };

  return (
    <div class="vslider">
      <div
        ref={track}
        class="vslider-track"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={format(value)}
        onPointerDown={(e) => {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          setFrom(e.clientY);
        }}
        onPointerMove={(e) => {
          if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) setFrom(e.clientY);
        }}
        onKeyDown={(e) => {
          const big = (max - min) / 10;
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') onChange(Math.min(max, value + big));
          else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') onChange(Math.max(min, value - big));
          else return;
          e.preventDefault();
        }}
      >
        <div class="vslider-fill" style={{ height: `${fraction * 100}%` }} />
      </div>
      <div class="vslider-label">
        <span>{label}</span>
        <strong>{format(value)}</strong>
      </div>
    </div>
  );
}

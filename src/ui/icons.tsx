import type { ShapeName } from '../core/types';

/** Simple line icons for the starting shapes. */
export function ShapeIcon({ shape }: { shape: ShapeName }) {
  const common = { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linejoin': 'round' as const };
  return (
    <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
      {shape === 'crate' && (
        <g {...common}>
          <path d="M3 8l9-4 9 4v9l-9 4-9-4z" />
          <path d="M3 8l9 4 9-4M12 12v9M7.5 10v8.6M16.5 10v8.6" />
        </g>
      )}
      {shape === 'cube' && (
        <g {...common}>
          <path d="M4 7.5l8-4 8 4v9l-8 4-8-4z" />
          <path d="M4 7.5l8 4 8-4M12 11.5v9" />
        </g>
      )}
      {shape === 'sphere' && (
        <g {...common}>
          <circle cx="12" cy="12" r="8.5" />
          <ellipse cx="12" cy="12" rx="8.5" ry="3" />
        </g>
      )}
      {shape === 'cylinder' && (
        <g {...common}>
          <ellipse cx="12" cy="5.5" rx="6.5" ry="2.5" />
          <path d="M5.5 5.5v13c0 1.4 2.9 2.5 6.5 2.5s6.5-1.1 6.5-2.5v-13" />
        </g>
      )}
      {shape === 'plank' && (
        <g {...common}>
          <path d="M2.5 13l15-6 4 2-15 6z" />
          <path d="M2.5 13v2l4 2 15-6v-2M6.5 15v2" />
        </g>
      )}
    </svg>
  );
}

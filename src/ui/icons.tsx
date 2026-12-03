import type { Tool } from '../core/mesh/brushes';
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


/** Line icons for the sculpt tools. */
export function ToolIcon({ tool }: { tool: Tool }) {
  const common = { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round' as const, 'stroke-linejoin': 'round' as const };
  return (
    <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
      <g {...common}>
        {tool === 'add' && (
          <>
            <path d="M3 18c3 0 4-6 9-6s6 6 9 6" />
            <path d="M12 3v6M9 6h6" />
          </>
        )}
        {tool === 'carve' && (
          <>
            <path d="M3 10c3 0 4 6 9 6s6-6 9-6" />
            <path d="M9 4h6" />
          </>
        )}
        {tool === 'smooth' && (
          <>
            <path d="M3 15c2-3 4 1 6-1s3-4 5-2 3 2 7 1" />
            <path d="M3 20h18" />
          </>
        )}
        {tool === 'grab' && (
          <>
            <path d="M8 13V6.5a1.5 1.5 0 0 1 3 0V12M11 11V5a1.5 1.5 0 0 1 3 0v6M14 11V6.5a1.5 1.5 0 0 1 3 0V14c0 3.5-2.5 6-6 6s-5-2-6.5-4.5L3 12.5a1.5 1.5 0 0 1 2.5-1.5L8 14" />
          </>
        )}
        {tool === 'flatten' && (
          <>
            <path d="M3 17h18" />
            <path d="M6 13h12l-2-6H8z" />
          </>
        )}
        {tool === 'pinch' && (
          <>
            <path d="M3 9c4 0 7 2 9 8 2-6 5-8 9-8" />
            <path d="M6 4l3 3M18 4l-3 3" />
          </>
        )}
      </g>
    </svg>
  );
}

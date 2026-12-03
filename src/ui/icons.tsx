import type { Tool } from '../core/mesh/brushes';
import type { BoneToolId, PaintToolId } from '../view/Viewport';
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
      {shape === 'animal' && (
        <g {...common}>
          <circle cx="18.5" cy="7" r="2.2" />
          <path d="M16.8 8.6L14.5 11H6.5L3.5 8.5M6.5 11l-.8 8M9 11.5l.3 7.5M14 11.5l-.3 7.5M16.5 11l.8 8" />
        </g>
      )}
      {shape === 'figure' && (
        <g {...common}>
          <circle cx="12" cy="4.5" r="2.2" />
          <path d="M3 9h18M9 9v5.5l-1 7M15 9v5.5l1 7M9 14.5h6" />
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
        {tool === 'reset' && (
          <>
            <path d="M5 12a7 7 0 1 0 2.1-5" />
            <path d="M5 4v4h4" />
            <path d="M9 14c1-1.5 2-2 3-2s2 .5 3 2" />
          </>
        )}
        {tool === 'crease' && (
          <>
            <path d="M3 10h7l2 7 2-7h7" />
            <path d="M8 5l4 3 4-3" />
          </>
        )}
        {tool === 'ridge' && (
          <>
            <path d="M3 17h7l2-8 2 8h7" />
            <path d="M8 6l4-3 4 3" />
          </>
        )}
        {tool === 'puff' && (
          <>
            <path d="M3 17h3c0-6 3-9 6-9s6 3 6 9h3" />
            <path d="M12 3v2M7 5l1 1.5M17 5l-1 1.5" />
          </>
        )}
        {tool === 'strands' && (
          <>
            <path d="M4 5c3 4 3 10 0 15" />
            <path d="M10 4c3 5 3 11 0 16" />
            <path d="M16 4c3 5 3 11 0 16" />
          </>
        )}
      </g>
    </svg>
  );
}

/** Line icons for the paint tools. */
export function PaintToolIcon({ tool }: { tool: PaintToolId }) {
  const common = { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round' as const, 'stroke-linejoin': 'round' as const };
  return (
    <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
      <g {...common}>
        {tool === 'brush' && (
          <>
            <path d="M14.5 4.5l5 5-7.5 7.5-5-5z" />
            <path d="M7 12c-2.5 0-4 1.8-4 4.2 0 1.6-.6 2.6-1 3.3 3.6.4 8.2-.3 8.9-3.6" />
          </>
        )}
        {tool === 'fill' && (
          <>
            <path d="M5 11l6.5-6.5 7 7L12 18a2 2 0 0 1-2.8 0L5 13.8a2 2 0 0 1 0-2.8z" />
            <path d="M5 11.5h13.2M8.5 2.5l3 2" />
            <path d="M20 15.5s1.8 2.2 1.8 3.4a1.8 1.8 0 0 1-3.6 0c0-1.2 1.8-3.4 1.8-3.4z" />
          </>
        )}
        {tool === 'pick' && (
          <>
            <path d="M14 6l4 4M16.5 3.5a2.1 2.1 0 0 1 3 3L17.5 8.5l-2-2z" />
            <path d="M15 9l-8.5 8.5L4 20l2.5-2.5" />
            <path d="M15 9L7 17" />
          </>
        )}
        {tool === 'soften' && (
          <>
            <circle cx="9" cy="12" r="5.5" />
            <circle cx="15" cy="12" r="5.5" stroke-dasharray="1.5 2.2" />
          </>
        )}
      </g>
    </svg>
  );
}

export function BoneToolIcon({ tool }: { tool: BoneToolId }) {
  const common = { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round' as const, 'stroke-linejoin': 'round' as const };
  return (
    <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
      <g {...common}>
        {tool === 'joints' && (
          <>
            <circle cx="6" cy="17" r="2.3" />
            <circle cx="17" cy="7" r="2.3" />
            <path d="M7.7 15.3l7.6-6.6" />
            <path d="M17 13v6M14 16h6" />
          </>
        )}
        {tool === 'pose' && (
          <>
            <circle cx="5" cy="6" r="2" />
            <circle cx="12" cy="13" r="2" />
            <circle cx="19" cy="7" r="2" />
            <path d="M6.5 7.5l4 4M13.5 11.5l4-3" />
          </>
        )}
        {tool === 'fixup' && (
          <>
            <path d="M14.5 4.5l5 5-7.5 7.5-5-5z" />
            <path d="M7 12c-2.5 0-4 1.8-4 4.2 0 1.6-.6 2.6-1 3.3 3.6.4 8.2-.3 8.9-3.6" />
            <circle cx="19" cy="18" r="2.5" />
          </>
        )}
      </g>
    </svg>
  );
}

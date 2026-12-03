import type { Area } from '../core/area';
import type { Clay } from '../core/clay';
import { FINE_TOOLS, type Tool } from '../core/mesh/brushes';
import { bonesForRegion } from '../core/regions';

/**
 * The Close-up workspace: pick one part of the model (a face, a hand, a
 * lock of hair), the view closes in on it, the rest is shaded, and the
 * tools only reach inside it. Small-detail tools live here.
 */

export const SIMPLE_FINE_TOOLS: Tool[] = FINE_TOOLS.filter((t) => t !== 'grab');

export const FINE_TOOL_HINTS: Partial<Record<Tool, string>> = {
  crease: 'A sharp groove: eyelids, lips, between fingers, wrinkles',
  ridge: 'A sharp raised line: brows, veins, the edge of a lip',
  puff: 'Swells gently: lips, cheeks, fingertips, knuckles',
  strands: 'Three fine grooves along the stroke, like combed hair',
};

/** Area size as a share of the model's biggest side. */
export const AREA_MIN = 0.015;
export const AREA_MAX = 0.3;
export const AREA_DEFAULT = 0.06;

/** Body parts to offer as areas (when the model has bones and skin), then named parts. */
export function partChoices(clay: Clay, symmetry: boolean): { label: string; region: string }[] {
  const out: { label: string; region: string }[] = [];
  const rig = clay.model.rig;
  if (rig?.weights) {
    const names = symmetry ? ['head', 'hands', 'feet', 'tail'] : ['head', 'left hand', 'right hand', 'left foot', 'right foot', 'tail'];
    for (const n of names) if (bonesForRegion(rig, n).length) out.push({ label: n[0].toUpperCase() + n.slice(1), region: n });
  }
  for (const key of clay.model.regions.keys()) {
    const label = key.replace(/_/g, ' ');
    out.push({ label: label[0].toUpperCase() + label.slice(1), region: key });
  }
  return out;
}

export function areaLabel(area: Area): string {
  if ('region' in area) {
    const l = area.region.replace(/_/g, ' ');
    return l[0].toUpperCase() + l.slice(1);
  }
  const cm = area.radius * 100;
  return `${cm < 10 ? cm.toFixed(1) : Math.round(cm)} cm area${area.symmetry ? ', both sides' : ''}`;
}

/** The card over the view: how to pick a part, or which part is being worked on. */
export function CloseUpBar({ clay, focus, share, symmetry, onPart, onShare, onRepick, onWhole }: {
  clay: Clay;
  focus: Area | null;
  share: number;
  symmetry: boolean;
  onPart(region: string): void;
  onShare(share: number): void;
  onRepick(): void;
  onWhole(): void;
}) {
  if (!focus) {
    const parts = partChoices(clay, symmetry);
    return (
      <section class="closeup-bar picking" aria-label="Close-up">
        <p><strong>Close-up:</strong> tap the part you want to work on, like a face, a hand or a lock of hair.</p>
        <AreaSize share={share} onShare={onShare} />
        {parts.length > 0 && (
          <div class="closeup-parts" role="group" aria-label="Or pick a body part">
            <span class="muted">Or:</span>
            {parts.map((p) => (
              <button key={p.region} data-guide={`part-${p.region.replace(/ /g, '-')}`} onClick={() => onPart(p.region)}>{p.label}</button>
            ))}
          </div>
        )}
      </section>
    );
  }
  return (
    <section class="closeup-bar" aria-label="Close-up">
      <div class="closeup-row">
        <span class="closeup-what"><strong>Working on:</strong> {areaLabel(focus)}</span>
        <button onClick={onRepick} data-guide="closeup-repick">Pick another</button>
        <button onClick={onWhole} data-guide="closeup-whole">Whole model</button>
      </div>
      {!('region' in focus) && <AreaSize share={share} onShare={onShare} />}
    </section>
  );
}

function AreaSize({ share, onShare }: { share: number; onShare(share: number): void }) {
  return (
    <label class="closeup-size">
      <span>Area size</span>
      <input
        type="range"
        min={AREA_MIN}
        max={AREA_MAX}
        step={0.005}
        value={share}
        aria-label="Area size"
        onInput={(e) => onShare(Number((e.target as HTMLInputElement).value))}
      />
    </label>
  );
}

/** How fine the clay is in the area, and whether small tools have enough of it. */
export function fineness(edge: number, radius: number): { text: string; coarse: boolean } {
  const mm = edge * 1000;
  const text = `Points ${mm < 1 ? mm.toFixed(2) : mm.toFixed(1)} mm apart`;
  return { text, coarse: edge > radius / 20 };
}

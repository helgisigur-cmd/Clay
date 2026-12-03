import type { Clay } from '../core/clay';
import { TEMPLATE_LABELS, TEMPLATE_NAMES, type TemplateName } from '../core/rig';

type Act = (fn: () => unknown, success?: string) => void;

const TEMPLATE_HINTS: Record<TemplateName | 'none', string> = {
  human: 'Two arms, two legs, a head. Godot bone names, so walk and run animations from Mixamo fit.',
  animal: 'Four legs, a neck and a tail.',
  prop: 'A body and a lid on a hinge at the back: crate lids, doors, chests.',
  none: 'Take the bones off; the model stays as it is.',
};

/** Pick a skeleton: Human, Four-legged animal, Simple prop, or None. */
export function TemplatePicker({ clay, act, onClose, onPicked }: { clay: Clay; act: Act; onClose?: () => void; onPicked(t: TemplateName | 'none'): void }) {
  const current = clay.model.rig?.template ?? null;
  const pick = (t: TemplateName | 'none') =>
    act(() => {
      // Characters are symmetric: mirror on, so moving one elbow moves both.
      if (t === 'human' || t === 'animal') clay.run('symmetry', { on: true });
      clay.run('bones.template', { template: t });
      if (t !== 'none' && t !== 'prop') clay.run('bones.fit');
      onPicked(t);
    }, t === 'none' ? 'Bones removed.' : `${TEMPLATE_LABELS[t]} skeleton placed. Drag the round handles onto the joints, then tap Auto-skin.`);
  return (
    <section class="panel template-picker" aria-label="Pick a skeleton">
      <header class="panel-head">
        <h2>{current ? 'Change the skeleton' : 'Pick a skeleton'}</h2>
        {onClose && <button class="close" onClick={onClose}>Close</button>}
      </header>
      <div class="template-grid">
        {[...TEMPLATE_NAMES, 'none' as const].map((t) => (
          <button key={t} data-guide={`template-${t}`} class={current === t ? 'on' : ''} onClick={() => pick(t)} disabled={t === 'none' && !current}>
            <TemplateIcon template={t} />
            <strong>{t === 'none' ? 'None' : TEMPLATE_LABELS[t]}</strong>
            <span class="muted">{TEMPLATE_HINTS[t]}</span>
          </button>
        ))}
      </div>
      {current && <p class="muted">Changing the skeleton starts the bones again; undo brings the old ones back.</p>}
    </section>
  );
}

function TemplateIcon({ template }: { template: TemplateName | 'none' }) {
  const common = { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round' as const, 'stroke-linejoin': 'round' as const };
  return (
    <svg viewBox="0 0 24 24" width="34" height="34" aria-hidden="true">
      <g {...common}>
        {template === 'human' && <><circle cx="12" cy="4.5" r="2" /><path d="M12 6.5v8M4 9h16M12 14.5l-3.5 7M12 14.5l3.5 7" /></>}
        {template === 'animal' && <><circle cx="19" cy="7" r="2" /><path d="M17.5 8.5L15 11H6l-3-2M6 11l-1 8M9 11l.5 8M15 11l-.5 8M17.5 11.5l1 7.5" /></>}
        {template === 'prop' && <><path d="M4 11h16v9H4z" /><path d="M4 11l3-6h13l-3 6" /><circle cx="18" cy="5" r="1.4" /></>}
        {template === 'none' && <><circle cx="12" cy="12" r="8" /><path d="M6.5 17.5l11-11" /></>}
      </g>
    </svg>
  );
}

/** The four steps of rigging, with the current one lit, along the bottom of the view. */
export function BoneSteps({ clay }: { clay: Clay }) {
  const rig = clay.model.rig;
  const labels = ['Pick a skeleton', 'Fit the joints', 'Auto-skin', 'Pose test'];
  // Where you are: no bones → 1; bones but no (fresh) skin → 2 and 3; skinned → 4.
  const now = !rig ? [0] : !rig.weights || rig.stale ? [1, 2] : [3];
  return (
    <ol class="bone-steps" aria-label="Rigging steps">
      {labels.map((label, i) => (
        <li key={label} class={now.includes(i) ? 'now' : i < now[0] ? 'done' : ''}>
          <span class="num">{i < now[0] ? '✓' : i + 1}</span>
          {label}
        </li>
      ))}
      {rig?.stale && <li class="warn">Joints moved: auto-skin again</li>}
    </ol>
  );
}

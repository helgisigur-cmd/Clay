import { useState } from 'preact/hooks';
import type { Clay } from '../core/clay';
import { MoodRow } from './ClaudePanels';
import {
  PATTERNS, PRESETS, PRESET_LABELS, PRESET_NAMES, WEAR_EFFECTS, WEAR_LABELS, isPresetName, type Pattern, type PresetName, type WearEffect,
} from '../core/mesh/paint';

type Act = (fn: () => unknown, success?: string) => void;

/**
 * The strip of material presets and the custom colour, along the bottom of
 * the view in the Paint workspace.
 */
export function Palette({ clay, paint, customColor, onPaint }: { clay: Clay; paint: string; customColor: string; onPaint(paint: string): void }) {
  const custom = isPresetName(paint) ? customColor : paint;
  return (
    <div class="palette" role="radiogroup" aria-label="Paint with">
      {PRESET_NAMES.map((name) => {
        const r = clay.recipe(name);
        return (
          <button
            key={name}
            role="radio"
            aria-checked={paint === name}
            class={`chip ${paint === name ? 'on' : ''}`}
            data-guide={`paint-${name}`}
            onClick={() => onPaint(name)}
            title={`${PRESET_LABELS[name]}: colour and shine in one`}
          >
            <span class="swatch" style={{ background: `linear-gradient(135deg, ${r.color} 0 45%, ${r.color2} 55% 100%)` }}>
              {r.metalness > 0.2 || r.roughness < 0.45 ? <span class="gloss" /> : null}
            </span>
            <span class="chip-label">{PRESET_LABELS[name]}</span>
          </button>
        );
      })}
      <label class={`chip custom ${isPresetName(paint) ? '' : 'on'}`} title="Any colour (keeps the surface's shine)">
        <span class="swatch" style={{ background: custom }} />
        <span class="chip-label">Colour</span>
        <input
          type="color"
          value={custom}
          aria-label="Pick any colour"
          onInput={(e) => onPaint((e.target as HTMLInputElement).value)}
          onClick={() => !isPresetName(paint) || onPaint(custom)}
        />
      </label>
    </div>
  );
}

const WEAR_HINTS: Record<WearEffect, string> = {
  dirt_in_cracks: 'Darkens hollows and the gaps between boards.',
  worn_edges: 'Lightens sharp edges where hands and ropes rub. Bare metal shows on rusty iron.',
  grime_from_below: 'Darkens and dampens the lower part, as if it stood in a wet hold.',
};

/** Smart wear: one-tap effects that read the model's shape. */
export function WearPanel({ clay, act, onClose }: { clay: Clay; act: Act; onClose(): void }) {
  const [amounts, setAmounts] = useState<Record<WearEffect, number>>({ dirt_in_cracks: 0.7, worn_edges: 0.5, grime_from_below: 0.6 });
  return (
    <section class="panel side-panel" aria-label="Smart wear">
      <header class="panel-head">
        <h2>Smart wear</h2>
        <button class="close" onClick={onClose}>Close</button>
      </header>
      <MoodRow clay={clay} act={act} />
      <p class="muted">Each one reads the model's shape. Apply them after the base colours; undo takes one back.</p>
      {WEAR_EFFECTS.map((effect) => (
        <div class="wear-row" key={effect}>
          <div class="wear-text">
            <strong>{WEAR_LABELS[effect]}</strong>
            <span class="muted">{WEAR_HINTS[effect]}</span>
          </div>
          <label class="range-row">
            <span>Amount {Math.round(amounts[effect] * 100)}%</span>
            <input
              type="range"
              min={0.05}
              max={1}
              step={0.05}
              value={amounts[effect]}
              onInput={(e) => setAmounts((a) => ({ ...a, [effect]: Number((e.target as HTMLInputElement).value) }))}
            />
          </label>
          <button
            class="primary-btn"
            data-guide={`wear-${effect}`}
            disabled={!clay.model.mesh}
            onClick={() => act(() => clay.run('paint.wear', { effect, amount: amounts[effect] }), `${WEAR_LABELS[effect]} applied.`)}
          >
            Apply
          </button>
        </div>
      ))}
    </section>
  );
}

/** Edit a preset's recipe: its two colours, pattern and shine. */
export function RecipePanel({ clay, preset, act, onClose }: { clay: Clay; preset: PresetName; act: Act; onClose(): void }) {
  const r = clay.recipe(preset);
  const edited = !!clay.project.settings.recipes?.[preset];
  const set = (field: string, value: unknown) => act(() => clay.run('paint.recipe', { preset, [field]: value }));
  return (
    <section class="panel side-panel" aria-label={`Material: ${PRESET_LABELS[preset]}`}>
      <header class="panel-head">
        <h2>Material: {PRESET_LABELS[preset]}</h2>
        <button class="close" onClick={onClose}>Close</button>
      </header>
      <p class="muted">Changes apply to what you paint next, in this project. Paint over a part again to update it.</p>
      <div class="recipe-colors">
        <label>
          <span>Colour</span>
          <input type="color" value={r.color} onChange={(e) => set('color', (e.target as HTMLInputElement).value)} />
        </label>
        <label>
          <span>Second colour</span>
          <input type="color" value={r.color2} onChange={(e) => set('color2', (e.target as HTMLInputElement).value)} />
        </label>
      </div>
      <label class="range-row">
        <span>Pattern</span>
        <select value={r.pattern} onChange={(e) => set('pattern', (e.target as HTMLSelectElement).value as Pattern)}>
          {PATTERNS.map((p) => <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)}</option>)}
        </select>
      </label>
      <label class="range-row">
        <span>Pattern size {Math.round(r.scale * 1000)} mm</span>
        <input type="range" min={0.002} max={0.1} step={0.001} value={r.scale} onChange={(e) => set('scale', Number((e.target as HTMLInputElement).value))} />
      </label>
      <label class="range-row">
        <span>Shine {Math.round((1 - r.roughness) * 100)}%</span>
        <input type="range" min={0} max={1} step={0.01} value={1 - r.roughness} onChange={(e) => set('roughness', Math.round((1 - Number((e.target as HTMLInputElement).value)) * 100) / 100)} />
      </label>
      <label class="range-row">
        <span>Metal {Math.round(r.metalness * 100)}%</span>
        <input type="range" min={0} max={1} step={0.01} value={r.metalness} onChange={(e) => set('metalness', Number((e.target as HTMLInputElement).value))} />
      </label>
      <div class="panel-actions">
        <button onClick={() => act(() => clay.run('paint.all', { preset }), `Whole model painted ${PRESET_LABELS[preset].toLowerCase()}.`)} disabled={!clay.model.mesh}>
          Paint whole model
        </button>
        <button onClick={() => act(() => clay.run('paint.recipe', { preset, reset: true }))} disabled={!edited}>
          Back to Clay's {PRESET_LABELS[preset].toLowerCase()}
        </button>
      </div>
      <p class="muted small">Clay's recipe: {PRESETS[preset].color} and {PRESETS[preset].color2}, {PRESETS[preset].pattern}.</p>
    </section>
  );
}

/** A short checklist for bringing the model into Godot with its colours. */
export function GodotTips({ onClose }: { onClose(): void }) {
  return (
    <section class="panel side-panel" aria-label="Godot tips">
      <header class="panel-head">
        <h2>Bringing it into Godot</h2>
        <button class="close" onClick={onClose}>Close</button>
      </header>
      <ol class="tips">
        <li><strong>Drop the .glb into your Godot project</strong>, for example in an <code>assets</code> folder. Godot imports it by itself.</li>
        <li><strong>Size and facing are already right:</strong> 1 unit is 1 metre, the model stands on its origin and its front faces +Z.</li>
        <li>
          <strong>Colours:</strong> Clay stores paint as vertex colours. Godot should show them straight away.
          If the model looks plain white or grey, open its material and under <em>Vertex Color</em> turn on <em>Use as Albedo</em>.
        </li>
        <li><strong>Shine:</strong> each Clay material becomes its own Godot material (like <code>earth_crate_wet_wood</code>) with its roughness and metalness.</li>
        <li>
          <strong>Changing a material in Godot:</strong> double-click the .glb to open <em>Advanced Import Settings</em>, pick the material
          and save it as an external file, so your changes survive the next export.
        </li>
        <li>
          <strong>Expressions</strong> arrive as the mesh's <em>blend shapes</em> (same names). Select the mesh: they are under Blend Shapes in the
          Inspector (0 to 1), and an AnimationPlayer can key them for talking and reactions.
        </li>
        <li><strong>Updating the model:</strong> Send to game again with the same name and replace the old file; Godot reimports it.</li>
        <li>
          <strong>Skeletons:</strong> a model with bones arrives as a <em>Skeleton3D</em> with the mesh under it. Bones need
          auto-skin first, or they are left out of the file.
        </li>
        <li>
          <strong>Ready for shared animations (characters):</strong> double-click the .glb, pick the <em>Skeleton3D</em>, and
          under <em>Retarget</em> set <em>Bone Map</em> to a new BoneMap with the <em>SkeletonProfileHumanoid</em> profile.
          Clay uses Godot's bone names, so every bone matches by itself (all green). Leave <em>Rest Fixer → Overwrite Axis</em> on,
          and turn on <em>Fix Silhouette</em> if your character's arms hang down. Click <em>Reimport</em>.
        </li>
        <li>
          <strong>Mixamo or library animations:</strong> import the animation file, give its skeleton the same BoneMap and profile,
          then save its animations as an <em>AnimationLibrary</em> and add that library to your character's AnimationPlayer.
        </li>
        <li><strong>Crate lids and doors:</strong> the Lid bone opens on its hinge; animate its rotation in an AnimationPlayer.</li>
      </ol>
    </section>
  );
}

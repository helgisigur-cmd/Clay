import { useEffect, useState } from 'preact/hooks';
import type { Clay } from '../core/clay';
import { EXPRESSION_STARTS, EXPRESSION_START_IDS, type ExpressionStart } from '../core/expressions';
import { ExpressionPic } from './Pictures';
import { EYE_REGIONS } from '../core/eyes';

type Act = (fn: () => unknown, success?: string) => void;

/** A free name: "Smile", then "Smile 2", "Smile 3"… */
function freeName(clay: Clay, base: string): string {
  const taken = new Set(clay.model.expressions.map((e) => e.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}

/**
 * Expressions (blend shapes): make one from a starting point, sculpt it with
 * the ordinary tools, try a mix with the sliders. The game gets them as
 * blend shapes it can animate.
 */
export function ExpressionsPanel({ clay, act, low = false, onSculpt, onClose }: {
  clay: Clay;
  act: Act;
  /** Sit lower, under the Close-up card. */
  low?: boolean;
  /** Called when an expression is opened for sculpting (the app switches to the sculpt tools). */
  onSculpt(): void;
  onClose(): void;
}) {
  const { expressions, editing, mesh } = clay.model;
  const hasEyes = clay.model.regions.has(EYE_REGIONS.left) || clay.model.regions.has(EYE_REGIONS.right);
  const mix = clay.expressionMix;
  const [renaming, setRenaming] = useState<{ name: string; to: string } | null>(null);
  // The preview is only a view: put the neutral face back when the panel closes.
  useEffect(() => () => clay.setExpressionMix(new Map()), [clay]);

  const setAmount = (name: string, w: number) => {
    const next = new Map(mix);
    next.set(name, w);
    clay.setExpressionMix(next);
  };
  const create = (start: ExpressionStart) => {
    const name = freeName(clay, EXPRESSION_STARTS[start].name);
    act(() => {
      clay.run('expression.new', { name, start });
      clay.setExpressionMix(new Map([[name, 1]]));
    }, `"${name}" made. Move its slider to see it, or Sculpt to shape it.`);
  };
  const sculpt = (name: string) => {
    act(() => clay.run('expression.edit', { name }));
    onSculpt();
  };
  const finishRename = () => {
    if (!renaming) return;
    const { name, to } = renaming;
    setRenaming(null);
    if (to.trim() && to.trim() !== name) act(() => clay.run('expression.rename', { name, to: to.trim() }));
  };

  return (
    <section class={`panel side-panel expressions-panel ${low ? 'low' : ''}`} aria-label="Expressions">
      <header class="panel-head">
        <h2>Expressions</h2>
        <button class="close" onClick={onClose}>Close</button>
      </header>
      {!mesh && <p class="muted">Start from a shape first.</p>}
      {editing ? (
        <div class="expr-editing">
          <p>
            Sculpting <strong>{editing}</strong>. Use Add, Carve, Grab and Smooth on the face; Reset area brings back the neutral face.
          </p>
          <button class="primary-btn" data-guide="expression-done" onClick={() => act(() => clay.run('expression.done'), `"${editing}" kept.`)}>
            Done
          </button>
        </div>
      ) : (
        mesh && (
          <>
            <p class="small muted">
              The same face, shaped another way: a smile, an open mouth, raised brows. In the game a slider mixes each one in,
              so a face can talk and react. Your model stays as it is.
            </p>
            {expressions.length > 0 && (
              <ul class="expr-list">
                {expressions.map((e) => (
                  <li key={e.name} class="expr-row">
                    {renaming?.name === e.name ? (
                      <input
                        class="expr-rename"
                        value={renaming.to}
                        maxLength={32}
                        aria-label="New name"
                        ref={(el) => el?.focus()}
                        onInput={(ev) => setRenaming({ name: e.name, to: (ev.target as HTMLInputElement).value })}
                        onKeyDown={(ev) => {
                          if (ev.key === 'Enter') finishRename();
                          if (ev.key === 'Escape') setRenaming(null);
                        }}
                        onBlur={finishRename}
                      />
                    ) : (
                      <strong>{e.name}</strong>
                    )}
                    <label class="range-row">
                      <span>{Math.round((mix.get(e.name) ?? 0) * 100)}%</span>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={mix.get(e.name) ?? 0}
                        aria-label={`Show ${e.name}`}
                        data-guide={`expr-slider-${e.name}`}
                        onInput={(ev) => setAmount(e.name, Number((ev.target as HTMLInputElement).value))}
                      />
                    </label>
                    <div class="expr-actions">
                      <button data-guide={`expr-sculpt-${e.name}`} onClick={() => sculpt(e.name)}>Sculpt</button>
                      <button onClick={() => setRenaming({ name: e.name, to: e.name })}>Rename</button>
                      <button onClick={() => act(() => clay.run('expression.delete', { name: e.name }), `"${e.name}" deleted. Undo brings it back.`)}>
                        Delete
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {mix.size > 0 && (
              <button class="expr-neutral" onClick={() => clay.setExpressionMix(new Map())}>Show the neutral face</button>
            )}
            <h3 class="expr-h">New expression</h3>
            <div class="expr-starts" role="group" aria-label="Start from">
              {EXPRESSION_START_IDS.filter((id) => !EXPRESSION_STARTS[id].eyes).map((id) => (
                <button key={id} data-guide={`expr-new-${id}`} title={EXPRESSION_STARTS[id].hint} onClick={() => create(id)}>
                  {EXPRESSION_STARTS[id].label}
                </button>
              ))}
            </div>
            <h3 class="expr-h">Eyes</h3>
            {hasEyes ? (
              <div class="expr-starts" role="group" aria-label="Eyes">
                {EXPRESSION_START_IDS.filter((id) => EXPRESSION_STARTS[id].eyes).map((id) => (
                  <button key={id} data-guide={`expr-new-${id}`} title={EXPRESSION_STARTS[id].hint} onClick={() => create(id)}>
                    {EXPRESSION_STARTS[id].label}
                  </button>
                ))}
              </div>
            ) : (
              <p class="small muted">
                Blink, Wink, Squint, Wide and Look need eyes that move. Put them in first: Body parts → Eyes.
              </p>
            )}
            <p class="small muted">
              Each start is made from where the face's eyes, nose and mouth are (the same rules as Proportions), so it is a rough
              first try. Tap Sculpt to make it yours.
            </p>
            <details class="guide-rules">
              <summary>Tips for good expressions</summary>
              <ExpressionPic />
              <ul class="rules">
                <li><strong>Sculpt the neutral face first.</strong> An expression stores how far each point moves; if you reshape the face a lot afterwards, make the expressions again.</li>
                <li><strong>Faces move in a few places:</strong> the brows, the eyelids, the cheeks and the mouth with the jaw. The nose, ears and skull stay still.</li>
                <li><strong>Eyes that move</strong> (Body parts → Eyes) add Blink, Wink, Squint, Wide and Look. The lids turn about the eye's centre, so they slide over the ball; Look turns the balls. In the game, eye bones (LeftEye, RightEye) can turn the eyes too.</li>
                <li><strong>A smile is in the cheeks too.</strong> The corners go up and back, the cheeks push up and the lower eyelids narrow.</li>
                <li><strong>For talking,</strong> a few mouth shapes are enough: Mouth open (A), Ee, Oo, plus closed lips for M, B and P (the neutral face).</li>
                <li><strong>Keep the sides even</strong> with Symmetry on; turn it off for a lopsided grin or one raised brow.</li>
                <li><strong>Blinking</strong> needs eyelids that are separate pieces from the eyeballs. That comes with body parts, later.</li>
                <li><strong>In Godot</strong> the expressions are the mesh's blend shapes: set them in the Inspector or animate them in an AnimationPlayer.</li>
              </ul>
            </details>
          </>
        )
      )}
    </section>
  );
}

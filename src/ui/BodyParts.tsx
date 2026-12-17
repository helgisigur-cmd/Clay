import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { Clay } from '../core/clay';
import { PART_REGIONS, PART_STYLES, type HandSide, type HandStyle, type HeadStyle } from '../core/parts';
import { FaceFrontPic, HandStylePic } from './Pictures';

type Act = (fn: () => unknown, success?: string) => void;
type Slot = 'head' | 'left' | 'right';

const SLOT_LABEL: Record<Slot, string> = { head: 'Head', left: 'Left hand', right: 'Right hand' };

/**
 * The character map: the figure's skeleton with places for ready-made parts.
 * Pick a place, pick a starting model, put it on; then work on that part
 * alone in Close-up.
 */
export function BodyPartsPanel({ clay, act, onWorkOn, onClose }: {
  clay: Clay;
  act: Act;
  /** Close in on a part in Close-up. */
  onWorkOn(region: string): void;
  onClose(): void;
}) {
  const { mesh, regions, expressions, shape } = clay.model;
  const [slot, setSlot] = useState<Slot>('head');
  const [headStyle, setHeadStyle] = useState<HeadStyle>('realistic');
  const [handStyle, setHandStyle] = useState<HandStyle>('relaxed');
  const [both, setBoth] = useState(true);
  const has = (s: Slot) => regions.has(s === 'head' ? PART_REGIONS.head : PART_REGIONS[s]);
  const region = slot === 'head' ? PART_REGIONS.head : PART_REGIONS[slot];

  const putOn = () => {
    if (slot === 'head') {
      act(() => clay.run('part.add', { part: 'head', style: headStyle }), `${PART_STYLES.head[headStyle].label} on. Tap Work on it to sculpt it close up.`);
    } else {
      const side: HandSide = both ? 'both' : slot;
      act(() => clay.run('part.add', { part: 'hand', style: handStyle, side }), `${side === 'both' ? 'Hands' : SLOT_LABEL[slot]} on. Tap Work on it to sculpt close up.`);
    }
  };

  const Spot = ({ id, children }: { id: Slot; children: ComponentChildren }) => (
    <g
      class={`map-spot ${slot === id ? 'on' : ''} ${has(id) ? 'done' : ''}`}
      role="button"
      tabIndex={0}
      aria-label={`${SLOT_LABEL[id]}${has(id) ? ' (has a new part)' : ''}`}
      aria-pressed={slot === id}
      data-guide={`map-${id}`}
      onClick={() => setSlot(id)}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setSlot(id)}
    >
      {children}
    </g>
  );

  return (
    <section class="panel side-panel bodyparts-panel" aria-label="Body parts">
      <header class="panel-head">
        <h2>Body parts</h2>
        <button class="close" onClick={onClose}>Close</button>
      </header>
      {!mesh || shape !== 'figure' ? (
        <p class="muted">Body parts go on a figure. Tap New shape, then Figure.</p>
      ) : (
        <>
          <p class="small muted">
            Tap a place on the map, pick a starting model and put it on. The old part is taken off at the neck or the wrist.
            Then work on that part on its own in Close-up.
          </p>
          <svg class="body-map" viewBox="0 0 220 200" role="group" aria-label="Character map">
            {/* The figure, seen from the front: its left hand is on your right. */}
            <g class="map-body" fill="none" stroke-linecap="round" stroke-linejoin="round">
              <path d="M110,52 L110,58 M78,66 L142,66 L136,120 L84,120 Z M84,120 L88,190 M136,120 L132,190 M78,66 L32,66 M142,66 L188,66" />
            </g>
            <Spot id="head">
              <circle cx="110" cy="32" r="20" />
              <text x="110" y="36" text-anchor="middle">Head</text>
            </Spot>
            <Spot id="right">
              <circle cx="22" cy="66" r="14" />
              <text x="22" y="96" text-anchor="middle">Right</text>
            </Spot>
            <Spot id="left">
              <circle cx="198" cy="66" r="14" />
              <text x="198" y="96" text-anchor="middle">Left</text>
            </Spot>
            <text class="map-later" x="110" y="150" text-anchor="middle">torso, feet: later</text>
          </svg>
          <p class="small muted map-note">Left and right are the character's own: its left hand is on your right.</p>

          <h3 class="part-h">{SLOT_LABEL[slot]}{has(slot) && <span class="part-on"> · new part on</span>}</h3>
          {slot === 'head' ? (
            <div class="part-choices" role="group" aria-label="Head">
              {(['realistic', 'cartoon'] as const).map((s) => (
                <button key={s} class={`part-choice ${headStyle === s ? 'on' : ''}`} aria-pressed={headStyle === s} data-guide={`part-head-${s}`} onClick={() => setHeadStyle(s)}>
                  <FaceFrontPic cartoon={s === 'cartoon'} />
                  <strong>{PART_STYLES.head[s].label}</strong>
                  <span class="small muted">{PART_STYLES.head[s].hint}</span>
                </button>
              ))}
            </div>
          ) : (
            <>
              <div class="part-choices" role="group" aria-label="Hand">
                {(['relaxed', 'open'] as const).map((s) => (
                  <button key={s} class={`part-choice ${handStyle === s ? 'on' : ''}`} aria-pressed={handStyle === s} data-guide={`part-hand-${s}`} onClick={() => setHandStyle(s)}>
                    <HandStylePic open={s === 'open'} />
                    <strong>{PART_STYLES.hand[s].label}</strong>
                    <span class="small muted">{PART_STYLES.hand[s].hint}</span>
                  </button>
                ))}
              </div>
              <label class="part-both">
                <input type="checkbox" checked={both} onChange={(e) => setBoth((e.target as HTMLInputElement).checked)} />
                Both hands, mirrored (keeps Mirror sculpting exact)
              </label>
            </>
          )}
          {slot === 'head' && expressions.length > 0 && (
            <p class="small warn">Your expressions belong to the old face, so a new head starts without them (Undo brings them back).</p>
          )}
          <div class="part-actions">
            <button class="primary-btn" data-guide="part-put-on" onClick={putOn}>
              {has(slot) ? 'Put on again (start over)' : 'Put on'}
            </button>
            <button data-guide="part-work-on" disabled={!has(slot)} onClick={() => onWorkOn(region)}>Work on it</button>
          </div>
          <details class="guide-rules">
            <summary>How parts join the body</summary>
            <ul class="rules">
              <li><strong>The new neck or wrist reaches into the body,</strong> so there is no hole. Where the two meet you can see a line: hide it under a collar, a scarf, cuffs or gloves, or paint over it.</li>
              <li><strong>Parts are sized from your figure:</strong> the head is as tall as the old one; a hand is about a tenth of the body's height, from the wrist to the tip of the middle finger.</li>
              <li><strong>With bones,</strong> parts go where the Head and Hand joints are, and the skin is set up again.</li>
              <li><strong>Each part becomes a region</strong> (head, left hand, right hand), so Close-up, Paint and Parts can pick it.</li>
            </ul>
          </details>
        </>
      )}
    </section>
  );
}

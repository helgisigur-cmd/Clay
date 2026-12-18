import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { Clay } from '../core/clay';
import { PART_REGIONS, PART_STYLES, type FootStyle, type HandSide, type HandStyle, type HeadStyle, type LimbStyle, type TorsoStyle } from '../core/parts';
import { FaceFrontPic, FootStylePic, HandStylePic, LimbStylePic, TorsoStylePic } from './Pictures';

type Act = (fn: () => unknown, success?: string) => void;
type Slot = 'head' | 'torso' | 'left' | 'right' | 'leftFoot' | 'rightFoot' | 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg';

const SLOT_LABEL: Record<Slot, string> = {
  head: 'Head', torso: 'Torso', left: 'Left hand', right: 'Right hand', leftFoot: 'Left foot', rightFoot: 'Right foot',
  leftArm: 'Left arm', rightArm: 'Right arm', leftLeg: 'Left leg', rightLeg: 'Right leg',
};
const isArm = (s: Slot): s is 'leftArm' | 'rightArm' => s === 'leftArm' || s === 'rightArm';
const isLeg = (s: Slot): s is 'leftLeg' | 'rightLeg' => s === 'leftLeg' || s === 'rightLeg';
const isLeftSide = (s: Slot) => s === 'left' || s === 'leftFoot' || s === 'leftArm' || s === 'leftLeg';
const isFoot = (s: Slot): s is 'leftFoot' | 'rightFoot' => s === 'leftFoot' || s === 'rightFoot';
const isHand = (s: Slot): s is 'left' | 'right' => s === 'left' || s === 'right';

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
  const [footStyle, setFootStyle] = useState<FootStyle>('bare');
  const [torsoStyle, setTorsoStyle] = useState<TorsoStyle>('masculine');
  const [armStyle, setArmStyle] = useState<LimbStyle>('lean');
  const [legStyle, setLegStyle] = useState<LimbStyle>('lean');
  const [both, setBoth] = useState(true);
  const [melting, setMelting] = useState(false);
  const anyPart = Object.values(PART_REGIONS).some((r) => regions.has(r));
  const melt = () => {
    setMelting(true);
    // Let the button show "Melting…" before the work starts.
    setTimeout(() => {
      act(() => clay.run('part.fuse'), 'Joins melted: the parts are one surface now.');
      setMelting(false);
    }, 60);
  };
  const has = (s: Slot) => regions.has(PART_REGIONS[s]);
  const region = PART_REGIONS[slot];

  const putOn = () => {
    if (slot === 'head') {
      act(() => clay.run('part.add', { part: 'head', style: headStyle }), `${PART_STYLES.head[headStyle].label} on. Tap Work on it to sculpt it close up.`);
    } else if (slot === 'torso') {
      act(() => clay.run('part.add', { part: 'torso', style: torsoStyle }), `${PART_STYLES.torso[torsoStyle].label} on. Tap Work on it to sculpt it close up.`);
    } else if (isArm(slot) || isLeg(slot)) {
      const part = isArm(slot) ? 'arm' : 'leg';
      const style = isArm(slot) ? armStyle : legStyle;
      const side: HandSide = both ? 'both' : isLeftSide(slot) ? 'left' : 'right';
      const what = side === 'both' ? (part === 'arm' ? 'Arms' : 'Legs') : SLOT_LABEL[slot];
      act(() => clay.run('part.add', { part, style, side }), `${what} on. Tap Work on it to sculpt close up.`);
    } else if (isFoot(slot)) {
      const side: HandSide = both ? 'both' : slot === 'leftFoot' ? 'left' : 'right';
      const what = footStyle === 'boot' ? (side === 'both' ? 'Boots' : 'Boot') : side === 'both' ? 'Feet' : SLOT_LABEL[slot];
      act(() => clay.run('part.add', { part: 'foot', style: footStyle, side }), `${what} on. Tap Work on it to sculpt close up.`);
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
            Tap a place on the map, pick a starting model and put it on. The old part is taken off where it joins the body.
            Then work on that part on its own in Close-up.
          </p>
          <svg class="body-map" viewBox="0 0 220 230" role="group" aria-label="Character map">
            {/* The figure, seen from the front: its left hand is on your right. */}
            <g class="map-body" fill="none" stroke-linecap="round" stroke-linejoin="round">
              <path d="M110,52 L110,58 M78,66 L142,66 M78,66 L32,66 M142,66 L188,66 M92,124 L90,192 M128,124 L130,192" />
            </g>
            <Spot id="rightArm">
              <rect class="hit" x="34" y="42" width="44" height="34" />
              <rect x="36" y="59" width="40" height="14" rx="7" />
              <text x="56" y="53" text-anchor="middle">Arm</text>
            </Spot>
            <Spot id="leftArm">
              <rect class="hit" x="142" y="42" width="44" height="34" />
              <rect x="144" y="59" width="40" height="14" rx="7" />
              <text x="164" y="53" text-anchor="middle">Arm</text>
            </Spot>
            <Spot id="rightLeg">
              <rect class="hit" x="54" y="130" width="46" height="58" />
              <rect x="83" y="130" width="15" height="58" rx="7.5" />
              <text x="66" y="162" text-anchor="middle">Leg</text>
            </Spot>
            <Spot id="leftLeg">
              <rect class="hit" x="120" y="130" width="46" height="58" />
              <rect x="122" y="130" width="15" height="58" rx="7.5" />
              <text x="154" y="162" text-anchor="middle">Leg</text>
            </Spot>
            <Spot id="torso">
              <path d="M80,62 L140,62 L134,126 L86,126 Z" />
              <text x="110" y="98" text-anchor="middle">Torso</text>
            </Spot>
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
            <Spot id="rightFoot">
              <circle cx="88" cy="204" r="13" />
              <text x="60" y="208" text-anchor="middle">Right</text>
            </Spot>
            <Spot id="leftFoot">
              <circle cx="132" cy="204" r="13" />
              <text x="160" y="208" text-anchor="middle">Left</text>
            </Spot>
          </svg>
          <p class="small muted map-note">Left and right are the character's own: its left hand is on your right.</p>

          <h3 class="part-h">{SLOT_LABEL[slot]}{has(slot) && <span class="part-on"> · new part on</span>}</h3>
          {slot === 'head' && (
            <div class="part-choices" role="group" aria-label="Head">
              {(['realistic', 'cartoon'] as const).map((s) => (
                <button key={s} class={`part-choice ${headStyle === s ? 'on' : ''}`} aria-pressed={headStyle === s} data-guide={`part-head-${s}`} onClick={() => setHeadStyle(s)}>
                  <FaceFrontPic cartoon={s === 'cartoon'} />
                  <strong>{PART_STYLES.head[s].label}</strong>
                  <span class="small muted">{PART_STYLES.head[s].hint}</span>
                </button>
              ))}
            </div>
          )}
          {slot === 'torso' && (
            <div class="part-choices" role="group" aria-label="Torso">
              {(['masculine', 'feminine'] as const).map((s) => (
                <button key={s} class={`part-choice ${torsoStyle === s ? 'on' : ''}`} aria-pressed={torsoStyle === s} data-guide={`part-torso-${s}`} onClick={() => setTorsoStyle(s)}>
                  <TorsoStylePic curvy={s === 'feminine'} />
                  <strong>{PART_STYLES.torso[s].label}</strong>
                  <span class="small muted">{PART_STYLES.torso[s].hint}</span>
                </button>
              ))}
            </div>
          )}
          {isHand(slot) && (
            <div class="part-choices" role="group" aria-label="Hand">
              {(['relaxed', 'open'] as const).map((s) => (
                <button key={s} class={`part-choice ${handStyle === s ? 'on' : ''}`} aria-pressed={handStyle === s} data-guide={`part-hand-${s}`} onClick={() => setHandStyle(s)}>
                  <HandStylePic open={s === 'open'} />
                  <strong>{PART_STYLES.hand[s].label}</strong>
                  <span class="small muted">{PART_STYLES.hand[s].hint}</span>
                </button>
              ))}
            </div>
          )}
          {isFoot(slot) && (
            <div class="part-choices" role="group" aria-label="Foot">
              {(['bare', 'boot'] as const).map((s) => (
                <button key={s} class={`part-choice ${footStyle === s ? 'on' : ''}`} aria-pressed={footStyle === s} data-guide={`part-foot-${s}`} onClick={() => setFootStyle(s)}>
                  <FootStylePic boot={s === 'boot'} />
                  <strong>{PART_STYLES.foot[s].label}</strong>
                  <span class="small muted">{PART_STYLES.foot[s].hint}</span>
                </button>
              ))}
            </div>
          )}
          {(isArm(slot) || isLeg(slot)) && (
            <div class="part-choices" role="group" aria-label={isArm(slot) ? 'Arm' : 'Leg'}>
              {(['lean', 'strong'] as const).map((s) => {
                const leg = isLeg(slot);
                const on = (leg ? legStyle : armStyle) === s;
                return (
                  <button key={s} class={`part-choice ${on ? 'on' : ''}`} aria-pressed={on} data-guide={`part-${leg ? 'leg' : 'arm'}-${s}`} onClick={() => (leg ? setLegStyle : setArmStyle)(s)}>
                    <LimbStylePic leg={leg} strong={s === 'strong'} />
                    <strong>{PART_STYLES[leg ? 'leg' : 'arm'][s].label}</strong>
                    <span class="small muted">{PART_STYLES[leg ? 'leg' : 'arm'][s].hint}</span>
                  </button>
                );
              })}
            </div>
          )}
          {slot !== 'head' && slot !== 'torso' ? (
            <label class="part-both">
              <input type="checkbox" checked={both} onChange={(e) => setBoth((e.target as HTMLInputElement).checked)} />
              Both {isFoot(slot) ? 'feet' : isArm(slot) ? 'arms' : isLeg(slot) ? 'legs' : 'hands'}, mirrored (keeps Mirror sculpting exact)
            </label>
          ) : null}
          {(isArm(slot) || isLeg(slot)) && (
            <p class="small muted">
              {isArm(slot) ? 'From the shoulder to the wrist; the arms must be held out (a T-pose).' : 'From the hip to just above the ankle.'} Put
              {isArm(slot) ? ' arms on before hands' : ' legs on before feet'}: the {isArm(slot) ? 'hands' : 'feet'} then fit the new {isArm(slot) ? 'wrists' : 'ankles'}.
              A {isArm(slot) ? 'hand' : 'foot'} that is already on is narrowed to fit.
            </p>
          )}
          {slot === 'torso' && <p class="small muted">The arms must be held out (a T-pose), as the Figure starts.</p>}
          {slot === 'head' && expressions.length > 0 && (
            <p class="small warn">Your expressions belong to the old face, so a new head starts without them (Undo brings them back).</p>
          )}
          <div class="part-actions">
            <button class="primary-btn" data-guide="part-put-on" onClick={putOn}>
              {has(slot) ? 'Put on again (start over)' : 'Put on'}
            </button>
            <button data-guide="part-work-on" disabled={!has(slot)} onClick={() => onWorkOn(region)}>Work on it</button>
          </div>
          <div class="part-melt">
            <h3 class="part-h">Melt the joins</h3>
            <p class="small muted">
              Where parts meet the body you can see a line. Melt joins turns them into one surface: the lines melt away and the
              rest stays as it is. You can still put a part on again afterwards.
            </p>
            <button data-guide="part-fuse" disabled={melting || !anyPart} onClick={melt}>
              {melting ? 'Melting… (a few seconds)' : 'Melt joins'}
            </button>
          </div>
          <details class="guide-rules">
            <summary>How parts join the body</summary>
            <ul class="rules">
              <li><strong>The new part reaches into the body,</strong> so there is no hole. Where the two meet you can see a line: tap Melt joins, or hide it under a collar, cuffs, gloves, a belt, trousers or boots.</li>
              <li><strong>Melting</strong> takes away the hidden inside of the joins and rebuilds a band about two centimetres wide around each, smoothed most at the join itself. Paint, regions, expressions and skin come along.</li>
              <li><strong>Parts are sized from your figure:</strong> the head is as tall as the old one; a hand is about a tenth of the body's height and a foot about a sixth (15%); the torso fits between the neck, shoulders and hips you have.</li>
              <li><strong>A torso cuts at five places:</strong> the neck where it is narrowest, both arms near the shoulder and both legs near the hip. Put the torso on first if you can; parts put on later go on top of it just the same.</li>
              <li><strong>With bones,</strong> parts go where the joints are, and the skin is set up again.</li>
              <li><strong>Each part becomes a region</strong> (head, torso, left hand, left foot …), so Close-up, Paint and Parts can pick it.</li>
            </ul>
          </details>
        </>
      )}
    </section>
  );
}

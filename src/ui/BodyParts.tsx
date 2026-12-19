import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { Clay, ScreenshotView } from '../core/clay';
import { PART_FILE_EXTENSION, parsePartFile, partFileText, type LibraryKind } from '../core/library';
import { EAR_REGIONS, NOSE_REGION, featureBox } from '../core/features';
import { EYE_REGIONS, IRIS_COLOURS, IRIS_NAMES, type IrisName } from '../core/eyes';
import {
  PART_REGIONS, PART_STYLES, type FootStyle, type HandSide, type HandStyle, type HeadStyle, type LimbStyle, type TorsoStyle,
} from '../core/parts';
import { slugify } from '../core/project';
import { deliverFile, pickTextFile } from './files';
import { FaceFrontPic, FootStylePic, HandStylePic, LimbStylePic, TorsoStylePic } from './Pictures';

type Act = (fn: () => unknown, success?: string) => void;
type Slot = 'head' | 'eyes' | 'nose' | 'leftEar' | 'rightEar' | 'torso' | 'left' | 'right' | 'leftFoot' | 'rightFoot' | 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg';

const SLOT_LABEL: Record<Slot, string> = {
  head: 'Head', eyes: 'Eyes', nose: 'Nose', leftEar: 'Left ear', rightEar: 'Right ear', torso: 'Torso', left: 'Left hand', right: 'Right hand', leftFoot: 'Left foot', rightFoot: 'Right foot',
  leftArm: 'Left arm', rightArm: 'Right arm', leftLeg: 'Left leg', rightLeg: 'Right leg',
};
const isArm = (s: Slot): s is 'leftArm' | 'rightArm' => s === 'leftArm' || s === 'rightArm';
const isLeg = (s: Slot): s is 'leftLeg' | 'rightLeg' => s === 'leftLeg' || s === 'rightLeg';
const isLeftSide = (s: Slot) => s === 'left' || s === 'leftFoot' || s === 'leftArm' || s === 'leftLeg' || s === 'leftEar';
const isEar = (s: Slot): s is 'leftEar' | 'rightEar' => s === 'leftEar' || s === 'rightEar';
/** Slots that only take saved shapes (no ready-made ones): the nose and the ears. */
const onlyMine = (s: Slot) => s === 'nose' || isEar(s);
const isFoot = (s: Slot): s is 'leftFoot' | 'rightFoot' => s === 'leftFoot' || s === 'rightFoot';
const isHand = (s: Slot): s is 'left' | 'right' => s === 'left' || s === 'right';
const kindOf = (s: Slot): LibraryKind =>
  s === 'nose' ? 'nose' : isEar(s) ? 'ear' : s === 'head' ? 'head' : s === 'torso' ? 'torso' : isHand(s) ? 'hand' : isFoot(s) ? 'foot' : isArm(s) ? 'arm' : 'leg';
const slotFor = (k: LibraryKind): Slot =>
  k === 'nose' ? 'nose' : k === 'ear' ? 'leftEar' : k === 'head' ? 'head' : k === 'torso' ? 'torso' : k === 'hand' ? 'left' : k === 'foot' ? 'leftFoot' : k === 'arm' ? 'leftArm' : 'leftLeg';
const KIND_WORD: Record<LibraryKind, [string, string]> = {
  head: ['head', 'heads'], nose: ['nose', 'noses'], ear: ['ear', 'ears'], torso: ['torso', 'torsos'], hand: ['hand', 'hands'], foot: ['foot', 'feet'], arm: ['arm', 'arms'], leg: ['leg', 'legs'],
};
/** Parts with no side. */
const sideless = (k: LibraryKind) => k === 'head' || k === 'torso' || k === 'nose';
const regionOf = (s: Slot): string => (s === 'eyes' ? EYE_REGIONS.left : s === 'nose' ? NOSE_REGION : s === 'leftEar' ? EAR_REGIONS.left : s === 'rightEar' ? EAR_REGIONS.right : PART_REGIONS[s]);
/** The side a part's picture is taken from: the face from the front, a hand from above, a foot from its side. */
const PICTURE_VIEW: Record<LibraryKind, ScreenshotView> = { head: 'three_quarter', nose: 'three_quarter', ear: 'left', torso: 'front', hand: 'top', foot: 'left', arm: 'front', leg: 'front' };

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
  const [iris, setIris] = useState<IrisName>('brown');
  const [melting, setMelting] = useState(false);
  /** A nose or ears take a moment to go on: the button says so meanwhile. */
  const [placing, setPlacing] = useState(false);
  /** A saved part picked instead of a ready-made one. */
  const [chosen, setChosen] = useState<string | null>(null);
  /** The name being typed for a part to save, or null. */
  const [naming, setNaming] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const bump = () => setTick((n) => n + 1);
  const anyPart = Object.values(PART_REGIONS).some((r) => regions.has(r));
  const melt = () => {
    setMelting(true);
    // Let the button show "Melting…" before the work starts.
    setTimeout(() => {
      act(() => clay.run('part.fuse'), 'Joins melted: the parts are one surface now.');
      setMelting(false);
    }, 60);
  };
  const has = (s: Slot) => regions.has(regionOf(s));
  const region = regionOf(slot);
  const kind = kindOf(slot);
  const [one, many] = KIND_WORD[kind];
  const mine = clay.library.list().filter((e) => e.kind === kind);
  const picked = chosen ? clay.library.get(chosen) ?? null : null;
  const pick = (s: Slot) => {
    setSlot(s);
    if (kindOf(s) !== kind) setChosen(null);
    setNaming(null);
  };

  const putOn = () => {
    if (picked?.kind === 'nose' || picked?.kind === 'ear') {
      const name = picked.name, ear = picked.kind === 'ear';
      const side: HandSide | undefined = ear ? (both ? 'both' : isLeftSide(slot) ? 'left' : 'right') : undefined;
      setPlacing(true);
      setTimeout(() => {
        act(
          () => clay.run('part.add', { saved: name, ...(side ? { side } : {}) }),
          ear ? `${name} on. Tap Work on it to shape it close up, or carve the space behind it.` : `${name} on. Tap Work on it to shape it close up, or sculpt the nostrils.`,
        );
        setPlacing(false);
      }, 60);
    } else if (picked) {
      const side: HandSide | undefined = sideless(kind) ? undefined : both ? 'both' : isLeftSide(slot) ? 'left' : 'right';
      act(() => clay.run('part.add', { saved: picked.name, ...(side ? { side } : {}) }), `${picked.name} on. Tap Melt joins when all your parts are on.`);
    } else if (onlyMine(slot) || slot === 'eyes') {
      return;
    } else if (slot === 'head') {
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
      const side: HandSide = both ? 'both' : (slot as 'left' | 'right');
      act(() => clay.run('part.add', { part: 'hand', style: handStyle, side }), `${side === 'both' ? 'Hands' : SLOT_LABEL[slot]} on. Tap Work on it to sculpt close up.`);
    }
  };

  const startSaving = () => {
    let name = `My ${one}`;
    for (let i = 2; clay.library.get(name); i++) name = `My ${one} ${i}`;
    setNaming(name);
  };
  const save = () => {
    const name = (naming ?? '').trim();
    const side = isLeftSide(slot) || sideless(kind) ? 'left' : 'right';
    let ok = false;
    act(() => {
      clay.run('part.save', { part: kind, name, ...(sideless(kind) ? {} : { side }) });
      ok = true;
    }, `Saved "${name}" to your parts. It can go on any ${kind === 'nose' || kind === 'ear' ? 'head' : 'figure'} now.`);
    if (!ok) return;
    setNaming(null);
    setChosen(name);
    bump();
    // A picture for its card: the part close up, if it is a region (a nose: the middle of the face; an ear: its side of the head).
    const box = (kind === 'nose' || kind === 'ear') && mesh
      ? featureBox(mesh, clay.model.rig, regions.get(PART_REGIONS.head) ?? null, kind, side)
      : regions.has(region) ? clay.areaInfo({ region }).box : null;
    if (clay.view && box) {
      const view = (kind === 'foot' || kind === 'ear') && !isLeftSide(slot) ? 'right' : PICTURE_VIEW[kind];
      clay.view.screenshot(view, 192, box).then((picture) => {
        const entry = clay.library.get(name);
        if (entry) clay.library.put({ ...entry, picture });
        bump();
      }).catch(() => undefined);
    }
  };
  const forget = (name: string) => {
    if (!confirm(`Take "${name}" out of your parts? Figures it is on keep it.`)) return;
    act(() => clay.run('part.forget', { name }), `"${name}" is out of your parts.`);
    setChosen(null);
    bump();
  };
  const share = (name: string) => {
    const entry = clay.library.get(name);
    if (entry) void deliverFile(`${slugify(name) || 'part'}${PART_FILE_EXTENSION}`, partFileText(entry), 'application/json');
  };
  const addFromFile = async () => {
    const file = await pickTextFile(`${PART_FILE_EXTENSION},application/json`);
    if (!file) return;
    act(() => {
      const entry = parsePartFile(file.text);
      let name = entry.name;
      for (let i = 2; clay.library.get(name); i++) name = `${entry.name} ${i}`;
      clay.library.put({ ...entry, name });
      setSlot(slotFor(entry.kind));
      setChosen(name);
      bump();
    }, 'Part added to your parts.');
  };

  const Spot = ({ id, children }: { id: Slot; children: ComponentChildren }) => (
    <g
      class={`map-spot ${slot === id ? 'on' : ''} ${has(id) ? 'done' : ''}`}
      role="button"
      tabIndex={0}
      aria-label={`${SLOT_LABEL[id]}${has(id) ? ' (has a new part)' : ''}`}
      aria-pressed={slot === id}
      data-guide={`map-${id}`}
      onClick={() => pick(id)}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && pick(id)}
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
              <text x="110" y="22" text-anchor="middle">Head</text>
            </Spot>
            <Spot id="eyes">
              <rect class="hit" x="96" y="25" width="28" height="8" />
              <circle cx="103" cy="29.5" r="2.6" />
              <circle cx="117" cy="29.5" r="2.6" />
            </Spot>
            <Spot id="nose">
              <rect class="hit" x="100" y="33" width="20" height="16" />
              <path d="M110,34 L115,43 L105,43 Z" />
            </Spot>
            <Spot id="rightEar">
              <rect class="hit" x="78" y="22" width="15" height="22" />
              <ellipse cx="88" cy="33" rx="3.5" ry="7" />
            </Spot>
            <Spot id="leftEar">
              <rect class="hit" x="127" y="22" width="15" height="22" />
              <ellipse cx="132" cy="33" rx="3.5" ry="7" />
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

          <h3 class="part-h">{SLOT_LABEL[slot]}{has(slot) && <span class="part-on"> · {slot === 'eyes' ? 'eyes in' : 'new part on'}</span>}</h3>
          {slot === 'eyes' ? (
            <div class="eyes-part">
              <p class="small muted">
                Eyes that move: lids are shaped round each eye and a loose, glossy eyeball goes in each socket. Then they can
                blink, wink and look around (Expressions → Eyes), and a human skeleton gets eye bones for the game.
              </p>
              <div class="iris-row" role="group" aria-label="Iris colour">
                {IRIS_NAMES.map((n) => (
                  <button key={n} class={`iris-choice ${iris === n ? 'on' : ''}`} aria-pressed={iris === n} data-guide={`iris-${n}`} onClick={() => setIris(n)}>
                    <span class="iris-dot" style={{ background: IRIS_COLOURS[n] }} aria-hidden="true" />
                    {n[0].toUpperCase() + n.slice(1)}
                  </button>
                ))}
              </div>
              <p class="small muted">
                {has('eyes')
                  ? 'The eyes are in. Pick another colour and tap Change the iris colour; the shape stays.'
                  : 'Round eyes already sculpted in the sockets are used (the ready-made heads have them). On a plain head the eyes go where the proportion rules put them. Undo takes them out again.'}
              </p>
              <div class="part-actions">
                <button
                  class="primary-btn"
                  data-guide="eyes-add"
                  disabled={placing}
                  onClick={() => {
                    const again = has('eyes');
                    setPlacing(true);
                    setTimeout(() => {
                      act(
                        () => clay.run('eyes.add', { iris }),
                        again ? 'Iris colour changed.' : 'Eyes in. Open Expressions to make them blink or look around.',
                      );
                      setPlacing(false);
                    }, 60);
                  }}
                >
                  {placing ? 'Putting in… (a moment)' : has('eyes') ? 'Change the iris colour' : 'Put in eyes'}
                </button>
                <button data-guide="part-work-on" disabled={!has('eyes')} onClick={() => onWorkOn(EYE_REGIONS.left)}>Work on it</button>
              </div>
            </div>
          ) : (
          <>
          {slot === 'head' && (
            <div class="part-choices" role="group" aria-label="Head">
              {(['realistic', 'cartoon'] as const).map((s) => (
                <button key={s} class={`part-choice ${!picked && headStyle === s ? 'on' : ''}`} aria-pressed={!picked && headStyle === s} data-guide={`part-head-${s}`} onClick={() => { setHeadStyle(s); setChosen(null); }}>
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
                <button key={s} class={`part-choice ${!picked && torsoStyle === s ? 'on' : ''}`} aria-pressed={!picked && torsoStyle === s} data-guide={`part-torso-${s}`} onClick={() => { setTorsoStyle(s); setChosen(null); }}>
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
                <button key={s} class={`part-choice ${!picked && handStyle === s ? 'on' : ''}`} aria-pressed={!picked && handStyle === s} data-guide={`part-hand-${s}`} onClick={() => { setHandStyle(s); setChosen(null); }}>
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
                <button key={s} class={`part-choice ${!picked && footStyle === s ? 'on' : ''}`} aria-pressed={!picked && footStyle === s} data-guide={`part-foot-${s}`} onClick={() => { setFootStyle(s); setChosen(null); }}>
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
                const on = !picked && (leg ? legStyle : armStyle) === s;
                return (
                  <button key={s} class={`part-choice ${on ? 'on' : ''}`} aria-pressed={on} data-guide={`part-${leg ? 'leg' : 'arm'}-${s}`} onClick={() => { (leg ? setLegStyle : setArmStyle)(s); setChosen(null); }}>
                    <LimbStylePic leg={leg} strong={s === 'strong'} />
                    <strong>{PART_STYLES[leg ? 'leg' : 'arm'][s].label}</strong>
                    <span class="small muted">{PART_STYLES[leg ? 'leg' : 'arm'][s].hint}</span>
                  </button>
                );
              })}
            </div>
          )}
          <div class="my-parts" data-guide="my-parts">
            <h3 class="part-h">Your {many}</h3>
            {mine.length ? (
              <div class="part-choices" role="group" aria-label={`Your ${many}`}>
                {mine.map((e) => (
                  <button
                    key={e.name}
                    class={`part-choice mine ${chosen === e.name ? 'on' : ''}`}
                    aria-pressed={chosen === e.name}
                    data-guide={`my-part-${slugify(e.name)}`}
                    onClick={() => setChosen(e.name)}
                  >
                    {e.picture ? <img src={e.picture} alt="" /> : <span class="mine-blank" aria-hidden="true">{one}</span>}
                    <strong>{e.name}</strong>
                    {e.expressions.length > 0 && <span class="small muted">with {e.expressions.join(', ')}</span>}
                  </button>
                ))}
              </div>
            ) : (
              <p class="small muted">
                {kind === 'nose'
                  ? 'None yet. Sculpt a nose on a face you like, then save it here: it can go on any head, in the same place on the face, sized to fit.'
                  : kind === 'ear'
                    ? 'None yet. Sculpt an ear on a head you like, then save it here: it can go on any head, where its old ear was, sized to fit, and mirrored for the other side.'
                    : `None yet. Sculpt a ${one} you like, then save it here: it can go on any figure, sized to fit, and mirrored for the other side.`}
              </p>
            )}
            {picked && (
              <div class="mine-actions">
                <button onClick={() => share(picked.name)}>Save as file</button>
                <button onClick={() => forget(picked.name)}>Forget</button>
              </div>
            )}
            {naming === null ? (
              <div class="mine-actions">
                <button data-guide="part-save" onClick={startSaving}>Save this {one} to your parts…</button>
                <button onClick={() => void addFromFile()}>Add from file…</button>
              </div>
            ) : (
              <form class="mine-name" onSubmit={(ev) => { ev.preventDefault(); save(); }}>
                <label class="small" for="part-name">Name for this {one}</label>
                <input
                  id="part-name"
                  data-guide="part-save-name"
                  value={naming}
                  maxLength={40}
                  onInput={(ev) => setNaming((ev.target as HTMLInputElement).value)}
                />
                <div class="mine-actions">
                  <button type="submit" class="primary-btn" data-guide="part-save-ok" disabled={!naming.trim()}>Save</button>
                  <button type="button" onClick={() => setNaming(null)}>Cancel</button>
                </div>
              </form>
            )}
          </div>
          {!sideless(kind) ? (
            <label class="part-both">
              <input type="checkbox" checked={both} onChange={(e) => setBoth((e.target as HTMLInputElement).checked)} />
              Both {isFoot(slot) ? 'feet' : isArm(slot) ? 'arms' : isLeg(slot) ? 'legs' : isEar(slot) ? 'ears' : 'hands'}, mirrored (keeps Mirror sculpting exact)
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
          {slot === 'nose' && (
            <p class="small muted">
              A nose is kept as its shape on the face, without paint. Put on, it takes the place of the face's own nose, in the
              classic spot (from between the eyes to a third of the way up from the chin), sized to the head; the rest of the face stays.
              What is hidden under the tip is not kept: sculpt the nostrils after.
            </p>
          )}
          {isEar(slot) && (
            <p class="small muted">
              An ear is kept as its shape on the side of the head, seen from the side, without paint. Put on, it takes the place of
              the head's own ear, where its middle was (on a head without ears: where it was on its own head), sized to the head;
              the rest of the head stays. The gap behind the ear is not kept: carve it after, close up.
            </p>
          )}
          {slot === 'head' && expressions.length > 0 && !picked?.expressions.length && (
            <p class="small warn">Your expressions belong to the old face, so a new head starts without them (Undo brings them back).</p>
          )}
          {picked && picked.kind === 'head' && picked.expressions.length > 0 && (
            <p class="small muted">This head brings its own expressions: {picked.expressions.join(', ')}.</p>
          )}
          <div class="part-actions">
            <button class="primary-btn" data-guide="part-put-on" disabled={placing || (onlyMine(slot) && !picked)} onClick={putOn}>
              {placing ? 'Putting on… (a moment)' : picked ? `Put on ${picked.name}` : onlyMine(slot) ? `Pick ${slot === 'nose' ? 'a nose' : 'an ear'} to put on` : has(slot) ? 'Put on again (start over)' : 'Put on'}
            </button>
            <button data-guide="part-work-on" disabled={!has(slot)} onClick={() => onWorkOn(region)}>Work on it</button>
          </div>
          </>
          )}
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
              <li><strong>Your own parts</strong> are kept as they sit in their place (from the chin, the wrist, the hip …) and in its size, so on another figure they land in the same place and grow or shrink with it. Where they join, they are fitted to the new body; melt the joins after. They keep their paint, and a head its expressions.</li>
              <li><strong>A nose</strong> is kept as its shape: how far it stands out from the face around it, measured in head sizes. On another head it lands in the same spot and the face there takes its shape, fading out towards the cheeks, eyes and mouth.</li>
              <li><strong>An ear</strong> is kept the same way, seen from the side: how far it stands out from the head around it. On another head it takes the old ear's place, centred where the old one was, and a right ear is the left one mirrored.</li>
              <li><strong>Eyes</strong> are loose balls in the sockets, kept out of Melt joins so they can still turn. A new head takes the old eyes away; put new ones in after.</li>
              <li><strong>Your parts stay on this device.</strong> To move one to another device, use Save as file there and Add from file here. A project with a saved part on it opens anywhere, with or without your parts.</li>
            </ul>
          </details>
        </>
      )}
    </section>
  );
}

import type { ComponentChildren } from 'preact';

/**
 * Small teaching pictures (drawn in SVG, so they stay sharp and light).
 * Lines in the clay colour are the form; yellow lines are guides; blue is
 * where something goes.
 */

const GUIDE = '#ffd166';
const BLUE = '#7cc4ff';
const FORM = 'currentColor';

function Pic({ label, w = 200, h = 240, children, caption }: { label: string; w?: number; h?: number; children: ComponentChildren; caption?: string }) {
  return (
    <figure class="pic">
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label}>
        {children}
      </svg>
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

function Label({ x, y, children, anchor = 'end' }: { x: number; y: number; children: string; anchor?: 'start' | 'end' | 'middle' }) {
  return (
    <text x={x} y={y} fill={GUIDE} font-size="10" text-anchor={anchor} dominant-baseline="middle">
      {children}
    </text>
  );
}

/** Front of a head with the classic proportions: thirds, eyes halfway, five eyes across. */
export function FaceFrontPic({ cartoon = false }: { cartoon?: boolean }) {
  // Head from y=20 (crown) to y=220 (chin), 150 wide.
  const at = (f: number) => 220 - f * 200;
  const lv = cartoon
    ? { hair: 0.8, brow: 0.52, eyes: 0.42, nose: 0.3, mouth: 0.21 }
    : { hair: 6 / 7, brow: 4 / 7, eyes: 0.5, nose: 2 / 7, mouth: 4 / 21 };
  const ew = cartoon ? 150 / 3.6 : 30;
  const lines: [string, number][] = [['Hairline', lv.hair], ['Brow', lv.brow], ['Eyes', lv.eyes], ['Nose', lv.nose], ['Mouth', lv.mouth]];
  return (
    <Pic label={cartoon ? 'A cartoon face: big forehead, low big eyes' : 'A face in proportion: eyes halfway down, the face in thirds, five eyes across'} w={230}>
      <g transform="translate(30 0)">
        <path d="M100,20 C150,20 175,60 175,110 C175,160 160,190 130,210 Q115,220 100,220 Q85,220 70,210 C40,190 25,160 25,110 C25,60 50,20 100,20 Z" fill="none" stroke={FORM} stroke-width="2" />
        <line x1="100" y1="18" x2="100" y2="222" stroke={GUIDE} stroke-width="1" stroke-dasharray="3 3" />
        {lines.map(([name, f]) => (
          <g key={name}>
            <line x1="22" x2="178" y1={at(f)} y2={at(f)} stroke={GUIDE} stroke-width="1.2" />
            <Label x={18} y={at(f)}>{name}</Label>
          </g>
        ))}
        {/* Five eyes across: four ticks between them. */}
        {[-1.5, -0.5, 0.5, 1.5].map((k) => (
          <line key={k} x1={100 + k * ew} x2={100 + k * ew} y1={at(lv.eyes) - 7} y2={at(lv.eyes) + 7} stroke={GUIDE} stroke-width="1" />
        ))}
        {[-1, 1].map((s) => (
          <g key={s}>
            <ellipse cx={100 + s * ew} cy={at(lv.eyes)} rx={ew * 0.45} ry={ew * (cartoon ? 0.4 : 0.2)} fill="none" stroke={BLUE} stroke-width="1.8" />
            <circle cx={100 + s * ew} cy={at(lv.eyes)} r={ew * (cartoon ? 0.18 : 0.1)} fill={BLUE} />
            {/* Ears: brow to the bottom of the nose. */}
            <path
              d={`M${100 + s * 75},${at(lv.brow)} q${s * 14},-4 ${s * 14},${(at(lv.nose) - at(lv.brow)) * 0.45} q0,${(at(lv.nose) - at(lv.brow)) * 0.55} ${-s * 12},${(at(lv.nose) - at(lv.brow)) * 0.6}`}
              fill="none"
              stroke={BLUE}
              stroke-width="1.8"
            />
          </g>
        ))}
        {/* Nose: as wide as the gap between the eyes. */}
        <path d={`M${100 - ew / 2},${at(lv.nose)} q${ew / 2},${cartoon ? 4 : 6} ${ew},0 M${100 - ew / 2},${at(lv.nose)} L${100 - ew / 4},${at(lv.brow) + 4} M${100 + ew / 2},${at(lv.nose)} L${100 + ew / 4},${at(lv.brow) + 4}`} fill="none" stroke={BLUE} stroke-width="1.8" />
        <line x1={100 - ew / 2} x2={100 - ew / 2} y1={at(lv.eyes)} y2={at(lv.nose)} stroke={GUIDE} stroke-width="0.8" stroke-dasharray="2 2" />
        <line x1={100 + ew / 2} x2={100 + ew / 2} y1={at(lv.eyes)} y2={at(lv.nose)} stroke={GUIDE} stroke-width="0.8" stroke-dasharray="2 2" />
        {/* Mouth: corners under the middle of each eye. */}
        <path d={`M${100 - ew * (cartoon ? 0.6 : 1)},${at(lv.mouth)} q${ew * (cartoon ? 0.6 : 1)},${cartoon ? 8 : 5} ${ew * (cartoon ? 1.2 : 2)},0`} fill="none" stroke={BLUE} stroke-width="1.8" />
        {!cartoon && (
          <>
            <line x1={70} x2={70} y1={at(lv.eyes)} y2={at(lv.mouth)} stroke={GUIDE} stroke-width="0.8" stroke-dasharray="2 2" />
            <line x1={130} x2={130} y1={at(lv.eyes)} y2={at(lv.mouth)} stroke={GUIDE} stroke-width="0.8" stroke-dasharray="2 2" />
          </>
        )}
      </g>
    </Pic>
  );
}

/** Side of a head: a ball for the skull, the face hanging off its front, the ear just behind the middle. */
export function FaceSidePic() {
  const at = (f: number) => 220 - f * 200;
  return (
    <Pic label="A head from the side: the ear sits just behind the middle, from brow to nose" w={230}>
      <g transform="translate(20 0)">
        <circle cx="100" cy="95" r="75" fill="none" stroke={FORM} stroke-width="1.2" stroke-dasharray="4 3" opacity="0.6" />
        <path
          d="M100,20 C55,20 25,55 25,100 C25,140 45,160 70,172 L92,214 Q100,222 120,221 L150,220 Q168,219 170,203 L172,190 L170,183 L176,180 L174,172 L176,166 L170,163 L190,158 Q180,135 172,117 L177,106 Q178,60 150,35 Q130,20 100,20 Z"
          fill="none"
          stroke={FORM}
          stroke-width="2"
        />
        {[['Brow', 4 / 7], ['Eyes', 0.5], ['Nose', 2 / 7], ['Mouth', 4 / 21]].map(([name, f]) => (
          <g key={name as string}>
            <line x1="20" x2="196" y1={at(f as number)} y2={at(f as number)} stroke={GUIDE} stroke-width="1" />
          </g>
        ))}
        <Label x={198} y={at(4 / 7)} anchor="start">Brow</Label>
        <Label x={198} y={at(2 / 7)} anchor="start">Nose</Label>
        <line x1="108" x2="108" y1="18" y2="222" stroke={GUIDE} stroke-width="1" stroke-dasharray="3 3" />
        {/* Ear tilted back, behind the middle line. */}
        <g transform={`rotate(15 98 ${(at(4 / 7) + at(2 / 7)) / 2})`}>
          <ellipse cx="98" cy={(at(4 / 7) + at(2 / 7)) / 2} rx="15" ry="29" fill="none" stroke={BLUE} stroke-width="2" />
          <path d={`M104,${at(4 / 7) + 10} q-14,6 -10,26 q4,10 10,12`} fill="none" stroke={BLUE} stroke-width="1.5" />
        </g>
        {/* Eye set back from the front. */}
        <path d={`M165,${at(0.5) - 3} q-8,3 -10,8`} fill="none" stroke={BLUE} stroke-width="2" />
      </g>
    </Pic>
  );
}

/** A standing figure measured in head heights. */
export function BodyHeadsPic() {
  const H = 26; // one head
  const top = 12;
  const y = (k: number) => top + k * H;
  const marks = ['Chin', 'Chest', 'Navel', 'Crotch', 'Mid-thigh', 'Knee', 'Shins', 'Feet'];
  return (
    <Pic label="A figure eight heads tall, with what lines up at each head" w={200} h={230}>
      {marks.map((m, i) => (
        <g key={m}>
          <line x1="40" x2="160" y1={y(i + 1)} y2={y(i + 1)} stroke={GUIDE} stroke-width="0.8" />
          <Label x={162} y={y(i + 1)} anchor="start">{`${i + 1} ${m}`}</Label>
        </g>
      ))}
      <g fill="none" stroke={FORM} stroke-width="2" stroke-linejoin="round">
        <ellipse cx="80" cy={top + H / 2} rx="10" ry={H / 2} />
        {/* Torso, arms hanging (elbows at the navel, wrists at the crotch), legs. */}
        <path d={`M76,${y(1)} L76,${y(1) + 4} L58,${y(1) + 8} L60,${y(3)} L66,${y(4)} L94,${y(4)} L100,${y(3)} L102,${y(1) + 8} L84,${y(1) + 4} L84,${y(1)}`} />
        <path d={`M58,${y(1) + 9} L52,${y(3)} L50,${y(4)} M102,${y(1) + 9} L108,${y(3)} L110,${y(4)}`} />
        <path d={`M68,${y(4)} L68,${y(6)} L69,${y(8) - 3} L60,${y(8)} M92,${y(4)} L92,${y(6)} L91,${y(8) - 3} L100,${y(8)}`} />
      </g>
      <circle cx="52" cy={y(3)} r="3" fill={BLUE} />
      <circle cx="108" cy={y(3)} r="3" fill={BLUE} />
      <circle cx="50" cy={y(4)} r="3" fill={BLUE} />
      <circle cx="110" cy={y(4)} r="3" fill={BLUE} />
    </Pic>
  );
}

/* ---- Sculpting stages, clothes, hair, hands ---- */

const g3 = (i: number) => `translate(${i * 70} 0)`;

/** Big shapes first: a ball, then the big masses, then the features. */
export function BlockingPic() {
  return (
    <Pic label="Three stages: a ball; the big masses (skull, jaw, nose block); then the features" w={210} h={110} caption="Ball → big masses → features">
      {[0, 1, 2].map((i) => (
        <g key={i} transform={g3(i)} fill="none" stroke={FORM} stroke-width="1.8" stroke-linejoin="round">
          {i === 0 && <circle cx="35" cy="50" r="26" />}
          {i > 0 && <path d="M35,20 C55,20 60,38 59,52 C58,66 52,80 40,88 Q35,91 30,88 C18,80 12,66 11,52 C10,38 15,20 35,20 Z" />}
          {i === 1 && <path d="M30,48 L35,44 L40,48 L38,66 L32,66 Z" stroke={BLUE} />}
          {i === 2 && (
            <>
              <path d="M18,46 q8,-6 15,0 M37,46 q8,-6 15,0" stroke={GUIDE} />
              <ellipse cx="26" cy="52" rx="5" ry="3" />
              <ellipse cx="44" cy="52" rx="5" ry="3" />
              <path d="M33,50 L31,64 Q35,67 39,64 L37,50" />
              <path d="M28,75 q7,4 14,0" />
            </>
          )}
        </g>
      ))}
    </Pic>
  );
}

export type FoldKind = 'pipe' | 'zigzag' | 'spiral' | 'halflock' | 'diaper' | 'drop' | 'inert';

export const FOLD_TEXT: Record<FoldKind, { name: string; where: string; how: string }> = {
  pipe: {
    name: 'Pipe folds',
    where: 'Cloth hanging from one edge: skirts, curtains, a coat below the belt.',
    how: 'Ridge from where the cloth is held straight down, spreading apart; Crease between the ridges. Make them wider at the bottom.',
  },
  zigzag: {
    name: 'Zigzag folds',
    where: 'Cloth pushed together where a tube bends: inside the elbow, behind the knee, trousers bunched over a shoe.',
    how: 'Short Creases across the bend, alternating their angle like a Z; Puff a little between them.',
  },
  spiral: {
    name: 'Spiral folds',
    where: 'Cloth wrapped round a limb and pulled: a sleeve on a raised arm, a tight trouser leg.',
    how: 'Diagonal Ridges that curve round the limb, all leaning the same way, with Creases between.',
  },
  halflock: {
    name: 'Half-lock folds',
    where: 'Where a tube of cloth turns sharply: the outside of a bent knee or elbow, a boot at the ankle.',
    how: 'One curved Ridge lapping over the next, with a deep Crease underneath where it locks.',
  },
  diaper: {
    name: 'Hanging-between folds',
    where: 'Cloth held at two points and sagging: a scarf, a cape between the shoulders, a hammock.',
    how: 'Ridges shaped like a U (or V) hanging between the two points, one under the other, with Creases between.',
  },
  drop: {
    name: 'Drop folds',
    where: 'Cloth falling freely off an edge or a point: a tablecloth corner, a cape, a sleeve end.',
    how: 'Pipe folds that turn into cones; thicken the hem with Add clay and Pinch its edge sharp.',
  },
  inert: {
    name: 'Resting folds',
    where: 'Cloth lying on the ground with nothing pulling it: a dropped cloak, the train of a dress.',
    how: 'Flatten it down, then a few soft, lazy Ridges that wander; Smooth them.',
  },
};

/** One fold type: yellow lines are Creases, blue lines are Ridges. */
export function FoldPic({ kind }: { kind: FoldKind }) {
  const ridge = { stroke: BLUE, 'stroke-width': 2.2, fill: 'none', 'stroke-linecap': 'round' } as const;
  const crease = { stroke: GUIDE, 'stroke-width': 1.4, fill: 'none', 'stroke-linecap': 'round' } as const;
  const form = { stroke: FORM, 'stroke-width': 1.8, fill: 'none', 'stroke-linejoin': 'round' } as const;
  let body;
  switch (kind) {
    case 'pipe':
      body = (
        <>
          <line x1="25" y1="12" x2="135" y2="12" {...form} />
          <path d="M35,12 L20,104 Q30,98 40,104 Q52,98 62,104 Q75,98 86,104 Q98,98 110,104 Q122,98 140,104 L125,12" {...form} />
          {[40, 62, 86, 110].map((x, i) => <path key={x} d={`M${55 + i * 17},16 L${x},100`} {...ridge} />)}
          {[51, 74, 98].map((x, i) => <path key={x} d={`M${63 + i * 17},16 L${x},96`} {...crease} />)}
        </>
      );
      break;
    case 'zigzag':
      body = (
        <>
          <path d="M8,26 L80,26 Q122,26 126,70 L130,114 M8,72 L46,72 Q66,72 72,90 L78,114" {...form} />
          <path d="M44,68 L62,40 L58,72 L80,46 L70,80 L96,58 L80,94" {...crease} />
          {[[56, 52], [68, 58], [80, 68], [86, 82]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="3" fill={BLUE} stroke="none" />)}
        </>
      );
      break;
    case 'spiral':
      body = (
        <>
          <path d="M55,8 L50,112 M105,8 L110,112" {...form} />
          {[20, 45, 70].map((y) => <path key={y} d={`M53,${y + 18} Q80,${y + 2} 107,${y - 6}`} {...ridge} />)}
          {[32, 57, 82].map((y) => <path key={y} d={`M53,${y + 18} Q80,${y + 2} 107,${y - 6}`} {...crease} />)}
        </>
      );
      break;
    case 'halflock':
      body = (
        <>
          <path d="M20,20 L80,20 Q120,22 124,60 L124,112 M20,60 L70,60 Q86,62 86,78 L86,112" {...form} />
          <path d="M70,22 Q100,30 96,58 Q92,72 104,80" {...ridge} />
          <path d="M84,24 Q114,34 110,64" {...ridge} />
          <path d="M92,60 Q98,74 112,78" {...crease} />
        </>
      );
      break;
    case 'diaper':
      body = (
        <>
          <circle cx="22" cy="18" r="4" fill={FORM} />
          <circle cx="138" cy="18" r="4" fill={FORM} />
          <path d="M22,18 Q80,120 138,18" {...form} />
          {[30, 48, 66].map((d) => <path key={d} d={`M${22 + d / 4},20 Q80,${20 + d * 1.15} ${138 - d / 4},20`} {...ridge} />)}
          {[39, 57].map((d) => <path key={d} d={`M${22 + d / 4},20 Q80,${20 + d * 1.15} ${138 - d / 4},20`} {...crease} />)}
        </>
      );
      break;
    case 'drop':
      body = (
        <>
          <path d="M10,30 L150,30 M10,30 L10,40 L150,40" {...form} />
          <path d="M60,40 L40,108 Q55,100 70,110 Q85,100 100,108 L90,40" {...form} />
          <path d="M70,44 L55,104 M80,44 L86,104" {...ridge} />
          <path d="M75,44 L70,100" {...crease} />
          <path d="M40,108 Q55,100 70,110 Q85,100 100,108" stroke={BLUE} stroke-width="4" fill="none" opacity="0.5" />
        </>
      );
      break;
    case 'inert':
      body = (
        <>
          <line x1="5" y1="96" x2="155" y2="96" stroke={FORM} stroke-width="1" opacity="0.5" />
          <path d="M15,94 Q30,70 55,78 Q80,62 105,76 Q130,66 145,94 Z" {...form} />
          <path d="M38,88 Q55,74 72,84 M85,80 Q100,70 118,86" {...ridge} />
          <path d="M60,90 Q80,80 96,90" {...crease} />
        </>
      );
      break;
  }
  return (
    <Pic label={`${FOLD_TEXT[kind].name}: ${FOLD_TEXT[kind].where}`} w={160} h={120} caption={FOLD_TEXT[kind].name}>
      {body}
    </Pic>
  );
}

/** Clothes are a layer over the body, with a clear step at the edge. */
export function ClothLayerPic() {
  return (
    <Pic label="A cut through a shirt: the body, a layer of cloth over it, and a clear step at the hem" w={220} h={120} caption="Body (dashed), the cloth layer over it, a step at the hem">
      <path d="M10,90 Q60,60 110,62 Q160,64 210,80" stroke={FORM} stroke-width="1.5" fill="none" stroke-dasharray="4 3" opacity="0.7" />
      <path d="M10,78 Q35,52 60,50 Q70,40 80,50 Q100,48 125,50 L128,62" stroke={FORM} stroke-width="2.2" fill="none" />
      <path d="M70,44 q10,-6 10,6" stroke={BLUE} stroke-width="2.4" fill="none" />
      <path d="M62,52 l4,-6 M82,52 l-3,-6" stroke={GUIDE} stroke-width="1.4" />
      <path d="M126,52 L130,64" stroke={GUIDE} stroke-width="2" />
      <Label x={132} y={36} anchor="start">hem: Crease, then Pinch</Label>
      <Label x={60} y={22} anchor="start">a fold: Ridge</Label>
    </Pic>
  );
}

/** Folds start where cloth is held or bent. */
export function ClothTensionPic() {
  const dots: [number, number][] = [[70, 32], [130, 32], [64, 50], [136, 50], [100, 92], [52, 92], [148, 92]];
  return (
    <Pic label="Folds start at the points that hold the cloth: shoulders, armpits, elbows, waist" w={200} h={150} caption="Folds run from the points that hold or bend the cloth">
      <g fill="none" stroke={FORM} stroke-width="1.8" stroke-linejoin="round">
        <ellipse cx="100" cy="14" rx="10" ry="12" />
        <path d="M92,26 L70,32 L40,60 L46,92 L54,94 M108,26 L130,32 L160,60 L154,92 L146,94 M70,32 L72,92 L80,140 M130,32 L128,92 L120,140 M72,92 L128,92" />
      </g>
      <g stroke={GUIDE} stroke-width="1.2" fill="none">
        <path d="M64,50 L84,64 M64,50 L82,76 M136,50 L116,64 M136,50 L118,76" />
        <path d="M100,92 L86,80 M100,92 L114,80 M100,92 L92,112 M100,92 L108,112" />
        <path d="M52,92 l2,-14 l-6,8 M148,92 l-2,-14 l6,8" />
      </g>
      {dots.map(([x, y]) => <circle key={`${x},${y}`} cx={x} cy={y} r="3.5" fill={BLUE} />)}
    </Pic>
  );
}

/** Hair: a mass, then big clumps, then strands. */
export function HairStagesPic() {
  const skull = 'M35,30 C55,30 60,48 59,60 C58,74 52,86 40,94 Q35,97 30,94 C18,86 12,74 11,60 C10,48 15,30 35,30 Z';
  return (
    <Pic label="Hair in three stages: one mass over the skull; big clumps; strands and pointed tips" w={210} h={110} caption="Mass → clumps → strands">
      {[0, 1, 2].map((i) => (
        <g key={i} transform={g3(i)}>
          <path d={skull} fill="none" stroke={FORM} stroke-width="1.2" opacity="0.6" />
          <path d="M8,62 C4,30 20,14 36,14 C54,14 66,30 62,62 C58,48 50,40 36,40 C22,40 12,48 8,62 Z" fill="none" stroke={FORM} stroke-width="2" />
          {i >= 1 && <path d="M36,16 L22,44 M36,16 L32,40 M36,16 L44,40 M36,16 L54,46" stroke={GUIDE} stroke-width="1.4" fill="none" />}
          {i === 2 && (
            <g stroke={BLUE} stroke-width="1" fill="none">
              <path d="M30,20 Q20,34 14,54 M33,22 Q27,34 26,42 M40,22 Q46,32 49,42 M42,20 Q56,30 60,56" />
              <path d="M8,62 l3,6 l2,-8 M62,62 l-2,6 l-3,-8" stroke-width="1.6" />
            </g>
          )}
        </g>
      ))}
    </Pic>
  );
}

/** Hands: a mitten, split into fingers, then knuckles and joints. */
export function HandStagesPic() {
  return (
    <Pic label="A hand in three stages: a mitten; four fingers split with creases; knuckles in an arc and joints" w={210} h={120} caption="Mitten → split fingers → knuckles and joints">
      {[0, 1, 2].map((i) => (
        <g key={i} transform={g3(i)} fill="none" stroke={FORM} stroke-width="1.8" stroke-linejoin="round">
          <path d="M18,112 L16,62 Q16,50 24,46 L24,22 Q35,14 48,22 L50,58 Q58,54 62,62 L54,80 L52,112" />
          {i >= 1 && <path d="M30,22 L31,50 M37,20 L38,50 M43,21 L44,50" stroke={GUIDE} stroke-width="1.4" />}
          {i === 2 && (
            <>
              <path d="M24,52 Q36,46 50,52" stroke={BLUE} stroke-width="1.5" />
              {[27, 34, 41, 47].map((x) => <circle key={x} cx={x} cy={x === 27 || x === 47 ? 51 : 49} r="2" fill={BLUE} stroke="none" />)}
              <path d="M25,36 l6,0 M32,34 l5,0 M38,34 l6,0 M44,36 l5,0" stroke={GUIDE} stroke-width="1" />
            </>
          )}
        </g>
      ))}
    </Pic>
  );
}

/** One face, three expressions: neutral, smile, mouth open. */
export function ExpressionPic() {
  const faces: { brow: string; mouth: string; cheek?: boolean; open?: boolean }[] = [
    { brow: 'M18,40 Q26,36 32,39 M38,39 Q44,36 52,40', mouth: 'M26,78 Q35,80 44,78' },
    { brow: 'M18,39 Q26,35 32,38 M38,38 Q44,35 52,39', mouth: 'M23,74 Q35,86 47,74', cheek: true },
    { brow: 'M18,35 Q26,30 32,34 M38,34 Q44,30 52,35', mouth: 'M27,76 Q35,72 43,76 Q44,90 35,92 Q26,90 27,76 Z', open: true },
  ];
  return (
    <Pic label="One face, three expressions: neutral, a smile with lifted cheeks, and the mouth open with raised brows" w={210} h={120} caption="Neutral → Smile → Mouth open">
      {faces.map((f, i) => (
        <g key={i} transform={g3(i)} fill="none" stroke={FORM} stroke-width="1.8" stroke-linecap="round">
          <path d={f.open ? 'M35,10 Q60,10 60,50 Q60,98 35,104 Q10,98 10,50 Q10,10 35,10 Z' : 'M35,10 Q60,10 60,50 Q60,92 35,98 Q10,92 10,50 Q10,10 35,10 Z'} />
          <path d={f.brow} stroke={i ? BLUE : FORM} />
          <ellipse cx="25" cy="48" rx="5" ry={f.cheek ? 2.2 : 3} />
          <ellipse cx="45" cy="48" rx="5" ry={f.cheek ? 2.2 : 3} />
          <path d="M35,50 L32,64 L38,64" />
          <path d={f.mouth} stroke={i ? BLUE : FORM} />
          {f.cheek && <path d="M16,62 Q20,58 24,62 M46,62 Q50,58 54,62" stroke={GUIDE} stroke-width="1.4" />}
        </g>
      ))}
    </Pic>
  );
}

/** A hand from above: fingers gently curled, or straight and spread. */
export function HandStylePic({ open = false }: { open?: boolean }) {
  const fingers = open
    ? ['M36,46 L22,10', 'M44,44 L42,6', 'M52,44 L60,8', 'M59,48 L74,18']
    : ['M36,46 L30,18', 'M44,44 L43,14', 'M52,44 L56,16', 'M59,48 L66,26'];
  return (
    <Pic label={open ? 'An open hand with straight, spread fingers' : 'A relaxed hand with gently curled fingers'} w={100} h={100}>
      <g fill="none" stroke={FORM} stroke-linecap="round" stroke-linejoin="round">
        <path d="M36,96 L36,80 Q30,62 32,48 Q46,40 62,48 Q66,64 58,80 L58,96" stroke-width="2" />
        {fingers.map((d, i) => <path key={i} d={d} stroke-width={open ? 7 : 8} />)}
        {!open && [[30, 18], [43, 14], [56, 16], [66, 26]].map(([x, y], i) => <path key={i} d={`M${x - 4},${y + 6} q4,-3 8,0`} stroke={GUIDE} stroke-width="1.2" />)}
        <path d={open ? 'M32,66 Q20,62 10,48' : 'M32,66 Q22,60 18,46'} stroke-width="7" />
      </g>
    </Pic>
  );
}

/** A foot from the side, toes to the right: bare (heel, arch, ankle bone, toes) or a boot. */
export function FootStylePic({ boot = false }: { boot?: boolean }) {
  return (
    <Pic label={boot ? 'A boot from the side: shaft, rounded toe, sole and heel' : 'A bare foot from the side: heel, arch, ankle bone and toes'} w={100} h={100}>
      <g fill="none" stroke={FORM} stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
        {boot ? (
          <>
            <path d="M30,6 L30,62 Q20,66 20,78 L20,84 L88,84 Q94,84 92,76 Q88,66 66,62 Q54,58 52,46 L52,6" />
            <path d="M28,6 L54,6" stroke={GUIDE} stroke-width="1.4" />
            <path d="M18,84 L18,92 L38,92 L40,88 L92,88 L92,84" />
          </>
        ) : (
          <>
            <path d="M34,4 L34,58 Q22,64 22,76 Q22,86 32,86 L48,86 Q56,80 64,86 L90,86 Q96,84 94,78 Q90,72 76,70 Q60,66 54,50 L50,4" />
            <circle cx="40" cy="60" r="4" stroke={GUIDE} stroke-width="1.4" />
            <path d="M44,86 Q56,78 66,86" stroke={BLUE} stroke-width="1.4" />
            <path d="M80,74 L80,86 M86,76 L86,86" stroke-width="1.2" />
          </>
        )}
      </g>
    </Pic>
  );
}

/** A torso from the front: broad (wide shoulders and ribcage) or curvy (narrow waist, wider hips). */
export function LimbStylePic({ leg = false, strong = false }: { leg?: boolean; strong?: boolean }) {
  const label = `${strong ? 'A strong' : 'A lean'} ${leg ? 'leg: thigh, kneecap and a calf lower on the inside' : 'arm: shoulder cap, biceps, a narrow elbow, the forearm tapering to the wrist'}`;
  if (leg) {
    return (
      <Pic label={label} w={60} h={100}>
        <g fill="none" stroke={FORM} stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
          {strong ? (
            <path d="M12,4 Q7,24 14,40 Q18,48 20,52 Q13,60 16,70 Q20,84 24,96 M48,4 Q53,22 44,38 Q40,46 42,50 Q49,60 46,70 Q40,82 36,96" />
          ) : (
            <path d="M14,4 Q11,24 16,40 Q19,48 21,52 Q16,60 18,70 Q21,84 25,96 M46,4 Q49,22 42,38 Q39,46 40,50 Q45,60 43,70 Q38,82 35,96" />
          )}
          <circle cx="30" cy="47" r="4" stroke={GUIDE} stroke-width="1.4" />
        </g>
      </Pic>
    );
  }
  return (
    <Pic label={label} w={100} h={50}>
      <g fill="none" stroke={FORM} stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
        {strong ? (
          <path d="M6,12 Q14,5 26,12 Q38,14 46,19 Q54,14 62,17 Q80,20 94,21 M6,38 Q20,41 30,36 Q40,34 46,31 Q56,35 64,32 Q80,30 94,29" />
        ) : (
          <path d="M6,14 Q16,10 26,15 Q38,17 46,20 Q54,17 62,19 Q80,21 94,22 M6,36 Q20,37 30,34 Q40,32 46,30 Q56,32 64,31 Q80,29 94,28" />
        )}
        <path d="M46,16 L46,34" stroke={GUIDE} stroke-width="1.2" stroke-dasharray="2 2" />
      </g>
    </Pic>
  );
}

export function TorsoStylePic({ curvy = false }: { curvy?: boolean }) {
  return (
    <Pic label={curvy ? 'A curvy torso: narrower waist and wider hips' : 'A broad torso: wide shoulders and ribcage, narrow hips'} w={100} h={100}>
      <g fill="none" stroke={FORM} stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
        {curvy ? (
          <>
            <path d="M44,6 L44,14 Q30,16 22,22 L10,24 M56,6 L56,14 Q70,16 78,22 L90,24" />
            <path d="M24,24 Q28,44 34,54 Q26,70 26,86 L40,94 M76,24 Q72,44 66,54 Q74,70 74,86 L60,94" />
            <path d="M34,36 Q40,46 48,40 M52,40 Q60,46 66,36" stroke={GUIDE} stroke-width="1.4" />
          </>
        ) : (
          <>
            <path d="M44,6 L44,14 Q26,14 16,20 L6,22 M56,6 L56,14 Q74,14 84,20 L94,22" />
            <path d="M18,22 Q22,46 32,60 Q32,74 34,88 L42,94 M82,22 Q78,46 68,60 Q68,74 66,88 L58,94" />
            <path d="M30,32 Q40,40 50,34 Q60,40 70,32" stroke={GUIDE} stroke-width="1.4" />
          </>
        )}
        <path d="M30,18 L46,20 M70,18 L54,20" stroke={GUIDE} stroke-width="1.2" />
        <circle cx="50" cy="66" r="1.6" stroke={BLUE} />
      </g>
    </Pic>
  );
}

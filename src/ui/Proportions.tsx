import { headsVerdict } from '../core/proportions';
import type { GuideInfo, GuideSettings } from '../view/ProportionGuide';
import { BodyHeadsPic, FaceFrontPic, FaceSidePic } from './Pictures';

export function anyGuide(s: GuideSettings): boolean {
  return s.face || s.shapes || s.body;
}

const SOURCE_TEXT: Record<GuideInfo['source'], string> = {
  bones: 'Head found from the Head bone.',
  neck: 'Head found above the neck.',
  whole: 'No neck found, so the whole model is treated as a head.',
};

/** Turn proportion guides on and off, with the rules they follow. */
export function ProportionsPanel({ settings, info, low = false, onChange, onClose }: {
  settings: GuideSettings;
  /** Sit lower, under the Close-up card. */
  low?: boolean;
  info: GuideInfo | null;
  onChange(s: GuideSettings): void;
  onClose(): void;
}) {
  const toggle = (key: 'face' | 'shapes' | 'body') => onChange({ ...settings, [key]: !settings[key] });
  return (
    <section class={`panel side-panel proportions-panel ${low ? 'low' : ''}`} aria-label="Proportions">
      <header class="panel-head">
        <h2>Proportions</h2>
        <button class="close" onClick={onClose}>Close</button>
      </header>
      <p class="small muted">Guides drawn on the clay. They never change your model, and stay on while you sculpt.</p>
      <div class="guide-toggles" role="group" aria-label="Guides">
        <button class={settings.face ? 'on' : ''} aria-pressed={settings.face} data-guide="guide-face" onClick={() => toggle('face')}>Face lines</button>
        <button class={settings.shapes ? 'on' : ''} aria-pressed={settings.shapes} data-guide="guide-shapes" onClick={() => toggle('shapes')}>Eyes, nose, ears</button>
        <button class={settings.body ? 'on' : ''} aria-pressed={settings.body} data-guide="guide-body" onClick={() => toggle('body')}>Body in heads</button>
      </div>
      <div class="guide-style" role="group" aria-label="Face style">
        <span>Face</span>
        {(['realistic', 'cartoon'] as const).map((s) => (
          <button key={s} class={settings.style === s ? 'on' : ''} aria-pressed={settings.style === s} onClick={() => onChange({ ...settings, style: s })}>
            {s === 'realistic' ? 'Realistic' : 'Cartoon'}
          </button>
        ))}
      </div>
      {info && anyGuide(settings) && (
        <p class="small guide-info">
          {SOURCE_TEXT[info.source]}
          {settings.body && info.heads !== null && <> {headsVerdict(info.heads)}</>}
          {settings.body && info.heads === null && <> Body heights need a figure with a neck.</>}
        </p>
      )}
      <details class="guide-rules">
        <summary>How to use the lines</summary>
        <FaceFrontPic cartoon={settings.style === 'cartoon'} />
        {settings.style === 'realistic' ? (
          <ul class="rules">
            <li><strong>Eyes halfway down the head.</strong> Beginners put them too high: the top half is mostly skull and hair.</li>
            <li><strong>The face in thirds:</strong> hairline to brow, brow to the bottom of the nose, nose to chin.</li>
            <li><strong>Mouth a third of the way</strong> from the nose down to the chin.</li>
            <li><strong>Five eyes across:</strong> the head is five eye-widths wide, with one eye-width between the eyes.</li>
            <li><strong>Nose as wide as the gap between the eyes;</strong> mouth corners under the middle of each eye.</li>
            <li><strong>Ears from the brow line to the bottom of the nose,</strong> just behind the middle of the head, tilted back a little.</li>
          </ul>
        ) : (
          <ul class="rules">
            <li><strong>Big forehead, eyes low:</strong> under the middle line makes a face look young and cute.</li>
            <li><strong>Big eyes, set wide;</strong> a small nose and mouth, close together.</li>
            <li><strong>Keep it consistent:</strong> pick the rules and use them on every character in your game.</li>
          </ul>
        )}
        <FaceSidePic />
        <ul class="rules">
          <li><strong>From the side, the skull is a ball</strong> and the face hangs off its front. The back of the head goes further back than people expect.</li>
          <li><strong>Eyes sit in sockets,</strong> set back from the brow and the cheek. Carve the socket first, then put the eyeball in.</li>
        </ul>
        <BodyHeadsPic />
        <ul class="rules">
          <li><strong>Measure the body in heads.</strong> Real adults are about 7–7½ heads tall; heroes 8; cartoon characters 3–5.</li>
          <li><strong>Hands hang to mid-thigh;</strong> elbows are at the navel, wrists at the crotch.</li>
          <li><strong>Shoulders are about two heads wide</strong> on a man, a little less on a woman.</li>
        </ul>
        <p class="small muted">The rules are the classic ones taught in drawing and sculpting classes. Real faces differ a little; use the lines as a start, then trust your eye.</p>
      </details>
    </section>
  );
}

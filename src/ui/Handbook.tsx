import type { ComponentChildren } from 'preact';
import {
  BlockingPic, BodyHeadsPic, ClothLayerPic, ClothTensionPic, FOLD_TEXT, FaceFrontPic, FaceSidePic, FoldPic, HairStagesPic, HandStagesPic, ExpressionPic, type FoldKind,
} from './Pictures';

function Section({ title, children }: { title: string; children: ComponentChildren }) {
  return (
    <details class="hb-section">
      <summary>{title}</summary>
      <div class="hb-body">{children}</div>
    </details>
  );
}

const FOLDS: FoldKind[] = ['pipe', 'zigzag', 'spiral', 'halflock', 'diaper', 'drop', 'inert'];

/**
 * The handbook: how to sculpt with Clay, in the way clay sculpting and
 * figure drawing are usually taught. Short sections with pictures; each
 * ends with which Clay tools do the job.
 */
export function Handbook() {
  return (
    <div class="handbook">
      <p class="small muted">
        Pictures: the clay colour is the form, <span class="hb-yellow">yellow lines are guides or Creases</span>,{' '}
        <span class="hb-blue">blue is where something goes, or a Ridge</span>.
      </p>

      <Section title="1. How sculptors work">
        <BlockingPic />
        <ul class="rules">
          <li><strong>Big to small.</strong> Get the whole shape right from every side before any detail. Detail on a wrong shape is wasted.</li>
          <li><strong>Turn it all the time.</strong> Use the Turn slider every few strokes. A face that looks right from the front can be flat as a plate from the side.</li>
          <li><strong>Many light strokes</strong> beat one heavy one. Keep Strength low and build up.</li>
          <li><strong>Smooth often.</strong> Lumps hide the shape. Smooth, look, then add again.</li>
          <li><strong>Check the silhouette.</strong> In a game, characters are often small on screen: the outline is what people see.</li>
          <li><strong>Mirror on</strong> for faces and bodies; turn it off at the end to make things a little uneven, like real life.</li>
          <li><strong>Small work in Close-up:</strong> tap the part, tap More detail here, then use the fine tools.</li>
        </ul>
      </Section>

      <Section title="2. Heads and faces">
        <div class="pic-row">
          <FaceFrontPic />
          <FaceSidePic />
        </div>
        <ul class="rules">
          <li><strong>Eyes are halfway down the head,</strong> not near the top. The top half is skull and hair.</li>
          <li><strong>The face is three equal parts:</strong> hairline to brow, brow to the bottom of the nose, nose to chin.</li>
          <li><strong>The mouth</strong> is a third of the way from the nose down to the chin; its corners sit under the middle of each eye.</li>
          <li><strong>Five eyes across:</strong> the head is five eye-widths wide, with one eye-width between the eyes. The nose is as wide as that gap.</li>
          <li><strong>Ears</strong> run from the brow line to the bottom of the nose, just behind the middle of the head, tilted back a little.</li>
          <li><strong>From the side,</strong> the skull is a ball and the face hangs off its front. The back of the head reaches further back than you think.</li>
          <li><strong>Eyes sit in sockets.</strong> Carve the socket, then add the eyeball, then a Ridge for the brow above it.</li>
          <li><strong>Cartoon faces</strong> bend the rules on purpose: big forehead, big low eyes, small nose and mouth. Pick a style and keep it for all your characters.</li>
        </ul>
        <p class="small"><strong>In Clay:</strong> Proportions… shows these lines and blue shapes on your model. Carve sockets, Add clay for the nose, Pinch the bridge, Crease the mouth, Puff the lips, Ridge the brow. Lesson: <em>A face in proportion</em>. Or start from a ready-made head in these proportions: <em>Body parts…</em> (lesson: <em>A character from parts</em>). A nose you are happy with can be saved under <em>Your noses</em> (tap the nose on the map) and swapped onto another face: it goes in with its bottom where the old nose's was, sized to the new head. Ears work the same way, seen from the side (tap an ear beside the map's head): a saved ear takes the old ear's place, centred where it was, and the right one is mirrored.</p>
      </Section>

      <Section title="3. Bodies">
        <BodyHeadsPic />
        <ul class="rules">
          <li><strong>Measure in heads.</strong> Real adults are about 7–7½ heads tall; heroes 8; cartoon characters 3–5; chibi 2–3.</li>
          <li><strong>Halfway is the crotch</strong> on an 8-head figure. The navel is at 3 heads, the knees just under 6.</li>
          <li><strong>Arms hanging:</strong> elbows at the navel, wrists at the crotch, fingertips at mid-thigh.</li>
          <li><strong>Shoulders</strong> are about two heads wide on a man, a bit less on a woman; hips are about as wide as the shoulders on a woman.</li>
          <li><strong>Nothing is a tube.</strong> Legs and arms taper and curve: the calf bulges at the back, the shin is straight at the front.</li>
          <li><strong>The arm:</strong> the shoulder cap (deltoid) wraps the top of the arm and ends halfway down it; the biceps sits in front, the triceps behind; the elbow is the narrowest place, its point at the back. The forearm is thickest just below the elbow and tapers to a wrist that is wider than it is deep.</li>
          <li><strong>The leg:</strong> the thigh tapers to the knee; above the knee on the inside sits a teardrop muscle; the kneecap is in front. The calf has two bulges: the outer one higher, the inner one lower and bigger. The shin above the ankle is slim.</li>
          <li><strong>The torso is two boxes:</strong> the ribcage and the pelvis, joined by the soft waist. Find them first; chest, shoulder blades and the groove of the spine sit on them.</li>
          <li><strong>A foot</strong> is about as long as the forearm (a sixth of the body). The heel is a quarter of it, behind the ankle; the arch lifts on the inside, the big toe is on the inside too, and the inner ankle bone sits higher than the outer one.</li>
        </ul>
        <p class="small"><strong>In Clay:</strong> Proportions… → Body in heads draws a line at each head height and tells you how many heads tall your figure is. Body parts… puts on a ready-made torso (broad or curvy), arms and legs (lean or strong) and feet (bare or boots) in these proportions; put the arms and legs on before the hands and feet, so these fit the new wrists and ankles. Then <em>Melt joins</em> makes them one surface, as a sculptor smooths a join with a wet thumb. A part you are happy with can be saved under <em>Your parts</em> and put on the next character: it keeps its paint and is sized to the new body.</p>
      </Section>

      <Section title="4. Clothes">
        <div class="pic-row">
          <ClothTensionPic />
          <ClothLayerPic />
        </div>
        <ul class="rules">
          <li><strong>Clothes are a layer.</strong> Add a thin layer of clay over the body where the clothes go, then Flatten it so it reads as cloth, not muscle.</li>
          <li><strong>Edges tell the story.</strong> Hems, collars and cuffs need a clear step: Crease along the edge, then Pinch it crisp.</li>
          <li><strong>Folds start where cloth is held or bent:</strong> shoulders, armpits, elbows, waist and belt, crotch, knees. They run from there to where the cloth hangs or bunches.</li>
          <li><strong>Tight cloth</strong> shows the body and has few folds; <strong>loose cloth</strong> has big, soft folds.</li>
          <li><strong>Seams:</strong> a thin Crease (side of trousers, shoulder of a shirt). <strong>Buttons:</strong> small Puff dabs. <strong>Pockets:</strong> Crease the outline, Puff inside a little.</li>
          <li><strong>For games, fewer and bigger folds</strong> read better than many small ones. Send with "Keep fine detail" on: folds turn into a normal map.</li>
        </ul>
        <p class="small">Fold types (yellow = Crease, blue = Ridge):</p>
        <div class="fold-grid">
          {FOLDS.map((k) => (
            <div key={k} class="fold">
              <FoldPic kind={k} />
              <p class="small"><strong>Where:</strong> {FOLD_TEXT[k].where}</p>
              <p class="small"><strong>How:</strong> {FOLD_TEXT[k].how}</p>
            </div>
          ))}
        </div>
        <p class="small">Lesson: <em>Clothes and folds</em>.</p>
      </Section>

      <Section title="5. Hair">
        <HairStagesPic />
        <ul class="rules">
          <li><strong>Hair is a shape first:</strong> a mass sitting over the skull, about a finger thick. The skull underneath must still be right.</li>
          <li><strong>Then big clumps,</strong> 5 to 8, all flowing from the crown or the parting. Crease between them, Ridge along them.</li>
          <li><strong>Then strands,</strong> only on top of the clumps: the Strands tool, along the flow. Pinch the tips into points.</li>
          <li><strong>Short hair and beards</strong> stay close to the surface: mostly Strands and Crease, little Add clay.</li>
          <li><strong>Paint</strong> a slightly darker colour into the creases to give it depth.</li>
        </ul>
        <p class="small">Lesson: <em>Hair</em>.</p>
      </Section>

      <Section title="6. Hands">
        <HandStagesPic />
        <ul class="rules">
          <li><strong>A mitten first:</strong> the palm is about as long as the fingers, and nearly square.</li>
          <li><strong>The knuckles curve</strong> in an arc; the middle finger is longest, the little finger reaches the top joint of the ring finger.</li>
          <li><strong>The thumb</strong> starts low on the side of the palm, near the wrist, and points out at an angle.</li>
          <li><strong>Split, then shape:</strong> three Creases make four fingers; Pinch opens the gaps; Puff the knuckles and fingertip pads.</li>
        </ul>
        <p class="small">Lesson: <em>Hands and fingers</em>. Or start from a ready-made hand with five fingers: <em>Body parts…</em>.</p>
      </Section>

      <Section title="7. Expressions">
        <ExpressionPic />
        <ul class="rules">
          <li><strong>Finish the neutral face first.</strong> Each expression is stored as how far points move from it; a big change to the face later means making the expressions again.</li>
          <li><strong>Only a few parts of a face move:</strong> brows, eyelids, cheeks, and the mouth with the jaw. The nose, ears and the top of the head stay still.</li>
          <li><strong>The jaw turns on a hinge</strong> just in front of the ears: the chin goes down <em>and back</em>, not straight down.</li>
          <li><strong>A smile lives in the cheeks:</strong> the mouth corners go up and back, the cheeks push up, the lower eyelids narrow.</li>
          <li><strong>Talking needs few shapes:</strong> Mouth open (A), Ee, Oo, and closed lips (the neutral face) for M, B and P.</li>
          <li><strong>Keep them separate:</strong> a smile and raised brows as two expressions mix into surprise-and-joy in the game.</li>
          <li><strong>Eyes are balls in sockets.</strong> The lids wrap round the ball, a little above it, and close by turning about the eye's centre: the upper lid travels most of the way, the lower lid a third.</li>
          <li><strong>The upper lid rests on the iris</strong> and covers a sliver of its top; the lower lid just touches its bottom. White showing above the iris reads as surprise or fear (Wide).</li>
          <li><strong>The lids follow the gaze:</strong> looking down, the upper lid comes down with the eye. A real smile narrows the eyes from below (Squint).</li>
        </ul>
        <p class="small">Tool: <em>Expressions…</em> (Sculpt and Close-up); eyes that move: <em>Body parts… → Eyes</em>. Lessons: <em>Expressions: a face that talks</em>, <em>Eyes that blink and look</em>.</p>
      </Section>

      <Section title="8. Which tool for what">
        <ul class="rules">
          <li><strong>Add clay / Carve:</strong> build up or dig in. Hold the invert button to switch while stroking.</li>
          <li><strong>Smooth:</strong> blends and softens. Use it after every few strokes.</li>
          <li><strong>Flatten:</strong> planes: cheekbones, a flat cloth surface, cut stone.</li>
          <li><strong>Pinch:</strong> pulls clay together: sharp edges, nose bridges, hems, hair tips.</li>
          <li><strong>Grab:</strong> moves a whole area: lengthen a nose, pull out an ear, shift a jaw.</li>
          <li><strong>Crease</strong> (Close-up): a cut line: mouths, eyelids, seams, cloth creases, gaps between fingers.</li>
          <li><strong>Ridge</strong> (Close-up): a raised line: brows, cloth folds, veins, the rim of an ear.</li>
          <li><strong>Puff</strong> (Close-up): swells a spot: lips, cheeks, knuckles, buttons, bunched cloth.</li>
          <li><strong>Strands</strong> (Close-up): fine parallel lines: hair, fur, wood grain, straw.</li>
        </ul>
      </Section>

      <Section title="9. Ready for the game">
        <ul class="rules">
          <li><strong>Watch the dot</strong> at the top left: green means the model fits its triangle budget.</li>
          <li><strong>More detail here</strong> only where you need it: the face and hands, not the back.</li>
          <li><strong>Keep fine detail</strong> when you send: small things (pores, seams, strands) become a normal map, so the game model stays light.</li>
          <li><strong>Paint does a lot:</strong> darker paint in creases and lighter on ridges makes shapes read from far away. Wear… does it for you.</li>
        </ul>
      </Section>

      <p class="small muted">
        Based on what is usually taught in figure drawing and clay sculpting classes: the head proportions made popular by Andrew Loomis and the fold
        types described by Burne Hogarth, retold in our own words. Real people vary: use the rules to start, then trust your eye.
      </p>
    </div>
  );
}

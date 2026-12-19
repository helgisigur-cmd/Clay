# Clay

A beginner 3D asset tool for tablets and phones: sculpt, paint and rig a simple
model, then send it straight to Godot as a `.glb`. Built as an installable web
app (PWA) with three.js, TypeScript and Preact.

**Status: all five phases of the plan are built.** Sculpt (seven tools,
mirror, detail levels, a history you can scrub, the Run Script panel), Paint
(brush, fill, eyedropper, soften, nine material presets, smart wear) and Bones
(skeleton templates with Godot's humanoid bone names, joint handles, auto-skin,
a pose test and a fix-up brush). Claude can work in Clay through a small MCP
server (Claude Desktop or Claude Code on the same computer). For beginners:
guided projects, tool cards, fading tips, Simple/Advanced, a game-ready meter
with one-tap fixes, and a quick menu on the model. Export simplifies to the
game budget and keeps the paint (or bakes it into a texture), the skeleton,
and optionally two lighter versions.

## Run it

```sh
npm install
npm run dev        # http://localhost:5173, and on your network for a tablet
npm test           # command layer, .clay files, glTF validation of every shape
npm run build      # static files in dist/, host them anywhere
```

To try it on a tablet, run `npm run dev` on a computer on the same Wi-Fi and
open the "Network" address it prints.

## Hosting (GitHub Pages)

`.github/workflows/pages.yml` runs the tests on every push and publishes the
default branch to GitHub Pages. One-time setup: in the repository's
**Settings → Pages**, set **Source** to **GitHub Actions**. The app is then at
`https://helgisigur-cmd.github.io/Clay/`. On an iPad, open that address in
Safari and choose **Share → Add to Home Screen** to install it.

## Using it

| Gesture | Action |
| --- | --- |
| One finger / stylus drag | Orbit the camera |
| Two-finger drag / pinch / twist | Pan / zoom / roll |
| Two-finger tap | Undo |
| Three-finger tap | Redo |
| One finger / stylus drag **on the model** | Use the current tool |
| Mouse: left drag, right drag, wheel | Tool on the model or orbit; pan; zoom |
| Keys 1–7, `[` `]`, Ctrl+Z / Shift+Ctrl+Z | Pick tool, brush size, undo / redo |
| Hold a tool button | A 3-second clip and one sentence on what it does |
| Hold a finger still on the model | Quick menu: pick colour here, change tool, centre view here |
| **Turn** slider (bottom bar), **Front** | Spin the view round the model like a turntable; back to the front view |
| **Up/down** slider (right edge of the view) | Move the view up and down the model: top for a face, bottom for the feet |

**Simple and Advanced.** New people start in **Simple** (File menu to
switch): fewer tools (no Grab or Fix-up), no Script, no material
editing, no named Parts, no export options. **Advanced** shows everything.

**Learn** (File menu, or "New here?" in the shape picker) has three tabs.
**Projects** walks through four small projects — a rock, a crate full of
earth, a simple face, a sailor with bones — one step at a time; each step
lights up the one button it needs and moves on by itself when it is done.
**Techniques** are short lessons on how sculptors work, with pictures:
**Big shapes first**, **A face in proportion** (uses the proportion guides to
place eyes, nose, mouth and ears), **Clothes and folds** (a cloth layer, hems,
collar, buttons, zigzag folds at the elbow, spiral folds on the forearm, pipe
folds on the trousers), **Hair** (mass, clumps, strands), **Hands and
fingers**, **A character from parts** (a ready-made head and hands, then
each part on its own), **Expressions: a face that talks** (a smile and an open mouth as
blend shapes) and **Eyes that blink and look** (loose eyeballs and lids, then Blink,
Look and Squint). Reading steps have a **Next** button. The **Handbook** is a
reference: how sculptors work, heads and faces, bodies in head heights,
clothes and the seven classic fold types (each with where it happens and which
Clay tools make it), hair, hands, expressions, which tool for what, and getting it
game-ready. It retells classic figure-drawing and sculpting teaching (Loomis's
head proportions, Hogarth's fold types) in its own words. Short **tips** show
up a couple of times ever and fade out.

**Proportions…** (Sculpt and Close-up, on the right) draws guides on the
model without changing it: **Face lines** (the middle line, hairline, brow,
eyes, nose and mouth lines, five-eyes-across ticks, nose and mouth widths),
**Eyes, nose, ears** (see-through blue eyeballs, a nose wedge, ears from the
brow line to the bottom of the nose, tilted back, and the lip line) and
**Body in heads** (a line at every head height, labelled chin, chest, navel,
crotch, ..., and "your figure is 7 heads tall: a realistic adult"). Pick
**Realistic** or **Cartoon** face rules. The head is found from the Head bone
when the model has bones and skin, else from where the neck narrows; a model
with no neck (a sphere) is treated as all head. Guides stay on while you
sculpt, follow the surface as it changes, and never go into the file sent to
the game. The panel also explains each rule with pictures.

**Body parts…** (Sculpt, on the right) builds a character from parts on a
map of the figure: tap **Head**, **Torso**, an **Arm**, a **Leg**, a hand or a foot (**Left** and
**Right** are the character's own sides), pick a starting model and **Put on**. Heads come **Realistic** (eyes
halfway down, the face in thirds, five eye-widths across, ears from brow to
nose, with eye sockets, eyeballs, nose, lips, ears and a jaw line) or
**Cartoon** (a big skull, big eyes set low, a small nose and mouth); hands come
**Relaxed** or **Open**, with five fingers and knuckles; feet come **Bare**
(heel, arch, ankle bones, the big toe on the inside) or as a **Boot** (shaft,
rounded toe, sole and heel), about 15% of the body's height long and standing on
the ground; a torso comes **Broad** (wide ribcage and shoulders, chest, narrow
hips) or **Curvy** (narrower waist, wider hips, a chest), with collarbones, a
navel and a groove down the back; arms and legs come **Lean** or **Strong**
(an arm from the shoulder to the wrist: shoulder cap, biceps, triceps, a narrow
elbow, a forearm tapering to a flat wrist; a leg from the hip to just above the
ankle: thigh, the teardrop above the knee, kneecap, a calf lower on the inside).
Arms, legs, hands and feet go on both sides mirrored exactly. Put arms and legs
on before hands and feet: these then fit the new wrists and ankles (a hand or
foot already on is narrowed near the wrist or ankle to fit). Without bones, a
part put on again goes exactly where the last one there went. The old part is cut off at the neck, wrist or ankle (a torso at five
places: the neck where it is narrowest, both shoulders and both hips) and the
hole closed; the new part reaches into the body (the join shows as a line: hide
it under a collar, cuffs, a belt or boots, or melt it). **Melt joins** (at
the bottom of the panel) makes the parts one surface: the hidden insides go and
each join is filled with a smooth band of new clay, keeping paint, parts and
expressions (about 4 seconds for a whole figure; Undo brings the separate parts
back, and parts can still be put on after). Parts are sized from the figure and
placed at the joints when it has bones (the skin is set up again); a torso needs
the arms held out (T-pose). Each part becomes a region (`head`, `torso`,
`left_hand`, `left_arm`, `left_leg`, `left_foot` …), and **Work on it** opens it alone in Close-up. A new
head starts without expressions; the other parts keep them.

**Eyes** (the two dots on the map) puts in eyes that move: the skin round each
eye becomes the lids, with an almond-shaped opening, and a loose, glossy
eyeball with an iris and pupil goes in each socket (iris brown, blue, green,
grey, hazel or any colour; regions `left_eye`, `right_eye`). Round eyes already
sculpted in the sockets are used, as the ready-made heads have; on a plain head
the eyes go where the proportion rules put them. A Human skeleton gets
`LeftEye` and `RightEye` bones under `Head` that carry only the balls. Melt
joins leaves the balls loose; a new head takes the old eyes away. Putting eyes
in again only changes the iris colour.

**Expressions…** (Sculpt and Close-up, on the right) makes blend shapes: the
same face shaped another way (a smile, an open mouth, raised brows) that the
game mixes in with a slider, so a character can talk and react. **New
expression** starts from Smile, Sad, Angry, Brows up, Mouth open (the jaw turns
on a hinge in front of the ears), Oo, Ee or Blank, and with eyes in from Blink,
Wink left/right, Squint, Wide and Look left/right/up/down (the lids turn about
each eye's centre so they slide over the ball; Look turns the balls); the starts are placed with
the same rules as Proportions, so they are a rough first try. **Sculpt** shows
the expression on the model so the ordinary tools shape it (Reset area goes
back to the neutral face); **Done** keeps it. Bones, detail and sending wait
until Done. A slider per expression previews a mix without changing the
model. Expressions follow the model to more detail and are kept in the
project file.

**Sculpt tools:** Add clay, Carve, Smooth, Grab, Flatten, Pinch, and **Reset
area**, which brushes a spoiled part back towards the starting shape. Size and
Strength sliders sit on the right edge; a stylus's pressure sets the strength.
Hold **Hold to carve** with your thumb to turn Add into Carve while stroking.
**Mirror** copies strokes across the middle. **Detail** (Low / Med / High)
splits every triangle into four, keeping the sculpt; the top level is limited
on phones. **Pen only** (shown once a stylus is used) stops palm smudges.

**Close-up** (the Close-up tab) is for small detail: a face, fingers, hair.
Tap the part you want to work on (the **Area size** slider sets how far round
it reaches), or, once the model has bones and skin, pick **Head**, **Hands**,
**Feet** or a named part. The view closes in on it, the rest of the model is
shaded, and every tool only reaches inside it, so a stroke on a lip cannot
touch the nose and the next finger along stays out (the area is measured along
the surface, not through the air). **More detail here** splits the triangles
in that area only (the note under it says how far apart the points are, and
lights up when small tools need more clay). Tools: **Crease** (a sharp groove:
eyelids, lips, between fingers), **Ridge** (a sharp raised line: brows, veins),
**Puff** (swells gently: lips, cheeks, fingertips), **Strands** (three fine
grooves along the stroke, like combed hair), plus Pinch, Smooth, Add clay,
Carve and, in Advanced, Grab. **Pick another** chooses a new part; **Whole
model** steps back. The starting Figure has mitten hands: cut the fingers in
with Crease after adding detail to the hand.

**Paint** (the Paint tab) stores colour on the mesh's points (vertex colour),
so there is no UV unwrapping. **Brush** paints where you stroke (Opacity
slider, Soft/Hard edge), **Fill** colours a whole part with one tap (a part
ends at sharp edges or a different material), **Pick colour** picks a colour
off the model, **Soften** blurs colour edges. The strip along the bottom holds
the **material presets** (wood, wet wood, rusty iron, stone, earth, cloth,
pale skin, dead skin): one tap sets colour *and* shine. **Edit material**
changes a preset's colours, pattern and shine for this project. **Wear…**
has one-tap **Dirt in cracks**, **Worn edges** and **Grime from below**,
which read the model's shape. **Whole model** paints everything at once.

**Bones** (the Bones tab) gives the model a skeleton so it can move in the
game. Pick a template — **Human** (Godot's humanoid bone names: Hips, Spine,
LeftUpperArm, …, so Mixamo and library animations retarget), **Four-legged
animal**, **Simple prop** (a lid on a hinge) or **None**. Clay fits the joints
to the body; **Move joints** lets you drag the round handles (with Mirror on,
both sides move). **Auto-skin** works out which bone moves which part (a
"before auto-skin" checkpoint is added first). **Pose test** bends the model
when you drag a hand or foot, to check elbows and knees; poses are never saved.
**Fix-up** shows the chosen bone's pull as a heat map (blue none, red full) and
paints an area to follow it more or less. The **Figure** shape is a ready
T-pose body to start a character from.

The **history slider** at the bottom scrubs back and forward through every
step. Starting a new change from an earlier point drops the later steps.

The **game-ready meter** (top left) is green when the model will just work in
a game, yellow when something is worth a look (bones without skin, a figure
on the prop budget, much more detail than the budget keeps, off-centre), red
when it floats above the ground or sinks into it. Tap it to see why; each
problem with an easy fix has a one-tap button (e.g. **Stand it on the ground**).

**Send to game** opens a short panel (meter, budget, and in Advanced the
export options), then writes `<project name>.glb`, simplified to the game budget
(meshoptimizer), with sharp edges kept sharp: metres, origin at the base,
front facing +Z, mesh named after the project. On a tablet it opens the share sheet
(Save to Files, a synced cloud folder); on a desktop it downloads. Put it in
your Godot project's `assets` folder and Godot imports it. Paint goes along as
vertex colour (`COLOR_0`), a skinned model carries its skeleton and weights
(`JOINTS_0`/`WEIGHTS_0`, bones resting unrotated at their joints), expressions
travel as named morph targets (Godot: blend shapes, with the same names), and each preset becomes its own material with its
roughness and metalness (`earth_crate_wet_wood`, …). **File → Godot tips**
has a short import checklist; if a model ever shows up white in Godot, turn on
the material's *Vertex Color → Use as Albedo*.

Fine detail from Close-up is smaller than the game's triangles, so Send to game
offers **Keep the fine detail from Close-up** (on by default once Close-up was
used): the file then carries the paint as a texture and the sculpted detail as a
**normal map** (with tangents), so creases, wrinkles and strands still catch
the light on the lighter game model.

In Advanced, **Paint: baked into textures** (512–2048) puts the paint into a
PNG inside the .glb instead of on the corners, plus the normal map, so detail
the lighter game mesh would lose survives. The layout is simple (each triangle gets its
own small patch, not an xatlas unwrap), so close up you may see faint seams.
**Two lighter versions** also writes `_lod1` and `_lod2` files at a half and a
quarter of the triangles (Godot also makes its own LODs on import).

**On a phone** held upright the model fills the screen and one bar at the
bottom holds the workspace tabs, the current tool and **More** (sliders and
buttons slide up). Sideways is best: tools left, brush right.

Work autosaves on the device (IndexedDB). **Save .clay** downloads the project
as readable JSON: settings plus the list of steps.

## Scripts (working with Claude)

Open **Script**, press **Copy guide for Claude**, and paste it into a chat with
Claude: it lists the commands, the conventions (metres, Y up, front +Z) and the
current model. Paste the script Claude writes back into the panel and press
**Run**: it plays one command at a time, stops at the first error with its
line number, and **Undo script** takes the whole thing back.

```python
# cracks across the front of a rock
checkpoint("before cracks")
probe(from=[0, 0.25, 1], dir=[0, 0, -1])
sculpt("carve", path=[[-0.1, 0.25, 0.2], [-0.03, 0.22, 0.22], [0.05, 0.18, 0.21]], radius=0.008, strength=0.9)
sculpt("pinch", path=[[-0.1, 0.25, 0.2], [-0.03, 0.22, 0.22], [0.05, 0.18, 0.21]], radius=0.012, strength=0.5)
describe()
```

```python
# an old crate from a damp hold
paint.preset("all", "wet_wood")
paint.wear("dirt_in_cracks", 0.7)
paint.wear("grime_from_below", 0.6)
paint.fill([0, 0.5, 0], "earth")          # the lid
```

## Connecting Claude Desktop or Claude Code (MCP)

`public/clay-mcp.mjs` is a one-file MCP server (Node 18+, no packages). The
app serves it too: **File → Connect to Claude…** has a download link and the
setup lines.

```sh
claude mcp add clay -- node /path/to/clay-mcp.mjs          # Claude Code
```

```json
{ "mcpServers": { "clay": { "command": "node", "args": ["/path/to/clay-mcp.mjs"] } } }
```

(the second goes in Claude Desktop's `claude_desktop_config.json`). Then open
Clay in Chrome, Edge or Firefox **on the same computer** and turn on the switch
in **Connect to Claude**; a green "Claude connected" chip appears. Claude gets
six tools: `clay_command` (any command), `clay_script`, `clay_describe`,
`clay_screenshot` (front, back, left, right, top, three_quarter, current),
`clay_export` (saves the .glb straight into a folder, such as your Godot
project's `assets`) and `clay_help`. The server listens on
`http://127.0.0.1:41847` only (set `CLAY_PORT` to change it); Clay asks it for
work and sends answers back, so nothing leaves the computer. It cannot reach a
tablet or phone, and Safari may block the local connection.

**Made for Claude, usable by hand:**

- **Make from words** (top of the shape picker, or `make("an old waterlogged
  crate of earth")`): a starting model with named parts, paint and bones.
  Knows crates/boxes/coffins, rocks, barrels, planks/doors, sailors, the
  vampire, people, four-legged animals, balls/heads, posts/logs and blocks.
  It is a word library, not an AI; Claude does the rest with commands.
- **Parts** (Paint → Parts…, or `region.part/box/sphere/bones`): name a part
  ("lid", "face") and paint or sculpt it in one go:
  `paint.preset("lid", "rusty_iron")`, `sculpt.region("lid", "flatten")`.
  A skinned figure's body parts (head, hands, torso, legs, feet…) work as
  regions without naming them.
- **Mood** (Paint → Wear…, or `paint.mood("waterlogged and rotten")`): swaps
  materials and adds wear from words like waterlogged, rotten, old, muddy,
  rusty, scuffed, broken.
- **Rig suggestion** (`bones.suggest()`): picks the skeleton for the shape,
  fits it and auto-skins.

The in-app "Ask Claude" box with your own API key (an optional later step in
the plan) is not built.

## The command layer

Every button calls a command, and scripts or Claude call the same ones. In the
browser console:

```js
clay.run('help')                                        // every command and its usage
clay.run('rename', { name: 'earth crate' })
clay.run('new', { shape: 'crate', size: [0.8, 0.5, 0.5] })
clay.run('describe')                                    // size, triangles, budget, as text
clay.run('undo', { count: 2 })
await clay.run('export')                                // { fileName, data, triangles }
```

Shapes: `crate`, `cube`, `sphere`, `cylinder`, `plank`, `figure`, `animal`. Tools: `add`, `carve`,
`smooth`, `grab`, `flatten`, `pinch`, `reset`, and for small detail `crease`, `ridge`,
`puff`, `strands`. Close-up: `sculpt(..., area={"at": [x, y, z], "radius": 0.06})`
or `area="head"` keeps a stroke inside one part; `detail.local(area=...)` adds
detail there only. Paint commands: `paint.brush`,
`paint.soften`, `paint.fill`, `paint.all`, `paint.preset`, `paint.wear`,
`paint.pick`, `paint.recipe`, `paint.materials`. Bones commands: `bones.template`,
`bones.list`, `bones.move`, `bones.fit`, `bones.autoskin`, `bones.paint`,
`bones.weights`, `bones.pose`, `bones.rest`, `bones.suggest`. Parts: `region.part`,
`region.box`, `region.sphere`, `region.bones`, `region.delete`, `region.list`,
`paint.region`, `paint.swap`, `sculpt.region`. Expressions: `expression.new(name,
start="smile")`, `expression.edit`, `expression.done`, `expression.rename`,
`expression.delete`, `expression.list`, `expression.preview(mix={"Smile": 0.5})`. Eyes: `eyes.add(iris="blue")` (then the starts `blink`, `wink_left`, `wink_right`, `squint`, `wide`, `look_left`, `look_right`, `look_up`, `look_down`).
Body parts: `part.add("head", style="realistic")`, `part.add("hand", style="relaxed",
side="both")`, `part.add("foot", style="boot")`, `part.add("torso", style="feminine")`, `part.add("arm", style="strong")`, `part.add("leg", style="lean")`, `part.list`, `part.fuse` (melt the joins into one surface). Your own parts: `part.save("head", name="Grumpy head")` (or `"hand"`, `side="right"` …) saves a part to your library, `part.add(saved="Grumpy head")` puts it on another figure (sized to it, mirrored for the other side, fitted at the join; a head keeps its expressions), `part.save("nose", name="Roman nose")` keeps a nose as its shape on the face and `part.add(saved="Roman nose")` swaps it for another head's nose (region `nose`), `part.save("ear", name="Elf ear")` keeps an ear as its shape on the side of the head and `part.add(saved="Elf ear")` swaps it for both ears of another head (`side="left"` or `"right"` for one; regions `left_ear`, `right_ear`), `part.library()` and `part.forget("Grumpy head")`. `screenshot(view="front", region="head")` pictures one part close up.
Words: `make`, `paint.mood`.
Checking: `check()` is the game-ready meter; `ground(centre=true)` and
`move(by=[x, y, z])` move the whole model (bones too). `export(bake=1024,
lods=true)` bakes the paint and adds lighter versions.
Seeing: `screenshot`, `describe`. `export(budget="character")` overrides the
project budget for one export. Budgets: `prop` (3,000 triangles),
`character` (10,000), `hero` (25,000).

A project is a list of steps. Strokes are stored as their path, radius and
strength, and replaying them rebuilds exactly the same mesh, so the `.clay`
file is small and readable and the history survives closing the app.

## Layout

```
src/core/   command layer (clay.ts), scripts, project file, engine (model.ts), .glb export, autosave
src/core/regions.ts  named parts: masks, region sculpting
src/core/proportions.ts  finding the head; face and body proportion lines and shapes
src/core/suggest.ts  make-from-words, moods, rig suggestion (a word library)
src/core/bridge.ts   the browser end of the MCP connection
public/clay-mcp.mjs  the MCP server (stdio for Claude, localhost HTTP for Clay)
src/core/rig.ts  skeleton templates, auto-skin, fix-up brush, joint fitting, pose test (two-bone IK)
src/core/mesh/  starting meshes (surface nets for the figure), the sculpt mesh (spatial grid, undo deltas, vertex paint), brushes, paint
src/view/   three.js viewport, the touch camera, proportion guide drawing
src/ui/     Preact interface, file share/download, lessons, handbook and its SVG pictures
tests/      vitest: commands, meshes, brushes, paint, exact replay and undo, scripts, glTF validation
```

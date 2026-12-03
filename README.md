# Clay

A beginner 3D asset tool for tablets and phones: sculpt, paint and rig a simple
model, then send it straight to Godot as a `.glb`. Built as an installable web
app (PWA) with three.js, TypeScript and Preact.

**Status: Phase 2 (Paint).** Sculpt (six tools, mirror, detail levels, a
history you can scrub, the Run Script panel) and Paint (brush, fill,
eyedropper, soften, nine material presets, smart wear). Export simplifies to
the game budget and keeps the paint.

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
| Keys 1–6, `[` `]`, Ctrl+Z / Shift+Ctrl+Z | Pick tool, brush size, undo / redo |

**Sculpt tools:** Add clay, Carve, Smooth, Grab, Flatten, Pinch. Size and
Strength sliders sit on the right edge; a stylus's pressure sets the strength.
Hold **Hold to carve** with your thumb to turn Add into Carve while stroking.
**Mirror** copies strokes across the middle. **Detail** (Low / Med / High)
splits every triangle into four, keeping the sculpt; the top level is limited
on phones. **Pen only** (shown once a stylus is used) stops palm smudges.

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

The **history slider** at the bottom scrubs back and forward through every
step. Starting a new change from an earlier point drops the later steps.

**Send to game** writes `<project name>.glb`, simplified to the game budget
(meshoptimizer), with sharp edges kept sharp: metres, origin at the base,
front facing +Z, mesh named after the project. On a tablet it opens the share sheet
(Save to Files, a synced cloud folder); on a desktop it downloads. Put it in
your Godot project's `assets` folder and Godot imports it. Paint goes along as
vertex colour (`COLOR_0`), and each preset becomes its own material with its
roughness and metalness (`earth_crate_wet_wood`, …). **File → Godot tips**
has a short import checklist; if a model ever shows up white in Godot, turn on
the material's *Vertex Color → Use as Albedo*.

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

Shapes: `crate`, `cube`, `sphere`, `cylinder`, `plank`. Tools: `add`, `carve`,
`smooth`, `grab`, `flatten`, `pinch`. Paint commands: `paint.brush`,
`paint.soften`, `paint.fill`, `paint.all`, `paint.preset`, `paint.wear`,
`paint.pick`, `paint.recipe`, `paint.materials`. Budgets: `prop` (3,000 triangles),
`character` (10,000), `hero` (25,000).

A project is a list of steps. Strokes are stored as their path, radius and
strength, and replaying them rebuilds exactly the same mesh, so the `.clay`
file is small and readable and the history survives closing the app.

## Layout

```
src/core/   command layer (clay.ts), scripts, project file, engine (model.ts), .glb export, autosave
src/core/mesh/  starting meshes, the sculpt mesh (spatial grid, undo deltas, vertex paint), brushes, paint
src/view/   three.js viewport and the touch camera
src/ui/     Preact interface, file share/download
tests/      vitest: commands, meshes, brushes, paint, exact replay and undo, scripts, glTF validation
```

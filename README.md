# Clay

A beginner 3D asset tool for tablets and phones: sculpt, paint and rig a simple
model, then send it straight to Godot as a `.glb`. Built as an installable web
app (PWA) with three.js, TypeScript and Preact.

**Status: Phase 0 (Foundation).** App shell, touch camera, the command layer,
autosave, `.clay` save/open, and `.glb` export of a starting shape.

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
| Mouse: left drag, right drag, wheel | Orbit, pan, zoom |

**Send to game** writes `<project name>.glb`: metres, origin at the base, front
facing +Z, mesh named after the project. On a tablet it opens the share sheet
(Save to Files, a synced cloud folder); on a desktop it downloads. Put it in
your Godot project's `assets` folder and Godot imports it.

Work autosaves on the device (IndexedDB). **Save .clay** downloads the project
as readable JSON: settings plus the list of steps.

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

Shapes: `crate`, `cube`, `sphere`, `cylinder`, `plank`. Budgets: `prop`
(3,000 triangles), `character` (10,000), `hero` (25,000).

## Layout

```
src/core/   command layer (clay.ts), project file, shapes, model replay, .glb export, autosave
src/view/   three.js viewport and the touch camera
src/ui/     Preact interface, file share/download
tests/      vitest: commands, .clay round-trip, glTF validator on every export
```

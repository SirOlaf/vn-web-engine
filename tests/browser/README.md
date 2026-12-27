# Real browser storage checks

No IndexedDB mock or packages are used. From `web-engine`, run:

```sh
npm run build
python3 -m http.server 8001 --bind 127.0.0.1
```

Open `/tests/browser/platform.html` on that server. Click **Run storage tests**
and expect PASS. Click **Run single-record tests** to verify `IndexedDbStore.get`, `keys`, and `put`, and expect PASS. Click **Write reload fixture**, reload the page, then click
**Check reload fixture** and expect PASS. Tests use isolated database namespaces
and delete their own fixtures; they do not touch game/profile user data.

The normal static server intentionally serves only the built website, so use this
separate development server for the test harness. The built NOAH asset laboratory
at `/assets.html` on `npm start` can exercise **User data** without any game API endpoint.

`/tests/browser/input.html` runs DOM input checks automatically, including
letterboxing, edge consumption, wheel events, selectable text, focus loss, touch taps,
long-press and two-finger right clicks, dragging, secondary contacts, capture loss, and mouse regression.
Touch events are synthetic and capture is stubbed; physical device testing is still needed.
`/tests/browser/noah-paths.html` checks native Windows path persistence and
stable achievement identifiers across a real IndexedDB close/reopen. Both use
the same built modules as the app. The path test creates and removes only its
own randomly named test database.

`aokana-dom-text.html` checks continuous selectable raster text, incremental reveal,
vertical text, clearing and teardown against generated text and pixels only. It
also checks canvas/DOM alignment through the shared window host's scaling and
page expansion. It does not open a game installation or display game assets.

`rscript-dom-text.html` checks RScript vertical DOM text using synthetic glyphs:
column placement during reveal, clipping, blank columns, selection and copying,
transparent overlays, larger natural text and horizontal text. After building,
open `/tests/browser/rscript-dom-text.html` on the development server above and
expect PASS. No game installation is needed.

`himorogi-dom-text.html` checks Himorogi's selectable text on its canvas and text layers using
generated text: glyph placement, reveal, occlusion by overlying graphics, input handling over text
and past the end of short lines, custom reader styles, and vertical columns. Open
`/tests/browser/himorogi-dom-text.html` on the same server and expect PASS.

`draw-list.html` exercises the reusable Canvas sprite backend: seven pixel checks for RGB modulation, opacity, source cropping, invalidation and clearing. Copy it to `dist/draw-list-test.html` and open that page through the existing development server.

`dom-text-style.html` checks reader DOM text styles: custom families with the game
font as fallback, size scaling, natural layout, color overrides, dropped effects,
important reader CSS and restoration of native styling, without replacing text
nodes. Copy it to `dist/dom-text-style-test.html` and open it through `npm run start:debug`.

`scene-graphics.html` renders captured first-scene frames and checks triangle
interpolation, tint, additive blending and painter order. Generate its fixtures
with `NOAH_SCENE_CAPTURE=1 npm run verify:scene`, copy the HTML to
`dist/scene-graphics-test.html`, then open that path on the asset server.

`installation.html` additionally mounts the production Svelte game-file controls against generated
bytes. Run `npx vite --host 127.0.0.1`, then open `/tests/browser/installation.html` on that server.
Its file-cache namespace is isolated from game installations. Use **Keep game files in browser**,
reload, then **Open saved game files** to exercise the same controls used by both players.
In a browser with directory picker support, **Remember generated folder for reload**, reload,
then **Check restored folder and forget** verifies handle storage, automatic restoration through
the production controls, and forgetting without unmounting the selected files. The fixture uses
an isolated generated OPFS folder; it neither selects nor reads a game installation.

# Himorogi

Runs the script machine of `plugin/Script.dll`, the engine of the FLOWERS series by Innocent Grey.
[docs/himorogi-engine.md](../../../docs/himorogi-engine.md) describes the native engine: archives,
opcodes, modes, layouts and the differences between volumes.

## Layout

- `installation-markers.ts`, `revision.ts`, `files.ts`: recognizing an installation, selecting the
  engine revision by the SHA-256 of `plugin/Script.dll`, and reading resources from `.iga` archives.
- `config.ts`: `save/config.dat` in its native layout. It holds settings, read messages, seen
  pictures and movies, taken choices and cleared routes.
- `runtime/`: the game without any browser dependency. `game.ts` executes one script record per
  frame at 55 frames per second and owns the modes; `scene.ts`, `tween.ts` and `shake.ts` move the
  pictures; `message-window.ts`, `text-layout.ts` and `choice.ts` draw the interface; `credits.ts`
  plays the credits. `host.ts` is everything the runtime asks of its host.
- `browser/`: a 1280x720 2D canvas, Web Audio, movies and input.

The archive and script readers are in `src/formats/himorogi/`.

## State

_Printemps_ plays from `start.s` through its scenario: backgrounds, sprites and their movements,
faces, crossfades, shakes, horizontal and vertical text with ruby, music, effects, voices, the
opening movie, the credits, choices, the lily gauge, and skip, auto and fast-forward. `config.dat`
can be imported and exported.

Not implemented:

- The title, save, load, configuration, backlog, gallery and exit screens. **Play** starts a new
  game, the end of the scenario returns to the player page, and the window's buttons for these
  screens show a notice. Progress in the scenario cannot be saved.
- Native `savedataNN.dat` files. Their layout is documented.
- _Été_, _Automne_ and _Hiver_. Their revisions are recognized and refused with a message. An opcode
  that _Printemps_ does not use stops the game and names its position.

To add a screen, map its mode in `Script.dll` first, extend the documentation, and give it a class
like `ChoiceScreen` that `game.ts` updates and draws. To add a volume, add its revision data and the
opcodes its scripts use; differences belong in `HimorogiRevision`.

## Differences from the original

- Pictures and sounds load asynchronously. A scene change waits for its pictures, which are
  requested ahead of time.
- A frame drawn by the original is sampled about a third of a pixel off when its window is scaled,
  which softens it slightly. The canvas is not resampled.
- A sound effect that does not loop is not looped after a fast-forward either. Hiver's engine
  corrects this too.
- The scenario stands still while its tab is hidden; music and voices play on.
- Text uses the browser's rendering of ＭＳ 明朝, or another Mincho font where it is missing.

## Checks

`npm run verify:himorogi -- "/path/to/game"` decodes every archive, parses every script and plays the
scenario to its end without output. An optional second argument selects the option to take in every
choice. `tests/himorogi.test.mjs` covers the systems with synthetic scripts.

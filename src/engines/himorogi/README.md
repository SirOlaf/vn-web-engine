# Himorogi

Runs the script machine of `plugin/Script.dll`, the engine of the FLOWERS series by Innocent Grey.
[docs/himorogi-engine.md](../../../docs/himorogi-engine.md) describes the native engine: archives,
opcodes, modes, layouts and the differences between volumes.

## Layout

- `installation-markers.ts`, `revision.ts`, `files.ts`: recognizing an installation, selecting the
  engine revision by the SHA-256 of `plugin/Script.dll`, and reading resources from `.iga` archives.
- `save-data.ts`: `save/savedataNN.dat` in its native layout, including the thumbnail.
- `config.ts`: `save/config.dat` in its native layout. It holds settings, read messages, seen
  pictures and movies, taken choices and cleared routes.
- `runtime/`: the game without any browser dependency. `game.ts` executes one script record per
  frame at 55 frames per second and owns the modes; `scene.ts`, `tween.ts` and `shake.ts` move the
  pictures; `message-window.ts`, `text-layout.ts` and `choice.ts` draw the interface; `backlog.ts`
  keeps the messages; `credits.ts` plays the credits. `host.ts` is everything the runtime asks of its
  host.
- `runtime/screens/`: the screens above the scenario. `screen.ts` defines what a screen may do and the
  fades they share. `game.ts` keeps them in a stack, updates the top one and draws them all.
- `browser/`: a 1280x720 2D canvas, Web Audio, movies and input.

The archive and script readers are in `src/formats/himorogi/`.

## State

_Printemps_ is complete: the logos and the title, the scenario with its music, voices, movie, credits
and choices, saving and loading with the quick save, the backlog, the settings with the volumes of the
characters, the exit menu, and the extras with pictures, music, voices, comics and endings.

Saves and `config.dat` can be imported and exported, and are interchangeable with the original in both
directions.

Not implemented:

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
- A save holds neither the message number nor the colour of a plain background. The original keeps those
  from before loading, which marks a wrong message as read and can show a wrong colour; here they are
  taken from the script before the saved position. A sound of the second channel that does not loop is
  not started again.
- Thumbnails are averaged. The original picks single pixels.
- The setting that moves the pointer is kept but has no effect, as a page cannot move it.
- The aspect ratio setting is the stretch option of the player page, which the browser keeps for all
  games. `config.dat` records it, but an imported one does not change it. Leaving the game returns to
  the player page.
- A save that does not match its script is refused with a message, and the scenario goes on.
- In the gallery, a finger can drag pictures that are larger than the screen. The original scrolls them with
  the wheel only.
- Changing the music volume does not bring back music that has faded out.
- The scenario stands still while its tab is hidden; music and voices play on.
- Text uses the browser's rendering of ＭＳ 明朝, or another Mincho font where it is missing.

## Checks

`npm run verify:himorogi -- "/path/to/game"` decodes every archive, parses every script and plays the
scenario to its end without output. Along the way it saves, restores each save in another game and
compares what that game saves, and does the same with the saves in the installation. An optional second
argument selects the option to take in every choice, or one after the other for a number like `0120`. `tests/himorogi.test.mjs` covers the systems with synthetic scripts.

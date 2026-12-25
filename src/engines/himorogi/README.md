# Himorogi

Runs the script machine of `plugin/Script.dll`, the engine of the FLOWERS series by Innocent Grey.
[docs/himorogi-engine.md](../../../docs/himorogi-engine.md) describes the native engine: archives,
opcodes, modes, layouts and the differences between volumes.

## Layout

- `installation-markers.ts`, `revision.ts`, `files.ts`: recognizing an installation, selecting the
  engine revision by the SHA-256 of `plugin/Script.dll`, and reading resources from `.iga` archives.
- `volumes/`: the data of every volume: its files, layouts and the ways its engine differs.
- `save-data.ts`: `save/savedataNN.dat` in the native layout of every volume, including the thumbnail.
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

_Printemps_, _Été_ and _Automne_ are complete: the logos and the title, the scenario with its music,
voices, movie, credits and choices, saving and loading with the quick save, the backlog, the
settings with the volumes of the characters, the exit menu, and the extras with pictures, music,
voices, comics and endings. The later two also have the button that returns to earlier choices,
replays of their endings and second credits, and the comics of _Automne_ speak.

Saves and `config.dat` can be imported and exported, and are interchangeable with the original in both
directions.

Not implemented:

- _Hiver_. Its revision is recognized and refused with a message. An opcode that no supported volume uses
  stops the game and names its position.

To add a screen, map its mode in `Script.dll` first, extend the documentation, and give it a class
like `ChoiceScreen` that `game.ts` updates and draws. To add a volume, add its data to `volumes/` and
the opcodes its scripts use; differences belong in `HimorogiRevision`.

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
- A save of _Été_ or _Automne_ does not hold the backlogs of the choices taken. After loading, returning to a choice
  empties the backlog in the original and removes the speaker's name from the window; here the backlog
  is cut where the choice was. The music returns with its full volume.
- In _Été_ and _Automne_, a fast-forward that passes a movement moves all other sprites to the left edge until the
  next scene. Here they keep their places. The original also puts sprites back where they were before
  a movement that ended by itself, and those of easing 4 at the lowest or highest point of their swing;
  here every sprite stands where its movement leaves it.
- The original fills a page of vertical text with the latest lines of the backlog after a fast-forward or
  loading. Lines of opcode `3F` between its messages then appear on the page and push out the first
  ones. Here the page shows its own messages.
- In _Été_ and _Automne_, a second effect channel that the script has lowered returns at full volume after a
  fast-forward or loading. Here it stays lowered, which Hiver's engine corrects too. Volume changes also
  apply to sounds that begin during a fast-forward and to music whose setting is at zero, and a save
  made during a change holds the level it leads to.
- Thumbnails are averaged. The original picks single pixels.
- The setting that moves the pointer is kept but has no effect, as a page cannot move it.
- The aspect ratio setting is the stretch option of the player page, which the browser keeps for all
  games. `config.dat` records it, but an imported one does not change it. Leaving the game returns to
  the player page.
- A save that does not match its script is refused with a message, and the scenario goes on.
- In the gallery, a finger can drag pictures that are larger than the screen. The original scrolls them with
  the wheel only.
- Changing the music volume does not bring back music that has faded out.
- Fast-forwarding and skip mode stop where a scene without message numbers begins, and Control does not
  hurry it, unless the player allows skipping unread messages, the message after it has been read, or
  it ends the scenario with a clear flag that is set. The original passes such scenes unseen. Nothing
  records that the last lines of the epilogues were seen, so these always count as unseen.
- The original has a volume for eight characters and gives all others the ninth, so the tenth slider
  of the settings does nothing. In _Printemps_, it also looks for the eighth character by a prefix that
  no voice has. Here every slider works, and the last one is for the voices that no other has.
- A loop of the first effect channel also plays on after loading and after a fast-forward.
- After a fast-forward, a page of vertical text in _Printemps_ shows the messages before the current
  one, as in later volumes. The forward button stops the voice in every volume.
- Opening a screen ends auto and skip mode. In the original, the first click in the screen does, and is
  lost.
- In the original, returning to a choice forgets where movements led, so `75` can take away a sprite
  that stands still. Here it only takes away sprites that have moved.
- The scenario stands still while its tab is hidden; music and voices play on.
- Text uses the browser's rendering of ＭＳ 明朝, or another Mincho font where it is missing.

## Checks

`npm run verify:himorogi -- "/path/to/game"` decodes every archive, parses every script and plays the
scenario to its end without output. Along the way it saves, restores each save in another game and
compares what that game saves, and does the same with the saves in the installation. An optional second
argument selects the option to take in every choice, or one after the other for a number like `0120`. A
third one lists clear flags of an earlier playthrough, like `1,2`. In volumes with such scripts, it also
returns to every choice taken, and plays the epilogue and the replays of the endings. `tests/himorogi.test.mjs` covers the systems with synthetic scripts.

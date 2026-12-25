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
  keeps the messages; `investigation.ts` lets the player examine a scene; `flash.ts` covers it with a colour;
  `credits.ts` plays the credits. `host.ts` is everything the runtime asks of its
  host, whose answers stop once the game has ended.
- `runtime/screens/`: the screens above the scenario. `screen.ts` defines what a screen may do and the
  fades they share. `game.ts` keeps them in a stack, updates the top one and draws them all.
- `browser/`: a 1280x720 2D canvas, Web Audio, movies and input, and the
  [selectable text](../../../docs/dom-text.md#himorogi) over the canvas.

The archive and script readers are in `src/formats/himorogi/`.

## State

All four volumes are complete: the logos and the title, the scenario with its music,
voices, movie, credits and choices, saving and loading with the quick save, the backlog, the
settings with the volumes of the characters, the exit menu, and the extras with pictures, music,
voices, comics and endings. From _Été_, they have the button that returns to earlier choices,
replays of their endings and second credits, and the comics speak from _Automne_. _Hiver_ adds investigations,
the sequences of pictures and voices before its title, credits that scroll, and a page with movies.

Saves and `config.dat` can be imported and exported, and are interchangeable with the original in both
directions.

An opcode that no volume uses stops the game and names its position.

To add a screen, map its mode in `Script.dll` first, extend the documentation, and give it a class
like `ChoiceScreen` that `game.ts` updates and draws. To add a volume, add its data to `volumes/` and
the opcodes its scripts use; differences belong in `HimorogiRevision`.

## Differences from the original

- Pictures and sounds load asynchronously. A scene change waits for its pictures, which are
  requested ahead of time.
- A frame drawn by the original is sampled about a third of a pixel off when its window is scaled,
  which softens it slightly. The canvas is not resampled.
- A sound effect that does not loop does not play again after a fast-forward or loading, as in _Hiver_. The
  earlier engines play the last one of the second channel again, and _Printemps_ even loops it.
- A save holds neither the message number nor the colour of a plain background. The original keeps those
  from before loading, which marks a wrong message as read and can show a wrong colour; here they are
  taken from the script before the saved position. _Hiver_ tells white from black in its saves, the only
  colours that scripts use.
- From _Été_, a save does not hold the backlogs of the choices taken. After loading, returning to a choice
  empties the backlog in the original and removes the speaker's name from the window; here the backlog
  is cut where the choice was. The music returns with its full volume.
- From _Été_, a fast-forward that passes a movement moves all other sprites to the left edge until the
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
- _Hiver_ stops for good if effects are skipped during the sequence before its title. Here that setting does
  not shorten the sequence. After the end of the scenario, a click or Control passes a sequence that was watched
  before it is even shown.
- Returning to an earlier choice forgets what was examined since the story began.
- The setting that skips effects also skips the black before a movie of the extras. A click hurries the fades
  after it, as it does all others; in the original, only the right button does.
- Once _Hiver_ has another opening, a fast-forward stops at that one until it has been seen. The original looks
  whether the first opening was seen, and passes the other one.
- After a fast-forward, a page of vertical text in _Printemps_ shows the messages before the current
  one, as in later volumes. The forward button stops the voice in every volume.
- Opening a screen ends auto and skip mode. In the original, the first click in the screen does, and is
  lost.
- In the original, returning to a choice forgets where movements led, so `75` can take away a sprite
  that stands still. Here it only takes away sprites that have moved.
- The scenario stands still while its tab is hidden; music and voices play on.
- The original starts only once. Here a volume does not start while it runs in another tab, which would write
  over its progress, and its saves cannot be imported meanwhile.
- A touchpad sends many small movements. They add up to the notches of a wheel, each of which passes a message.
- Text uses the browser's rendering of ＭＳ 明朝, or another Mincho font where it is missing.

## Checks

`npm run verify:himorogi -- "/path/to/game"` recognizes every archive entry, parses every script and plays the
scenario to its end without output. Along the way it saves, compares each save with the game, restores it in
another game and compares what that game saves. It also restores the saves in the installation. An optional second
argument selects the option to take in every choice, or one after the other for a number like `0120`. A
third one lists clear flags of an earlier playthrough, like `1,2`. In volumes with such scripts, it also
returns to every choice taken, and plays the epilogue and the replays of the endings. A single choice of
options only leads through some of the scripts, so it then plays each of them by itself, and uses every screen at
random. In _Hiver_, `0200332312110210120002030` leads to an investigation, where it examines everything there
is. It cannot tell whether a frame looks right. `tests/himorogi.test.mjs` covers the systems with synthetic scripts.

# Himorogi

Reimplements the script engine of `plugin/Script.dll`, used by Innocent Grey's _FLOWERS_ series.
See [docs/himorogi-engine.md](../../../docs/himorogi-engine.md) for the native engine reference:
archives, opcodes, modes, binary layouts, and per-volume differences.

## Layout

- `installation-markers.ts`, `revision.ts`, `files.ts`: installation detection, engine revision
  selection by the SHA-256 hash of `plugin/Script.dll`, and asset reading from `.iga` archives.
- `volumes/`: per-volume definitions—asset tables, screen and save layouts, and revision-specific
  behavior flags.
- `save-data.ts`: reads and writes `save/savedataNN.dat` in each volume's native layout, including
  BMP thumbnails.
- `config.ts`: reads and writes `save/config.dat` in its native layout (settings, read flags, seen
  CGs and movies, taken choices, and clear flags).
- `runtime/`: browser-independent game engine. `game.ts` runs one script record per frame at 55 FPS
  and drives mode transitions; `scene.ts`, `tween.ts`, and `shake.ts` handle backgrounds, sprites,
  and motion; `message-window.ts`, `text-layout.ts`, and `choice.ts` render dialogue and choices;
  `backlog.ts` stores message history; `investigation.ts` implements scene investigations;
  `flash.ts` handles screen flashes; `credits.ts` plays ending credits. `host.ts` defines the host
  interface; pending host responses stop taking effect once the game ends.
- `runtime/screens/`: UI screens stacked above the scenario. `screen.ts` defines the screen
  interface and shared fade transitions. `game.ts` maintains a screen stack, updating only the top
  screen while drawing all active screens.
- `browser/`: 1280×720 2D canvas renderer, Web Audio playback, movie playback, input handling, and
  [selectable DOM text](../../../docs/dom-text.md#himorogi) overlaid on the canvas.

Archive and script parsers live in `src/formats/himorogi/`.

## Status

All four volumes are complete: startup logos and title screens, full scenario playback (music,
voices, movies, credits, and choices), manual save/load slots and quick save, backlog, settings
with per-character voice volumes, the exit menu, and extras (CG gallery, music room, cast voice
comments, four-panel comics, and endings list). Starting with _Été_, volumes add rewinding to
earlier choices, ending replays, and a second credits sequence; starting with _Automne_, the
four-panel comics include clickable voiced lines. _Hiver_ adds scene investigations, post-clear
pre-title graphic and voice sequences, scrolling main credits, and a movie room in extras.

Save slots and `config.dat` can be imported and exported and are interchangeable with the original
Windows games in both directions.

Encountering an opcode unused by any volume halts execution and reports its script position.

To add a screen, document its mode in `Script.dll` first, update the engine reference, and
implement a screen class (like `ChoiceScreen`) updated and drawn by `game.ts`. To add a volume, add
its data module under `volumes/`, implement any opcodes its scripts require, and express behavioral
differences in `HimorogiRevision`.

## Differences from the original

- **Asynchronous asset loading:** Images and audio load asynchronously. Scene changes wait for
  required images, which are prefetched ahead of time.
- **Scaled frame sampling:** When its window is scaled, the original engine samples frames roughly
  a third of a pixel off, slightly softening the image. The browser canvas does not apply that
  resampling offset.
- **Non-looping sound effects after reload or fast-forward:** Non-looping sound effects do not
  restart after loading a save or ending a fast-forward, matching _Hiver_. Earlier native engines
  replay the last sound on SE channel 1, and _Printemps_ even loops it.
- **Message number and solid background color in saves:** Native saves store neither the current
  message number nor the RGB color of a solid background. The original engine keeps whatever values
  were active before loading, which can mark the wrong message as read or show the wrong color.
  Here, both are recovered by scanning the script up to the saved offset. (_Hiver_ distinguishes
  white from black in its saves, which are the only solid colors its scripts use.)
- **Backlog and BGM volume after rewinding to a choice:** Starting with _Été_, saves do not store
  backlog snapshots for recorded choice points. In the original engine, loading a save and
  rewinding to an earlier choice empties the backlog and clears the speaker name; here, the backlog
  is truncated back to that choice. BGM resumes at full volume.
- **Sprite placement after fast-forwarding or finished tweens:** Starting with _Été_,
  fast-forwarding past a tween in the original engine shifts all other sprites to the left edge
  until the next scene, resets sprites whose tweens finished naturally back to their pre-tween
  positions, and leaves easing-4 sprites at the peak or trough of their swing. Here, unrelated
  sprites keep their positions, and every tweened sprite stays where its tween ends.
- **Vertical text pages after fast-forwarding or loading:** After loading or ending a fast-forward,
  the original engine rebuilds a vertical text page from the latest backlog entries, causing `3F`
  backlog-only lines to appear on the page and push earlier lines off. Here, vertical pages retain
  and display only their own messages.
- **Sound channel volume percentages:** In _Été_ and _Automne_, SE channel 1 resets to full volume
  after loading or ending a fast-forward even if the script had lowered it. Here, the lowered
  percentage is preserved (matching _Hiver_). Volume changes also apply to sounds started during
  fast-forward and to BGM when the user's volume setting is 0; saving mid-fade stores the target
  level.
- **Save thumbnails:** Thumbnails are downsampled with area averaging rather than point sampling.
- **Auto-move pointer option:** The "move pointer to default buttons" setting is preserved in
  `config.dat` but has no effect because a web page cannot move the OS cursor.
- **Aspect ratio and exit behavior:** The aspect-ratio setting maps to the player page's stretch
  toggle, which the browser stores globally across games. Changes are written to `config.dat`, but
  importing a `config.dat` does not alter the browser toggle. Exiting the game returns to the
  player page.
- **Invalid saves:** A save whose offset does not match its script is rejected with an error notice
  while the current scenario continues running.
- **Touch scrolling in the CG gallery:** Oversized CGs can be dragged by touch in addition to
  mouse-wheel scrolling (the original supports the mouse wheel only).
- **BGM volume after fade-out:** Adjusting the BGM volume slider does not restart music that has
  already faded out.
- **Skipping scenes without message numbers:** Fast-forwarding and skip mode stop at the start of
  scenes that have no `0C` message numbers (and holding Control does not accelerate them), unless
  skipping unread text is enabled, the message following the scene has already been read, or the
  scene ends the scenario with an already-set clear flag. The original engine skips past these
  scenes unread. Because nothing marks the final lines of epilogues as read, they always count as
  unread.
- **Character voice sliders:** The original engine maps only eight named characters and sends all
  other voices to the ninth slider, leaving the tenth slider unused; in _Printemps_, the eighth
  character also uses a prefix that no voice file matches. Here, every slider works, and the last
  slider controls all remaining voices.
- **Looping SE channel 0:** A looping sound on SE channel 0 also resumes after loading a save or
  ending a fast-forward.
- **_Hiver_ pre-title sequence skipping:** In the original _Hiver_, enabling "skip effects" during
  the post-clear pre-title sequence permanently halts the game. Here, that setting does not skip the
  sequence. Once the sequence has been watched to completion, a click or Control after the scenario
  ends skips it before it even appears.
- **Investigation state on choice rewind:** Rewinding to an earlier choice clears all investigation
  progress recorded since the start of the story.
- **Extras movie fades:** Enabling "skip effects" also skips the fade to black before an extras
  movie. Left-clicking hurries the post-movie fades just like any other screen fade (in the
  original, only right-clicking does).
- **_Hiver_ second opening movie:** Once _Hiver_ unlocks its second opening (`op2.mpg`),
  fast-forwarding stops at it until that opening has been seen. The original checks whether the
  first opening was seen and skips past the second.
- **_Printemps_ vertical pages and advancing:** After fast-forwarding in _Printemps_, a vertical
  text page shows the earlier messages on that page, matching later volumes. Advancing text stops
  the active voice in every volume.
- **Auto and skip mode when opening screens:** Opening any menu screen immediately disables auto
  and skip mode. In the original engine, the first click inside the opened screen disables them and
  is swallowed.
- **Tweens after rewinding to a choice:** In the original engine, returning to an earlier choice
  clears stored tween targets, allowing a subsequent `75` opcode to remove a stationary sprite.
  Here, `75` only affects sprites that have active tweens.
- **Hidden browser tabs:** Scenario execution pauses while the tab is hidden, while music and
  voices keep playing.
- **Single-instance lock:** The original game allows only one running instance. Here, a volume
  refuses to start while already open in another tab (preventing progress overwrites), and save
  imports are blocked while it is running.
- **Touchpad scrolling:** Many small scroll deltas from a touchpad are accumulated into discrete
  wheel notches, each advancing one message.
- **Font rendering:** Text uses the browser's rendering of `ＭＳ 明朝`, falling back to another
  Mincho font where it is unavailable.

## Verification

`npm run verify:himorogi -- "/path/to/game"` validates every archive entry, parses every script,
and runs the scenario headlessly to completion. Along the way, it creates saves, compares each save
against live game state, restores it into a fresh game instance, and verifies round-trip save
equality; it also loads any saves present in the installation.

An optional second argument selects choices—either a single option index applied to every choice,
or a digit sequence such as `0120` applied in order. An optional third argument lists comma-separated
clear flags from a prior playthrough, such as `1,2`. In volumes that support them, the verifier
also rewinds to every recorded choice, plays the epilogue, and runs ending replays. Because a
single choice path reaches only part of the script set, it then runs every remaining script
standalone and exercises every UI screen randomly. In _Hiver_, passing `0200332312110210120002030`
reaches an investigation and examines every region.

This script cannot check whether rendered frames look right. `tests/himorogi.test.mjs` covers the
engine subsystems with synthetic scripts.

# Himorogi engine reference

Himorogi is Innocent Grey's Direct3D 9 visual novel engine, used by all four _FLOWERS_ volumes.
This document describes its archive and script formats, frame loop, opcodes, scene model, UI
screens, and save data as the technical reference for `src/engines/himorogi/`.

Unless another volume is named, addresses refer to `plugin/Script.dll` from _FLOWERS -Le volume sur
printemps-_. Offsets written `state+N` and `scene+N` are byte offsets into the two heap objects
that `Script.dll` stores at `dword_104A715C` and `dword_104A71B0`.

## Confidence

- **Checked**: verified against all four installations or a native save file.
- **Read**: derived from decompiled code, not compared against the running native game.
- **Open**: not yet established. See [Open questions](#open-questions).

Everything is **Read** unless marked otherwise.

## Installations

`FLOWERS.exe` is a thin launcher. `Himorogi.dll` owns the window, frame loop, streams, and layers,
and loads the remaining plugin DLLs.

| File                   | SHA-256 prefix     | Volumes   |
| ---------------------- | ------------------ | --------- |
| `plugin/Himorogi.dll`  | `893da26d127fc57f` | all       |
| `plugin/D3D9Layer.dll` | `4f36e77413198076` | all       |
| `plugin/D3D9Font.dll`  | `a3bf3409d5107ca8` | all       |
| `plugin/Sound.dll`     | `ef5a7d525c9ca8f7` | all       |
| `plugin/Movie.dll`     | `541dc1945affddc5` | all       |
| `plugin/Script.dll`    | `92a12ed2a15fbd7d` | Printemps |
| `plugin/Script.dll`    | `c3d92deec620c091` | Été       |
| `plugin/Script.dll`    | `905cf989b46faba0` | Automne   |
| `plugin/Script.dll`    | `db233fb6c9f4edc3` | Hiver     |

Only `Script.dll` differs between volumes. Because it contains the script machine and every screen,
its hash selects the engine revision. The five shared DLLs are byte-identical across all four
volumes (**Checked**).

## Archives

`*.iga` archives are little-endian (**Checked**: every entry across all 32 archives).

| Offset | Content                                                             |
| ------ | ------------------------------------------------------------------- |
| 0      | `IGA0`                                                              |
| 4      | 12 bytes, unused for reading                                        |
| 16     | varint: byte length of the entry table                              |
| ...    | entries: three varints each (name offset, data offset, byte size)   |
| ...    | varint: byte length of the name table                               |
| ...    | names: one varint per CP932 byte; each name ends at the next offset |
| ...    | file data; data offsets are relative to this position               |

A varint accumulates 7 bits per byte, most significant first, terminating at the first byte with
bit 0 set: `v = (v << 7) | byte` until `v & 1`, then `v >> 1`.

Each file byte at index `i` is XORed with `(i + 2) & 0xFF`. Entries in `script.iga` are
additionally bitwise-inverted (`^ 0xFF`).

Archives mount as directories matching their stems: `bgimage/`, `fgimage/`, `system/`, `bgm/`,
`se/`, `voice/`, `script/`, and `video/`. Images are 24- or 32-bit BMP and PNG, audio is Ogg
Vorbis, and movies are MPEG-1 program streams. _Hiver_'s `system/search%02dmask.msk` files are raw
region maps, 1280 pixels wide, storing one region ID per byte.

## Script format

A script is a flat sequence of variable-length records (**Checked**: every script across all four
volumes parses cleanly to its final byte, and every jump and choice target lands on a record
boundary).

```
u8 opcode
u8 length      header plus operands, excluding the trailing string
u8 operands[length - 2]
u8 string[n]   CP932, present only for the opcodes listed below
```

The trailing string length `n` is encoded in the operands:

| Opcodes                               | Offset of `n` from record start |
| ------------------------------------- | ------------------------------- |
| `00 02 0F 10 12 22 27 28 3F 9C AE B4` | last operand byte               |
| `1D`                                  | byte 2                          |
| `25 2D`                               | byte 8                          |

Opcode `AE` never appears in any script; its layout is **Read**.

Jump targets are byte offsets from the beginning of the script. The engine maintains 256 signed
32-bit variables, reset on a new game and persisted in save files.

`start.s` is the entry script. It initializes variables 100–102 and jumps to the opening scene.

## Frame loop

`Himorogi.dll` caps the main loop at 55 FPS (every launcher makes the same `SetMaxFPS(0x37)` call).
On each frame, `UpdateFrame`:

1. instantiates the screen object required by the current mode;
2. runs the current mode's handler (`state+965`) once;
3. frees screen objects belonging to other modes;
4. draws the scene, followed by the current mode's overlay;
5. advances active sound fades.

**Each normal frame executes one script record.** Consecutive records therefore take roughly 18 ms
apiece, which directly shapes pacing. While fast-forwarding (`scene+8178`), records execute in a
tight loop within a single frame until a condition clears the flag, regardless of which mode a
record selects.

Every opcode handler returns the next record address and stores the next mode. Mode 2 continues
executing the script; all other modes wait on animation, media, or user input.

| Mode     | Purpose                                                    |
| -------- | ---------------------------------------------------------- |
| 0, 43    | startup logos and warnings                                 |
| 1        | title screen                                               |
| 2        | script execution                                           |
| 3        | message display                                            |
| 4        | scene rebuild and crossfade                                |
| 5        | timed wait                                                 |
| 7        | choice selection                                           |
| 9        | notebook                                                   |
| 10, 11   | save, load                                                 |
| 12, 13   | configuration, exit confirmation                           |
| 14       | backlog                                                    |
| 17       | wait for sound effect completion                           |
| 18       | wait for click                                             |
| 25       | pan the `AE` background                                    |
| 26       | movie playback                                             |
| 28       | quick-load confirmation                                    |
| 29       | screen flash                                               |
| 30 to 35 | extras: menu, CG, music, voice, four-panel comics, endings |
| 39, 41   | credits                                                    |
| 40       | message window fade                                        |

_Hiver_ renumbers the later modes: message window fade moves to 41, credits to 40 and 42, and
investigations occupy mode 37. All modes that can be stored in a save file keep the same numbers in
every volume (`save-data.ts` lists them).

## Opcodes

Operand references use byte offsets from the start of the record. Multi-byte integers (`s16`,
`u16`, `s32`, `u32`) are little-endian. The count column lists total occurrences in Printemps, Été,
Automne, and Hiver scripts respectively.

### Flow

| Op      | Counts          | Effect                                                                                                                   |
| ------- | --------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `01`    | 122 99 90 113   | End scenario. Returns to the title via a 3 s crossfade, or to the endings list after an [ending replay](#ending-replays) |
| `02`    | 96 86 78 95     | Load the named script and resume at offset 0. Ignored during an ending replay                                            |
| `04`    | 8 25 13 26      | `var[u16@2] = s32@4`                                                                                                     |
| `05`    | 151 187 137 107 | `var[u16@2] += s32@4`                                                                                                    |
| `06`    | 5 19 12 25      | Jump to `u32@12` if `var[u32@4] == s32@8`                                                                                |
| `07`    | unused          | Same as `06`, `!=`                                                                                                       |
| `08`    | 10 7 5 7        | Same as `06`, `>`                                                                                                        |
| `09`    | 0 1 1 2         | Same as `06`, `<`                                                                                                        |
| `0A 0B` | unused          | Same as `06`, `>=` and `<=`                                                                                              |
| `0D`    | 195 112 74 69   | Unconditional jump to `u32@4`                                                                                            |
| `1B`    | 84 61 46 38     | Show choice prompt; `u8@2` is the choice ID                                                                              |
| `1C`    | 84 61 46 38     | Begin choice block: clear accumulated options                                                                            |
| `1D`    | 196 138 106 85  | Append choice option: label string and jump target `u32@4` (up to four options)                                          |
| `21`    | 10 11 9 8       | Set clear flag `u8@2` and save `config.dat`                                                                              |
| `3B`    | 1 2 2 4         | Jump to `u32@4` if clear flag `u8@2` is set                                                                              |
| `1E`    | 0 10 8 0        | Unlock extras entry `u8@3` in group `u8@2`                                                                               |
| `57`    | 0 5 4 2         | Save `config.dat`; later volumes first update the [volume completion state](#screens-of-été)                             |
| `B3`    | 1 5 4 3         | Start credits; `u8@3` selects the variant                                                                                |
| `3A`    | 0 0 4 3         | From Automne, sets `u8@2` as the ending ID for the upcoming [credits](#movies-and-credits). No-op earlier                |
| `B2`    | 1 1 1 2         | Play movie `u32@4 + 1` unless movies are disabled. Stops fast-forward until the opening has been seen                    |
| `BA`    | 10 12 12 9      | Stop fast-forwarding                                                                                                     |

Selected choices are persisted in `config.dat` by choice ID and option index so previously chosen
options can be marked.

### Text

| Op   | Counts                  | Effect                                                                                                                                                                                                 |
| ---- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `0C` | 12869 10266 10990 10283 | Set message ID `u32@4` (index into read flags). Stops fast-forward at an unread message unless skipping unread text is enabled                                                                         |
| `00` | 19884 15228 16592 15525 | Display a message and wait                                                                                                                                                                             |
| `3F` | 300 365 291 616         | Append a line to the backlog without displaying it                                                                                                                                                     |
| `40` | 911 824 1350 1521       | `u8@2`: 0 hides and 1 shows the message window; 2 clears the second scene flag                                                                                                                         |
| `4C` | 21 38 45 34             | Clear the vertical text page                                                                                                                                                                           |
| `4D` | 32 63 64 45             | Fade the message window over `u32@4` ms (`u8@3` = 1 to show, 0 to hide)                                                                                                                                |
| `54` | 110 19 33 300           | Wait for a click; `u8@3` shows the wait icon. In Hiver, `u8@3 == 2` also enables [message window controls](#screens-of-hiver)                                                                          |
| `B6` | 6 10 12 23              | Select window style `u8@2`: 0 = standard dialogue box, 1 = vertical text page on `system/window1.png`; from Été, 2 = window buttons only (without the hide button in Hiver; unused in earlier volumes) |

A message starting with `81 94` (`＃`) is not displayed; the remaining text sets the speaker name
for the next message or backlog entry. That entry also receives the current voice filename.

Opcode `1C` redisplays the previous message (`0x10029E20`) so the prompt stays visible behind the
choice buttons, taking its speaker name from the latest backlog entry (`0x1002A520`).

### Graphics

| Op   | Counts               | Effect                                                                                         |
| ---- | -------------------- | ---------------------------------------------------------------------------------------------- |
| `0F` | 242 233 207 235      | Set background image, clear all sprites and face portrait, and unlock any matching CG          |
| `10` | 353 357 346 339      | Same as `0F`, with the second scene flag set and no CG unlock                                  |
| `16` | 517 480 438 445      | Set solid-color background `u32@4` (`0x00RRGGBB`); `u8@2` sets the second scene flag           |
| `11` | 5481 4615 4503 5011  | Clear all sprites and the face portrait                                                        |
| `12` | 8002 5043 5150 5850  | Assign image to sprite slot `u8@2`                                                             |
| `13` | 10682 6639 7202 7904 | Position sprite `u8@2`: scale percent `s8@3`, center x `s16@4`, top y `s16@6` (scale 0 = 100%) |
| `B4` | 1621 1675 1662 1496  | Set the face portrait beside the message window                                                |
| `14` | 10640 8933 9014 9355 | Rebuild the scene and crossfade to it over `u32@4` ms; active sprite tweens continue running   |
| `9C` | 267 298 236 418      | Preload sprite `u8@2` immediately (initially hidden) for a tween                               |
| `72` | 549 533 373 790      | Configure tween start parameters                                                               |
| `73` | 549 533 373 790      | Configure tween end parameters                                                                 |
| `74` | 403 328 227 368      | Start all prepared tweens                                                                      |
| `75` | 549 530 240 428      | Finish all running tweens                                                                      |
| `BF` | 0 0 81 302           | Start tweens for the `u8@2` sprite slots listed starting at byte 3                             |
| `C0` | 0 0 75 302           | Finish tweens for the `u8@2` sprite slots listed starting at byte 3                            |
| `50` | 6 3 7 8              | Start screen shake: style `u8@2`, repeat `u8@3`, amplitude `s16@4`, period `u32@8` ms          |
| `51` | 6 3 7 8              | Stop screen shake                                                                              |
| `83` | 0 0 0 5              | Screen flash: color `u8@2` (white, red, blue, green), count `u8@3`, half-period `u32@4` ms     |
| `35` | 140 80 60 48         | Animate the lily gauge (`u8@3` is 1 or 2)                                                      |
| `0E` | 1185 1549 1405 1871  | Wait `u32@4` ms plus two frames (`0x10021FC0`), or until advancing input                       |

There are ten sprite slots (0–9), drawn in ascending slot order.

### Sound

| Op   | Counts              | Effect                                                                                            |
| ---- | ------------------- | ------------------------------------------------------------------------------------------------- |
| `22` | 278 306 303 285     | Play BGM. From Été, `u8@3 == 1` loops; Printemps always loops                                     |
| `23` | 265 300 294 271     | Stop BGM                                                                                          |
| `24` | 222 221 211 212     | Fade BGM out over `u32@4` ms                                                                      |
| `25` | 0 0 1 0             | Play BGM with a fade-in over `u32@4` ms; inherits loop flag from last `22` (`0x1001F290` Automne) |
| `27` | 7269 5253 5814 5783 | Play voice clip; the first three characters select the character volume slider                    |
| `2A` | 110 111 117 397     | Stop active voice if `u8@2` is nonzero or auto mode is active                                     |
| `28` | 325 299 322 415     | Play sound effect on channel `u8@2`; `u8@3 == 1` loops                                            |
| `29` | 34 125 148 204      | Stop sound effect channel `u8@2`                                                                  |
| `2C` | 11 32 45 45         | Fade sound effect channel `u8@2` out over `u32@4` ms                                              |
| `2D` | 1 18 12 7           | Play sound effect on channel `u8@2` with fade-in over `u32@4` ms; `u8@3 == 1` loops               |
| `BB` | 0 21 10 41          | Lower BGM level to `u8@3`% over `u32@4` ms                                                        |
| `BC` | 0 20 10 41          | Raise BGM level to `u8@2`% over `u32@4` ms                                                        |
| `BD` | 0 17 10 8           | Lower SE channel 1 level to `u8@3`% over `u32@4` ms                                               |
| `BE` | 0 12 4 7            | Raise SE channel 1 level to `u8@3`% over `u32@4` ms                                               |

There are two sound effect channels (0 and 1). Script percentage levels multiply the user's volume
setting and ramp linearly. `23` resets the BGM percentage to 100%, and `29` resets SE channel 1;
`28` and `2D` start playback without applying the script percentage. `BB`–`BE` do nothing when no
sound is playing on their channel, and `BB` also does nothing when the user's BGM volume setting is
0 (`0x1001EE80` of Été). When loading a save or ending a fast-forward, earlier volumes replay SE
channel 1 without its script percentage (`0x10029320`); _Hiver_ applies it (`0x1002DDC0`) and also
tracks loop flags per channel so only looping effects restart.

When fast-forwarding ends at a message or choice, `0x10028F80` replays the last BGM and the last SE
channel 1 sound (in Printemps, forcing that SE to loop regardless of its `u8@3` flag). `BA` and an
unseen opening movie stop fast-forwarding without replaying audio; scripts always fade to a solid
color and stop music around those points. Screen shakes cannot survive a fast-forward because no
script displays a message between `50` and `51` (**Checked**).

### Investigation

Only _Hiver_'s scripts use the investigation opcodes (`5D`, `5E`, `5F`, `60`, `61`, `8B`). The
player inspects a scene backed by a `.msk` region map, and an investigation script handles each
region.

| Op   | Effect                                                                            |
| ---- | --------------------------------------------------------------------------------- |
| `5D` | Enter investigation mode with mask `u8@2`                                         |
| `8B` | Resume inspecting the active investigation scene                                  |
| `5E` | Exit investigation mode, clearing the active mask and recorded region values      |
| `60` | Jump to the entry for the clicked region in a `u32` jump table starting at byte 4 |
| `61` | Set region `u8@2` to value `u8@3` (20 regions, zero-indexed)                      |
| `5F` | Jump to `u32@4` if region `u8@2` equals `u8@3`                                    |

Mode 37 (`0x1002FDE0` of Hiver) displays the scene along with the message window buttons (with hide
and fast-forward disabled). Between y = 16 and y = 700, a custom cursor from `system/search_p.png`
replaces the system pointer and highlights over interactive regions. Clicking a region loads the
mask's script from the table at `0x100790F4`; that script dispatches with `60` and returns to
inspection with `8B`. Regions are 1-based in the mask file, where 0 means empty space.

Saving is permitted in investigation mode. While every volume's `Script.dll` contains handlers for
these opcodes, _Hiver_'s implementations of `5D`, `5E`, `62`, `63`, and `8B` differ substantially,
so earlier volumes are not reliable evidence for them.

### Flash

Opcode `83` flashes a solid color across the entire frame, including the message window. Holding
Control, scrolling the mouse wheel, or skip mode ends one half-cycle per step. The "disable shake"
setting also disables flashes, whereas "skip effects" does not (`0x1002FBE0` of Hiver).

### Miscellaneous and unused opcodes

- `36` sets persistent flag `u8@2` to `u8@3`; flag 0 reveals the hidden ninth character on the
  voice settings screen (and the hidden characters in _Hiver_).
- `B8` sets the chapter index `u8@3` (`scene+446`), selecting the row of `system/chapter.png` drawn
  on save slots.
- Opcodes with handlers in `Script.dll` that never appear in any volume's scripts include `33`,
  `48`, `59`–`5B`, `62`–`64`, `66`–`6B`, `6E`, `78`, `79`, `7B`–`7D`, `81`, `84`, `AE`–`B1`, `B5`,
  `B7`, and `B9`. Among these, `B1` drives a 15 KB, 36-case animation routine at `0x10025230` that
  no _FLOWERS_ script invokes.

## Scene

The logical resolution is 1280×720. Draw order from back to front:

1. background;
2. `AE` background, when active;
3. sprites 0–9;
4. message window, lily gauge, speaker name, message text, ruby, and face portrait;
5. choices;
6. quick-save notices and confirmation prompts;
7. screen flash.

Everything renders as a textured quad with bilinear filtering when scaled, vertex alpha modulating
the texture, and standard non-premultiplied alpha blending (`SRCALPHA`, `INVSRCALPHA`). Sprite left
edge x is `center - width * scale / 100 / 2` using truncating integer arithmetic.

Screen shake offsets the background and sprites by `(-d, +d)`, where
`d = amplitude * sin(360 * elapsed / period)`. Styles 6 and 7 instead ramp the amplitude and step
the angle by 4 degrees per frame. The message window does not shake.

### Crossfade

All four volumes use transition type 0 exclusively for both script and UI transitions. The previous
frame (captured from the back buffer) is drawn over the live new scene with alpha
`clamp(256 - phase, 0, 255)`, where `phase = elapsed * 256 / duration`. The new scene continues
updating underneath. Any advancing input finishes the crossfade immediately.

### Sprite tweens

Opcode `72` (slot in `u8@3`) sets the start state: x (`s16@4`), y (`s16@6`), width and height
percent (`s16@8`, `s16@10`), alpha (`s16@12`), endless flag (`s16@14`), repeat count (`s16@16`),
and angle (`s16@18`).

Opcode `73` (slot in `u8@2`) sets the target state: easing (`u8@3`), x (`s16@4`), y (`s16@6`),
width and height percent (`s16@8`, `s16@10`), alpha (`u32@12`), and duration (`u32@16`).

With `a = angle * elapsed / duration` in degrees, position and size interpolate using:

| Easing | Factor                  |
| ------ | ----------------------- |
| 0      | `log10(9 * sin(a) + 1)` |
| 1      | `sin(a)`                |
| 2      | `cos(a)`                |
| 3      | `elapsed / duration`    |

Two additional oscillation easings (used in _Été_) swing out along one axis and return:

| Easing | x                    | y         | Size     |
| ------ | -------------------- | --------- | -------- |
| 4      | `elapsed / duration` | `sin(2a)` | `sin(a)` |
| 5      | `sin(2a)`            | `sin(a)`  | `sin(a)` |

Easing 4 finishes with the sprite back at its starting y coordinate.

Alpha always interpolates linearly. A tween that ends at alpha 0 clears its sprite slot.

In _Printemps_, `73` computes percentage dimensions against the image in the slot referenced by the
most recent `72`; later volumes use `73`'s own slot. These only diverge if multiple `72` records
appear before their corresponding `73` records, which never occurs in any volume (**Checked**).

A tween that finishes naturally remains marked as prepared, so a subsequent `74` restarts it. Only
ending it early—via `75` or at the end of a message—clears the prepared state. In _Printemps_,
such restarts only affect slots that currently have no image.

Starting with _Été_, tweens run independently of dialogue messages and only `75` ends them early:

- `75` also cancels prepared-but-unstarted tweens, updates the sprite's static `13` coordinates to
  the tween's end position, and clears any slot whose completed tween ended at alpha 0.
- During fast-forward, `74` snaps finite tweens immediately to their end state, and endless tweens
  restart once fast-forward stops (`0x1001D890`, `0x1001D950`, `0x10020DA0` of Été).
- "Skip effects", Control, and skip mode finish finite tweens early, leaving endless tweens running
  (`0x100227D0`).
- A tween that finishes naturally does not update `13`'s stored coordinates; this only becomes
  visible if a fast-forward ends in the same scene and restores sprites to their `13` coordinates.

### Movies and credits

Movies play over the active scene without clearing it. When a movie finishes or is skipped, its
final frame fades out over the scene for 2 s. Right-clicking or pressing Control skips any movie
that has already been seen (`0x1000F620`).

Mode 39 plays the _Printemps_ credits. It replaces BGM with `bgm/eds.ogg` (non-looping) and shows
`system/credit01.png` through `credit16.png` over `system/creditbase01.bmp` through
`creditbase03.bmp`:

1. the background fades in from white over 2.5 s;
2. each credit page fades in over 1.2 s, holds for 6 s, and fades out over 1.2 s;
3. after pages 5 and 10, the screen fades to white over 2 s before switching to the next background;
4. page 16 holds for 10 s, then everything fades to white over 5 s and the script resumes.

Any button skips the credits once clear flag 1 is set. In _Automne_, mode 41 checks the clear flag
for the ending set by `3A` instead (`0x10014770` of Automne).

From _Été_ onward, `B3` variant 3 uses mode 41 with the same paged structure but different assets
and timings. In _Été_:

|                       | Mode 39                          | Mode 41                             |
| --------------------- | -------------------------------- | ----------------------------------- |
| Music                 | `eds_b`                          | `eds_a`                             |
| Pages                 | `credit01.png` – `credit15.png`  | `credit01_a.png` – `credit15_a.png` |
| Backgrounds           | 4, changing after pages 4, 8, 12 | `creditbase05.bmp`                  |
| Background fade-in    | 1.5 s                            | 2 s                                 |
| Page fade / hold      | 1 s / 4 s                        | 1 s / 4.6 s                         |
| Final page hold / end | 6 s / 5 s                        | 7 s / 5 s                           |

_Automne_ uses the same asset set with the timings below, plus a 1 s hold on white at the end:

|                       | Mode 39        | Mode 41                                                     |
| --------------------- | -------------- | ----------------------------------------------------------- |
| Music                 | `eds`          | `bgm13a`, fading out over 9.5 s once the final page appears |
| Background fade-in    | 2 s            | 2 s                                                         |
| Page fade / hold      | 1.5 s / 6.55 s | 1.5 s / 6.5 s                                               |
| Background transition | 2 s            | —                                                           |
| Final page hold / end | 10 s / 5 s     | 10 s / 4.5 s                                                |

_Hiver_'s main credits scroll vertically (`0x10016AD0` of Hiver, mode 40): `credit01_ge.png`
through `credit04_ge.png` scroll upward sequentially at x = 68 across 2,768 pixels in 39 s over six
backgrounds that transition through white. The scrolling credits render in front of the white fade.
`credit20_ge.png` then appears over the final background. Variant 3 uses 17 paged overlays over a
single background as in earlier volumes, with a shorter fade-out than fade-in.

_Hiver_ also tracks a separate seen flag for every movie rather than only the opening. Each movie
stops fast-forward until seen, and disabling movies still marks it as seen. Once clear flag 4 is
set, `op2.mpg` replaces the original opening movie.

## Text

Standard dialogue uses `ＭＳ 明朝` at 26 px; vertical pages use `@ＭＳ 明朝` at 24 px. Glyphs are
rasterized via GDI `GetGlyphOutline` with 65 gray levels, mapped to alpha 0–255 in steps of ~4. A
shadow color is configured but never drawn. Full-width spaces advance by 1 em.

|             | Standard window            | Vertical page                                        |
| ----------- | -------------------------- | ---------------------------------------------------- |
| Text origin | (340, 572)                 | (0, 0), starting at x = 1200, y = 0 (y = 48 in Été+) |
| Name origin | (250, 566)                 | none                                                 |
| Line step   | y + 42                     | x − 42                                               |
| Wrap width  | 22 characters              | 22 characters                                        |
| Clearing    | cleared after each message | accumulates until `4C`                               |

`D3D9Font.dll` adds the font's ascent to every glyph position. For glyphs rotated for vertical
layout, this shifts their top edge downward by 21 px at 24 px font size and by 10 px at 12 px
(**Checked**).

When fast-forwarding stops on a vertical page in _Été_, the engine counts how many messages were
passed on that page and pulls that many recent entries from the backlog (just as loading a save
does)—which pulls in unintended entries if `3F` backlog-only lines intervened (`0x1002A560`).

Opcode `4D` fades only vertical pages; the standard dialogue window ignores its opacity
(`0x1001FCA0`). Scripts only invoke `4D` when a vertical page is active (**Checked**).

When a line reaches 22 characters, one additional trailing character is allowed to hang at the end
of the line if it is prohibited from starting a new line: `、。！？）」』☆♪` and small kana other
than `ヮ` (`0x10023B90`). From _Automne_ onward, `”` and `》` also hang (`0x10024730` of Automne).

On a vertical page, a message that ends exactly on the 22nd character of a column advances to the
next column, and the following message advances again, leaving one blank column between them. A
message ending on a hanging 23rd character does not trigger that extra advance. The click-wait icon
appears at the next character position (`0x10020D30`).

- `81 90` (`＄`) forces a line break, but is recognized only immediately after a normal character;
  at the start of a message, after ruby, after another break, or after a hanging character, it
  would be printed literally.
- `<base<ruby>` sets 12 px ruby centered over the base text. If the line fills up right after the
  base text, the line breaks before placing the ruby, which would center the ruby near the start of
  the line instead.

No script in any volume triggers either edge case (**Checked**).

Characters reveal at delays from the table `0 0 5 10 15 20 30 50 60 80 100` ms, indexed by
`(100 - speed) / 10`. At speed 100, or on advancing input, the entire message appears at once. At
least one frame elapses per character—and at least two frames on a vertical page, which spends an
extra frame on the delay check even when the delay is 0 ms (`0x10023CE0`, `0x100248E0`).

Auto mode waits for the active voice to finish, or `30 * (100 - autoSpeed)` ms when unvoiced. Skip
mode stops at unread messages unless skipping unread text is enabled.

Some scenes contain no `0C` message numbers—only graphics, voices, and `3F` backlog lines (including
every chapter opening and scenes up to 72 lines long). Because the native engine checks the last
seen message number, it skips straight through these scenes once the preceding message has been
read.

The lily gauge reflects variable 100 in nine steps at thresholds 32, 64, 96, 112, 143, 159, 191,
223, and 255 in all four volumes.

## Screens

The table below describes _Printemps_. Each screen's hitboxes, sprite coordinates, durations, and
native handler address are documented in `src/engines/himorogi/runtime/screens/`, with per-volume
overrides in `src/engines/himorogi/volumes/`. Layouts were verified against the original assets
(**Checked**).

| Screen                  | Handler      | Notes                                     |
| ----------------------- | ------------ | ----------------------------------------- |
| Backlog                 | `0x10001300` | Three messages per page with voice replay |
| Configuration           | `0x10005AE0` | `config_p.png`                            |
| Character voice volumes | `0x10007B70` | Sub-screen over configuration             |
| Exit                    | `0x10008800` | Return to title, quit game, or cancel     |
| Quick load              | `0x1002AEA0` | `q_save_menu.png`                         |
| Extras menu             | `0x1002F930` | Five categories                           |
| CG gallery              | `0x1002D6B0` | Ten thumbnails per page with variations   |
| Comics                  | `0x10030CF0` | Four-panel comics                         |
| Endings                 | `0x1002F040` | List of reached endings                   |
| Music room              | `0x10031F40` | 19 tracks                                 |

Startup displays three logo screens (3 s fade-in, 3 s hold each), followed by 2 s of black and a
3 s crossfade to the title screen. Once clear flag 1 is set, a fourth graphic precedes the title,
which fades in from white over 5 s with alternate music. Reaching the end of a scenario returns to
the title screen, or to this post-clear startup sequence when clear flag 1 is set.

The Extras button unlocks on the title screen once clear flag 1 is set. Inside Extras, the CG
gallery and endings list are immediately available, Music requires flag 7, Voices (cast comments)
requires all CGs to be seen, and Comics requires flags 1–7.

On the configuration screen, only the BGM slider takes effect immediately; sound effect and voice
sliders apply to the next sound that starts (`0x10006140`). In the cast comments screen, a playing
comment stops when leaving the screen (`0x10032EB0`).

The backlog retains up to 250 entries, including `3F` lines. Chosen options are recorded wrapped in
`※` markers.

Clicking, holding Control, or enabling "skip effects" immediately finishes any screen fade. UI
sound effects are `sys_ok`, `sys_cancel`, `sys_check`, `sys_default`, and `sys_title` in `se.iga`.

### Screens of Été

_Été_ reuses _Printemps_'s screen architecture with updated artwork and coordinates. Behavioral
differences:

- **Volume completion:** Configuration byte 210 replaces clear flag 1 for deciding the post-clear
  startup sequence and alternate title graphics, logo, and music. Opcode `57` sets byte 210 once
  clear flags 1–5 are all set. Clear flag 1 still controls credits skipping and cleared voice
  samples in settings.
- **Title screen:** Once the volume is complete, a sixth menu item appears that starts
  `02a_08000.s` as a new game.
- **Extras unlocks:** Extras and Endings unlock with any of flags 1–5; CG gallery requires flag 2;
  Music requires flag 1; Comics requires flags 1–10.
- **Extras pages:** Pressed button graphics replace highlighted graphics on every extras page.
  Returning to the title screen takes 1.5 s.
- **Message window:** Adds a button to rewind to the most recently taken choice.

#### Choice history

Whenever a choice appears, the engine snapshots the current state—script offset, scene, variables,
message text, audio, and backlog—onto the choice history stack (`0x1002BE30`), keeping the snapshot
once an option is selected. Clicking the rewind button pops and restores the latest snapshot
(`0x1002D160`). During the introductory questions in `start.s`, none of the message window buttons
respond until a choice has been taken.

#### Ending replays

Any reached ending can be replayed from the endings list. Its script runs with `scene+432` set:
opcode `02` is ignored so execution ends at `01`, and the fast-forward, save, and load buttons are
disabled. Finishing the script—or leaving via the replay-specific exit menu—returns to the endings
list with a 1 s fade from black and restarts the title music.

### Screens of Automne

_Automne_ builds on _Été_ with updated artwork. Behavioral differences:

- **Volume completion:** Opcode `57` checks clear flag 1 only. The title screen's sixth item starts
  `03a_08000.s` and requires clear flags 1–4 (`0x1002EA70`).
- **Title screen:** Five separate images compose the logo, each fading in over 2 s.
- **Extras unlocks:** Extras and Endings unlock with any of flags 1–4; CG gallery requires flag 1;
  Music requires flag 3; Comics requires flags 1–8.
- **Comics:** Four comics whose panels contain up to three clickable hotspots that play character
  voice lines (`0x10034E30`, `0x10035570`). The currently selected comic title stays highlighted.
- **Endings:** Ending hitboxes are inset 8 px inside their graphics, and the exit buttons sit 1 px
  higher than on other extras pages (`0x10031F70`).
- **Quick load:** No confirmation dialog is shown. A popup bubble appears beside the button (like
  quick save) before a 0.5 s crossfade (`0x1002BA10`). As with the confirmation flow in other
  volumes, scenario execution pauses until the crossfade finishes, and left-click or Control ends
  it immediately. Both quick-save and quick-load bubbles display for 0.8 s instead of 1.2 s.

### Screens of Hiver

_Hiver_ builds on _Automne_ with updated artwork. Behavioral differences:

- **Volume completion:** Opcode `57` writes its operand `u8@2` directly to configuration byte 210.
  Completion states 1 and 2 each have their own pre-title sequence, title artwork, and title music.
- **Pre-title sequence:** After completion, a sequence of graphics fades in from white, each
  holding for a set duration or until a voice line finishes (`0x1000F970`, `0x10010B30`). Once
  watched to completion (recorded in configuration byte 211), clicking or pressing Control skips it
  on subsequent launches.
- **Title screen:** Extras unlock with clear flag 4.
- **Extras:** Six categories. CG gallery requires flag 4; Music requires flag 3; Movies requires
  flag 1; Voices requires flags 1–8; Comics requires every CG; Endings requires any of flags 1–4.
- **Movie room:** Two playable movies (`0x100397D0`). The screen fades to black over 2 s before
  playback and fades back in from black over 1 s afterward.
- **Character voice volumes:** Persistent flag 0 (set by `36`) unlocks two hidden characters and
  switches the page background; until unlocked, those characters share the "other characters"
  slider. Characters are arranged two per row. Clicking the sample button for "other characters"
  plays one of three lines at random.
- **Save and load screens:** Loading fades to black over 1 s and fades into the restored scene over
  1 s (`0x10030850`). Clicking a slot plays its confirmation sound effect and waits for it to
  finish before opening the confirmation dialog.
- **Message window:** Holding Control disables window buttons outside choices and investigations.
  During choices, the skip and auto buttons toggle their respective modes, Space hides the window,
  and opening sub-screens leaves both modes active. Waiting via `54` with operand 2 enables the
  window buttons, backlog, and save/load access.

## Audio

A volume level `v` from 0 to 100 maps to `max(-10000, 2000 * log10(v / 100))` hundredths of a
decibel. Effective voice volume is `voice * character / 100`. Volume fades interpolate linearly in
`v`, not in decibels.

## Save data

Each `save/savedata%02d.dat` file consists of a BMP thumbnail immediately followed by a fixed-size
state block (located using the BMP header's file-size field). Slot 0 is the quick-save slot.

| Volume       | State block size |
| ------------ | ---------------- |
| Printemps    | 207,152 bytes    |
| Été, Automne | 486,316 bytes    |
| Hiver        | 486,468 bytes    |

The block is a full state snapshot, so loading does not replay the script. Below is the layout for
_Printemps_. Rows marked `*` are **Checked** against a native save (other fields were empty in the
sample). Saves generated from this table load cleanly in the native engine (**Checked**):

| Offset      | Type           | Content                                                               |
| ----------- | -------------- | --------------------------------------------------------------------- |
| `0x00000` * | u32            | script byte offset                                                    |
| `0x00004` * | u8             | mode to resume                                                        |
| `0x00005` * | char[256]      | background filename                                                   |
| `0x00105` * | char[10][256]  | sprite filenames                                                      |
| `0x00B05`   | char[256]      | face portrait filename                                                |
| `0x00C05` * | char[128]      | script filename                                                       |
| `0x00C85`   | char[256]      | last message text                                                     |
| `0x00D85`   | char[128]      | speaker name                                                          |
| `0x00E08` * | s32[256]       | script variables                                                      |
| `0x01208`   | u8             | message window style                                                  |
| `0x0120A` * | s16[10]        | sprite center x                                                       |
| `0x0121E`   | s16[10]        | sprite top y                                                          |
| `0x01232` * | s8[10]         | sprite scale percent                                                  |
| `0x0123C` * | s32[8][10]     | sprite rects: destination x, y, width, height, then source x, y, w, h |
| `0x014D4` * | u32            | backlog entry count                                                   |
| `0x014D8`   | char[256][256] | backlog messages                                                      |
| `0x114D8`   | char[256][256] | backlog speaker names                                                 |
| `0x214D8`   | char[256][256] | backlog voice filenames                                               |
| `0x314DE`   | u8             | solid-color background flag                                           |
| `0x314DF` * | u8             | chapter index (set by `B8`)                                           |
| `0x314E1` * | char[256]      | BGM filename                                                          |
| `0x315E1`   | char[2][256]   | sound effect filenames                                                |
| `0x32704`   | u32            | message count on the current vertical page                            |
| `0x32708`   | u8[2]          | `[2, 1]` while in a choice                                            |
| `0x3270A`   | char[4][128]   | choice option labels                                                  |
| `0x3290C`   | u32[4]         | choice option jump targets                                            |
| `0x3291C`   | u8             | choice ID                                                             |
| `0x3291D`   | u8             | number of choice options                                              |
| `0x3291E` * | u8             | message window visible flag                                           |
| `0x32924` * | u16[6]         | timestamp: year, month, day, hour, minute, second                     |

The thumbnail is a 142×80, 32-bpp bottom-up BMP. Fixed-width string fields are copied without
zeroing trailing bytes, so native saves often retain leftover bytes from previously stored longer
strings.

`0x100176E0` writes the block and `0x10017ED0` restores it. Saves are only permitted in modes 3 and
7: the stored offset points to the record following the displayed message, or to the `1C` record of
the active choice. The message ID, solid background RGB value, and SE channel 1 loop flag are not
stored in the file.

Starting with _Été_, non-backlog string fields shrink to 128 bytes, giving later volumes a distinct
layout. `SAVE` in `volumes/ete.ts` records every offset (`0x10016C60` of Été); saves written with
it load in the native game (**Checked**). _Automne_ shares the exact same layout (`0x10017050` of
Automne; **Checked** in both directions). Additional fields beyond _Printemps_:

| Offset    | Type      | Content                                                                           |
| --------- | --------- | --------------------------------------------------------------------------------- |
| `0x00DA8` | s32[10]   | sprite opacity values                                                             |
| `0x00DD0` | mixed[10] | sprite tween state: active, prepared, endless, repeats, angle, endpoints, easing  |
| `0x31514` | u32[2]    | script volume percentages for BGM and SE channel 1                                |
| `0x3151C` | u8        | BGM loop flag                                                                     |
| `0x3151D` | u8        | choice history count                                                              |
| `0x31520` | mixed[64] | choice history stack: struct-of-arrays for every field except tweens and backlogs |

_Hiver_ inserts additional fields immediately after the sound effect filenames, shifting all
subsequent offsets (`SAVE` in `volumes/hiver.ts`, `0x1001A120` of Hiver):

| Offset    | Type      | Content                                                          |
| --------- | --------- | ---------------------------------------------------------------- |
| `0x312F1` | u8[2]     | sound effect channel loop flags                                  |
| `0x312F3` | u8[23]    | investigation mask, active region, unused byte, 20 region values |
| `0x70B78` | u8[64][2] | sound effect channel loop flags per choice-history entry         |

In _Hiver_, the solid-background flag stores 2 for white and 1 for any other color (which reloads
as black). Saving is also allowed in modes 18 and 37.

Any tween that was active at save time restarts from its beginning when loaded.

`save/config.dat` is 68,308 bytes in every volume. Layout for _Printemps_:

| Offset     | Type       | Content                                                      |
| ---------- | ---------- | ------------------------------------------------------------ |
| 0          | u8         | full screen                                                  |
| 3          | u8         | skip unread text                                             |
| 4, 8       | u32        | text speed, auto speed                                       |
| 12, 16, 20 | u32        | BGM, sound effect, and voice volume                          |
| 24         | u32[10]    | per-character voice volumes, in settings-screen order        |
| 200        | u32        | message window opacity (percent)                             |
| 204        | u8         | full-screen aspect ratio (0 = preserve, 1 = stretch)         |
| 205        | u8         | stop voice when advancing                                    |
| 206        | u8         | move pointer to default buttons                              |
| 207        | u8         | skip movies                                                  |
| 208        | u8         | skip effects                                                 |
| 209        | u8         | disable screen shake and flash                               |
| 210        | u8         | from Été: volume completion state                            |
| 331        | u8[]       | clear flags                                                  |
| 351        | u8[45][10] | CG unlock flags (1 = seen as background, 2 = seen as sprite) |
| 1631       | u8[][4]    | taken choice options                                         |
| 2655       | u8[]       | read flags, indexed by message ID                            |
| 68256      | u32        | active page on the save/load screens                         |
| 68260      | u32        | last saved slot index, plus one                              |
| 68264      | u8[]       | persistent flags set by `36`                                 |

In _Hiver_, byte 211 is set to 2 once the post-clear pre-title sequence has been watched to
completion, and the clear, CG, choice, read, and movie flag tables are all shifted forward by one
byte.

## Differences between volumes

Roughly four-fifths of _Été_'s non-library `Script.dll` code matches _Printemps_ instruction for
instruction. Behavioral changes across volumes:

- **Été:** adds `BB`–`BE`; adds a loop flag to `22` (inherited by `25`); decouples tweens from
  messages and changes how `74`, `75`, `0C`, and `1B` handle tweens during fast-forward; `73`
  measures percentages against its own slot; `B6` adds window style 2; `57` updates volume
  completion; `B3` adds a second credits sequence; adds choice history rewinding and ending
  replays.
- **Automne:** adds `BF` and `C0`; `3A` sets the ending ID for credits; changes the completion
  condition in `57`; adds two hanging punctuation characters; removes the quick-load confirmation
  dialog. Opcode `C1` (unused in scripts) sets `state+1028`. All other handlers match _Été_.
- **Hiver:** adds scene investigations and `83` screen flashes; adds two unlockable voice
  characters; tracks loop flags per SE channel; `54` can enable message window controls; `3F` sets
  the prompt text redisplayed by `1C`; tracks seen flags for every movie individually; `57` takes
  an explicit completion value; main credits scroll vertically; saves load behind a black fade.

## Implementation boundaries

- **Shared engine:** `.iga` archives, script parsing and execution, scene rendering, sprite tweens,
  text layout, audio channels, and the message, choice, and wait modes.
- **Per-volume revision** (selected by `Script.dll` SHA-256): opcode variants, save block layout,
  character voice table, CG table, and all menu and extras screens.
- **Existing shared services:** BMP, PNG, Ogg Vorbis, MPEG-1, CP932, and GDI vertical glyph forms
  live in `src/formats`, `src/audio`, `src/video`, and `src/text`.

## Open questions

- The visible effect of the second scene flag (`scene+459`, `scene+460`).
- Exact visual behavior of easing 0 and the screen-shake styles compared against the running native
  game.
- The notebook screen (mode 9), which requires its own analysis.

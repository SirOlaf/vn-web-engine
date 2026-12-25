# Himorogi engine map

Himorogi is Innocent Grey's Direct3D 9 engine. The four FLOWERS volumes use it. This
document describes its file formats, script machine, scene model and save data, as the
reference for the implementation in `src/engines/himorogi/`.

Addresses refer to `plugin/Script.dll` of FLOWERS -Le volume sur printemps- unless a
volume is named. Offsets written `state+N` and `scene+N` are into the two heap objects
that `Script.dll` keeps at `dword_104A715C` and `dword_104A71B0`.

## Confidence

- **Checked**: tested against all four installations or a native save file.
- **Read**: taken from decompiled code, not compared with the running game.
- **Open**: not established. See [Open questions](#open-questions).

Everything is **Read** unless marked otherwise.

## Installations

`FLOWERS.exe` is a small launcher. `Himorogi.dll` owns the window, frame loop, streams
and layers, and loads the other plugins.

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

Only `Script.dll` differs. It holds the script machine and every screen, so it selects the
engine revision. The five shared files are byte-identical (**Checked**).

## Archives

`*.iga` files, little-endian (**Checked**: every entry of all 32 archives).

| Offset | Content                                                             |
| ------ | ------------------------------------------------------------------- |
| 0      | `IGA0`                                                              |
| 4      | 12 bytes, not needed for reading                                    |
| 16     | varint: byte length of the entry table                              |
| ...    | entries: three varints each: name offset, data offset, size         |
| ...    | varint: byte length of the name table                               |
| ...    | names: one varint per CP932 byte; a name ends where the next begins |
| ...    | file data; data offsets are relative to this point                  |

A varint accumulates 7 bits per byte, most significant first, and ends at the first byte
whose low bit is set: `v = (v << 7) | byte` until `v & 1`, then `v >> 1`.

File byte `i` is XORed with `(i + 2) & 0xFF`. Entries of `script.iga` are additionally
complemented (`^ 0xFF`).

Archives mount as directories named after them: `bgimage/`, `fgimage/`, `system/`,
`bgm/`, `se/`, `voice/`, `script/`, `video/`. Images are BMP (24 or 32 bit) and PNG, audio
is Ogg Vorbis, movies are MPEG-1 program streams. Hiver's `system/search%02dmask.msk` is a
raw map of the frame, 1280 pixels wide, with one region number per byte.

## Script format

A script is a sequence of records (**Checked**: every script of all four volumes parses to
its last byte, and every jump and choice target lands on a record).

```
u8 opcode
u8 length      header plus operands, excluding the string
u8 operands[length - 2]
u8 string[n]   CP932, only for the opcodes below
```

The string length `n` is stored in the operands:

| Opcodes                               | Location of `n`, from the record start |
| ------------------------------------- | -------------------------------------- |
| `00 02 0F 10 12 22 27 28 3F 9C AE B4` | last operand byte                      |
| `1D`                                  | byte 2                                 |
| `25 2D`                               | byte 8                                 |

`AE` does not occur in any script; its layout is Read.

Jump targets are byte offsets from the start of the script. There are 256 signed 32-bit
variables, cleared by a new game and stored in saves.

`start.s` is the entry point. It sets variables 100 to 102 and jumps to the first scene.

## Frame loop

`Himorogi.dll` caps the loop at 55 frames per second. Every launcher sets this with the same
`SetMaxFPS(0x37)` call. Each frame, `UpdateFrame`:

1. creates the screen object the current mode needs;
2. runs the handler of the current mode (`state+965`), once;
3. frees screen objects of other modes;
4. draws the scene, then the current mode's overlay;
5. advances sound fades.

**A normal frame executes one script record.** Consecutive records therefore take about
18 ms each, which is part of the pacing. While fast-forwarding (`scene+8178`), records run
in a loop within one frame until something clears the flag, whatever mode a record selects.

An opcode handler returns the next record address and stores the next mode. Mode 2 continues
the script; other modes wait.

| Mode     | Purpose                                                    |
| -------- | ---------------------------------------------------------- |
| 0, 43    | startup logos and warnings                                 |
| 1        | title                                                      |
| 2        | execute script                                             |
| 3        | show a message                                             |
| 4        | build the scene and crossfade                              |
| 5        | timed wait                                                 |
| 7        | choice                                                     |
| 9        | notebook                                                   |
| 10, 11   | save, load                                                 |
| 12, 13   | configuration, exit prompt                                 |
| 14       | backlog                                                    |
| 17       | wait for a sound effect to finish                          |
| 18       | wait for a click                                           |
| 25       | pan the `AE` background                                    |
| 26       | movie                                                      |
| 28       | quick-load prompt                                          |
| 29       | screen flash                                               |
| 30 to 35 | extras: menu, CG, music, voice, four-panel comics, endings |
| 39, 41   | credits                                                    |
| 40       | fade the message window                                    |

Hiver renumbers the later modes: window fade is 41, credits are 40 and 42, and an investigation is 37. The modes a save can hold have the same numbers in every volume; `save-data.ts` lists them.

## Opcodes

Operand columns give byte offsets from the record start. `s16` and `u32` are little-endian.
The counts are occurrences in Printemps, Été, Automne and Hiver scripts.

### Flow

| Op      | Counts          | Effect                                                                                                     |
| ------- | --------------- | ---------------------------------------------------------------------------------------------------------- |
| `01`    | 122 99 90 113   | End. Returns to the title through a 3 s crossfade, or to the endings after a [replay](#replays-of-endings) |
| `02`    | 96 86 78 95     | Load the named script and continue at its start. A replay ignores it                                       |
| `04`    | 8 25 13 26      | `var[u16@2] = s32@4`                                                                                       |
| `05`    | 151 187 137 107 | `var[u16@2] += s32@4`                                                                                      |
| `06`    | 5 19 12 25      | Jump to `u32@12` if `var[u32@4] == s32@8`                                                                  |
| `07`    | unused          | as `06`, `!=`                                                                                              |
| `08`    | 10 7 5 7        | as `06`, `>`                                                                                               |
| `09`    | 0 1 1 2         | as `06`, `<`                                                                                               |
| `0A 0B` | unused          | as `06`, `>=` and `<=`                                                                                     |
| `0D`    | 195 112 74 69   | Jump to `u32@4`                                                                                            |
| `1B`    | 84 61 46 38     | Show the choice; `u8@2` is the choice number                                                               |
| `1C`    | 84 61 46 38     | Begin a choice: clear the options                                                                          |
| `1D`    | 196 138 106 85  | Add an option: text, target `u32@4`; at most four                                                          |
| `21`    | 10 11 9 8       | Set clear flag `u8@2` and write the configuration file                                                     |
| `3B`    | 1 2 2 4         | Jump to `u32@4` if clear flag `u8@2` is set                                                                |
| `1E`    | 0 10 8 0        | Unlock extras entry `u8@3` in group `u8@2`                                                                 |
| `57`    | 0 5 4 2         | Write the configuration file; later volumes first record [whether the volume is finished](#screens-of-été) |
| `B3`    | 1 5 4 3         | Start the credits; `u8@3` selects the version                                                              |
| `3A`    | 0 0 4 3         | From Automne, `u8@2` is the ending whose [credits](#movies-and-credits) follow. Before, it has no effect   |
| `B2`    | 1 1 1 2         | Play movie `u32@4 + 1`, unless movies are disabled. Ends a fast-forward until the opening has been seen    |
| `BA`    | 10 12 12 9      | Stop fast-forwarding                                                                                       |

A new choice target is remembered per choice number and option, and marks options the
player has taken before.

### Text

| Op   | Counts                  | Effect                                                                                                                                                                                                                |
| ---- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0C` | 12869 10266 10990 10283 | Set the message number `u32@4`, the index into the read flags. Ends a fast-forward at an unread message unless the player allows skipping unread text                                                                 |
| `00` | 19884 15228 16592 15525 | Show a message and wait                                                                                                                                                                                               |
| `3F` | 300 365 291 616         | Add a line to the backlog without showing it                                                                                                                                                                          |
| `40` | 911 824 1350 1521       | `u8@2`: 0 hides and 1 shows the message window; 2 clears a second scene flag                                                                                                                                          |
| `4C` | 21 38 45 34             | Clear the page                                                                                                                                                                                                        |
| `4D` | 32 63 64 45             | Fade the message window over `u32@4` ms; `u8@3` is 1 to show, 0 to hide                                                                                                                                               |
| `54` | 110 19 33 300           | Wait for a click; `u8@3` shows the wait icon. In Hiver, 2 also lets the player use the [message window](#screens-of-hiver)                                                                                            |
| `B6` | 6 10 12 23              | Select window `u8@2`: 0 is the normal window, 1 a page of vertical text on `system/window1.png`; from Été, 2 only shows the buttons, in Hiver without the one that hides the window (no script of the others uses it) |

A message starting with `81 94` (`＃`) is not shown. The rest of it becomes the speaker's
name for the next message or backlog line. That line also takes the voice name.

`1C` shows the last message again (`0x10029E20`), so the question stays in the window behind the
options. The name beside it comes from the latest line of the backlog (`0x1002A520`).

### Pictures

| Op   | Counts               | Effect                                                                                        |
| ---- | -------------------- | --------------------------------------------------------------------------------------------- |
| `0F` | 242 233 207 235      | Set the background, clear all sprites and the face, and unlock a matching CG                  |
| `10` | 353 357 346 339      | As `0F`, with the second scene flag set and no CG unlock                                      |
| `16` | 517 480 438 445      | Set a solid background `u32@4` (`0x00RRGGBB`); `u8@2` is the second scene flag                |
| `11` | 5481 4615 4503 5011  | Clear all sprites and the face                                                                |
| `12` | 8002 5043 5150 5850  | Set the image of sprite `u8@2`                                                                |
| `13` | 10682 6639 7202 7904 | Place sprite `u8@2`: scale percent `s8@3`, centre x `s16@4`, top y `s16@6`. Scale 0 means 100 |
| `B4` | 1621 1675 1662 1496  | Set the face image beside the message window                                                  |
| `14` | 10640 8933 9014 9355 | Build the scene and crossfade to it over `u32@4` ms. Movements that are running go on         |
| `9C` | 267 298 236 418      | Load sprite `u8@2` now, hidden, for a tween                                                   |
| `72` | 549 533 373 790      | Tween start values                                                                            |
| `73` | 549 533 373 790      | Tween end values                                                                              |
| `74` | 403 328 227 368      | Start every prepared tween                                                                    |
| `75` | 549 530 240 428      | Finish every running tween                                                                    |
| `BF` | 0 0 81 302           | Start the tweens of the `u8@2` sprites listed from byte 3                                     |
| `C0` | 0 0 75 302           | Finish the tweens of the `u8@2` sprites listed from byte 3                                    |
| `50` | 6 3 7 8              | Shake: style `u8@2`, repeat `u8@3`, amplitude `s16@4`, period `u32@8` ms                      |
| `51` | 6 3 7 8              | Stop shaking                                                                                  |
| `83` | 0 0 0 5              | Flash: colour `u8@2` (white, red, blue, green), count `u8@3`, half-period `u32@4` ms          |
| `35` | 140 80 60 48         | Animate the lily gauge: `u8@3` is 1 or 2                                                      |
| `0E` | 1185 1549 1405 1871  | Wait `u32@4` ms and two frames (`0x10021FC0`), or until the player advances                   |

There are ten sprite slots, drawn in slot order.

### Sound

| Op   | Counts              | Effect                                                                                         |
| ---- | ------------------- | ---------------------------------------------------------------------------------------------- |
| `22` | 278 306 303 285     | Play BGM. From Été, `u8@3` is 1 to loop; Printemps always loops                                |
| `23` | 265 300 294 271     | Stop BGM                                                                                       |
| `24` | 222 221 211 212     | Fade BGM out over `u32@4` ms                                                                   |
| `25` | 0 0 1 0             | Play BGM, fading in over `u32@4` ms. It loops if the latest `22` did (`0x1001F290` of Automne) |
| `27` | 7269 5253 5814 5783 | Play a voice. The first three letters select the character volume                              |
| `2A` | 110 111 117 397     | Stop the voice if `u8@2` is set or auto mode is on                                             |
| `28` | 325 299 322 415     | Play sound effect channel `u8@2`; `u8@3` is 1 to loop                                          |
| `29` | 34 125 148 204      | Stop channel `u8@2`                                                                            |
| `2C` | 11 32 45 45         | Fade channel `u8@2` out over `u32@4` ms                                                        |
| `2D` | 1 18 12 7           | Play channel `u8@2`, fading in over `u32@4` ms; `u8@3` is 1 to loop                            |
| `BB` | 0 21 10 41          | Lower BGM to `u8@3` percent over `u32@4` ms                                                    |
| `BC` | 0 20 10 41          | Raise BGM to `u8@2` percent over `u32@4` ms                                                    |
| `BD` | 0 17 10 8           | Lower channel 1 to `u8@3` percent over `u32@4` ms                                              |
| `BE` | 0 12 4 7            | Raise channel 1 to `u8@3` percent over `u32@4` ms                                              |

There are two sound effect channels. The percentages multiply the player's volume setting and change
linearly. `23` returns the music to 100 percent and `29` channel 1. `28` and `2D` start their sound without
the percentage. `BB` to `BE` do nothing without a
sound on their channel, and `BB` also when the setting is 0 (`0x1001EE80` of Été). Loading and the end of
a fast-forward play channel 1 without its percentage (`0x10029320`); Hiver applies it (`0x1002DDC0`). Hiver
also remembers for each channel whether its sound loops, and plays only those sounds again that do.

When a fast-forward ends at a message or a choice, `0x10028F80` plays the last BGM and the last
sound of channel 1 again. In Printemps it loops that sound whatever its `u8@3` was. `BA` and an
unseen opening end a fast-forward without this; the scripts fade to a colour and stop the music
around them. Shaking cannot outlast a fast-forward: no script shows a message between `50`
and `51` (**Checked**).

### Investigation

Only Hiver's scripts use these: `5D 5E 5F 60 61 8B`. The player examines a scene using a
`.msk` region map, and a script tells what there is to see.

| Op   | Effect                                                                         |
| ---- | ------------------------------------------------------------------------------ |
| `5D` | Examine the scene with the mask `u8@2`                                         |
| `8B` | Go on examining it                                                             |
| `5E` | Leave the investigation: forget the mask and what was examined                 |
| `60` | Jump to the entry of the examined region in a table of `u32` from byte 4       |
| `61` | Set the value of region `u8@2` to `u8@3`. There are 20 of them, counted from 0 |
| `5F` | Jump to `u32@4` if the value of region `u8@2` is `u8@3`                        |

Mode 37 (`0x1002FDE0` of Hiver) shows the scene with the buttons of the message window, of which those that
hide it and that fast-forward do nothing. Between rows 16 and 700, a picture from `system/search_p.png` replaces the pointer and
lights up over a region. A click there loads the script of the mask from a table at `0x100790F4`, which begins
with `60` and ends with `8B`. Regions count from 1 in the map, where 0 is nothing.

Saves can be made here. Every `Script.dll` contains handlers for these opcodes, but Hiver's versions of
`5D 5E 62 63 8B` are substantially different, so earlier volumes are not evidence for them.

### Flash

`83` covers the whole frame, including the message window, with a colour that comes and goes. Control, the
wheel and skip mode end half a flash at a time. The switch against shaking turns flashes off as well, but the
setting that skips effects does not (`0x1002FBE0` of Hiver).

### Unused or without effect

`36` sets persistent flag `u8@2` to `u8@3`; flag 0 reveals the hidden ninth
character on the voice settings screen. `B8` sets the chapter `u8@3` (`scene+446`), the row of
`system/chapter.png` that a save slot shows. Handlers with no occurrences in any volume include
`33 48 59..5B 62..64 66..6B 6E 78 79 7B..7D 81 84 AE..B1 B5 B7 B9`. Among them, `B1` drives a
15 KB animation routine with 36 cases at `0x10025230`, which needs no implementation for these
games.

## Scene

The frame is 1280x720. Draw order:

1. background;
2. `AE` background, when active;
3. sprites 0 to 9;
4. message window, gauge, name, text, ruby and face;
5. choices;
6. quick-save notice and prompts;
7. flash.

All drawing is one textured quad with bilinear sampling where scaled, vertex alpha
modulating the texture, and `SRCALPHA, INVSRCALPHA` blending on non-premultiplied colour.
Sprite x is `centre - width * scale / 100 / 2`, in truncating integer arithmetic.

Shake offsets the background and sprites by `(-d, +d)`, where
`d = amplitude * sin(360 * elapsed / period)`. Styles 6 and 7 instead ramp the amplitude and
advance the angle 4 degrees each frame. The window does not move.

### Crossfade

Scripts and screens use transition type 0 only, in all four volumes. The previous frame,
captured from the back buffer, is drawn over the live scene with alpha
`clamp(256 - phase, 0, 255)`, where `phase = elapsed * 256 / duration`. The new scene
keeps running underneath. Advancing input ends it immediately.

### Sprite tweens

`72`, with the slot in `u8@3`: x `s16@4`, y `s16@6`, width and height percent `s16@8` and
`s16@10`, alpha `s16@12`, endless flag `s16@14`, repeat count `s16@16`, angle `s16@18`.

`73`, with the slot in `u8@2`: easing `u8@3`, x `s16@4`, y `s16@6`, width and height percent
`s16@8` and `s16@10`, alpha `u32@12`, duration `u32@16`.

With `a = angle * elapsed / duration` in degrees, the easing factor for position and size is:

| Easing | Factor                  |
| ------ | ----------------------- |
| 0      | `log10(9 * sin(a) + 1)` |
| 1      | `sin(a)`                |
| 2      | `cos(a)`                |
| 3      | `elapsed / duration`    |

Two more swing along one axis and return. Été uses them:

| Easing | x                    | y         | Size     |
| ------ | -------------------- | --------- | -------- |
| 4      | `elapsed / duration` | `sin(2a)` | `sin(a)` |
| 5      | `sin(2a)`            | `sin(a)`  | `sin(a)` |

After easing 4 the sprite rests at the y it started from.

Alpha is always linear. A tween ending at alpha 0 clears its slot.

In Printemps, `73` measures percentages against the image of the slot named by the latest
`72`; later volumes use its own slot. The two differ if several `72` records precede their
`73` records, which no script of any volume does (**Checked**).

A tween that ends by itself stays prepared, so the next `74` starts it again. Only finishing it
while it still moves, by `75` or the end of a message, clears that. In Printemps the restarts
reach only slots without a picture.

From Été, movements are independent of messages: only `75` finishes them early. It also gives up
those that are prepared but not started, moves the place of `13` to the end of a movement it
finishes, and clears every slot whose last movement led to alpha 0. While fast-forwarding, `74` puts
sprites at the end of their movement at once, and movements without an end start again when the
fast-forward stops (`0x1001D890`, `0x1001D950`, `0x10020DA0` of Été). The setting that skips effects,
Control and skip mode end movements early, but not those without an end (`0x100227D0`). A movement that
ends by itself leaves the place of `13` as it was, which matters only when a fast-forward stops in the
same scene and puts sprites back at that place.

### Movies and credits

A movie keeps the scene below it. When it ends or is skipped, its last picture fades out over the
scene for 2 s. The right button or Control skips a movie that has been seen (`0x1000F620`).

Mode 39 plays the credits. It replaces the music with `bgm/eds.ogg`, played once, and shows
`system/credit01.png` to `credit16.png` over `system/creditbase01.bmp` to `creditbase03.bmp`:

1. the background appears from white in 2.5 s;
2. each page fades in for 1.2 s, stays for 6 s and fades out for 1.2 s;
3. after pages 5 and 10 the picture fades to white in 2 s and the next background follows;
4. page 16 stays for 10 s, then everything fades to white in 5 s and the script continues.

Any button skips them once clear flag 1 is set. In Automne, the sequence of mode 41 needs the clear flag
of the ending that `3A` named instead (`0x10014770` of Automne).

Version 3 of `B3` uses mode 41 instead, from Été. The sequence is the same with other pictures and
times, given here for Été:

|                       | Mode 39                          | Mode 41                    |
| --------------------- | -------------------------------- | -------------------------- |
| Music                 | `eds_b`                          | `eds_a`                    |
| Pages                 | `credit01.png` to `credit15.png` | `credit01_a.png` and so on |
| Backgrounds           | four, changing after 4, 8 and 12 | `creditbase05.bmp`         |
| Background appears    | 1.5 s                            | 2 s                        |
| Page fades, stays     | 1 s, 4 s                         | 1 s, 4.6 s                 |
| Last page stays, ends | 6 s, 5 s                         | 7 s, 5 s                   |

Automne uses the same pictures with these times, and stays white for 1 s at the end:

|                       | Mode 39       | Mode 41                                                         |
| --------------------- | ------------- | --------------------------------------------------------------- |
| Music                 | `eds`         | `bgm13a`, fading out for 9.5 s from when the last page is there |
| Background appears    | 2 s           | 2 s                                                             |
| Page fades, stays     | 1.5 s, 6.55 s | 1.5 s, 6.5 s                                                    |
| Background changes    | 2 s           |                                                                 |
| Last page stays, ends | 10 s, 5 s     | 10 s, 4.5 s                                                     |

Hiver's main credits scroll (`0x10016AD0` of Hiver, mode 40): `credit01_ge.png` to `credit04_ge.png` follow
one another upwards at x 68, 2768 pixels in 39 s, over six backgrounds that change behind white. The names
stay in front of the white. `credit20_ge.png` appears over the last background. Version 3 shows 17 pages over
one background as before, and here a page fades out faster than it fades in.

Hiver also remembers every movie as seen, instead of only the opening. A movie ends a fast-forward until it has
been seen, and counts as seen when movies are disabled. Once clear flag 4 is set, `op2.mpg` replaces the opening.

## Text

The normal font is ＭＳ 明朝 at 26 pixels and the vertical font is `@ＭＳ 明朝` at 24. Glyphs
come from GDI `GetGlyphOutline` with 65 grey levels, mapped to alpha 0 to 255 in steps of
about 4. A shadow colour is set but never drawn. Full-width spaces advance one em.

|             | Normal window              | Vertical page                                     |
| ----------- | -------------------------- | ------------------------------------------------- |
| Text origin | (340, 572)                 | (0, 0), starting at x 1200 and y 0, from Été y 48 |
| Name origin | (250, 566)                 | none                                              |
| Next line   | y + 42                     | x - 42                                            |
| Line break  | after 22 characters        | after 22 characters                               |
| Page        | cleared after each message | accumulates until `4C`                            |

`D3D9Font.dll` adds the ascent of the font to the position of every glyph. For a glyph that is turned
for vertical text, this puts its upper edge there: 21 pixels below its position at size 24, and 10 at
size 12 (**Checked**).

When a fast-forward stops on a vertical page, Été shows the messages it passed on that page. It counts
them and takes as many of the latest lines from the backlog, as loading does, which are others when a
line of `3F` is among them (`0x1002A560`).

`4D` fades only the vertical pages; the normal window ignores the opacity (`0x1001FCA0`). Scripts
use it only with a page selected (**Checked**).

When a line is full, one following character is still placed on it if it may not begin a
line: `、。！？）」』☆♪` and small kana except `ヮ`, listed at `0x10023B90`. From Automne, `”` and `》` may
too (`0x10024730` of Automne).

On a vertical page, a message that ends with its 22nd character of a column moves on to the next one, and the
message after it one further, so that a column stays empty. One that ends with a following character
does not. The icon that waits for the player is at the place of the next character (`0x10020D30`).

- `81 90` (`＄`) forces a line break. It is recognized only directly after a character: at the
  start of a message, after ruby, after another break or after a hanging character it would be
  printed.
- `<base<ruby>` sets ruby text in a 12-pixel font, centred on the base text. A line that is full
  after the base ends before the ruby is placed, which would then be centred towards the start of
  the line.

No script of any volume contains one of these exceptions (**Checked**).

Characters appear at intervals from the table `0 0 5 10 15 20 30 50 60 80 100` ms, indexed by
`(100 - speed) / 10`. At speed 100, or when the player advances, the whole message appears.
At least one frame passes per character, and at least two on a vertical page, which takes a frame for
the delay even when there is none (`0x10023CE0`, `0x100248E0`).

Auto mode waits for the voice to end, or `30 * (100 - autoSpeed)` ms without one. Skip mode
stops at unread messages unless the player allows skipping them.

Some scenes have no message numbers: their lines are pictures, voices and `3F`. All openings of chapters
are among them, and scenes of up to 72 lines. The engine tests the number of the message before, so it
passes them once that one has been read.

The lily gauge shows variable 100, in nine steps at 32, 64, 96, 112, 143, 159, 191, 223 and 255 in
all volumes.

## Screens

These are from Printemps. The files in `src/engines/himorogi/runtime/screens/` hold the areas, picture
offsets and durations of each screen, and name its handler; those that differ between volumes are in
`src/engines/himorogi/volumes/`. The pictures were compared with those of the originals (**Checked**).

| Screen                    | Handler      | Pictures                                  |
| ------------------------- | ------------ | ----------------------------------------- |
| Backlog                   | `0x10001300` | three messages at a time, with the voices |
| Settings                  | `0x10005AE0` | `config_p.png`                            |
| Volumes of the characters | `0x10007B70` | above the settings                        |
| Exit                      | `0x10008800` | title, end the game, or cancel            |
| Quick load                | `0x1002AEA0` | `q_save_menu.png`                         |
| Extras                    | `0x1002F930` | five entries                              |
| Pictures                  | `0x1002D6B0` | ten on a page, with their variants        |
| Comics                    | `0x10030CF0` | four panels each                          |
| Endings                   | `0x1002F040` | names of the endings reached              |
| Music                     | `0x10031F40` | 19 tracks                                 |

The game starts with three logos of 3 s fade and 3 s hold each, then black for 2 s and a 3 s
crossfade to the title. Once clear flag 1 is set, a fourth picture precedes the title, which appears
from white in 5 s with other music. The end of the scenario leads to the title, or to these logos
when that flag is set.

The title opens the extras once clear flag 1 is set. In them, pictures and endings are always open,
music needs flag 7, voices need every picture to have been seen, and comics need flags 1 to 7.

On the settings screen, only the music follows its volume at once. The volumes of sound effects and
voices apply to the next sound that starts (`0x10006140`). A comment of the cast stops when its page is
removed (`0x10032EB0`).

The backlog keeps 250 lines, including those of `3F`. A chosen option is added between two `※`.

A click, Control or the setting that skips effects ends any fade of a screen. Interface sounds are
`sys_ok`, `sys_cancel`, `sys_check`, `sys_default` and `sys_title` in `se.iga`.

### Screens of Été

The screens are those of Printemps with other pictures and places. What works differently:

- **Finished volume**: byte 210 of the configuration replaces clear flag 1 for the logos and for the
  pictures, music and logo of the title. `57` sets it once clear flags 1 to 5 are set. Flag 1 still
  decides whether the credits can be skipped and which voice samples the settings play.
- **Title**: a finished volume has a sixth item, which begins `02a_08000.s` as if it were a new game.
- **Extras**: the title opens them with any of flags 1 to 5. The endings need the same, pictures need
  flag 2, music flag 1, and comics flags 1 to 10.
- **Pages of the extras**: the picture of a pressed button replaces the lit one, on every page.
  Returning to the title takes 1.5 s.
- **Message window**: a button returns to the choice taken last.

#### Choices taken

When a choice is shown, its state is stored behind those of the choices already taken: position,
scene, variables, texts, sounds and backlog (`0x1002BE30`). Taking an option keeps it. The button
restores the latest one and removes it from the list (`0x1002D160`). At the questions before the
story, in `start.s`, none of the window's buttons react until a choice has been taken.

#### Replays of endings

An ending that has been reached can be chosen from its list. Its script then runs with `scene+432` set:
`02` is ignored, so the script ends with its `01`, and the buttons to fast-forward, save and load do
nothing. The end, or the exit screen with pictures of its own, leads back to the list. It appears out
of black in 1 s, and the music of the title begins again.

### Screens of Automne

The screens are those of Été with other pictures. What works differently:

- **Finished volume**: `57` tests clear flag 1 only. The sixth item of the title begins `03a_08000.s` and
  needs clear flags 1 to 4 instead (`0x1002EA70`).
- **Title**: five pictures form the logo. Each fades in for 2 s.
- **Extras**: the title opens them with any of flags 1 to 4. The endings need the same, pictures need
  flag 1, music flag 3, and comics flags 1 to 8.
- **Comics**: four of them, whose panels have up to three places that play a line of a character
  (`0x10034E30`, `0x10035570`). The name of the comic that is shown stays lit.
- **Endings**: the names react to the pointer 8 pixels inside their pictures, and the buttons that leave
  the page are a pixel higher than elsewhere (`0x10031F70`).
- **Quick load**: there is no question. A bubble at the button, like that of a quick save, precedes
  a crossfade of 0.5 s (`0x1002BA10`). As after the question of the other volumes, the scenario
  stands still until the crossfade ends, and the left button or Control ends it at once. Both
  bubbles stay for 0.8 s instead of 1.2 s.

### Screens of Hiver

The screens are those of Automne with other pictures. What works differently:

- **Finished volume**: `57` names how it is finished in `u8@2`, and byte 210 of the configuration takes that
  value. 1 and 2 each have their own sequence before the title and their own title pictures and music.
- **Sequence before the title**: once the volume is finished, pictures appear out of white and stay for a while
  or until a voice has spoken (`0x1000F970` and `0x10010B30`). A click or Control passes the sequence after it
  was watched to its end, which byte 211 of the configuration records.
- **Title**: the extras need clear flag 4.
- **Extras**: six pages. Pictures need flag 4, music flag 3, movies flag 1, voices flags 1 to 8, and comics
  every picture. The endings need any of flags 1 to 4.
- **Movies**: two of them can be played (`0x100397D0`). Black covers the page for 2 s before and leaves it for 1 s
  afterwards.
- **Volumes of the characters**: flag 0 of `36` reveals two more. Until then they follow the last volume, which is
  for everyone else, and the page has another picture. Each row holds two characters. The line for everyone else is
  one of three.
- **Loading**: black covers the screen for 1 s and leaves the loaded scene for 1 s (`0x10030850`). A chosen slot is
  heard before the question about it appears.
- **Message window**: Control disables its buttons outside choices and investigations. In a choice, the buttons for
  skip and auto mode switch the modes, Space hides the window, and screens that are opened there leave both modes on.
  A wait of `54` with 2 lets the player use the buttons, the backlog and saves.

## Audio

Volume `v` from 0 to 100 is `max(-10000, 2000 * log10(v / 100))` hundredths of a decibel.
Voice volume is `voice * character / 100`. Fades are linear in `v`, not in decibels.

## Save data

`save/savedata%02d.dat` is a BMP thumbnail followed by a fixed block. The BMP's own size
field gives the block's position. Slot 0 is the quick save.

| Volume       | Block size |
| ------------ | ---------- |
| Printemps    | 207,152    |
| Été, Automne | 486,316    |
| Hiver        | 486,468    |

The block is a snapshot, so loading does not replay the script. Offsets for Printemps, with
rows marked * **Checked** against a native save. The other fields read were empty in it. A save
written from this table loads in the original (**Checked**):

| Offset      | Type           | Content                                                             |
| ----------- | -------------- | ------------------------------------------------------------------- |
| `0x00000` * | u32            | script position                                                     |
| `0x00004` * | u8             | mode to resume                                                      |
| `0x00005` * | char[256]      | background                                                          |
| `0x00105` * | char[10][256]  | sprites                                                             |
| `0x00B05`   | char[256]      | face                                                                |
| `0x00C05` * | char[128]      | script name                                                         |
| `0x00C85`   | char[256]      | last message                                                        |
| `0x00D85`   | char[128]      | speaker                                                             |
| `0x00E08` * | s32[256]       | variables                                                           |
| `0x01208`   | u8             | window number                                                       |
| `0x0120A` * | s16[10]        | sprite centre x                                                     |
| `0x0121E`   | s16[10]        | sprite y                                                            |
| `0x01232` * | s8[10]         | sprite scale                                                        |
| `0x0123C` * | s32[8][10]     | sprite areas: x, y, width and height on screen, then of the picture |
| `0x014D4` * | u32            | backlog length                                                      |
| `0x014D8`   | char[256][256] | backlog text                                                        |
| `0x114D8`   | char[256][256] | backlog names                                                       |
| `0x214D8`   | char[256][256] | backlog voices                                                      |
| `0x314DE`   | u8             | background is a solid colour                                        |
| `0x314DF` * | u8             | chapter, set by `B8`                                                |
| `0x314E1` * | char[256]      | BGM                                                                 |
| `0x315E1`   | char[2][256]   | sound effects                                                       |
| `0x32704`   | u32            | messages on the vertical page                                       |
| `0x32708`   | u8[2]          | 2, 1 during a choice                                                |
| `0x3270A`   | char[4][128]   | choice options                                                      |
| `0x3290C`   | u32[4]         | choice targets                                                      |
| `0x3291C`   | u8             | choice number                                                       |
| `0x3291D`   | u8             | number of options                                                   |
| `0x3291E` * | u8             | message window shown                                                |
| `0x32924` * | u16[6]         | year, month, day, hour, minute, second                              |

The thumbnail is a 142x80 bitmap with 32 bits per pixel, bottom row first. Strings are copied without
clearing what is behind them, so a native save contains remains of longer ones.

`0x100176E0` writes the block and `0x10017ED0` restores it. Saves are only made in modes 3 and 7: the
position is the record after the message, or the `1C` record of the choice. The message number, the
solid colour and the loop flag of channel 1 are not in the file.

From Été the name fields shrink to 128 bytes, except those of the backlog, so each volume needs its own
layout. `SAVE` in `volumes/ete.ts` has the places of Été's (`0x10016C60` of Été). Saves written with
it load in the original (**Checked**). Automne has the same layout (`0x10017050` of Automne; **Checked** in
both directions). The block contains more than that of Printemps:

| Offset    | Type      | Content                                                                     |
| --------- | --------- | --------------------------------------------------------------------------- |
| `0x00DA8` | s32[10]   | opacity of the sprite areas                                                 |
| `0x00DD0` | mixed[10] | movements: active, prepared, endless, repeats, angle, both ends, easing     |
| `0x31514` | u32[2]    | percent of the music and of channel 1                                       |
| `0x3151C` | u8        | the music loops                                                             |
| `0x3151D` | u8        | number of choices taken                                                     |
| `0x31520` | mixed[64] | the choices taken: an array for every field, without movements and backlogs |

Hiver's block has more fields after the names of the sound effects, which move the ones behind them. `SAVE` in
`volumes/hiver.ts` has all places (`0x1001A120` of Hiver):

| Offset    | Type      | Content                                                     |
| --------- | --------- | ----------------------------------------------------------- |
| `0x312F1` | u8[2]     | the effect channels loop                                    |
| `0x312F3` | u8[23]    | mask, examined region, an unused flag, and 20 region values |
| `0x70B78` | u8[64][2] | the effect channels loop, for the choices taken             |

Its flag for a solid background is 2 for white and 1 for any other colour, which returns as black. Saves can also
be made in modes 18 and 37.

A movement that was running starts over when it is loaded.

`save/config.dat` is 68,308 bytes in every volume. For Printemps:

| Offset     | Type       | Content                                              |
| ---------- | ---------- | ---------------------------------------------------- |
| 0          | u8         | full screen                                          |
| 3          | u8         | skip unread text                                     |
| 4, 8       | u32        | text speed, auto speed                               |
| 12, 16, 20 | u32        | BGM, sound effect and voice volume                   |
| 24         | u32[10]    | character volumes, in the order of the settings      |
| 200        | u32        | window opacity, percent                              |
| 204        | u8         | aspect ratio in full screen: 0 keeps it, 1 stretches |
| 205        | u8         | stop the voice when advancing                        |
| 206        | u8         | move the pointer to default buttons                  |
| 207        | u8         | skip movies                                          |
| 208        | u8         | skip effects                                         |
| 209        | u8         | no shake or flash                                    |
| 210        | u8         | from Été: the volume is finished                     |
| 331        | u8[]       | clear flags                                          |
| 351        | u8[45][10] | CG flags: 1 as a background, 2 as a sprite           |
| 1631       | u8[][4]    | choice options taken                                 |
| 2655       | u8[]       | read flags, by message number                        |
| 68256      | u32        | page of the save and load screens                    |
| 68260      | u32        | slot saved last, plus one                            |
| 68264      | u8[]       | flags set by `36`                                    |

Byte 211 of Hiver is 2 once the sequence before the title was watched. The clear, CG, choice, read and movie flags
are all one byte further on there.

## Differences between volumes

About four fifths of Été's non-library `Script.dll` code matches Printemps at instruction
level. Handler changes that alter behaviour:

- **Été**: `BB` to `BE`; `22` gains a loop flag, which `25` takes over; tweens are independent of
  messages, and `74`, `75`, `0C` and `1B` treat them differently while fast-forwarding; `73` uses
  its own slot; `B6` adds a window style; `57` evaluates completion; `B3` has a second sequence; the
  choices taken are kept; endings can be replayed.
- **Automne**: `BF` and `C0`; `3A` names the ending of the credits; the condition in `57`; two more
  characters that may follow a full line; quick loading without a question. `C1`, which no script uses,
  sets `state+1028`. The other handlers are equivalent to those of Été.
- **Hiver**: investigations; `83`; two more voice characters; the loop flag of each sound effect channel is
  kept; `54` lets the player use the message window; `3F` sets the text that `1C` shows as the question; each movie
  is remembered as seen; `57` takes an argument; the main credits scroll; saves are loaded behind black.

## Implementation boundaries

Shared engine: archives, script parsing and execution, scene, tweens, text, audio, and the
message, choice and wait modes.

Per-volume revision, selected by the `Script.dll` hash: opcode variants, save layout, character voice table, CG table, and every menu or extras screen.

Existing shared code covers BMP, PNG, Ogg Vorbis, MPEG-1, CP932 and GDI vertical forms. See
`src/formats`, `src/audio`, `src/video` and `src/text`.

## Open questions

- The visible meaning of the second scene flag (`scene+459`, `scene+460`).
- The exact behaviour of easing 0 and the shake styles beside the running game.
- The notebook of mode 9, which needs its own analysis.

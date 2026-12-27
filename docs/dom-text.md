# DOM text presentation

Every player exposes **Text rendering → DOM text** in Game options. Text can be
selected and copied or read by browser dictionary extensions. Click outside the
text to send input to the game. Switching modes does not modify game state.

Aokana records decoded glyphs at the ordinary font, custom glyph and monochrome
raster boundaries. This covers classic and extended animated text, horizontal
and vertical layout, ruby, selections, direct surface/window text, and formatted
hex output. Native edit controls and dialogs already use DOM elements. Text
baked into image or movie assets has no decoded string to expose.

The shared `src/text/raster-text.ts` transport keeps presentation metadata and
textless copies beside bitmap allocations. Cropped descriptors, copies, render
strips, snapshots, clears, blends and transforms carry that data through the
ordinary renderer. The original bitmap bytes remain the source for native
readbacks, exports, captures and engine decisions. Display uploads carry metadata
even if native pixel comparison finds no changed bytes.

The main device, direct client blits and auxiliary bitmap windows use the shared
browser presentation owner. In DOM mode the display device presents the textless
plane itself, in its one presentation pass, and the sibling layer holds only the
selectable text; changing the mode redraws the display in the other plane. Direct
blits and auxiliary windows cannot be redrawn, so their native pixels stay on the
canvas and DOM mode composes their textless pixels over a snapshot of it in the
sibling layer. Closing a window,
clearing its client, hiding a presentation, or tearing down the runtime retires
its DOM nodes. The no-canvas diagnostic mode never creates a DOM presentation.

Browser glyph placement is approximate. Adjacent matching raster rows form one
Text node with explicit native row boundaries. Horizontal rows contain no newline
characters: a floated `shape-outside` polygon (a layout rule `DomGlyphSlots` installs
in the document) ends each browser line at its native row's measured width, so selections and popup dictionaries read the source string
across rows. Vertical rows use newline separators, which the copy handler omits. Completed rows do not reflow as a later row is
revealed; horizontal scaling is anchored to the first row. Adapters with complete
glyph buffers can use browser wrapping. Ruby and differently styled runs remain
separate. Native row positions define line spacing; font size
is independent of the bitmap cell height. Hanging first-row indentation is
preserved without separating the dialogue into multiple nodes. Leading whitespace
glyphs of a row are indentation and are not part of the text; the first visible
glyph anchors the row. Glyph reveal
alpha does not change paragraph identity. CSS Custom Highlight ranges preserve
individual fade opacity when available; other browsers use the paragraph's
maximum opacity. Repeated damage-strip fragments retain combined coverage and
the latest native fade/tint style. Visibility is evaluated across all fragments
of a glyph so damage through transparent cell margins cannot change text coverage.
Presentation owners can annotate a bitmap with `rasterTextFlow` to isolate control
text. Window overlays use independent flows; decoded wait-marker glyphs remain
visible without entering dialogue width or line-spacing calculations. Flow
identity follows copies, crops, clones, transforms and display uploads.
Vertical text uses browser vertical layout.

Glyph records carry the native CSS weight and a horizontal `stretch` (native glyph
width relative to the font size). Slots with a stretch scale browser glyphs by it and
set letter spacing so each advance equals the first row's native glyph pitch; slots
without one only compress rows that are wider than native. Engines record effect
passes as decorative ink and call `decorateRasterText` on the source glyph before
compositing them, so the glyph carries its edge: offset shadows become SVG offset
shadows. Outlines are painted beneath the ink: with engine `weights`, each edge
pixel sums the browser glyph's weighted alpha over the radii and clamps at full
coverage, as native edge rasterizers do; without them the glyph is dilated by the
radii. In Buriko, `decorateBurikoBitmapText` maps text effect modes 1 (shadow) and
2 (outline, with `burikoGlyphOutlineWeights`); effect alpha is `opacity / 256`. Arbitrary blend,
mask, mesh and displacement effects cannot be reproduced exactly by browser text.
Fully occluded glyphs are excluded using native/textless pixel comparison, while
partial occlusion and transformed glyph shapes remain best effort. While Buriko's
GPU compositing holds the display, that comparison runs on the GPU and is read
asynchronously: a glyph without a result counts as visible, and a covered glyph
leaves the layer a frame or more after it is covered.
Custom bitmap glyphs retain their private-use character codes; browser fonts may
show a fallback glyph when they do not contain those characters.
Tracking retained text requires additional
memory for the affected bitmaps. Presenting the textless plane, and maintaining it
on the GPU, happen only in DOM mode.

## Reader styles

**Text rendering → Custom text style** is off by default. When enabled, DOM text
uses the reader's font families (a CSS list, optionally preceded by an uploaded
font file), size and weight, and can drop the game's shadows and outlines.
The game's own face remains a fallback for characters the reader's fonts lack.
**Fit to game text area** keeps native row breaks, row width and clipping, so a
wider font is compressed. **Natural font spacing** keeps the font's own advances
and a line height of at least 1.25 × the font size, and reflows each paragraph within
the text area: larger text flows into more lines than the game drew, smaller text
into fewer. A wrapped paragraph's widest native row is the area's right edge, so text
in the game's font reflows into the game's own rows; a single row may extend to the
edge mirroring its left margin in the layer. Rows ending more than two glyphs short
of the widest row, and blank rows, are deliberate breaks and stay. Lines break between
any characters. As in BGI's horizontal layout, closing punctuation hangs past the edge
when its whole group fits within one of its advances there; otherwise the line breaks
before it. The paragraph stays one Text node, and added lines extend below the game's
text window. Short controls in another flow that sit at the end of a
dialogue row, such as a wait marker, move with the restyled text's rendered end.

**Additional CSS** is a stylesheet scoped to DOM text layers. Declarations without a
selector apply to `.game-text`; every declaration becomes `!important`, so rules
override the computed inline presentation. Rows of text matched by reader rules are
measured as laid out, so reader spacing changes where fitted rows are compressed
rather than where native rows break. Each `[data-game-text]` element has classes to
select it by:

| Selector                                                | Text                                                                                     |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `.game-text`                                            | all DOM text                                                                             |
| `.game-text-horizontal`, `.game-text-vertical`          | writing direction                                                                        |
| `.game-text-multiline`                                  | more than one native row                                                                 |
| `.game-text-inert`                                      | text that does not accept selection                                                      |
| `.game-text-overlay`                                    | BGI: glyphs drawn in a window layer, not the window's text                               |
| `.game-text-marker`                                     | BGI: end-of-dialogue controls, such as the wait marker                                   |
| `.game-text-body`, `.game-text-name`, `.game-text-ruby` | NOAH: layout role                                                                        |
| `.game-text-button`                                     | Himorogi: interactive choice or save-slot text that still forwards clicks to the game    |
| `.game-text-source-<kind>`                              | NOAH: drawing source (`scene`, `backlog`, `dialog`, `tips-description`, `save-label`, …) |
| `[data-font-size="N"]`                                  | native font size in pixels                                                               |

Engines add classes through `GlyphSlot.classes`. The style is remembered in local
storage and the font file in IndexedDB; neither changes game state. Style state
lives in `src/text/dom-text-style.ts`, and presentation owners re-render when it
changes.

## Game directory fonts

Some titles expect specific fonts to exist.
The player scans every selected installation file (three directory levels deep),
including disc files outside the mounted catalog view, for them on the first font query that needs the installed catalog. They
behave as installed families: they are enumerable, answer pitch and charset
queries, and are selected before host fonts of the same name. Only sfnt metadata
is read during the scan; a face's bytes are loaded into the browser the first
time the game creates it. Fonts loaded through the game's own font-resource
calls still take precedence. `tools/probe-buriko.mjs` reports each font resource,
enumeration and face request with the source the player would select.

Validation uses synthetic fonts, pixels and strings. Game-asset visual review is
left to the user.

## codeX RScript

`src/text/dom-text-overlay.ts` provides the shared overlay machinery used by both RScript and
Himorogi alongside `DomGlyphSlots`: positioning over the canvas, incremental updates that preserve
unchanged text, vertical text columns, reader styles, forwarding mouse-wheel and right-click input
over text, and returning focus to the canvas when focused text disappears.

RScript text objects keep the decoded characters, colours and faces of their
glyphs, so the RScript player needs no raster tracking. Without a custom style the
canvas keeps drawing the native glyphs; DOM mode places transparent text over every
visible text object (message boxes and the backlog pages they show, choices and
screen text), one text node per styled run, so selections line up with the native
layout, in the font of each glyph's face. Ruby is not exposed there, so dictionary
lookups see the base text.

With a custom style the DOM text is visible and the canvas draws no text: text
objects skip their glyphs and choice plates draw their images without the text
composited into them. Glyphs keep their script colours, bold and italic, the
native drop shadow (when game shadows are kept) and their reveal fade. Ruby
becomes `<ruby>` with `rt.game-text-ruby`, which selections skip. **Fit** keeps
each native row at its place, compressed to its native width and clipped to the
text object; **Natural** flows a text object's rows through its width, keeping only
the script's line breaks. Vertical text (RScript 1.9) is written with
`writing-mode: vertical-rl` and the `game-text-vertical` class: **Fit** keeps each
native column, compressed to its height, and **Natural** flows the columns down the
text area from its right edge.

A text object's DOM is rebuilt only when its glyphs change, which keeps a selection
while the page waits. Copying omits ruby and the newlines of layout wraps, and keeps
those the script wrote.

Shift is left to dictionary extensions in DOM mode instead of hiding the message
window, and Control does not start skipping while text is selected, so it can be
used to copy. Clicking the canvas clears the selection, as does replacing the selected
text with new text. The mouse wheel and the right button over the text still reach the
game; the right button opens the browser menu while text is selected.

## Himorogi

The Himorogi engine renders text onto dedicated text layers that retain the original characters.
Because the canvas tracks which text layers appear in each frame and what graphics are drawn over
them, DOM mode operates independently of the scenario and UI screens
(`src/engines/himorogi/browser/`). It covers dialogue messages, speaker names, choices, the
backlog, and save-slot previews. Text baked into scene images has no character data to expose.

- A single text layer can contain multiple paragraphs. Lines within one message stay grouped until
  an explicit script line break, so copying joins wrapped lines of a message while placing separate
  messages on a vertical page—and speaker names vs. dialogue—on their own lines.
- Each character's effective opacity reflects any graphics drawn above it, sampled from the
  overlying image pixels. Text hidden beneath a full-screen page or movie is omitted, and text
  covered or dimmed by a dialog becomes non-selectable so the dialog receives all clicks.
- During a crossfade, text that remains identical before and after the transition is left untouched.
- Clicking text does not advance the game, except on choices and save slots (`.game-text-button`),
  which still forward clicks to the game unless the interaction created or changed a text
  selection. Hovering over choice text still highlights the choice. A pointer press that started on
  the canvas and ended over text does not trigger a button click.
- Trailing blank space after a line shorter than its paragraph's widest line belongs to the game:
  clicking there advances the game, and a selection cannot start there, though an existing drag
  selection can pass through it. The same rule applies below short vertical columns. When
  **Additional CSS** is active (which may reposition lines), that trailing space belongs to the
  text element instead.
- When a custom reader style is enabled, the canvas skips drawing text layers. Save thumbnails still
  include the rendered text.
- Holding Control does not start skipping while text is selected.

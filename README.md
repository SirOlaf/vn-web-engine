# VN Web Engine

A browser runtime for Windows visual novel engines. The source tree contains no game assets; use files from your own installation. Native game executables are read only for resources, never run in the browser.

## Quick setup

Use the [hosted page](https://webvn.sillydrain.com/).

Zero setup. Visit the page and select your local game files, optionally install as PWA. That's it.

## Supported games

| Game                                  | Engine        | Current state |
| ------------------------------------- | ------------- | ------------- |
| CHAOS;HEAD NOAH (Windows GOG release) | MAGES / SC3   | Complete      |
| Aokana                                | BURIKO        | Complete      |
| Eustia of the Tarnished Wings         | BURIKO        | Complete      |
| Jewelry Hearts Academia               | BURIKO        | Complete      |
| Subarashiki Hibi \~Furenzoku Sonzai\~ | BURIKO        | Complete      |
| Fairytale Requiem                     | codeX RScript | Complete      |
| Fairytale Symphony                    | codeX RScript | Complete      |
| Fairytale Encore                      | codeX RScript | Complete      |
| Albatross Koukairoku                  | codeX RScript | Complete      |
| FLOWERS -Le volume sur printemps-     | Himorogi      | Complete      |
| FLOWERS -Le volume sur été-           | Himorogi      | Complete      |
| FLOWERS -Le volume sur automne-       | Himorogi      | Complete      |
| FLOWERS -Le volume sur hiver-         | Himorogi      | Complete      |

The games share browser services for files, storage, audio, video, graphics, and input. Reusable interpreters live under `src/engines/`; installation identity and explicit game compatibility profiles are selected separately.
See [BGI compatibility](docs/buriko-compatibility.md) for revision selection, optional metadata, native evidence, and current verification limits.
See the [codeX RScript notes](src/engines/rscript/README.md) for installation identity, native evidence, and known gaps.
See the [Himorogi notes](src/engines/himorogi/README.md) for _FLOWERS_ coverage, differences from the native engine, and verification.

## Dev setup

Install Node.js 24 or newer with npm, then run:

```sh
npm ci
npm run build
npm start
```

Open the [library](http://127.0.0.1:8000) and use **Choose game folder**: the library recognizes the engine from its archives (BGI `.arc`, MAGES `.cpk`, RScript `.xfl`, Himorogi `.iga`) and opens the folder in that engine's player. You can also select a player and choose the folder there; with the player switch on **Auto-detect** (the default), a folder of another engine opens in its own player. Browsers without a folder picker that can be remembered (Firefox, Safari) name the player instead, and you choose the folder again there. Use **Play** to start the loaded game. The library also manages browser save files. Direct player links: [BGI / Buriko](http://127.0.0.1:8000/buriko.html), [CHAOS;HEAD NOAH](http://127.0.0.1:8000/noah.html), [codeX RScript](http://127.0.0.1:8000/rscript.html) and [Himorogi](http://127.0.0.1:8000/himorogi.html).

- **CHAOS;HEAD NOAH:** Choose the installation folder containing `Data/*.cpk`. The game executable (`Game.exe`, or `Game_Steam.exe` on Steam) is optional and supplies the original cursors; without it the system cursor is used.
- **BGI / Buriko:** Choose the game folder containing `system.arc`, the other archives, and the game interpreter executable. Auxiliary executables may remain in the folder. Existing saves, executable cursor resources, and matching process dumps are optional. When executable product metadata is unavailable, the player can recover it from a provable boot-script comparison. Native revisions 1.520.6 / compatibility 1.69, 1.665 / compatibility 1.72, and 1.685.3 / compatibility 1.72 select separate bytecode ABIs. Unknown revisions still require verification, and archive files should come from a readable installation or mounted disc.
- **codeX RScript:** Choose the installation folder containing the game executable, the `*.xfl` archives, and the `mov` folder of movies. The executable identifies the title; an `RsInit.cfg` beside it takes precedence. Saves from the installation's `save` folder (for Fairytale Requiem, `FRsave.dat` and numbered slots such as `FRsave01.dat` with their `.wcg` thumbnails; Fairytale Symphony and Fairytale Encore use `FSsave` and `FAsave`; Albatross Koukairoku uses `rssave` without thumbnails) can be imported through the player's save controls.
- **Himorogi:** Choose the installation folder containing the `*.iga` archives and the `plugin` folder (its `Script.dll` identifies the volume). Save files from the installation's `save` folder (`config.dat` and `savedataNN.dat`) can be imported through the player's save controls.

Game files selected through the browser stay on your device. The website serves only the engine; it does not upload or stream your installation.
Both players remember a successfully selected game folder on supporting browsers and reopen it after refresh. If access expires, use **Reconnect remembered folder**; **Forget remembered folder** removes the reference without deleting files or saves. This stores only a folder handle, with no installation copy. Both players offer **Add files** and **Add one file** when folder selection is unavailable or incomplete, and **Keep game files in browser** to save a complete installation locally before playing. Use **Open saved game files** on later visits. Input-based selections and individually added files cannot retain live folder access; iOS Safari may make a temporary copy. See [mobile files and audio](docs/mobile-compatibility.md) for browser limits, cache controls and audio recovery.
Ogg Vorbis playback uses a shared WebAssembly decoder to preserve native PCM boundaries and playback waits. Decoder-only WebKit comparisons lost boundary samples (4,109 → 3,981 frames for a synthetic stream; 64,892 → 64,832 for Aokana's `ASUKA` clip, with its first 128 samples missing). The fix decodes those samples without silence padding or timing changes; physical iPhone verification is still pending.
During BGI startup, **Skip startup sequence** appears under **Game options → Playback**; select it again to stop skipping.
All players support **Game options → Text rendering → DOM text** for selection, copying, and browser dictionaries. See [DOM text coverage and limitations](docs/dom-text.md).
Its native window size uses device pixels, so it appears smaller on high-DPI displays. Use **Game options → Display** to expand the browser view; see the [startup sizing investigation](docs/aokana-window-sizing.md) for the native configuration trace.
The BGI library and player controls select a game before importing or exporting `BGI.gdb`, numbered `BGI*.cad`, and `UserData/*.sud` browser saves. Imported `.sud` files go into the selected game's `UserData` folder, regardless of filename prefix or letter case (for example, `AoKana000.sud`). Close the player before importing a save.

### HTTPS from another device

The local URL above is a browser secure context because it uses loopback. Ordinary `http://` from another device is not: AudioWorklet may be unavailable, causing audio to use a slower compatibility path or fail if that path is unsupported. Use HTTPS when playing remotely. With [Tailscale Serve](https://tailscale.com/docs/reference/examples/serve), keep `npm start` running on the game host and, in another terminal there, run:

```sh
tailscale serve 8000
```

Open the HTTPS URL printed by Tailscale on a device in the same tailnet, adding `/buriko.html` if desired. Tailscale Serve proxies the server's existing loopback port; `HOST=0.0.0.0` is not needed. An HTTPS reverse proxy to `127.0.0.1:8000` works too. Tailscale Serve may prompt you to enable HTTPS certificates for your tailnet.

WebAssembly support is required for the shared Vorbis decoder. Some optional acceleration modules have JavaScript fallbacks, which may be much slower; the viewer reports audio and WebAssembly fallbacks when they occur.

## Saves and tools

Browser saves and settings are stored in IndexedDB for the current origin and browser profile. Clearing site data removes them. The viewer provides save import and export for CHAOS;HEAD NOAH.

The [CHAOS;HEAD NOAH asset laboratory](assets.html) and [BGI asset laboratory](buriko-assets.html) are separate inspection tools.

## Static hosting

`npm run build` produces the complete website in `site/`. Upload only that directory to a static HTTPS host. All page, worker, AudioWorklet, and decoder URLs support hosting beneath a project path, including GitHub Pages. No game files, debug server, tests, or source maps are included. `npm start` serves this same artifact locally.

The included [GitHub Pages workflow](.github/workflows/pages.yml) builds and deploys pushes to `main`, and can also be run manually. Select **GitHub Actions** under the repository's **Settings → Pages → Build and deployment → Source** before enabling it. See [static hosting](docs/static-hosting.md) for setup, subpath verification, and save-storage considerations.

The website is an installable progressive web app. Use your browser's **Install app** command, or **Share → Add to Home Screen** on iPhone/iPad. After the first online visit finishes caching, the library, players, and tools can reopen offline. Game files still need to be selected locally or retained with **Keep game files in browser**. When a new version is published, open pages show an update notice; choose **Reload** to switch, or keep playing and the update applies once all app windows and tabs are closed.

Artemis compatibility is under development. See [implementation status and validation boundaries](docs/artemis-status.md) for the text/font pipeline and remaining player integration.

## Development

```sh
npm run format:check
npm test
```

`npm test` builds and runs the unit and integration suite. Additional archive, media, and VM checks are available through the `verify:*` scripts in [package.json](package.json). The [native reconstruction tooling](docs/tooling/README.md) has its own workflow. Optional embedded WebAssembly kernels are checked into the source; edit their Rust sources and run `npm run build:wasm` only when rebuilding them.

`npm run check:ui` checks the Svelte interfaces and their TypeScript controllers. The runtime compiler remains TypeScript 7; Svelte's checker uses the compatible TypeScript 6 compiler API. `npm run build:runtime` emits the separate `dist/` modules used by tests and debugging tools. To run the local archive-streaming endpoints for diagnostics, use `npm run start:debug`; configure `NOAH_DATA_ROOT` or `AOKANA_DATA_ROOT` as needed. The normal website has no server-installation controls.

The player's **Performance diagnostics** controls export bounded timing recordings without DevTools sampling. `npm run build:profile` and `npm run start:profile` provide a separate local build with readable function names and source maps. See [performance diagnostics](docs/performance-profiling.md) for timing capture and Chromium crash evidence.

## Legal

This is an unofficial compatibility and preservation project, unaffiliated with the games' developers or publishers. Game files are not included and should not be redistributed with this source tree.
The bundled Vorbis decoder's dependency attribution and notices are in [third_party/ogg-vorbis](third_party/ogg-vorbis/README.md); the build also distributes them with the decoder.
The shared MPEG-1 Layer II decoder's source attribution and MIT license are in [src/formats/mp2](src/formats/mp2/README.md).

Portions of this software are copyright © 2011 The FreeType Project (www.freetype.org). All rights reserved. The font rasterizer in [src/text/outline-font](src/text/outline-font/README.md) is derived from FreeType 2.4.8 and distributed under the FreeType License.

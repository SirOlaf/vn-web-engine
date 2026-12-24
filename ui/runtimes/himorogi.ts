import {BlobSource, type ByteSource} from '../../src/core/source.js';
import {HimorogiBrowserPlayer} from '../../src/engines/himorogi/browser/player.js';
import {HimorogiConfig} from '../../src/engines/himorogi/config.js';
import {HimorogiFiles} from '../../src/engines/himorogi/files.js';
import {himorogiSelectedPath} from '../../src/engines/himorogi/installation-markers.js';
import {identifyHimorogi, type HimorogiRevision} from '../../src/engines/himorogi/revision.js';
import {BrowserPageFullscreenHost} from '../../src/platform/browser-page-fullscreen.js';
import type {CachedInstallation, InstallationFile} from '../../src/platform/installation-cache.js';
import type {InstallationSelection} from '../../src/platform/installation-picker.js';
import {IndexedDbStore} from '../../src/platform/store.js';
import {mountFullscreenControls} from '../player/fullscreen.js';
import {mountGameViewer} from '../player/game-viewer.js';
import {activeHimorogiGame, HIMOROGI_CONFIG, himorogiGame} from '../player/himorogi-library.js';
import {mountInstallationControls} from '../player/installation-controls.js';
import {rememberLastPlayed} from '../player/last-played.js';
import {setRuntimeState, subscribeSaveBusy} from '../player/runtime-state.js';

function element<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}
const status = element('status'),
  sidebar = element('sidebar'),
  surface = element('himorogi-surface'),
  play = element<HTMLButtonElement>('play');
const {collapseOptions: collapse} = mountGameViewer('himorogi');
let fullscreenControls: ReturnType<typeof mountFullscreenControls> | undefined;
const displayHost = new BrowserPageFullscreenHost(
  element('display'),
  () => fullscreenControls?.refresh(),
  report,
);
fullscreenControls = mountFullscreenControls(displayHost);

interface Installation {
  readonly files: HimorogiFiles;
  readonly revision: HimorogiRevision;
  readonly saves: IndexedDbStore;
}
let installation: Installation | null = null,
  player: HimorogiBrowserPlayer | null = null,
  selectedInstallation: CachedInstallation | null = null,
  busy = false,
  started = false,
  saveBusy = false;

function report(error: unknown): void {
  status.textContent = error instanceof Error ? error.message : String(error);
}
function updateControls(): void {
  setRuntimeState({running: started, busy});
  play.disabled = busy || started || saveBusy || !installation;
  installationControls.refresh();
}
function closeInstallation(): void {
  player?.dispose();
  player = null;
  installation?.saves.close();
  installation = null;
  activeHimorogiGame.set(null);
}

/** Installation paths as the engine looks them up: relative, lower case, forward slashes. */
function pathKey(path: string): string {
  return path
    .split(/[\\/]+/)
    .filter((segment) => segment && segment !== '.')
    .join('/')
    .replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

async function loadInstallation(cached: CachedInstallation): Promise<void> {
  closeInstallation();
  selectedInstallation = null;
  const byPath = new Map<string, ByteSource>(
    cached.files.map(({path, source}) => [pathKey(path), source]),
  );
  const library = byPath.get('plugin/script.dll');
  if (!library)
    throw new Error('Choose the game folder, including its plugin folder and .iga archives.');
  const revision = await identifyHimorogi(await library.read(0, library.size));
  const files = new HimorogiFiles((path) => byPath.get(path));
  const game = himorogiGame(revision);
  installation = {files, revision, saves: await IndexedDbStore.open(game.namespace)};
  activeHimorogiGame.set(game);
  rememberLastPlayed('himorogi', revision.title);
  document.title = `${revision.title} · VN Web Engine`;
  element('game-title').textContent = revision.title;
  element('prompt').textContent = `${revision.title} is ready.`;
  status.textContent = `${byPath.size} files found. Ready to play.`;
  play.hidden = false;
  selectedInstallation = cached;
  collapse(true);
}

async function selectInstallation(selection: InstallationSelection): Promise<void> {
  const files: InstallationFile[] = selection.files.map(({path, file}) => ({
    path,
    source: new BlobSource(file),
    lastModifiedMs: file.lastModified,
  }));
  await loadInstallation({
    directories: selection.directories,
    files,
    metadata: {},
    attachments: {},
  });
}

const installationControls = mountInstallationControls({
  player: 'himorogi',
  choose: element<HTMLButtonElement>('choose'),
  input: element<HTMLInputElement>('files'),
  current: () => selectedInstallation,
  canonicalPath: pathKey,
  selectedPath: himorogiSelectedPath,
  busy: () => busy || started || saveBusy,
  setBusy: (value) => {
    busy = value;
    updateControls();
  },
  report,
  select: selectInstallation,
  load: loadInstallation,
  clear: () => {
    closeInstallation();
    selectedInstallation = null;
  },
});

function stopped(error?: unknown): void {
  started = false;
  player?.dispose();
  player = null;
  surface.replaceChildren();
  element('welcome').hidden = false;
  const message =
    error === undefined
      ? 'The scenario ended.'
      : `The game stopped: ${error instanceof Error ? error.message : error}`;
  element('prompt').textContent = message;
  report(message);
  if (error !== undefined) console.error(error);
  updateControls();
}

async function run({files, revision, saves}: Installation): Promise<void> {
  // Browsers only let audio start inside the click, before anything is awaited.
  const audioContext = new AudioContext();
  void audioContext.resume().catch(() => {});
  let config: HimorogiConfig;
  try {
    config = new HimorogiConfig((await saves.snapshot()).get(HIMOROGI_CONFIG));
  } catch (error) {
    void audioContext.close();
    throw error;
  }
  player = new HimorogiBrowserPlayer({
    files,
    revision,
    config,
    document,
    audioContext,
    saveConfig: (bytes) => {
      const stored = bytes.slice();
      void saves.update((records) => void records.set(HIMOROGI_CONFIG, stored)).catch(report);
    },
    notice: report,
    diagnostic: (message) => console.warn(`[Himorogi] ${message}`),
    exit: stopped,
  });
  element('welcome').hidden = true;
  surface.replaceChildren(player.panel);
  sidebar.hidden = false;
  collapse(true);
  status.textContent = `${revision.title} is running.`;
  player.start();
}

play.onclick = () => {
  if (!installation || busy || saveBusy || started) return;
  started = true;
  updateControls();
  run(installation).catch(stopped);
};
subscribeSaveBusy((value) => {
  saveBusy = value;
  updateControls();
});
window.addEventListener('pagehide', (event) => {
  if (!event.persisted) {
    closeInstallation();
    displayHost.dispose();
    fullscreenControls?.destroy();
  }
});

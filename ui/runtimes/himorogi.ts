import {BlobSource, type ByteSource} from '../../src/core/source.js';
import {
  HimorogiBrowserPlayer,
  type HimorogiSaveStorage,
} from '../../src/engines/himorogi/browser/player.js';
import {HimorogiFiles, himorogiPathKey} from '../../src/engines/himorogi/files.js';
import {himorogiSelectedPath} from '../../src/engines/himorogi/installation-markers.js';
import {identifyHimorogi, type HimorogiRevision} from '../../src/engines/himorogi/revision.js';
import {BrowserPageFullscreenHost} from '../../src/platform/browser-page-fullscreen.js';
import {claimGame} from '../../src/platform/game-lock.js';
import type {CachedInstallation, InstallationFile} from '../../src/platform/installation-cache.js';
import type {InstallationSelection} from '../../src/platform/installation-picker.js';
import {IndexedDbStore} from '../../src/platform/store.js';
import {mountFullscreenControls} from '../player/fullscreen.js';
import {mountGameViewer} from '../player/game-viewer.js';
import {activeHimorogiGame, himorogiGame} from '../player/himorogi-library.js';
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
const textMode = element<HTMLSelectElement>('text-mode');
const selectedTextMode = (): 'native' | 'dom' => (textMode.value === 'dom' ? 'dom' : 'native');
textMode.onchange = () => player?.setTextMode(selectedTextMode());
let fullscreenControls: ReturnType<typeof mountFullscreenControls> | undefined;
const displayHost = new BrowserPageFullscreenHost(
  element('display'),
  () => {
    fullscreenControls?.refresh();
    player?.relayout();
  },
  report,
);
fullscreenControls = mountFullscreenControls(displayHost);

/** How long a message stays over the game. */
const NOTICE_MS = 8000;

interface Installation {
  readonly files: HimorogiFiles;
  readonly revision: HimorogiRevision;
  readonly saves: IndexedDbStore;
  readonly namespace: readonly string[];
}
let installation: Installation | null = null,
  player: HimorogiBrowserPlayer | null = null,
  /** The running game has the saves for itself, unless this resolves to null. */
  claim: ReturnType<typeof claimGame> | null = null,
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
function closePlayer(): void {
  player?.dispose();
  player = null;
  void claim?.then((release) => release?.());
  claim = null;
}
function closeInstallation(): void {
  closePlayer();
  installation?.saves.close();
  installation = null;
  activeHimorogiGame.set(null);
}

async function loadInstallation(cached: CachedInstallation): Promise<void> {
  closeInstallation();
  selectedInstallation = null;
  const byPath = new Map<string, ByteSource>(
    cached.files.map(({path, source}) => [himorogiPathKey(path), source]),
  );
  const library = byPath.get('plugin/script.dll');
  if (!library)
    throw new Error('Choose the game folder, including its plugin folder and .iga archives.');
  const revision = await identifyHimorogi(await library.read(0, library.size));
  const files = new HimorogiFiles((path) => byPath.get(path));
  const game = himorogiGame(revision);
  const {namespace} = game;
  installation = {files, revision, namespace, saves: await IndexedDbStore.open(namespace)};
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
  canonicalPath: himorogiPathKey,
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
  closePlayer();
  surface.replaceChildren();
  element('welcome').hidden = false;
  const message =
    error === undefined
      ? 'The game was closed.'
      : `The game stopped: ${error instanceof Error ? error.message : error}`;
  element('prompt').textContent = message;
  report(message);
  if (error !== undefined) console.error(error);
  updateControls();
}

/**
 * The saves of a game that starts. Every game writes the whole configuration, which also holds the
 * progress, so the first read fails while the game runs in another tab.
 */
function storage({saves, namespace}: Installation): HimorogiSaveStorage {
  const claimed = (claim = claimGame(namespace));
  return {
    async read(name) {
      if (!(await claimed))
        throw new Error('It is already running in another tab. Close it there first.');
      return saves.get(name);
    },
    write: (name, bytes) => saves.put(name, bytes),
  };
}

/** Shows messages over the game for a while; the sidebar that keeps the latest is closed. */
function gameNotices(): {readonly element: HTMLElement; show(message: string): void} {
  const element = document.createElement('p');
  element.setAttribute('role', 'status');
  element.style.pointerEvents = 'none';
  element.hidden = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    element,
    show(message) {
      report(message);
      element.textContent = message;
      element.hidden = false;
      clearTimeout(timer);
      timer = setTimeout(() => (element.hidden = true), NOTICE_MS);
    },
  };
}

function run(opened: Installation): void {
  const {files, revision} = opened;
  const notices = gameNotices();
  player = new HimorogiBrowserPlayer({
    files,
    revision,
    saves: storage(opened),
    document,
    display: {
      get fullScreen() {
        return displayHost.isExpanded;
      },
      setFullScreen: (on) => displayHost.setFullscreen(on),
      get stretch() {
        return displayHost.scaling === 'stretch';
      },
      setStretch: (on) => displayHost.setScaling(on ? 'stretch' : 'fit'),
    },
    notice: notices.show,
    diagnostic: (message) => console.warn(`[Himorogi] ${message}`),
    exit: stopped,
  });
  element('welcome').hidden = true;
  player.panel.append(notices.element);
  surface.replaceChildren(player.panel);
  player.setTextMode(selectedTextMode());
  sidebar.hidden = false;
  collapse(true);
  status.textContent = `${revision.title} is running.`;
  player.start();
}

play.onclick = () => {
  if (!installation || busy || saveBusy || started) return;
  started = true;
  updateControls();
  try {
    run(installation);
  } catch (error) {
    stopped(error);
  }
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

import type {Component} from 'svelte';
import type {InstallationRecognizer} from '../../src/platform/installation-detection.js';
import {isBurikoInstallation} from '../../src/engines/buriko/installation-markers.js';
import {isMagesInstallation} from '../../src/engines/mages/installation-markers.js';
import {isRScriptInstallation} from '../../src/engines/rscript/installation-markers.js';
import {isHimorogiInstallation} from '../../src/engines/himorogi/installation-markers.js';
import {isArtemisInstallation} from '../../src/engines/artemis/installation-markers.js';

/** Players the library offers: an engine for all of its titles, or one title. */
export type PlayerId = 'buriko' | 'chaos-head-noah' | 'rscript' | 'artemis' | 'himorogi';

export interface PlayerEntry {
  readonly id: PlayerId;
  /** The player's name, shown on its card and page. */
  readonly title: string;
  /** Short engine tag. */
  readonly engine: string;
  /** What it plays: the supported titles of an engine player, or the title's engine. */
  readonly summary: string;
  /** The engine the library tile shows; a single-title player still shows its engine. */
  readonly engineName: string;
  readonly initials: string;
  readonly route: string;
  readonly explorerRoute: string | null;
  /** Key of the remembered folder and the browser copy of the installation. */
  readonly installationKey: string;
  /** What a browser copy of the installation holds, e.g. "game archives". */
  readonly installationFiles: string;
  /** Recognizes a chosen folder this player runs, for automatic player selection. */
  readonly recognize: InstallationRecognizer;
  /** The player's save file controls, loaded on demand. */
  saveFiles(): Promise<{default: Component<{runtime?: boolean; heading?: boolean}>}>;
}

export const PLAYERS: readonly PlayerEntry[] = [
  {
    id: 'buriko',
    title: 'BGI / Ethornell',
    engine: 'BURIKO',
    summary: 'Aokana · 穢翼のユースティア · Jewelry Hearts Academia · Subarashiki Hibi',
    engineName: 'BGI / Ethornell',
    initials: 'BG',
    route: './buriko.html',
    explorerRoute: './buriko-assets.html',
    installationKey: 'buriko',
    installationFiles: 'game files',
    recognize: isBurikoInstallation,
    saveFiles: () => import('./buriko/SaveFiles.svelte'),
  },
  {
    id: 'chaos-head-noah',
    title: 'CHAOS;HEAD NOAH',
    engine: 'MAGES',
    summary: 'CHAOS;HEAD NOAH',
    engineName: 'MAGES / SC3',
    initials: 'MG',
    route: './noah.html',
    explorerRoute: './assets.html',
    installationKey: 'chaos-head-noah-gog',
    installationFiles: 'game archives',
    recognize: isMagesInstallation,
    saveFiles: () => import('./chaos-head-noah/SaveFiles.svelte'),
  },
  {
    id: 'rscript',
    title: 'codeX RScript',
    engine: 'RSCRIPT',
    summary: 'Fairytale Requiem · Symphony · Encore · Albatross Koukairoku',
    engineName: 'codeX RScript',
    initials: 'RS',
    route: './rscript.html',
    explorerRoute: null,
    installationKey: 'rscript',
    installationFiles: 'game files',
    recognize: isRScriptInstallation,
    saveFiles: () => import('./rscript/SaveFiles.svelte'),
  },
  {
    id: 'artemis',
    title: 'Artemis',
    engine: 'ARTEMIS',
    summary: '初雪桜 (Hatsuyuki Sakura)',
    engineName: 'Artemis',
    initials: 'AR',
    route: './artemis.html',
    explorerRoute: null,
    installationKey: 'artemis',
    installationFiles: 'game archives',
    recognize: isArtemisInstallation,
    saveFiles: () => import('./artemis/SaveFiles.svelte'),
  },
  {
    id: 'himorogi',
    title: 'Himorogi',
    engine: 'HIMOROGI',
    summary:
      'FLOWERS -Le volume sur printemps-, -Le volume sur été-, -Le volume sur automne-, -Le volume sur hiver-',
    engineName: 'Himorogi',
    initials: 'HI',
    route: './himorogi.html',
    explorerRoute: null,
    installationKey: 'himorogi',
    installationFiles: 'game archives',
    recognize: isHimorogiInstallation,
    saveFiles: () => import('./himorogi/SaveFiles.svelte'),
  },
];

export function playerEntry(id: PlayerId): PlayerEntry {
  const entry = PLAYERS.find((candidate) => candidate.id === id);
  if (!entry) throw new Error(`Unknown player ${id}`);
  return entry;
}

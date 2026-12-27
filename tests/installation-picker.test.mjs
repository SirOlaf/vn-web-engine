import assert from 'node:assert/strict';
import test from 'node:test';
import {BlobSource} from '../dist/core/source.js';
import {subscribeSourceActivity} from '../dist/core/source-activity.js';
import {
  selectedInstallationFiles,
  pickInstallationDirectory,
  pickInstallationFiles,
  InstallationSelectionFiles,
} from '../dist/platform/installation-picker.js';

test('folder handles and input selection preserve File identity, nested paths and bounded reads', async () => {
  const file = new File([Uint8Array.of(1, 2, 3, 4)], 'archive.bin');
  Object.defineProperty(file, 'webkitRelativePath', {value: 'Game/Data/archive.bin'});
  const exe = new File(['executable'], 'Buriko.exe');
  Object.defineProperty(exe, 'webkitRelativePath', {value: 'Game/Buriko.exe'});
  const metadata = ['._Buriko.exe', '.DS_Store'].map((name) => {
    const file = new File(['metadata'], name);
    Object.defineProperty(file, 'webkitRelativePath', {value: `Game/${name}`});
    return file;
  });
  const nestedMetadata = new File(['metadata'], '._archive.bin');
  Object.defineProperty(nestedMetadata, 'webkitRelativePath', {value: 'Game/Data/._archive.bin'});
  const input = selectedInstallationFiles([...metadata, nestedMetadata, file, exe], true);
  const directory = (name, children) => ({
    kind: 'directory',
    name,
    async *values() {
      yield* children;
    },
  });
  const root = directory('Game', [
    directory('Data', [
      {kind: 'file', name: nestedMetadata.name, getFile: async () => assert.fail('Metadata read')},
      {kind: 'file', name: file.name, getFile: async () => file},
    ]),
    ...metadata.map((file) => ({
      kind: 'file',
      name: file.name,
      getFile: async () => assert.fail('Metadata read'),
    })),
    directory('Empty', []),
    {kind: 'file', name: exe.name, getFile: async () => exe},
  ]);
  const handles = await pickInstallationDirectory({
    showDirectoryPicker: (options) => {
      assert.deepEqual(options, {mode: 'read'});
      return Promise.resolve(root);
    },
  });
  for (const selection of [input, handles]) {
    assert.deepEqual(
      selection.files.map(({path}) => path),
      ['/Data/archive.bin', '/Buriko.exe'],
    );
    assert.equal(selection.files[0].file, file);
    assert.equal(selection.files[0].path, '/Data/archive.bin');
    const activity = [];
    const unsubscribe = subscribeSourceActivity((value) => activity.push(value));
    try {
      const reading = new BlobSource(selection.files[0].file).read(1, 2);
      assert.equal(activity.at(-1).pendingLocal, 1);
      assert.equal(typeof activity.at(-1).oldestStartedAt, 'number');
      assert.deepEqual([...(await reading)], [2, 3]);
      assert.equal(activity.at(-1).pendingLocal, 0);
      assert.equal(activity.at(-1).oldestStartedAt, null);
      assert.equal(activity.at(-1).readBytes - activity[0].readBytes, 2);
    } finally {
      unsubscribe();
    }
  }
  assert.deepEqual(input.directories, ['/Data']);
  assert.deepEqual(handles.directories, ['/Data', '/Empty']);
  assert.equal(selectedInstallationFiles([file], false).files[0].path, '/archive.bin');
  assert.deepEqual(
    selectedInstallationFiles([...metadata, exe], false).files.map(({file}) => file),
    [exe],
  );
  const picked = await pickInstallationFiles({
    showOpenFilePicker: async (options) => {
      assert.deepEqual(options, {multiple: true, excludeAcceptAllOption: false});
      return [{getFile: async () => file}];
    },
  });
  assert.equal(picked.files[0].file, file);
  assert.throws(() => selectedInstallationFiles([file, file], true), /Duplicate/);
  const other = new File([], 'other.bin');
  Object.defineProperty(other, 'webkitRelativePath', {value: 'Other/other.bin'});
  assert.throws(() => selectedInstallationFiles([file, other], true), /one installation/);
});

test('mobile single-file additions retain the folder and replace names using the engine casing policy', () => {
  const selected = new InstallationSelectionFiles((path) => path.toLowerCase());
  const archive = new File(['archive'], 'system.arc'),
    exe = new File(['exe'], 'Buriko.exe');
  selected.add({directory: true, files: [{path: '/system.arc', file: archive}]});
  const completed = selected.add(selectedInstallationFiles([exe], false));
  assert.deepEqual(
    completed.files.map(({path}) => path),
    ['/system.arc', '/Buriko.exe'],
  );
  const replacement = new File(['new'], 'bUrIkO.EXE');
  const replaced = selected.add(selectedInstallationFiles([replacement], false));
  assert.equal(replaced.files.length, 2);
  assert.equal(replaced.files[1].file, replacement);
  assert.equal(selected.add({directory: true, files: []}).files.length, 0);
  selected.add(selectedInstallationFiles([archive], false));
  selected.clear();
  assert.deepEqual(
    selected.add(selectedInstallationFiles([exe], false)).files.map(({path}) => path),
    ['/Buriko.exe'],
  );
});

test('directory selection merges, canonicalizes, and replaces preserved directories', () => {
  const selected = new InstallationSelectionFiles(
    (path) => path.toUpperCase(),
    (path) => '/mounted' + path,
  );
  const first = selected.add({directory: true, files: [], directories: ['/UserData', '/empty']});
  assert.deepEqual(first.directories, ['/mounted/UserData', '/mounted/empty']);
  const merged = selected.add({directory: false, files: [], directories: ['/userdata', '/other']});
  assert.deepEqual(merged.directories, ['/mounted/userdata', '/mounted/empty', '/mounted/other']);
  const replaced = selected.add({directory: true, files: [], directories: ['/fresh']});
  assert.deepEqual(replaced.directories, ['/mounted/fresh']);
  selected.clear();
  assert.deepEqual(selected.add({directory: false, files: []}).directories, []);
});

test('installation detection recognizes each engine by its archive markers', async () => {
  const {detectInstallation} = await import('../dist/platform/installation-detection.js');
  const {isBurikoInstallation} = await import('../dist/engines/buriko/installation-markers.js');
  const {isMagesInstallation} = await import('../dist/engines/mages/installation-markers.js');
  const {isRScriptInstallation} = await import('../dist/engines/rscript/installation-markers.js');
  const {isHimorogiInstallation} = await import('../dist/engines/himorogi/installation-markers.js');
  const candidates = [
    {id: 'himorogi', recognize: isHimorogiInstallation},
    {id: 'buriko', recognize: isBurikoInstallation},
    {id: 'mages', recognize: isMagesInstallation},
    {id: 'rscript', recognize: isRScriptInstallation},
  ];
  const file = (path, ...parts) => ({path, source: new BlobSource(new Blob(parts))});
  const detect = (...files) => detectInstallation(files, candidates);

  assert.deepEqual(await detect(file('/Game.exe', 'MZ'), file('/data01000.arc', 'PackFile    ')), [
    'buriko',
  ]);
  assert.deepEqual(await detect(file('/sysgrp.arc', 'BURIKO ARC20')), ['buriko']);
  assert.deepEqual(
    await detect(file('/Data/script.cpk', 'CPK '), file('/Data/mes00.cpk', 'CPK ')),
    ['mages'],
  );
  // The Data folder chosen itself.
  assert.deepEqual(await detect(file('/SCRIPT.CPK', 'CPK '), file('/mes00.cpk')), ['mages']);
  assert.deepEqual(await detect(file('/script.cpk', 'CPK ')), []);
  assert.deepEqual(
    await detect(
      file('/RScript.exe', 'MZ'),
      file('/grp/sys.xfl', new Uint8Array([0x4c, 0x42, 1, 0])),
    ),
    ['rscript'],
  );
  assert.deepEqual(await detect(file('/plugin/Script.dll', 'MZ'), file('/script.iga', 'IGA0')), [
    'himorogi',
  ]);
  // Names alone, wrong versions and short files are not markers.
  assert.deepEqual(
    await detect(
      file('/data.arc', 'NotAnArchive'),
      file('/a.xfl', new Uint8Array([0x4c, 0x42, 2])),
      file('/b.xfl', 'L'),
    ),
    [],
  );
});

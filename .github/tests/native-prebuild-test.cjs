'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const {
  getLibc,
  getTargetName,
  getPrebuildPath,
  getSourceBuildMarkerPath,
  getAddonCandidates,
  resolveNativeSandbox,
  loadNativeSandbox,
} = require('../../scripts/native.cjs');
const { runInstall } = require('../../scripts/install.cjs');
const { validatePackage } = require('../scripts/check-package.cjs');

test('computes target names for darwin, linux glibc, linux musl, and missing report', () => {
  assert.equal(
    getTargetName({ platform: 'darwin', arch: 'arm64', modules: '147' }),
    'darwin-arm64-node-147',
  );
  assert.equal(
    getTargetName({
      platform: 'linux',
      arch: 'x64',
      modules: '137',
      report: { getReport: () => ({ header: { glibcVersionRuntime: '2.39' } }) },
    }),
    'linux-x64-glibc-node-137',
  );
  assert.equal(
    getTargetName({
      platform: 'linux',
      arch: 'arm64',
      modules: '127',
      report: { getReport: () => ({ header: {} }) },
    }),
    'linux-arm64-musl-node-127',
  );
  assert.equal(
    getLibc({
      platform: 'linux',
      report: { getReport: () => { throw new Error('disabled'); } },
    }),
    'unknown',
  );
  assert.equal(
    getTargetName({ platform: 'linux', arch: 'x64', modules: '137', report: {} }),
    'linux-x64-unknown-node-137',
  );
});

test('loadNativeSandbox tries prebuild, then build/Release, then build/Debug', () => {
  const root = '/pkg';
  const targetName = 'darwin-arm64-node-147';
  const prebuild = getPrebuildPath(root, targetName);
  const release = path.join(root, 'build', 'Release', 'sandbox.node');
  const debug = path.join(root, 'build', 'Debug', 'sandbox.node');

  assert.deepEqual(getAddonCandidates(root, { targetName }), [prebuild, release, debug]);

  const PrebuiltSandbox = function Prebuilt() {};
  const ReleaseSandbox = function Release() {};
  const DebugSandbox = function Debug() {};

  assert.equal(
    loadNativeSandbox(root, {
      targetName,
      existsSync: (p) => p === prebuild || p === release,
      requireFn: (p) => ({ Sandbox: p === prebuild ? PrebuiltSandbox : ReleaseSandbox }),
    }),
    PrebuiltSandbox,
  );

  // Exists but fails to load (e.g. incompatible libc or corrupt file) -> falls back to build/Release
  assert.equal(
    loadNativeSandbox(root, {
      targetName,
      existsSync: (p) => p === prebuild || p === release,
      requireFn: (p) => {
        if (p === prebuild) throw new Error('incompatible binary');
        return { Sandbox: ReleaseSandbox };
      },
    }),
    ReleaseSandbox,
  );

  assert.equal(
    loadNativeSandbox(root, {
      targetName,
      existsSync: (p) => p === debug,
      requireFn: () => ({ Sandbox: DebugSandbox }),
    }),
    DebugSandbox,
  );

  assert.throws(
    () => loadNativeSandbox(root, {
      targetName,
      existsSync: (p) => p === prebuild,
      requireFn: () => { throw new Error('ERR_DLOPEN_FAILED'); },
    }),
    /darwin-arm64-node-147[\s\S]*ERR_DLOPEN_FAILED/,
  );
});

test('resolveNativeSandbox prefers source build when target marker exists', () => {
  const root = '/pkg';
  const targetName = 'darwin-arm64-node-147';
  const prebuild = getPrebuildPath(root, targetName);
  const marker = getSourceBuildMarkerPath(root, targetName);
  const release = path.join(root, 'build', 'Release', 'sandbox.node');
  const debug = path.join(root, 'build', 'Debug', 'sandbox.node');
  const PrebuiltSandbox = function Prebuilt() {};
  const ReleaseSandbox = function Release() {};

  assert.deepEqual(
    getAddonCandidates(root, { targetName, existsSync: (p) => p === marker }),
    [release, debug, prebuild],
  );

  // Marker for another target does not override this target's prebuild
  const otherMarker = getSourceBuildMarkerPath(root, 'linux-x64-glibc-node-137');
  assert.deepEqual(
    getAddonCandidates(root, { targetName, existsSync: (p) => p === otherMarker }),
    [prebuild, release, debug],
  );

  const resolved = resolveNativeSandbox(root, {
    targetName,
    existsSync: (p) => p === marker || p === prebuild || p === release,
    requireFn: (p) => ({ Sandbox: p === prebuild ? PrebuiltSandbox : ReleaseSandbox }),
  });
  assert.equal(resolved.path, release);
  assert.equal(resolved.addon, ReleaseSandbox);

  // If the source build fails to load, falls back to the shipped prebuild
  const fallback = resolveNativeSandbox(root, {
    targetName,
    existsSync: (p) => p === marker || p === prebuild || p === release,
    requireFn: (p) => {
      if (p === release) throw new Error('broken source build');
      return { Sandbox: PrebuiltSandbox };
    },
  });
  assert.equal(fallback.path, prebuild);
  assert.equal(fallback.addon, PrebuiltSandbox);
});

test('runInstall skips node-gyp and clears source-build marker when matching prebuild loads cleanly', () => {
  let spawned = false;
  const removed = [];
  const marker = getSourceBuildMarkerPath('/pkg', 'linux-x64-glibc-node-137');
  const code = runInstall({
    root: '/pkg',
    targetName: 'linux-x64-glibc-node-137',
    env: {},
    existsSync: (p) => p === '/pkg/prebuilds/linux-x64-glibc-node-137/sandbox.node' || p === marker,
    requireFn: () => ({ Sandbox: function Sandbox() {} }),
    rmSync: (p) => { removed.push(p); },
    spawnSyncFn: () => {
      spawned = true;
      return { status: 0 };
    },
    log: () => {},
    warn: () => {},
  });
  assert.equal(code, 0);
  assert.equal(spawned, false);
  assert.deepEqual(removed, [marker]);
});

test('runInstall falls back to node-gyp and persists source-build marker only on successful opt-out build', () => {
  const calls = [];
  const written = [];
  const createdDirs = [];
  const spawnSyncFn = (cmd, args) => {
    calls.push([cmd, args]);
    return { status: 0 };
  };

  assert.equal(runInstall({
    root: '/pkg',
    targetName: 'linux-x64-musl-node-137',
    env: { npm_config_node_gyp: '/npm/node-gyp.js' },
    execPath: '/usr/bin/node',
    existsSync: (p) => p === '/npm/node-gyp.js',
    mkdirSync: (d) => { createdDirs.push(d); },
    writeFileSync: (p, data) => { written.push([p, data]); },
    spawnSyncFn,
    log: () => {},
    warn: () => {},
  }), 0);
  assert.deepEqual(calls[0], ['/usr/bin/node', ['/npm/node-gyp.js', 'rebuild']]);
  assert.deepEqual(written, []);

  calls.length = 0;
  assert.equal(runInstall({
    root: '/pkg',
    targetName: 'linux-x64-glibc-node-137',
    env: { npm_config_build_from_source: 'true' },
    existsSync: () => true,
    mkdirSync: (d) => { createdDirs.push(d); },
    writeFileSync: (p, data) => { written.push([p, data]); },
    requireFn: () => ({ Sandbox: function Sandbox() {} }),
    spawnSyncFn,
    log: () => {},
    warn: () => {},
  }), 0);
  assert.deepEqual(calls[0], ['node-gyp', ['rebuild']]);
  assert.deepEqual(written, [[getSourceBuildMarkerPath('/pkg', 'linux-x64-glibc-node-137'), '']]);

  written.length = 0;
  assert.equal(runInstall({
    root: '/pkg',
    targetName: 'linux-x64-glibc-node-137',
    env: { npm_config_build_from_source: 'true' },
    existsSync: () => true,
    mkdirSync: (d) => { createdDirs.push(d); },
    writeFileSync: (p, data) => { written.push([p, data]); },
    spawnSyncFn: () => ({ status: 2 }),
    log: () => {},
    warn: () => {},
  }), 2);
  assert.deepEqual(written, []);

  calls.length = 0;
  assert.equal(runInstall({
    root: '/pkg',
    targetName: 'linux-x64-glibc-node-137',
    env: {},
    existsSync: () => true,
    mkdirSync: (d) => { createdDirs.push(d); },
    writeFileSync: (p, data) => { written.push([p, data]); },
    requireFn: () => { throw new Error('missing glibc symbol'); },
    spawnSyncFn,
    log: () => {},
    warn: () => {},
  }), 0);
  assert.deepEqual(calls[0], ['node-gyp', ['rebuild']]);
  assert.deepEqual(written, []);
});

test('validatePackage enforces prebuild layout and rejects stray build or binary files', () => {
  const manifest = {
    name: '@fulcrumapp/v8-sandbox',
    version: '4.0.1',
    scripts: { install: 'node scripts/install.cjs' },
  };
  const baseFiles = [
    'package.json', 'binding.gyp', 'src/addon.cc', 'src/baton.cc', 'src/baton.h',
    'src/common.h', 'src/sandbox.cc', 'src/sandbox.h', 'dist/index.js',
    'dist/cluster/worker.js', 'dist/sandbox/worker.js', 'dist/sandbox/runtime.js',
    'scripts/install.cjs', 'scripts/native.cjs',
  ];
  const allNine = [
    'prebuilds/linux-x64-glibc-node-127/sandbox.node',
    'prebuilds/linux-x64-glibc-node-137/sandbox.node',
    'prebuilds/linux-x64-glibc-node-147/sandbox.node',
    'prebuilds/linux-arm64-glibc-node-127/sandbox.node',
    'prebuilds/linux-arm64-glibc-node-137/sandbox.node',
    'prebuilds/linux-arm64-glibc-node-147/sandbox.node',
    'prebuilds/darwin-arm64-node-127/sandbox.node',
    'prebuilds/darwin-arm64-node-137/sandbox.node',
    'prebuilds/darwin-arm64-node-147/sandbox.node',
  ];

  // Valid with no prebuilds (local check)
  validatePackage({ name: manifest.name, version: manifest.version, files: baseFiles.map((p) => ({ path: p })) }, manifest);

  // Valid with all 9 prebuilds
  validatePackage(
    { name: manifest.name, version: manifest.version, files: [...baseFiles, ...allNine].map((p) => ({ path: p })) },
    manifest,
    { requirePrebuilds: true },
  );

  // Rejects build/
  assert.throws(
    () => validatePackage({ name: manifest.name, version: manifest.version, files: [...baseFiles, 'build/Release/sandbox.node'].map((p) => ({ path: p })) }, manifest),
    /build\//,
  );

  // Rejects stray .node outside prebuilds/
  assert.throws(
    () => validatePackage({ name: manifest.name, version: manifest.version, files: [...baseFiles, 'sandbox.node'].map((p) => ({ path: p })) }, manifest),
    /prebuilds\//,
  );

  // Rejects stray non-addon file inside prebuilds/
  assert.throws(
    () => validatePackage({ name: manifest.name, version: manifest.version, files: [...baseFiles, 'prebuilds/linux-x64-glibc-node-137/extra.txt'].map((p) => ({ path: p })) }, manifest),
    /Unexpected file under prebuilds\//,
  );

  // Rejects incomplete matrix when requirePrebuilds is enabled
  assert.throws(
    () => validatePackage(
      { name: manifest.name, version: manifest.version, files: [...baseFiles, allNine[0]].map((p) => ({ path: p })) },
      manifest,
      { requirePrebuilds: true },
    ),
    /Missing expected prebuilt addons|expected 3 Node ABI prebuilds/,
  );

  // Rejects missing current target when checkCurrentPrebuild is enabled
  assert.throws(
    () => validatePackage(
      { name: manifest.name, version: manifest.version, files: baseFiles.map((p) => ({ path: p })) },
      manifest,
      { checkCurrentPrebuild: true, currentTarget: 'darwin-arm64-node-147' },
    ),
    /darwin-arm64-node-147/,
  );
});

'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const {
  getLibc,
  getTargetName,
  getPrebuildPath,
  getAddonCandidates,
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

test('runInstall skips node-gyp when matching prebuild loads cleanly', () => {
  let spawned = false;
  const code = runInstall({
    root: '/pkg',
    targetName: 'linux-x64-glibc-node-137',
    env: {},
    existsSync: (p) => p === '/pkg/prebuilds/linux-x64-glibc-node-137/sandbox.node',
    requireFn: () => ({ Sandbox: function Sandbox() {} }),
    spawnSyncFn: () => {
      spawned = true;
      return { status: 0 };
    },
    log: () => {},
    warn: () => {},
  });
  assert.equal(code, 0);
  assert.equal(spawned, false);
});

test('runInstall falls back to node-gyp when prebuild is missing, unloadable, or build_from_source is set', () => {
  const calls = [];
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
    spawnSyncFn,
    log: () => {},
    warn: () => {},
  }), 0);
  assert.deepEqual(calls[0], ['/usr/bin/node', ['/npm/node-gyp.js', 'rebuild']]);

  calls.length = 0;
  assert.equal(runInstall({
    root: '/pkg',
    targetName: 'linux-x64-glibc-node-137',
    env: { npm_config_build_from_source: 'true' },
    existsSync: () => true,
    requireFn: () => ({ Sandbox: function Sandbox() {} }),
    spawnSyncFn,
    log: () => {},
    warn: () => {},
  }), 0);
  assert.deepEqual(calls[0], ['node-gyp', ['rebuild']]);

  calls.length = 0;
  assert.equal(runInstall({
    root: '/pkg',
    targetName: 'linux-x64-glibc-node-137',
    env: {},
    existsSync: () => true,
    requireFn: () => { throw new Error('missing glibc symbol'); },
    spawnSyncFn,
    log: () => {},
    warn: () => {},
  }), 0);
  assert.deepEqual(calls[0], ['node-gyp', ['rebuild']]);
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

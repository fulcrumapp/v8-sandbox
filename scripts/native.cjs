'use strict';

const fs = require('node:fs');
const path = require('node:path');

function getLibc(options = {}) {
  const platform = options.platform ?? process.platform;
  if (platform !== 'linux') {
    return null;
  }

  if (options.libc) {
    return options.libc;
  }

  const report = options.report ?? process.report;
  if (report && typeof report.getReport === 'function') {
    try {
      const header = report.getReport()?.header;
      if (header && typeof header === 'object') {
        return typeof header.glibcVersionRuntime === 'string' && header.glibcVersionRuntime.length > 0
          ? 'glibc'
          : 'musl';
      }
    } catch {
      return 'unknown';
    }
  }

  return 'unknown';
}

function getTargetName(options = {}) {
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const modules = options.modules ?? process.versions.modules;
  const libc = getLibc({ ...options, platform });

  return libc
    ? `${platform}-${arch}-${libc}-node-${modules}`
    : `${platform}-${arch}-node-${modules}`;
}

function getPrebuildPath(root, targetName = getTargetName()) {
  return path.join(root, 'prebuilds', targetName, 'sandbox.node');
}

function getSourceBuildMarkerPath(root, targetName = getTargetName()) {
  return path.join(root, 'build', `.source-build-${targetName}`);
}

function getAddonCandidates(root, options = {}) {
  const targetName = options.targetName ?? getTargetName(options);
  const existsSync = options.existsSync ?? fs.existsSync;
  const prebuild = getPrebuildPath(root, targetName);
  const release = path.join(root, 'build', 'Release', 'sandbox.node');
  const debug = path.join(root, 'build', 'Debug', 'sandbox.node');

  if (existsSync(getSourceBuildMarkerPath(root, targetName))) {
    return [release, debug, prebuild];
  }

  return [prebuild, release, debug];
}

function tryLoadAddon(candidate, options = {}) {
  const existsSync = options.existsSync ?? fs.existsSync;
  const requireFn = options.requireFn ?? require;

  if (!existsSync(candidate)) {
    return { found: false, addon: null, error: null };
  }

  try {
    const loaded = requireFn(candidate);
    if (!loaded || typeof loaded.Sandbox !== 'function') {
      return {
        found: true,
        addon: null,
        error: new Error(`Native addon at ${candidate} does not export a Sandbox constructor`),
      };
    }
    return { found: true, addon: loaded.Sandbox, error: null };
  } catch (error) {
    return { found: true, addon: null, error };
  }
}

function resolveNativeSandbox(root, options = {}) {
  const targetName = options.targetName ?? getTargetName(options);
  const candidates = getAddonCandidates(root, { ...options, targetName });
  const failures = [];

  for (const candidate of candidates) {
    const result = tryLoadAddon(candidate, options);
    if (result.addon) {
      return { addon: result.addon, path: candidate };
    }
    if (result.error) {
      failures.push(`${candidate}: ${result.error.message}`);
    }
  }

  const detail = failures.length > 0 ? ` Load errors: ${failures.join('; ')}` : '';
  throw new Error(
    `Could not locate native sandbox addon for ${targetName} in: ${candidates.join(', ')}.${detail}`,
  );
}

function loadNativeSandbox(root, options = {}) {
  return resolveNativeSandbox(root, options).addon;
}

module.exports = {
  getLibc,
  getTargetName,
  getPrebuildPath,
  getSourceBuildMarkerPath,
  getAddonCandidates,
  tryLoadAddon,
  resolveNativeSandbox,
  loadNativeSandbox,
};

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  getTargetName,
  getPrebuildPath,
  getSourceBuildMarkerPath,
  tryLoadAddon,
} = require('./native.cjs');

function runNodeGypRebuild(root, options = {}) {
  const env = options.env ?? process.env;
  const existsSync = options.existsSync ?? fs.existsSync;
  const spawn = options.spawnSyncFn ?? spawnSync;
  const platform = options.platform ?? process.platform;
  const execPath = options.execPath ?? process.execPath;

  const npmNodeGyp = env.npm_config_node_gyp;
  if (npmNodeGyp && existsSync(npmNodeGyp)) {
    return spawn(execPath, [npmNodeGyp, 'rebuild'], { cwd: root, stdio: 'inherit', env });
  }

  return spawn('node-gyp', ['rebuild'], {
    cwd: root,
    stdio: 'inherit',
    env,
    shell: platform === 'win32',
  });
}

function runInstall(options = {}) {
  const root = options.root ?? path.join(__dirname, '..');
  const env = options.env ?? process.env;
  const targetName = options.targetName ?? getTargetName(options);
  const existsSync = options.existsSync ?? fs.existsSync;
  const mkdirSync = options.mkdirSync ?? fs.mkdirSync;
  const writeFileSync = options.writeFileSync ?? fs.writeFileSync;
  const rmSync = options.rmSync ?? fs.rmSync;
  const log = options.log ?? ((message) => console.log(message));
  const warn = options.warn ?? ((message) => console.warn(message));
  const buildFromSource = env.npm_config_build_from_source === 'true';
  const markerPath = getSourceBuildMarkerPath(root, targetName);

  if (!buildFromSource) {
    const prebuildPath = getPrebuildPath(root, targetName);
    const result = tryLoadAddon(prebuildPath, options);
    if (result.addon) {
      if (existsSync(markerPath)) {
        rmSync(markerPath, { force: true });
      }
      log(`Using prebuilt native sandbox addon for ${targetName}.`);
      return 0;
    }
    if (result.found && result.error) {
      warn(`Prebuilt native sandbox addon for ${targetName} failed to load (${result.error.message}); falling back to source build.`);
    } else {
      log(`No prebuilt native sandbox addon found for ${targetName}; building from source.`);
    }
  } else {
    log(`npm_config_build_from_source=true; building native sandbox addon from source for ${targetName}.`);
  }

  const rebuild = runNodeGypRebuild(root, { ...options, env });
  if (rebuild.error) {
    warn(`Failed to compile native sandbox addon for ${targetName}: ${rebuild.error.message}`);
    return 1;
  }
  const status = typeof rebuild.status === 'number' ? rebuild.status : 1;
  if (status === 0 && buildFromSource) {
    try {
      mkdirSync(path.dirname(markerPath), { recursive: true });
      writeFileSync(markerPath, '');
    } catch (error) {
      warn(`Failed to persist source-build selection for ${targetName}: ${error.message}`);
      return 1;
    }
  }
  return status;
}

if (require.main === module) {
  process.exitCode = runInstall();
}

module.exports = { runNodeGypRebuild, runInstall };

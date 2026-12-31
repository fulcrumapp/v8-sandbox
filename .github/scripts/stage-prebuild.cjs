'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { getTargetName, getPrebuildPath, tryLoadAddon } = require('../../scripts/native.cjs');

const root = path.join(__dirname, '..', '..');
const source = path.join(root, 'build', 'Release', 'sandbox.node');

assert.ok(fs.existsSync(source), `Missing compiled native addon at ${source}`);

const targetName = getTargetName();
const destination = getPrebuildPath(root, targetName);

fs.mkdirSync(path.dirname(destination), { recursive: true });
fs.copyFileSync(source, destination);

const stat = fs.statSync(destination);
assert.ok(stat.size > 0, `Staged prebuild at ${destination} is empty`);

const result = tryLoadAddon(destination);
assert.ok(result.addon, `Staged prebuild at ${destination} failed to load: ${result.error?.message}`);

console.log(`Staged prebuilt addon: ${path.relative(root, destination)} (${stat.size} bytes)`);

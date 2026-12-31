"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { getTargetName } = require("../../scripts/native.cjs");

const REQUIRED_FILES = [
  "package.json", "binding.gyp", "src/addon.cc", "src/baton.cc", "src/baton.h",
  "src/common.h", "src/sandbox.cc", "src/sandbox.h", "dist/index.js",
  "dist/cluster/worker.js", "dist/sandbox/worker.js", "dist/sandbox/runtime.js",
  "scripts/install.cjs", "scripts/native.cjs"
];
const PREBUILD_PATH_RE = /^prebuilds\/((?:linux-(?:x64|arm64)-(?:glibc|musl)|darwin-arm64))-node-(\d+)\/sandbox\.node$/;
const DEFAULT_EXPECTED_PLATFORMS = ["linux-x64-glibc", "linux-arm64-glibc", "darwin-arm64"];
const DEFAULT_EXPECTED_NODE_COUNT = 3;

function validatePackage(pack, manifest, options = {}) {
  const files = new Set(pack.files.map((file) => file.path));

  assert.equal(pack.name, manifest.name);
  assert.equal(pack.version, manifest.version);
  assert.equal(manifest.name, "@fulcrumapp/v8-sandbox");
  for (const file of REQUIRED_FILES) {
    assert.ok(files.has(file), `Package is missing ${file}`);
  }
  assert.ok(![...files].some((file) => file.startsWith("build/")),
    "Package must not contain build/ output");

  const prebuildsByPlatform = new Map();
  for (const file of files) {
    if (file.startsWith("prebuilds/")) {
      const match = PREBUILD_PATH_RE.exec(file);
      assert.ok(match, `Unexpected file under prebuilds/: ${file}`);
      const [, platform, abi] = match;
      if (!prebuildsByPlatform.has(platform)) prebuildsByPlatform.set(platform, new Set());
      prebuildsByPlatform.get(platform).add(abi);
    } else if (file.endsWith(".node")) {
      assert.fail(`Native addon must live under prebuilds/<target>/sandbox.node, found: ${file}`);
    }
  }

  if (options.checkCurrentPrebuild) {
    const currentTarget = options.currentTarget ?? getTargetName();
    const expected = `prebuilds/${currentTarget}/sandbox.node`;
    assert.ok(files.has(expected), `Package is missing current-target prebuild ${expected}`);
  }

  if (options.requirePrebuilds) {
    const expectedPlatforms = options.expectedPlatforms ?? DEFAULT_EXPECTED_PLATFORMS;
    const expectedNodeCount = options.expectedNodeCount ?? DEFAULT_EXPECTED_NODE_COUNT;
    for (const platform of expectedPlatforms) {
      const abis = prebuildsByPlatform.get(platform);
      assert.ok(abis, `Missing expected prebuilt addons for ${platform}`);
      assert.equal(abis.size, expectedNodeCount,
        `Platform ${platform} expected ${expectedNodeCount} Node ABI prebuilds, found ${abis.size}`);
    }
    assert.equal(prebuildsByPlatform.size, expectedPlatforms.length,
      `Unexpected prebuild platforms: ${[...prebuildsByPlatform.keys()].join(", ")}`);
  }

  assert.equal(manifest.scripts?.install, "node scripts/install.cjs",
    "Package must use scripts/install.cjs as its install hook");
  assert.ok(!manifest.scripts?.preinstall,
    "Package must not define a preinstall hook");
}

if (require.main === module) {
  const manifest = require("../../package.json");
  const [pack] = JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--ignore-scripts", "--json"], {
    encoding: "utf8"
  }));
  const expectedPlatforms = process.env.EXPECTED_PREBUILD_PLATFORMS
    ? process.env.EXPECTED_PREBUILD_PLATFORMS.split(",").map((value) => value.trim()).filter(Boolean)
    : undefined;
  const expectedNodeCount = process.env.EXPECTED_PREBUILD_NODE_COUNT
    ? Number.parseInt(process.env.EXPECTED_PREBUILD_NODE_COUNT, 10)
    : undefined;

  validatePackage(pack, manifest, {
    checkCurrentPrebuild: process.env.CHECK_CURRENT_PREBUILD === "true",
    requirePrebuilds: process.env.REQUIRE_PREBUILDS === "true",
    expectedPlatforms,
    expectedNodeCount
  });
  console.log("Package contains the native build inputs, runtime files, and valid prebuild layout.");
}

module.exports = { validatePackage };

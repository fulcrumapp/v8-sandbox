"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const packageDir = path.resolve(process.argv[2]);
const mode = process.argv[3];
const { getTargetName, getPrebuildPath, resolveNativeSandbox } = require(path.join(packageDir, "scripts", "native.cjs"));
const { Sandbox } = require(packageDir);

async function main() {
  if (mode === "--expect-prebuilt") {
    const prebuildPath = getPrebuildPath(packageDir, getTargetName());
    assert.ok(fs.existsSync(prebuildPath), `Expected prebuilt addon at ${prebuildPath}`);
    assert.ok(!fs.existsSync(path.join(packageDir, "build")),
      "Expected prebuilt install to skip compiling build/");
    const resolved = resolveNativeSandbox(packageDir);
    assert.equal(resolved.path, prebuildPath,
      `Expected prebuilt addon ${prebuildPath} to be selected, got ${resolved.path}`);
  } else if (mode === "--expect-source") {
    const builtPath = path.join(packageDir, "build", "Release", "sandbox.node");
    assert.ok(fs.existsSync(builtPath), `Expected source-compiled addon at ${builtPath}`);
    const resolved = resolveNativeSandbox(packageDir);
    assert.equal(resolved.path, builtPath,
      `Expected source-compiled addon ${builtPath} to be selected, got ${resolved.path}`);
  } else if (mode !== undefined) {
    throw new Error(`Unknown check-installed flag: ${mode}`);
  }

  const sandbox = new Sandbox();
  try {
    const result = await sandbox.execute({ code: "setResult({value: 42})", timeout: 5000 });
    assert.ifError(result.error);
    assert.equal(result.value, 42);
    console.log(
      mode === "--expect-prebuilt"
        ? "Installed package executed its prebuilt native sandbox without compiling."
        : "Installed package executed its native sandbox."
    );
  } finally {
    await sandbox.shutdown();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

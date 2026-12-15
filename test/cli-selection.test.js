const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  disabledClis,
  cliEnabled,
  enabledClis,
} = require("../shared/cli-selection.mjs");

test("every CLI is in use until one is turned off", () => {
  assert.deepEqual(enabledClis({}), ["claude", "codex", "antigravity"]);
  assert.deepEqual(enabledClis(null), ["claude", "codex", "antigravity"]);
  assert.equal(cliEnabled(undefined, "codex"), true);
});

test("a CLI turned off leaves the selection, unknown ids are ignored", () => {
  const settings = { disabledClis: ["codex", "openrouter", "bogus"] };
  assert.deepEqual(disabledClis(settings), ["codex"]);
  assert.deepEqual(enabledClis(settings), ["claude", "antigravity"]);
  assert.equal(cliEnabled(settings, "codex"), false);
  assert.equal(cliEnabled(settings, "claude"), true);
});

test("turning off every CLI is ignored: at least one stays in use", () => {
  const settings = { disabledClis: ["claude", "codex", "antigravity"] };
  assert.deepEqual(disabledClis(settings), []);
  assert.deepEqual(enabledClis(settings), ["claude", "codex", "antigravity"]);
});

test("a malformed setting counts as nothing turned off", () => {
  assert.deepEqual(disabledClis({ disabledClis: "codex" }), []);
});

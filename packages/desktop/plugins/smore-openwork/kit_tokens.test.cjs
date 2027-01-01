const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

const here = __dirname;
const tokensSource = readFileSync(join(here, "..", "smore-linkedin", "core", "tokens.ts"), "utf8");

function loadKitCore() {
  const mod = { exports: {} };
  const stub = () => () => ({});
  const mocks = {
    "@opencode/ui": new Proxy({}, { get: () => stub }),
    "./kit_icons": { has: () => true, icon: (name) => name },
  };
  vm.runInNewContext(readFileSync(join(here, "kit_core.js"), "utf8"), {
    console,
    module: mod,
    exports: mod.exports,
    require: (id) => {
      assert.ok(id in mocks, `kit_core.js requires "${id}", which the test does not stub`);
      return mocks[id];
    },
  }, { filename: "kit_core.js" });
  return mod.exports;
}

function templateStyle(name) {
  const block = /type:\s*\{([\s\S]*?)\n\s*\},/.exec(tokensSource);
  assert.ok(block, "tokens.ts has a type table");
  const match = new RegExp(`\\b${name}:\\s*\\{\\s*size:\\s*(\\d+),\\s*lineHeight:\\s*(\\d+)`).exec(block[1]);
  assert.ok(match, `tokens.ts type table has a "${name}" style with size and lineHeight`);
  return { size: Number(match[1]), lineHeight: Number(match[2]) };
}

test("kit TYPE body matches the shared template tokens body: 14px on a 20px line", () => {
  const { TYPE } = loadKitCore();
  const body = templateStyle("body");
  assert.equal(body.size, 14);
  assert.equal(body.lineHeight, 20);
  assert.equal(TYPE.body[0], body.size);
  assert.equal(TYPE.body[1], body.lineHeight);
  assert.equal(TYPE.bodyMedium[0], body.size);
  assert.equal(TYPE.bodyMedium[1], body.lineHeight);
  assert.equal(TYPE.bodyTabular[0], body.size);
  assert.equal(TYPE.bodyTabular[1], body.lineHeight);
});

test("kit TYPE headings stay at the template sizes: 30px heading and 20px subhead", () => {
  const { TYPE } = loadKitCore();
  const heading = templateStyle("heading");
  const subhead = templateStyle("subhead");
  assert.equal(heading.size, 30);
  assert.equal(subhead.size, 20);
  assert.equal(TYPE.displayTitle[0], heading.size);
  assert.equal(TYPE.pageTitle[0], subhead.size);
  assert.equal(TYPE.brandWordmark[0], subhead.size);
});

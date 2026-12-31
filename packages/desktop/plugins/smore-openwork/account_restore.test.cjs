const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { runInNewContext } = require("node:vm");
const { create } = runInNewContext(readFileSync(join(__dirname, "account_restore.js"), "utf8"), { module: {} });

function fixture(run) {
    const timers = new Set();
    let changes = 0;
    const restore = create(run, { Fire() { changes++; } }, {
        delay(seconds, fn) {
            assert.equal(seconds, 15);
            timers.add(fn);
            return fn;
        },
        cancel(fn) { timers.delete(fn); },
    });
    return {
        restore, timers, changes: () => changes,
        elapse() {
            assert.equal(timers.size, 1);
            for (const fn of timers) {
                timers.delete(fn);
                fn();
            }
        },
    };
}

test("slow restoration offers retry without starting a second Keychain read and accepts late success", async () => {
    const gate = Promise.withResolvers();
    let calls = 0;
    const f = fixture(() => { calls++; return gate.promise; });
    const pending = f.restore.start();
    const out = { phase: "out" };
    const loading = { phase: "loading", attempt: 4 };
    const ready = { phase: "ready" };
    assert.equal(f.restore.state(out), out);
    f.elapse();
    assert.equal(f.restore.state(out).reason, "restore_delayed");
    assert.equal(f.restore.state(loading).phase, "failed");
    assert.equal(f.restore.state(ready), ready);
    assert.equal(f.restore.start(), pending);
    assert.equal(f.restore.waiting(), true);
    assert.equal(f.restore.state(loading).reason, "restore_delayed");
    assert.equal(f.timers.size, 0);
    gate.resolve();
    await pending;
    assert.equal(calls, 1);
    assert.equal(f.restore.waiting(), false);
    assert.equal(f.restore.state(out), out);
    assert.equal(f.timers.size, 0);
});

test("a rejected restore can be retried and disposal cancels the deadline", async () => {
    let calls = 0;
    const f = fixture(async () => { if (!calls++) throw new Error("Unavailable"); });
    await f.restore.start();
    assert.equal(f.restore.state({ phase: "out" }).phase, "failed");
    const next = f.restore.start();
    f.restore.dispose();
    const changes = f.changes();
    await next;
    assert.equal(calls, 2);
    assert.equal(f.changes(), changes);
    assert.equal(f.timers.size, 0);
});

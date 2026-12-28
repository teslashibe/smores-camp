const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { execFileSync } = require("node:child_process");
const { compileFunction } = require("node:vm");

test("empty responses finish, timeout and server errors allow a fresh attempt", () => {
    const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "automations-"));
    try {
        const binary = path.join(dir, "loading");
        execFileSync("rustc", ["--edition=2024", "-o", binary, "-"], { input: `
            #[path = ${JSON.stringify(path.join(__dirname, "loading.rs"))}]
            mod loading;
            use loading::Load;
            fn main() {
                let start = Load::Ready.observe(1.0, true, false);
                assert!(matches!(start.observe(1.1, false, false), Load::Ready));
                assert!(matches!(start.observe(8.9, true, false), Load::Waiting(_)));
                for mut state in [start.observe(9.0, true, false), start.observe(1.1, false, true)] {
                    assert!(matches!(state, Load::Failed));
                    assert!(state.retry());
                    assert!(!state.retry());
                    let pending = state.observe(12.0, true, false);
                    assert!(matches!(pending, Load::Waiting(_)));
                    assert!(matches!(pending.observe(12.1, false, false), Load::Ready));
                }
            }
        ` });
        execFileSync(binary);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("sidebar commands reach the same actions as the top tabs", () => {
    const src = path.resolve(__dirname, "../..");
    const sidebar = fs.readFileSync(path.resolve(src, "../../../plugins/smore-openwork/camp_sidebar.js"), "utf8");
    const render = compileFunction(sidebar + "\nenv = services; return navigation(view, false);",
        ["require", "module", "services", "view"]);
    const commands = [];
    const rows = render(() => ({ navRow: row => row }), { exports: {} },
        { Commands: { Run: id => commands.push(id) } }, { Handler: fn => fn });
    rows.forEach(row => row.onPress());
    assert.deepEqual(commands, ["sessions", "automations.open"]);
    const tabs = fs.readFileSync(path.join(src, "shell/view/titlebar.rs"), "utf8");
    for (const [name, action] of [["search", "s.open_session_search(tx)"], ["automations", "crate::automations::toggle(s, tx)"]]) {
        assert.ok(tabs.includes(".child(" + name + "_button("));
        assert.ok(tabs.split("fn " + name + "_button(")[1].split("\n}")[0].includes(action));
    }
});

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const script = fileURLToPath(import.meta.url);
const desktop = resolve(dirname(script), "..");
const camp = resolve(desktop, "../..");
const args = process.argv.slice(2);
if (args.length < 1 || args.length > 2) throw new Error("Usage: node scripts/sync-smore-plugin.mjs <plugin checkout> [trusted template checkout]");

if (!process.versions.bun) {
    execFileSync("bun", [script, ...args], { stdio: "inherit" });
} else {
    const source = realpathSync(args[0]);
    const template = realpathSync(args[1] || join(camp, "../smore-plugin-template"));
    const load = (name) => import(pathToFileURL(join(template, "scripts", name)).href);
    const { check, manifest, typecheck } = await load("check-rules.ts");
    const { syncCamp } = await load("sync-camp.ts");
    if (manifest(template).id !== "smore-plugin-template") throw new Error("Use a trusted checkout of the sidebar template");
    check(source);
    const { id } = manifest(source);
    const destination = join(desktop, "plugins", id);
    if (existsSync(destination) && !existsSync(join(destination, "core/runtime.ts"))) {
        throw new Error("Cannot replace a plugin outside the template");
    }
    typecheck(source);
    const stage = mkdtempSync(join(tmpdir(), "smore-desktop-"));
    try {
        for (const name of ["tsconfig.json", "opencode.d.ts", "types"]) {
            cpSync(join(desktop, "plugins", name), join(stage, name), { recursive: true });
        }
        cpSync(join(source, "gui"), join(stage, id), { recursive: true });
        execFileSync("bun", ["check", "--no-script", "-p", join(stage, "tsconfig.json")], { cwd: desktop, stdio: "inherit" });
    } finally {
        rmSync(stage, { recursive: true, force: true });
    }
    const target = syncCamp(source, camp);
    check(target, true);
    execFileSync(process.execPath, ["scripts/guardrails/plugin-props.mjs"], { cwd: desktop, stdio: "inherit" });
    console.log(`Verified ${id} in ${target}`);
}

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const script = fileURLToPath(import.meta.url);
if (!process.versions.bun) {
  try {
    execFileSync("bun", [script, ...process.argv.slice(2)], { stdio: "inherit" });
    process.exit(0);
  } catch (error) {
    process.exit(typeof error?.status === "number" ? error.status : 1);
  }
}

const desktop = resolve(dirname(script), "..");
const plugins = ["smore-linkedin", "smore-reddit", "smore-x"];
const bannedVendors = ["twitter", "tweetdeck", "facebook", "instagram", "whatsapp", "bluesky", "mastodon", "openai", "anthropic", "chatgpt", "claude", "gemini", "copilot", "grok", "xai"];
const sharedLoginFlag = /PluginOptions\?\.\(\)\.campSharedLogin === true/;
const barePluginOptions = /PluginOptions\(\)\./;
const regexStarters = new Set(["(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "/", "%", "^", "~", "<", ">"]);
const regexKeywords = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await"]);
const identifier = /[A-Za-z0-9_$]/;
const findings = [];

function fail(message) {
  findings.push(message);
  console.error(`  FAIL   ${message}`);
}

function sourcesOf(dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    if (name === "node_modules" || name === "icons" || name === "skills") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sourcesOf(path));
    else if (name.endsWith(".ts")) out.push(path);
  }
  return out;
}

function newlines(text) {
  let lines = 0;
  for (const c of text) if (c === "\n") lines++;
  return lines;
}

function lex(source) {
  const tokens = [];
  let i = 0;
  let line = 1;
  let last = "";
  const modes = ["code"];
  const braces = [0];
  const push = (kind, text, at) => { tokens.push({ kind, text, line: at }); };
  while (i < source.length) {
    if (modes[modes.length - 1] === "template") {
      const at = line;
      let text = "";
      while (i < source.length && source[i] !== "`" && !(source[i] === "$" && source[i + 1] === "{")) {
        if (source[i] === "\\") { text += source[i + 1]; i += 2; continue; }
        if (source[i] === "\n") line++;
        text += source[i++];
      }
      if (text) push("literal", text, at);
      if (i >= source.length) break;
      if (source[i] === "`") { i++; modes.pop(); last = "value"; continue; }
      i += 2;
      modes.push("code");
      braces.push(1);
      push("punct", "{", line);
      last = "";
      continue;
    }
    const c = source[i];
    const d = source[i + 1];
    if (c === "\n") { line++; i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (c === "/" && d === "/") {
      const end = source.indexOf("\n", i);
      const stop = end < 0 ? source.length : end;
      push("comment", source.slice(i, stop), line);
      i = stop;
      continue;
    }
    if (c === "/" && d === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end < 0 ? source.length : end + 2;
      const text = source.slice(i, stop);
      push("comment", text, line);
      line += newlines(text);
      i = stop;
      continue;
    }
    if (c === "'" || c === '"') {
      const at = line;
      let text = "";
      i++;
      while (i < source.length && source[i] !== c) {
        if (source[i] === "\\") { text += source[i + 1]; i += 2; continue; }
        if (source[i] === "\n") line++;
        text += source[i++];
      }
      i++;
      push("literal", text, at);
      last = "value";
      continue;
    }
    if (c === "`") { i++; modes.push("template"); continue; }
    if (c === "/" && (regexStarters.has(last) || regexKeywords.has(last) || last === "")) {
      let inClass = false;
      i++;
      while (i < source.length) {
        const r = source[i];
        if (r === "\\") { i += 2; continue; }
        if (r === "\n") break;
        if (r === "[") inClass = true;
        else if (r === "]") inClass = false;
        else if (r === "/" && !inClass) { i++; break; }
        i++;
      }
      push("regex", "", line);
      last = "value";
      continue;
    }
    if (identifier.test(c)) {
      let word = c;
      i++;
      while (i < source.length && identifier.test(source[i])) { word += source[i]; i++; }
      push("word", word, line);
      last = word;
      continue;
    }
    if (c === "{") { braces[braces.length - 1]++; last = c; push("punct", c, line); i++; continue; }
    if (c === "}") {
      if (modes.length > 1 && --braces[braces.length - 1] <= 0) { modes.pop(); braces.pop(); last = "value"; push("punct", c, line); i++; continue; }
      push("punct", c, line);
      last = c;
      i++;
      continue;
    }
    push("punct", c, line);
    last = c;
    i++;
  }
  return tokens;
}

function sidebarSlots(tokens) {
  const slots = [];
  for (let n = 0; n < tokens.length; n++) {
    if (tokens[n].kind !== "literal" || tokens[n].text !== "sidebar.section") continue;
    let render = -1;
    for (let m = n; m < tokens.length && m < n + 12; m++) if (tokens[m].kind === "word" && tokens[m].text === "render") { render = m; break; }
    if (render < 0) continue;
    let open = render + 1;
    for (let hops = 0; open < tokens.length && hops < 10; hops++, open++) {
      const t = tokens[open];
      if (t.kind === "punct" && t.text === "{") break;
      if (t.kind === "punct" && t.text === "=" && tokens[open + 1]?.text === ">") { open += 2; break; }
    }
    if (tokens[open]?.kind !== "punct" || tokens[open].text !== "{") { slots.push({ line: tokens[n].line, body: [] }); continue; }
    let depth = 0;
    const body = [];
    for (let m = open + 1; m < tokens.length; m++) {
      const t = tokens[m];
      if (t.kind === "punct" && t.text === "{") depth++;
      if (t.kind === "punct" && t.text === "}") { if (depth === 0) break; depth--; }
      body.push(t);
    }
    slots.push({ line: tokens[n].line, body });
  }
  return slots;
}

function unguardedSidebar(slot) {
  const words = new Set(slot.body.filter(t => t.kind === "word").map(t => t.text));
  const calls = slot.body.some((t, n) => t.text === "Get" && t.kind === "word" && slot.body[n + 1]?.text === "(");
  const returnsNull = slot.body.some((t, n) => t.text === "return" && slot.body[n + 1]?.text === "null");
  const integrated = words.has("integrated") || words.has("campSharedLogin");
  if (!words.has("Generation")) return "does not read the roster generation";
  if (!calls) return "does not check the Camp roster";
  if (!returnsNull) return "never steps aside with a null render";
  if (!integrated) return "does not check Camp's shared-login flag";
  return null;
}

function builtInRules(file, source) {
  const name = relative(desktop, file);
  const tokens = lex(source);
  for (const t of tokens) if (t.kind === "comment") fail(`${name}:${t.line} has a code comment: ${t.text.trim().slice(0, 60)}`);
  for (const t of tokens) {
    if (t.kind !== "literal" || t.text.includes("://")) continue;
    for (const vendor of bannedVendors) {
      if (new RegExp(`\\b${vendor}\\b`, "i").test(t.text)) fail(`${name}:${t.line} names the vendor "${vendor}" in user-facing text`);
    }
  }
  for (const slot of sidebarSlots(tokens)) {
    const why = unguardedSidebar(slot);
    if (why) fail(`${name}:${slot.line} sidebar.section slot is unguarded: ${why}`);
  }
}

function sharedLoginRule(dir, sources) {
  const name = relative(desktop, dir);
  for (const [file, source] of sources) {
    if (barePluginOptions.test(source.replace(/PluginOptions\?\.\(\)\./g, ""))) fail(`${relative(desktop, file)} calls PluginOptions() without the optional call a standalone host needs`);
  }
  if (!sources.some(([, source]) => sharedLoginFlag.test(source))) fail(`${name} never reads Camp's shared-login flag as PluginOptions?.().campSharedLogin === true, so it cannot tell a standalone host from Camp`);
}

async function templateRules() {
  const sources = process.env.CAMP_PLUGIN_SOURCES;
  if (!sources) {
    console.log("CAMP_PLUGIN_SOURCES is not set: the template rules are skipped and the built-in rules run alone");
    return;
  }
  const template = join(sources, "smore-plugin-template");
  if (!existsSync(join(template, "scripts", "check-rules.ts"))) {
    fail(`CAMP_PLUGIN_SOURCES names ${sources}, which has no smore-plugin-template/scripts/check-rules.ts`);
    return;
  }
  const load = (name) => import(pathToFileURL(join(template, "scripts", name)).href);
  const { check, manifest } = await load("check-rules.ts");
  if (manifest(template).id !== "smore-plugin-template") {
    fail(`${template} is not a checkout of smore-plugin-template`);
    return;
  }
  for (const id of plugins) {
    try {
      check(join(desktop, "plugins", id), true);
      console.log(`  ok     ${id}: template rules`);
    } catch (error) {
      fail(`${id}: template rules: ${error?.message ?? error}`);
    }
  }
}

const started = Date.now();
await templateRules();
for (const id of plugins) {
  const dir = join(desktop, "plugins", id);
  const sources = sourcesOf(dir).map((file) => [file, readFileSync(file, "utf8")]);
  const before = findings.length;
  for (const [file, source] of sources) builtInRules(file, source);
  sharedLoginRule(dir, sources);
  if (findings.length === before) console.log(`  ok     ${id}: built-in rules (${sources.length} files)`);
}
const seconds = ((Date.now() - started) / 1000).toFixed(1);
if (findings.length > 0) {
  console.error(`check-plugins: ${plugins.length} plugins, ${findings.length} finding(s) (${seconds}s)`);
  process.exit(1);
}
console.log(`check-plugins: ok (${plugins.length} plugins in ${seconds}s)`);

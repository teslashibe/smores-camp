import { expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"

test("the native plugin declares each named store it opens", () => {
  const dir = resolve(import.meta.dir, "../../packages/desktop/plugins/smore-openwork")
  const manifest = Bun.TOML.parse(readFileSync(join(dir, "plugin.toml"), "utf8"))
  const names = (manifest.stores as { name: string }[]).map((entry) => entry.name)
  const declared = new Set(names)
  expect(declared.size).toBe(names.length)
  const missing: string[] = []
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".js"))) {
    const source = readFileSync(join(dir, file), "utf8")
    for (const [, name] of source.matchAll(/\.Value\(\s*["']([^"']+)["']/g)) {
      if (!declared.has(name)) missing.push(file + " uses undeclared store " + name)
    }
  }
  expect(missing).toEqual([])
})

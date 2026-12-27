const test = require("node:test")
const assert = require("node:assert/strict")
const vm = require("node:vm")
const fs = require("node:fs")
const path = require("node:path")

function setup(platform = "macos") {
    const dir = path.join(__dirname, "../../packages/desktop/plugins/smore-openwork")
    const node = kind => (props, children) => ({ kind, ...props, children })
    const ui = { frame: node("frame"), image: node("image"), shader: node("shader") }
    const images = []
    const host = {
        images, sources: [], status: "ready",
        App: { Platform: platform },
        Images: {
            State: id => images[id],
            FromEncoded(data) {
                assert.equal(Buffer.from(data).toString("ascii", 8, 12), "WEBP")
                return images.push({ status: "loaded" }) - 1
            },
        },
        Shaders: {
            Create(source) { host.sources.push(source); return "shader" },
            Status() { return host.status },
        },
    }
    function load(id) {
        if (id === "@opencode/ui") return ui
        const exports = {}
        const filename = path.join(dir, id + ".js")
        vm.runInNewContext(fs.readFileSync(filename, "utf8"), { exports, require: load }, { filename })
        return exports
    }
    host.draw = load("./camp_scene_team").create({ GetService: name => host[name] })
    return host
}

test("team and custom member share one clock shader and atlas while the bird follows the selected face", () => {
    const host = setup()
    const full = host.draw({}, { w: 820, bird: true, label: "Camp" })
    const [first] = full.children
    assert.equal(full.h, 390)
    assert.equal(first.clock, true)
    assert.equal(first.uniforms[0], 0)
    assert.equal(first.children[0].image, 0)
    assert.equal(first.children[0].label, "Camp")
    const bubble = { key: "speech" }
    const short = host.draw({}, { w: 820, short: true, bird: true, kids: [bubble] })
    const [second, overlay] = short.children
    assert.equal(short.h, 250)
    assert.equal(short.clip, true)
    assert.equal(Math.round(second.pin.top + second.h), short.h)
    assert.equal(second.children[0].pin, undefined)
    assert.equal(second.uniforms[0], 1)
    assert.equal(overlay, bubble)
    assert.equal(second.textures[0].image, first.textures[0].image)
    assert.equal(host.draw({}, { short: true }).children[0].uniforms[0], 0)
    assert.equal(host.images.length, 3)
    assert.equal(host.sources.length, 1)
    assert.ok(Buffer.byteLength(host.sources[0]) < 65536)
})

test("reduced motion and software Windows keep the existing still without requesting a shader or atlas", () => {
    for (const platform of ["macos", "windows"]) {
        const host = setup(platform)
        const [art] = host.draw({ reducedMotion: platform === "macos" }, { short: true, bird: true, label: "Bird" }).children
        assert.equal(art.kind, "image")
        assert.equal(art.label, "Bird")
        assert.ok(art.pin.top < 0)
        assert.equal(host.sources.length, 0)
        assert.equal(host.images.length, 1)
    }
})

test("loading, failed or missing GPU resources keep the scene visible and motion can be switched off", () => {
    const host = setup()
    const draw = (reducedMotion = false) => host.draw({ reducedMotion }).children[0]
    host.status = "pending"
    const pending = draw()
    assert.equal(pending.pending, "unshaded")
    const atlas = host.images[pending.textures[0].image]
    atlas.status = "loading"
    assert.equal(draw().kind, "image")
    atlas.status = "loaded"
    host.status = "ready"
    assert.equal(draw().kind, "shader")
    assert.equal(draw(true).kind, "image")
    for (const state of ["failed", "missing"]) {
        host.status = state
        assert.equal(draw().kind, "image")
    }
    const fallback = setup()
    fallback.Shaders = null
    assert.equal(fallback.draw({}).children[0].kind, "image")
})

test("the atlas fits one texture and every layer has its own pixels", () => {
    const art = {}
    const file = path.join(__dirname, "../../packages/desktop/plugins/smore-openwork/camp_team_motion_art.js")
    vm.runInNewContext(fs.readFileSync(file, "utf8"), { exports: art })
    const webp = Buffer.from(art.ATLAS, "base64")
    assert.equal(webp.toString("ascii", 12, 16), "VP8L")
    const size = webp.readUInt32LE(21)
    const [width, height] = art.META.atlas
    assert.equal(width, 1 + (size & 16383))
    assert.equal(height, 1 + ((size >>> 14) & 16383))
    assert.ok(width <= 1024 && height <= 1024)
    const tiles = []
    for (const [name, rect] of Object.entries(art.META.pieces)) {
        const [x, y, w, h] = rect.slice(4)
        assert.ok(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= width && y + h <= height, name)
        for (const other of tiles) {
            assert.ok(x >= other.x + other.w || x + w <= other.x || y >= other.y + other.h || y + h <= other.y, name + " overlaps " + other.name)
        }
        tiles.push({ name, x, y, w, h })
    }
})

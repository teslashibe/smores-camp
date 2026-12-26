// Meet your camp leader's original SVG layers, animated by the same native GPU clock as camp_scene.
// The exact existing still remains the reduced-motion, Windows and shader-failure fallback.
const ui = require("@opencode/ui");

function bytesOf(text) {
    const values = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let acc = 0, bits = 0, at = 0;
    const out = new Uint8Array(Math.floor(text.replace(/=+$/, "").length * 3 / 4));
    for (const c of text) {
        const value = values.indexOf(c);
        if (value < 0) break;
        acc = ((acc << 6) | value) & 0xffffff;
        bits += 6;
        if (bits >= 8) { bits -= 8; out[at++] = (acc >> bits) & 255; }
    }
    return out;
}

function shaderSource(m) {
    const number = (n) => Number.isInteger(n) ? `${n}.0` : String(n);
    const vec = (xs) => `vec${xs.length}<f32>(${xs.map(number).join(",")})`;
    const piece = (name, p) => {
        const r = m.pieces[name];
        return `piece(${p},${vec(r.slice(0, 4))},${vec(r.slice(4))})`;
    };
    const body = [];
    for (let i = 0; i < 3; i++) body.push(`
    { let f = fract((t + ${number(i * 3)}) / 9.0);
      let off = mix(vec2<f32>(-6.0,18.0),vec2<f32>(22.0,-26.0),smoothstep(0.0,1.0,f));
      let opacity = smoothstep(0.0,0.3,f) * (1.0-smoothstep(0.75,1.0,f)) * 0.9;
      c = over(c,${piece(`smoke${i}`, "p-off")} * opacity); }`);
    const fire = m.pieces.flame;
    const foot = [fire[0] + fire[2] / 2, fire[1] + fire[3]];
    body.push(`
    { let f = swing(t,2.8); let origin = ${vec(foot)};
      let scale = vec2<f32>(1.0-0.03*f,1.0+0.04*f);
      c = over(c,${piece("flame", "origin+(p-origin)/scale")}); }`);
    for (let i = 0; i < 8; i++) body.push(`
    { let f = fract((t + ${number(i * 0.53)}) / 4.2);
      let opacity = smoothstep(0.0,0.12,f)*(1.0-smoothstep(0.7,1.0,f));
      c = over(c,${piece(`ember${i}`, `p-vec2<f32>(${number((i % 3 - 1) * 12)}*f,34.0-154.0*f)`)} * opacity); }`);
    for (const [name, period] of [["owl", 3.1], ["fox", 2.6], ["deer", 2.9]]) {
        const r = m.pieces[name];
        const foot = [r[0] + r[2] / 2, r[1] + r[3]];
        body.push(`
    { let f = swing(max(t-1.0,0.0),${number(period)}); let origin = ${vec(foot)};
      let scale = vec2<f32>(1.0+0.02*f,1.0-0.03*f);
      c = over(c,${piece(name, "origin+(p-origin)/scale")}); }`);
    }
    for (let i = 0; i < m.snow.length; i++) {
        const [x, y, r] = m.snow[i];
        body.push(`
    { let f = fract((t+${number(i * 1.17)})/13.0);
      let origin = ${vec([x + 12, y])}+vec2<f32>(-30.0*f,440.0*f);
      let a = 1.0-smoothstep(${number(r - 0.4)},${number(r + 0.4)},length(p-origin));
      c = over(c,rune_from_srgb(vec4<f32>(1.0,1.0,1.0,a))); }`);
    }
    return `
const ATLAS = ${vec(m.atlas)};
fn over(d:vec4<f32>,s:vec4<f32>)->vec4<f32>{return s+d*(1.0-s.a);}
fn swing(t:f32,period:f32)->f32{return 0.5-0.5*cos(t*3.14159265/period);}
fn piece(p:vec2<f32>,r:vec4<f32>,a:vec2<f32>)->vec4<f32>{
    let q=p-r.xy;
    if(any(q<vec2<f32>(0.0))||any(q>r.zw)){return vec4<f32>(0.0);}
    let uv=(a+clamp(q,vec2<f32>(0.5),r.zw-vec2<f32>(0.5)))/ATLAS;
    return rune_tex0(uv);
}
@fragment fn fs_main(in:RuneShaderIn)->@location(0) vec4<f32>{
    // Match the existing image's cover fit when a short window crops the illustration.
    let scale=max(u_rune.pixel_size.x/820.0,u_rune.pixel_size.y/390.0);
    let p=(in.uv*u_rune.pixel_size-u_rune.pixel_size*0.5)/scale+vec2<f32>(410.0,195.0);
    let t=u_rune.time;
    var c=${piece("background", "p")};
${body.join("\n")}
    return c;
}`;
}

exports.create = function create(ctx) {
    const Images = ctx.GetService("Images");
    let Shaders = null;
    if (ctx.GetService("App").Platform !== "windows") {
        try { Shaders = ctx.GetService("Shaders"); } catch (_) { /* still-only host */ }
    }
    let rest = null, atlas = null, shader = null, tried = false;
    let restAttempts = 0, atlasAttempts = 0;
    const status = (id) => id === null ? "missing" : (Images.State(id) || {}).status;
    return function leaderScene(view, opts) {
        if ((rest === null || status(rest) === "failed") && restAttempts < 3) {
            restAttempts++;
            const id = Images.FromEncoded(bytesOf(require("./camp_leader_art").SCENE));
            rest = id === undefined || id === null ? null : id;
        }
        if (rest === null || status(rest) === "failed") return null;
        const still = ui.image({ key: opts.key, image: rest, w: "full", h: "full", fit: "cover", radius: 16, role: "img", label: opts.label });
        // No animation clock or extra atlas decode while reduced motion is requested.
        if (view.reducedMotion || !Shaders) return still;
        const art = require("./camp_leader_motion_art");
        if (!tried) {
            tried = true;
            try { shader = Shaders.Create(shaderSource(art.META)); } catch (_) { shader = null; }
        }
        if (shader === null || shader === undefined || Shaders.Status(shader) === "failed") return still;
        if ((atlas === null || status(atlas) === "failed") && atlasAttempts < 3) {
            atlasAttempts++;
            const id = Images.FromEncoded(bytesOf(art.ATLAS));
            atlas = id === undefined || id === null ? null : id;
        }
        if (atlas === null || status(atlas) !== "loaded") return still;
        return ui.shader({ key: `${opts.key}-motion`, w: "full", h: "full", clip: true, shader, textures: [{ image: atlas, fit: "stretch" }], clock: true, pending: "unshaded" }, [still]);
    };
};

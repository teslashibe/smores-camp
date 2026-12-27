exports.source = function source({ atlas, pieces, snow }) {
    const num = (n) => Number.isInteger(n) ? n + ".0" : String(n);
    const vec = (v) => `vec${v.length}<f32>(${v.map(num).join(", ")})`;
    const piece = (name, point = "p") => {
        const r = pieces[name];
        return `sampleLayer(${point}, ${vec(r.slice(0, 4))}, ${vec(r.slice(4))})`;
    };
    const smoke = [0, 3, 6].map((delay, i) => `
        {
            let f = fract((t + ${num(delay)}) / 9.0);
            let drift = mix(vec2<f32>(-6.0, 18.0), vec2<f32>(22.0, -26.0), smoothstep(0.0, 1.0, f));
            let alpha = smoothstep(0.0, 0.3, f) * (0.95 - 0.25 * smoothstep(0.3, 0.75, f)) * (1.0 - smoothstep(0.75, 1.0, f));
            c = over(c, ${piece("smoke" + i, "p - drift")} * alpha);
        }`).join("");
    const embers = [[0.2, -14], [1.1, 10], [2, -6], [2.7, 18], [3.4, -20], [0.7, 6], [1.6, -10], [3.9, 14]].map(([delay, dx], i) => `
        {
            let f = fract((t + ${num(delay)}) / 4.2);
            let drift = vec2<f32>(${num(dx)} * f, 34.0 - 154.0 * f);
            let alpha = smoothstep(0.0, 0.12, f) * (1.0 - smoothstep(0.7, 1.0, f));
            c = over(c, ${piece("ember" + i, "p - drift")} * alpha);
        }`).join("");
    const flakes = snow.map(([x, y, r, period, delay]) => `
    c = flake(c, p - ${vec([x, y])}, ${num(r)}, fract((t + ${num(delay)}) / ${num(period)}));`).join("");

    return `
fn over(back: vec4<f32>, front: vec4<f32>) -> vec4<f32> {
    return front + back * (1.0 - front.a);
}
fn sampleLayer(p: vec2<f32>, rect: vec4<f32>, tile: vec4<f32>) -> vec4<f32> {
    let q = p - rect.xy;
    if (any(q < vec2<f32>(0.0)) || any(q > rect.zw)) { return vec4<f32>(0.0); }
    let local = clamp(q * tile.zw / rect.zw, vec2<f32>(0.5), tile.zw - vec2<f32>(0.5));
    return rune_tex0((tile.xy + local) / ${vec(atlas)});
}
fn swing(t: f32, period: f32) -> f32 {
    return 0.5 - 0.5 * cos(t * 3.14159265 / period);
}
fn rotated(p: vec2<f32>, pivot: vec2<f32>, degrees: f32) -> vec2<f32> {
    let angle = radians(-degrees);
    let d = p - pivot;
    return pivot + d * cos(angle) + vec2<f32>(-d.y, d.x) * sin(angle);
}
fn seated(p: vec2<f32>, foot: vec2<f32>, t: f32, period: f32, hop: f32) -> vec2<f32> {
    let breath = swing(max(0.0, t - 1.0), period);
    let scale = vec2<f32>(1.0, 1.0) + vec2<f32>(0.02, -0.03) * (breath - hop);
    return foot + (p - foot + vec2<f32>(0.0, 11.0 * hop)) / scale;
}
fn flake(c: vec4<f32>, p: vec2<f32>, r: f32, f: f32) -> vec4<f32> {
    let d = length(p - vec2<f32>(12.0 - 30.0 * f, 440.0 * f));
    if (d > r + 1.0) { return c; }
    let rim = 0.25 * (1.0 - smoothstep(r - 0.3, r + 0.7, d));
    let fill = 1.0 - smoothstep(r - 0.7, r + 0.3, d);
    let outlined = over(c, rune_from_srgb(vec4<f32>(0.294, 0.404, 0.325, rim)));
    return over(outlined, rune_from_srgb(vec4<f32>(1.0, 1.0, 1.0, fill)));
}
@fragment fn fs_main(in: RuneShaderIn) -> @location(0) vec4<f32> {
    let p = in.uv * vec2<f32>(820.0, 390.0);
    let t = u_rune.time;
    var c = ${piece("background")};
    if (p.x > 380.0 && p.x < 640.0 && p.y < 315.0) {
        ${smoke}
        let f = swing(t, 2.8);
        let a = smoothstep(0.0, 0.5, f);
        let b = smoothstep(0.5, 1.0, f);
        let scale = vec2<f32>(1.0) + vec2<f32>(-0.03, 0.04) * a + vec2<f32>(0.05, -0.07) * b;
        let foot = vec2<f32>(470.0, 300.0);
        let d = (p - foot) / scale;
        let q = foot + d - vec2<f32>(tan(radians(-1.5 * a + 2.5 * b)) * d.y, 0.0);
        let base = vec2<f32>(470.0, 289.0);
        let inner = base + (q - base) / mix(vec2<f32>(1.0, 0.9), vec2<f32>(0.94, 1.08), swing(t, 1.7));
        c = over(c, ${piece("flame", "q")});
        c = over(c, ${piece("tongue", "inner")});
        ${embers}
    }
    c = over(c, ${piece("logs")});
    let arrival = swing(min(t, 1.0), 0.25);
    if (p.x > 295.0 && p.x < 410.0 && p.y > 208.0) {
        let fox = seated(p, vec2<f32>(352.0, 366.0), t, 2.6, arrival);
        let tail = rotated(fox, vec2<f32>(353.0, 360.0), mix(-5.0, 9.0, swing(t, 1.9)));
        c = over(c, ${piece("tail", "tail")});
        c = over(c, ${piece("fox", "fox")});
    }
    if (p.x > 560.0 && p.x < 730.0 && p.y > 220.0) {
        let owl = seated(p, vec2<f32>(645.0, 357.0), t, 3.1, 0.0);
        let landing = (68.0 + 44.0 * swing(min(t, 0.792), 0.198)) * (1.0 - smoothstep(0.792, 1.1, t));
        let stretch = 12.0 * swing(min(fract((t + 3.0) / 9.0) * 9.0, 0.8), 0.4);
        let angle = landing + stretch;
        let l = rotated(owl, vec2<f32>(632.0, 295.0), angle);
        let r = rotated(owl, vec2<f32>(658.0, 295.0), -angle);
        c = over(c, ${piece("left", "l")});
        c = over(c, ${piece("right", "r")});
        c = over(c, ${piece("owl", "owl")});
        let f = fract(t / 4.6);
        let blink = smoothstep(0.91, 0.95, f) * (1.0 - smoothstep(0.95, 1.0, f));
        let eyes = vec2<f32>(owl.x, 259.0 + (owl.y - 259.0) / (1.0 - 0.9 * blink));
        c = over(c, ${piece("eyes", "eyes")});
    }
    if (rune_param(0u) > 0.5 && p.x < 195.0 && p.y > 260.0) {
        let f = fract((t + 5.0) / 11.0);
        let lift = smoothstep(0.7, 0.73, f) - smoothstep(0.73, 0.76, f);
        let tip = smoothstep(0.76, 0.8, f) - smoothstep(0.88, 0.92, f);
        let foot = vec2<f32>(119.0, 365.0);
        let bird = seated(p, foot, t + 0.4, 2.6, arrival + 0.55 * lift);
        let q = rotated(bird, foot, -8.0 * tip);
        c = over(c, ${piece("shade")} * (1.0 - 0.4 * (arrival + lift)));
        c = over(c, ${piece("bird", "q")});
    }
    ${flakes}
    return c;
}`;
};

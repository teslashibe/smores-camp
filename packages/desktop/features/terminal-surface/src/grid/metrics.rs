//! The terminal's cell: the Settings › Appearance face as a text style, the design's cell (the
//! face's own advance by the design's line), the tracking that sets glyphs one cell apart, and
//! where a single underline goes.

use std::cell::{Cell, RefCell};

use rune::{Family, TextStyle};
use rune_knobs::Knobs;
use rustc_hash::FxHashMap;

use crate::{TERM_FONT, TERM_SIZE};

type MetricCache = FxHashMap<(u8, u32, u64), (f32, f32, f32, f32)>;

thread_local! {
    static METRIC_CACHE: RefCell<MetricCache> = RefCell::new(FxHashMap::default());
}

thread_local! {
    /// Settings › Appearance › Terminal Font's installed family, before the default face, as a
    /// family list; `None` for one of the knob's faces.
    static CUSTOM: Cell<Option<&'static str>> = const { Cell::new(None) };
}

/// Puts installed family `name` (empty for none) before the terminal's default face.
///
/// Delegates to `opencode_ui::terminal_font::resolve_custom` so built-ins borrow static literals,
/// installed families canonicalize and deduplicate without a breaking entry cap, and unresolvable
/// names fall back without leaking memory.
pub fn set_custom_font(name: &str) {
    CUSTOM.set(opencode_ui::terminal_font::resolve_custom(
        name,
        opencode_ui::terminal_font::ResolveMode::Committed,
    ));
}

pub fn terminal_font_style(knobs: &Knobs) -> (u8, TextStyle) {
    let custom = CUSTOM.get();
    // A typed family measures apart from the knob's faces.
    let choice = if custom.is_some() { 200 } else { knobs.get(&TERM_FONT).round() as u8 };
    let size = knobs.get(&TERM_SIZE).clamp(10.0, 22.0);
    // The design's terminal line (`.oc-term`, `mono-terminal`): 22 at 13, in proportion at other
    // sizes.
    let lh = (size * 22.0 / 13.0).round();
    let family = match choice {
        _ if custom.is_some() => Family::Named(custom.unwrap_or_default()),
        // By name, so the code font (the mono slot) doesn't change the terminal's.
        1 => Family::Named("IBM Plex Mono, OpenMono, OpenMono Icons"),
        2 => Family::SystemMono,
        3 => Family::Named("OpenMono, OpenMono Icons"),
        _ => Family::Named("CommitMono, OpenMono, OpenMono Icons"),
    };
    let mut st = TextStyle::new(size, 400.0).lh(lh);
    st.family = family;
    // Disable ligatures/contextual alternates that could shift cell widths on grid runs.
    st.features = "'calt' 0, 'liga' 0";
    (choice, st)
}

pub fn cell_metrics(choice: u8, style: TextStyle) -> (f32, f32) {
    cell_metrics_at(choice, style, 1.0)
}

/// The cell at `scale` device pixels a point: the advance of "M", unrounded so the columns fall
/// where the design's `white-space: pre` text puts them (IBM Plex Mono at 13 makes a 7.8 point
/// cell at every scale), by the style's line rounded to whole device pixels (22 at 1x and 2x, 48
/// pixels at 2.2), so every row is as many pixels tall as the next and lines drawn down a column
/// meet. The box-drawing art snaps each cell's sides to the device grid on its own
/// (`draw::draw_cell_art`). OpenMono keeps its font box, each side rounded to whole device pixels
/// as the canvas reports it.
pub fn cell_metrics_at(choice: u8, style: TextStyle, scale: f32) -> (f32, f32) {
    let (cw, ch, _, _) = measure(choice, style, scale);
    (cw, ch)
}

/// The spacing that sets the face's glyphs one cell apart: the cell less the face's advance.
pub fn cell_tracking(choice: u8, style: TextStyle, scale: f32) -> f32 {
    let (cw, _, advance, _) = measure(choice, style, scale);
    cw - advance
}

/// A single underline as the design draws its link's (`.oc-term .u`): its top a point under the
/// baseline the text sits on in the cell, a point thick (in proportion at other sizes), both whole
/// device pixels. `(top, thickness)` in points from the cell's top.
pub fn cell_underline(choice: u8, style: TextStyle, scale: f32) -> (f32, f32) {
    let (_, _, _, baseline) = measure(choice, style, scale);
    let scale = if scale > 0.0 { scale } else { 1.0 };
    let pt = (style.size / 13.0 * scale).round().max(1.0) / scale;
    (baseline + pt, pt)
}

fn measure(choice: u8, style: TextStyle, scale: f32) -> (f32, f32, f32, f32) {
    // A font switch (Settings › Appearance) can change what a style's family resolves to.
    // A typed family measures apart from the knob's faces and from another typed family.
    let family = match style.family {
        Family::Named(list) => list.as_ptr() as u64,
        _ => 0,
    };
    let scale = if scale > 0.0 { scale } else { 1.0 };
    let key = (choice, style.size.to_bits() ^ scale.to_bits().rotate_left(16), rune::text::font_epoch() ^ family);
    METRIC_CACHE.with(|c| {
        if let Some(&m) = c.borrow().get(&key) {
            return m;
        }
        let style = style.tracking(0.0);
        let advance = rune::text::advance("MMMMMMMMMM", style) / 10.0;
        let advance = if advance > 1.0 { advance } else { (style.size * 0.6).max(6.0) };
        let cw = advance;
        // OpenMono's font box (hhea 965 up, 220 down at 1000 UPM, `opencode#64797`), each side
        // rounded as the canvas reports it; another face keeps its line height, to whole pixels.
        let ch = if choice == 3 {
            let px = style.size * scale;
            ((px * 0.965).round() + (px * 0.22).round()).max(1.0) / scale
        } else {
            (style.line_px().max(style.size.ceil() + 2.0) * scale).round().max(1.0) / scale
        };
        // Where the text sits in the cell, as Rune lays a line out (Chromium's rule): the face's
        // ascent and descent rounded to whole device pixels, the leading over them floored.
        let (a, d) = rune::text::primary_extents(style).unwrap_or((0.8, 0.2));
        let (asc, desc) = ((a * style.size * scale).round(), (d.abs() * style.size * scale).round());
        let baseline = (asc + ((ch * scale - asc - desc) * 0.5).floor()) / scale;
        let m = (cw, ch, advance, baseline);
        let mut cache = c.borrow_mut();
        if cache.len() >= 64 {
            cache.clear();
        }
        cache.insert(key, m);
        m
    })
}

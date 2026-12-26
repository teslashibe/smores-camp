//! The tip of the S’more boards (`.oc-tip`): a dark frame beside a target, with a small pointer
//! that touches the target. The host draws the frame, the pointer and the shadow and places both
//! from the target's rect; whoever fills the tip draws only the inside.
//!
//! Board values: 264 wide unless the tip gives its own width, 12 pt padding, 10 pt corners, the
//! ink fill, one drop `0 16px 40px` at 24%, and a 12 pt square with 2 pt corners turned 45 degrees
//! that sticks 5 pt out of the edge facing the target. Above or below a target the pointer sits
//! 20 pt in from the tip's leading edge, beside one 18 pt down from its top. A tip the window edge
//! pushes along keeps its pointer on the target, and one with no room on the asked side sits on
//! the opposite side when that has room. Right to left the whole placement is mirrored.

use rune::{Align, Color, El, Shadow, Side, Transition, col, el};

use crate::palette::{Elevate as _, Pal};

/// The tip's width unless it gives its own.
pub const WIDTH: f32 = 264.0;
/// Padding inside the frame.
pub const PAD: f32 = 12.0;
/// The frame's corners.
pub const RADIUS: f32 = 10.0;
/// The pointer's square.
pub const POINTER: f32 = 12.0;
/// How far the pointer's square sticks out of the edge that faces the target.
pub const POINTER_OUT: f32 = 5.0;
/// Above or below a target: from the tip's leading edge to the pointer.
pub const POINTER_IN: f32 = 20.0;
/// Beside a target: from the tip's top to the pointer.
pub const POINTER_DOWN: f32 = 18.0;
/// Points between a tip and its target unless the tip gives its own gap.
pub const GAP: f32 = 10.0;
/// A tip stays this far inside the window.
pub const MARGIN: f32 = 12.0;

/// Where a tip was asked to sit.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Ask {
    /// The side of the target the tip sits on.
    pub side: Side,
    /// `Start` lines the tip's leading edge (its top, beside a target) up with the target's,
    /// `Center` points at the middle of the target, `End` lines up the far edges.
    pub align: Align,
    /// Points between the target and the tip.
    pub gap: f32,
    /// A shift along the target's edge.
    pub offset: f32,
}

/// Where a tip and its pointer go, in window points. The anchors are written for the layout
/// direction they were placed in: right to left, the runtime mirrors every anchored element, so
/// each x is the edge the mirrored placement hangs from.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Placed {
    /// The zero-size rect the frame hangs from ([`El::anchored_rect`]), with `side` and `align`.
    pub anchor: [f32; 4],
    /// The side the tip sits on: the asked one, or the opposite when only that one has room.
    pub side: Side,
    pub align: Align,
    pub gap: f32,
    /// The corner of the pointer's square its anchor hangs from: the top-left, or right to left
    /// the top-right.
    pub pointer: [f32; 2],
    /// False until the tip's own height is known, for a tip above or below its target: which of
    /// the two has room depends on it, so the tip is laid out once unseen.
    pub settled: bool,
}

/// Whether a target at `rect` shows in a window of `window` size.
pub fn on_screen(rect: [f32; 4], window: [f32; 2]) -> bool {
    let [x, y, w, h] = rect;
    w > 0.5 && h > 0.5 && x < window[0] && y < window[1] && x + w > 0.0 && y + h > 0.0
}

/// Places a `width` wide tip beside `target`. `own` is the tip's rect from its last layout, when
/// it has one. `rtl` says the window lays out right to left: sides and edges then mean what they
/// mean there (`Left` is the right, `Start` the right edge), as they do for every anchored element.
pub fn place(target: [f32; 4], ask: Ask, width: f32, window: [f32; 2], own: Option<[f32; 4]>, rtl: bool) -> Placed {
    // Right to left the tip is placed in the window's mirror image and turned back at the end.
    let mirror = |[x, y, w, h]: [f32; 4]| if rtl { [window[0] - x - w, y, w, h] } else { [x, y, w, h] };
    let turn = |x: f32| if rtl { window[0] - x } else { x };
    let (target, own) = (mirror(target), own.map(mirror));
    let [tx, ty, tw, th] = target;
    let half = POINTER / 2.0;
    // The pointer keeps clear of the frame's round corners.
    let inside = |v: f32, from: f32, len: f32| v.clamp(from + RADIUS, (from + len - RADIUS - POINTER).max(from + RADIUS));
    let side = side_with_room(target, ask, width, own.map(|o| o[3]), window);
    match side {
        Side::Top | Side::Bottom => {
            let natural = match ask.align {
                Align::Start => tx + ask.offset,
                Align::Center => tx + tw / 2.0 + ask.offset - half - POINTER_IN,
                Align::End => tx + tw + ask.offset - width,
            }
            .round();
            let left = natural.clamp(MARGIN, (window[0] - MARGIN - width).max(MARGIN));
            let px = inside(natural + POINTER_IN, left, width);
            let (edge, py) = if side == Side::Top {
                (ty, ty - ask.gap - (POINTER - POINTER_OUT))
            } else {
                (ty + th, ty + th + ask.gap - POINTER_OUT)
            };
            Placed { anchor: [turn(left), edge, 0.0, 0.0], side, align: Align::Start, gap: ask.gap, pointer: [turn(px), py], settled: own.is_some() }
        }
        Side::Left | Side::Right => {
            let end = ask.align == Align::End;
            let natural = match ask.align {
                Align::Start => ty + ask.offset,
                Align::Center => ty + th / 2.0 + ask.offset - half - POINTER_DOWN,
                Align::End => ty + th + ask.offset,
            }
            .round();
            // Far edges lined up, the pointer sits as far up from the tip's bottom as it otherwise
            // sits down from its top.
            let wanted = if end { natural - POINTER_DOWN - POINTER } else { natural + POINTER_DOWN };
            let py = own.map_or(wanted, |[_, oy, _, oh]| inside(wanted, oy, oh));
            let (edge, px) = if side == Side::Right {
                (tx + tw, tx + tw + ask.gap - POINTER_OUT)
            } else {
                (tx, tx - ask.gap - (POINTER - POINTER_OUT))
            };
            let align = if end { Align::End } else { Align::Start };
            Placed { anchor: [turn(edge), natural, 0.0, 0.0], side, align, gap: ask.gap, pointer: [turn(px), py], settled: true }
        }
    }
}

/// The side a tip sits on: the asked one, or the opposite when the asked side has no room for the
/// tip inside the window's margin and the opposite has. `height` is the tip's, once laid out.
fn side_with_room(target: [f32; 4], ask: Ask, width: f32, height: Option<f32>, window: [f32; 2]) -> Side {
    let [tx, ty, tw, th] = target;
    let room = |side: Side| match side {
        Side::Top => height.map(|h| ty - ask.gap - h >= MARGIN),
        Side::Bottom => height.map(|h| ty + th + ask.gap + h <= window[1] - MARGIN),
        Side::Left => Some(tx - ask.gap - width >= MARGIN),
        Side::Right => Some(tx + tw + ask.gap + width <= window[0] - MARGIN),
    };
    let other = match ask.side {
        Side::Top => Side::Bottom,
        Side::Bottom => Side::Top,
        Side::Left => Side::Right,
        Side::Right => Side::Left,
    };
    if room(ask.side) == Some(false) && room(other) == Some(true) { other } else { ask.side }
}

/// The tip's fill: the theme's ink (`text-strong`), which the words on it invert against.
pub fn ink(p: &Pal) -> Color {
    p.text
}

/// The frame around `inside`, keyed `key` and named `label` for a screen reader. It takes presses
/// on its own empty space, so they do not reach what is under it.
pub fn frame<S: 'static>(p: &Pal, key: impl Into<String>, label: impl Into<String>, width: f32, inside: El) -> El {
    col()
        .key(key.into())
        .role("note")
        .label(label.into())
        .w(width)
        .padding(PAD)
        .radius(RADIUS)
        .fill(ink(p))
        .elevate(shadow(p))
        .transition(Transition::none())
        .on_press(|_: &mut S| {})
        .child(inside)
}

/// The pointer's square, turned 45 degrees.
pub fn pointer(p: &Pal, key: impl Into<String>) -> El {
    el().key(key.into()).role("none").size(POINTER, POINTER).radius(2.0).fill(ink(p)).rotate(std::f32::consts::FRAC_PI_4).transition(Transition::none())
}

/// The frame and its pointer where [`place`] put them. The pointer comes second, so the frame's
/// shadow does not fall on it. A tip that is not settled yet is laid out unseen, without a pointer.
pub fn layer<S: 'static>(p: &Pal, key: &str, label: impl Into<String>, width: f32, inside: El, at: Placed) -> Vec<El> {
    let frame = frame::<S>(p, key, label, width, inside)
        .anchored_rect(at.anchor, at.side, at.align, at.gap)
        .anchored_flip(false)
        .anchored_flip_align(false)
        .anchored_margin(MARGIN)
        .opacity(if at.settled { 1.0 } else { 0.0 });
    if !at.settled {
        return vec![frame];
    }
    let [x, y] = at.pointer;
    let pointer = pointer(p, [key, "-pointer"].concat())
        .anchored_rect([x, y, 0.0, 0.0], Side::Bottom, Align::Start, 0.0)
        .anchored_flip(false)
        .anchored_flip_align(false)
        .anchored_shift(false)
        .anchored_margin(0.0);
    vec![frame, pointer]
}

/// `0 16px 40px` in the popover shadow's colour at 24%; a theme without the S’more look keeps its
/// own floating elevation.
fn shadow(p: &Pal) -> [Shadow; 4] {
    let Some(look) = p.look else { return p.floating };
    let none = Shadow { color: Color::TRANSPARENT, ..Shadow::default() };
    [Shadow { y: 16.0, blur: 40.0, color: Color { a: 0.24, ..look.floating_shadow }, ..Shadow::default() }, none, none, none]
}

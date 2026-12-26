//! The popover the S’more boards draw (`.oc-pop`) and the parts every one of them shares: the
//! frame, a row (`.oc-opt`), a section heading (`.oc-pop-t`), a rule (`.oc-pop-sep`), the search
//! field (`.oc-search`), the check at the end of the chosen row and a keyboard hint (`.kbd`).
//! The model picker, the add menu, the session menu, the permissions menu, the slash list, the
//! mention list and the view options all draw with these, so they stay one surface.
//!
//! Board values: white fill, a 1 pt border inside the box, 10 pt corners, one drop
//! `0 16px 40px` at 14%. Rows are 32 pt high with 6 pt corners, 8 pt in at each end and 8 pt
//! between their parts; the chosen row takes the selected fill and medium weight.

use rune::{Color, El, Icon, Shadow, TextStyle, Transition, col, el, icon, row, text};

use crate::palette::{Elevate as _, Pal};

/// The frame's corners.
pub const RADIUS: f32 = 10.0;
/// Padding of the model picker and the view options.
pub const PAD: f32 = 12.0;
/// Padding of the menus and lists: add, session, permissions, slash and mention.
pub const PAD_MENU: f32 = 8.0;
/// Between the parts of the view options.
pub const GAP: f32 = 8.0;
/// Between the rows of the model picker and the permissions menu.
pub const GAP_LIST: f32 = 2.0;
/// Between the rows of the add menu, the session menu, the slash list and the mention list.
pub const GAP_MENU: f32 = 1.0;

/// Widths the boards give each popover.
pub const W_MODEL: f32 = 320.0;
pub const W_SESSION: f32 = 216.0;
pub const W_ADD: f32 = 240.0;
pub const W_VIEW: f32 = 300.0;
pub const W_MENTIONS: f32 = 360.0;
pub const W_PERMISSIONS: f32 = 368.0;
pub const W_COMMANDS: f32 = 560.0;

/// A row's height.
pub const ROW_H: f32 = 32.0;
/// The least height of a row with a second line (`.oc-opt.two`), which pads 6 pt above and below.
pub const ROW_TWO_H: f32 = 48.0;
/// A row's inset at each end and the space between its parts.
pub const ROW_PAD: f32 = 8.0;
/// A row's corners.
pub const ROW_RADIUS: f32 = 6.0;
/// The check, a row's leading icon and the glass in the search field.
pub const ICON: f32 = 16.0;

/// A row's words.
pub const ROW: TextStyle = TextStyle::new(13.0, 400.0).lh(20.0);
/// The chosen row's words.
pub const ROW_ON: TextStyle = TextStyle::new(13.0, 500.0).lh(20.0);
/// A section heading and a keyboard hint.
pub const TITLE: TextStyle = TextStyle::new(12.0, 500.0).lh(16.0);
/// A caption beside a heading.
pub const NOTE: TextStyle = TextStyle::new(12.0, 400.0).lh(16.0);
/// What trails a row's words on their line: a size, a price.
pub const META: TextStyle = TextStyle::new(12.0, 400.0).lh(20.0);
/// The same beside the chosen row's words.
pub const META_ON: TextStyle = TextStyle::new(12.0, 500.0).lh(20.0);

/// The boards' glyphs: a 24 grid, 1.6 strokes, round ends.
pub static CHECK: Icon = Icon {
    name: "board-check",
    view: 24.0,
    body: r#"<path d="m5 12 5 5 9-10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
pub static SEARCH: Icon = Icon {
    name: "board-search",
    view: 24.0,
    body: r#"<circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m20 20-3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
pub static PLUS: Icon = Icon {
    name: "board-plus",
    view: 24.0,
    body: r#"<path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};

/// The chosen row's fill (`--surface-selected`).
pub fn lit(p: &Pal) -> Color {
    if p.look.is_some() { p.layer3 } else { p.pressed }
}

/// `0 16px 40px` in the popover shadow's colour; a theme without the S’more look keeps its own
/// floating elevation.
pub fn shadow(p: &Pal) -> [Shadow; 4] {
    let Some(look) = p.look else { return p.floating };
    let none = Shadow { color: Color::TRANSPARENT, ..Shadow::default() };
    [Shadow { y: 16.0, blur: 40.0, color: look.floating_shadow, ..Shadow::default() }, none, none, none]
}

/// The frame: a column `width` wide with `pad` inside its border and `gap` between its parts.
/// The caller gives it a role, a label and a place.
pub fn surface(p: &Pal, key: impl Into<String>, width: f32, pad: f32, gap: f32) -> El {
    col()
        .key(key.into())
        .w(width)
        // The border is drawn inside the box and takes no room of its own.
        .padding(pad + 1.0)
        .gap(gap)
        .radius(RADIUS)
        .fill(p.layer1)
        .border(1.0, p.border_muted)
        .elevate(shadow(p))
        .transition(Transition::none())
}

/// A row. `on` is the chosen or lit one, which takes the selected fill; the others answer the
/// pointer. The caller adds the role, the label, the parts and the press.
pub fn option(p: &Pal, key: impl Into<String>, on: bool) -> El {
    let line = row().key(key.into()).w_full().h(ROW_H).px(ROW_PAD).gap(ROW_PAD).center_y().radius(ROW_RADIUS);
    if on { line.fill(lit(p)) } else { line.hover(p.hover) }
}

/// A row with a second line under its words: at least [`ROW_TWO_H`] high, 6 pt above and below.
pub fn option_two(p: &Pal, key: impl Into<String>, on: bool) -> El {
    let line = row().key(key.into()).w_full().min_h(ROW_TWO_H).py(6.0).px(ROW_PAD).gap(ROW_PAD).center_y().radius(ROW_RADIUS);
    if on { line.fill(lit(p)) } else { line.hover(p.hover) }
}

/// A row's words: they take the room the row's other parts leave and fade where they run out.
pub fn words(p: &Pal, label: impl Into<String>, on: bool) -> El {
    text(label.into()).font(if on { ROW_ON } else { ROW }).color(p.text).grow(1.0).shrink().min_w(0.0).truncate_fade()
}

/// What trails a row's words: a size, a price. `on` draws it in medium weight with the words.
pub fn meta(p: &Pal, label: impl Into<String>, on: bool) -> El {
    text(label.into()).font(if on { META_ON } else { META }).color(p.faint)
}

/// The check at the end of the chosen row.
pub fn check(p: &Pal) -> El {
    icon(&CHECK, ICON).color(p.text)
}

/// A section heading: 8 pt in, 8 above and 4 below.
pub fn title(p: &Pal, label: impl Into<String>) -> El {
    let label = label.into();
    row().key(["board-title-", label.as_str()].concat()).w_full().px(8.0).pt(8.0).pb(4.0).child(
        text(label).font(TITLE).color(p.faint).shrink().min_w(0.0).truncate_fade(),
    )
}

/// A rule between two groups of rows, 4 pt above and below.
pub fn separator(p: &Pal) -> El {
    el().key("board-rule").w_full().h(1.0).my(4.0).fill(p.border_muted)
}

/// The search field's frame: the glass, then `field` ([`super::search_field`]). 32 pt high with
/// a 1 pt border, on the page's fill.
pub fn search(p: &Pal, key: impl Into<String>, field: El) -> El {
    row()
        .key(key.into())
        .w_full()
        .h(ROW_H)
        .px(11.0)
        .gap(8.0)
        .center_y()
        .radius(ROW_RADIUS)
        .fill(p.bg_base)
        .border(1.0, p.border)
        .child(icon(&SEARCH, ICON).color(p.muted))
        .child(field)
}

/// One key of a keyboard hint: at least 20 by 18, a 1 pt border, 4 pt corners.
pub fn key_cap(p: &Pal, label: impl Into<String>) -> El {
    row().min_w(20.0).h(18.0).px(5.0).center().radius(4.0).border(1.0, p.border).child(text(label.into()).font(TITLE).color(p.muted))
}

/// A keyboard hint at the end of a row: its keys 4 pt apart.
pub fn keys(p: &Pal, labels: &[&str]) -> El {
    row().key("board-keys").gap(4.0).center_y().children(labels.iter().map(|label| key_cap(p, *label)))
}

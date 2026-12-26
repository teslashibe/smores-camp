//! The composer box's look, as the composer boards draw it: a white box with one hairline edge
//! and no shadow, a 56 tall editor over a 48 tall bar, and 32 square controls 16 apart.

use rune::{Color, El, Icon, Spring, TextStyle, el};

use crate::focus::FocusExt;
use crate::palette::Pal;

/// The room the box's hairline takes inside it on the boards. A border here takes none, so the
/// box pads by it.
pub(super) const EDGE: f32 = 1.0;
/// The editor's least height, its padding included.
pub(super) const EDITOR_MIN_H: f32 = 56.0;
/// The bar under the editor.
pub const BAR_H: f32 = 48.0;
/// The add button, the mic and Send.
pub const CONTROL: f32 = 32.0;
/// Between two things in the bar.
pub const BAR_GAP: f32 = 16.0;
/// From the box's edge to the bar's first thing, and to the editor's text.
pub(super) const BAR_LEAD: f32 = 16.0;
/// From Send to the box's edge.
pub(super) const BAR_TAIL: f32 = 8.0;

/// Send's arrow, the boards' `arrow-up`.
pub static SEND_ARROW: Icon = Icon {
    name: "composer-send",
    view: 24.0,
    body: r#"<path d="M12 19V5M6 11l6-6 6 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};

/// The box's fill: the boards' white, the first layer in a dark theme.
pub fn box_fill(p: &Pal) -> Color {
    p.layer1
}

/// The prompt's text: 14 on a 20 line, as the boards set it. Easier reading keeps its own size.
pub(super) fn prompt_font(dark: bool) -> TextStyle {
    if opencode_ui::readability::active() {
        return crate::style::bubble_font(dark);
    }
    TextStyle::new(14.0, 400.0).lh(20.0)
}

/// What Send's glyph is drawn in.
pub fn send_ink(p: &Pal) -> Color {
    p.text
}

/// Send's tile: the 6% wash under the text colour. With nothing to send it looks the same, as
/// the boards draw an empty composer, and is neither pressable nor a Tab stop.
pub(super) fn send_tile(p: &Pal, live: bool) -> El {
    let tile = el()
        .key("submit")
        .role("button")
        .size(CONTROL, CONTROL)
        .radius(6.0)
        .center()
        .fill(p.look.as_ref().map_or(p.layer2, |look| look.tint))
        .motion(Spring::NONE)
        .motion_intent(rune::MotionIntent::CUT);
    if !live {
        return opencode_ui::widgets::not_allowed(tile.disabled(true).focusable(false), true);
    }
    tile.hover(p.hover).press(p.pressed).focus_default(p)
}

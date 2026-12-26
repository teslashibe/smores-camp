//! The Sessions list's View options button and the popover it opens (`view_options.rs`,
//! `DesktopSidebar`): Group by, Sort by, what the list shows, Mark all as read and Reset filters.
//! The rest of the menu the button opened before (`list_options.rs`: Show on row, Actions, Open
//! project) opens under it by the List options command.

use opencode_i18n::t;
use opencode_kernel::{CommandEntry, KernelBuilder};
use opencode_ui::focus::FocusExt;
use opencode_ui::palette::Pal;
use rune::{Color, El, Tx, el, icon};

use crate::App;
use crate::view::sidebar::camp;

#[path = "list_options.rs"]
mod list_options;
#[path = "view_options.rs"]
mod view_options;

pub(crate) const ANCHOR: &str = "navigation-view";

pub(super) fn register(builder: &mut KernelBuilder<App>) {
    view_options::register(builder);
    builder.add_command(
        CommandEntry::<App>::from_key("navigation.listOptions", opencode_i18n::key!("rune.camp.squad.listOptions"), crate::commands::order::LIST_OPTIONS, list_options::open)
            .when(anchor_shown),
    );
}

/// Whether the button is on screen: the sidebar shows (not hidden, not under Settings, the
/// window wide enough). View options shuts once it isn't, and List options opens only while it is.
pub(crate) fn anchor_shown(s: &App) -> bool {
    s.sidebar_shown_w() > 0.0
}

/// Whether View options or List options is open under the button.
pub(crate) fn menu_open(s: &App) -> bool {
    view_options::is_open(s) || s.popup.open_at(ANCHOR)
}

/// Sliders icon button opening View options. On a section header the header doesn't light up too.
pub fn button(s: &App, p: &Pal) -> El {
    revealed_button(s, p).hover_alone()
}

/// [`button`] for a header that shows it only while hovered (`group_opacity`): the header stays
/// hovered under it, so the button doesn't vanish when the pointer reaches it.
pub fn revealed_button(s: &App, p: &Pal) -> El {
    let open = menu_open(s);
    el()
        .key(ANCHOR)
        .role("button")
        .label_static(t!("sidebar.view.options"))
        .help(t!("sidebar.view.options"))
        .expanded(open)
        .size(24.0, 24.0)
        .radius(camp::RADIUS)
        .pl(camp::HEAD_GLYPH_IN)
        .center()
        .focus_inset(p)
        // `.oc-sh .oc-ib.on`: lit with strong ink while its popover (or List options) is open.
        .fill(if open { p.layer3 } else { Color::TRANSPARENT })
        .hover(if open { p.layer3 } else { p.hover })
        .press(p.pressed)
        .on_press(view_options::toggle)
        // 15 pt: the sliders glyph then spans the same width as the rows' 14 pt activity ring.
        .child(icon(&camp::VIEW_OPTIONS, 16.0).color(if open { p.text } else { p.muted }))
}

/// Opens View options under its button: a forced screen's stage.
pub(crate) fn open_menu(s: &mut App, tx: &mut Tx) {
    if !view_options::is_open(s) {
        view_options::toggle(s, tx);
    }
}

pub mod add_menu;
pub mod app_menu;
pub mod menubar;
pub mod permissions_menu;
pub mod popover;
pub mod popup;
pub mod row_menu;

use rune::{El, Tx};

use crate::App;

/// Whether `key`, the control a drawn menu hangs from, shows in the window. A menu whose control
/// went (another page took the window, its row left the list) closes, as a tip does
/// (`plugin_host/ui/tips.rs`), so its press-catcher and the keys it holds go with it.
pub(crate) fn anchor_shows(key: &str) -> bool {
    let Some((w, h)) = rune::memo::window_size() else { return true };
    rune::memo::window_layout_with(key, move |rect| opencode_ui::popover::tip::on_screen(rect, [w, h])).unwrap_or(false)
}

/// What a menu draws instead of itself the frame its control is gone: a marker that runs `close`
/// as it mounts, so focus stays where the page that took the window put it.
pub(crate) fn closer(key: &'static str, close: fn(&mut App, &mut Tx)) -> El {
    rune::el().key(key).role("none").absolute(0.0, 0.0).on_mount(move |s: &mut App, tx: &mut Tx| close(s, tx))
}

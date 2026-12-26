//! DesktopSidebar and DesktopSquad: `session-view-options` (the sidebar's view options open) and
//! `session-squad` ("Find 40 dental clinics in Austin" with its squad pane open).

use rune::Tx;

use super::{CAMP_APP, Screen, sidebar_shown};
use crate::{App, Route};

/// Opens the squad's session in place of "Update the pricing page".
const SQUAD: &str = include_str!("../../../assets/camp-screens/squad.json");
/// The plugin that draws the squad pane, and the pane's key in a session's side region.
const SQUAD_PLUGIN: &str = "smore-openwork";
const SQUAD_PANEL: &str = "smore-openwork:squad";
/// The board's squad pane: 380 wide.
const SQUAD_W: f32 = 380.0;
/// The board's sample count in the squad's timeline line: 27 of 40 clinics found.
const SAMPLE_FOUND: (u32, u32) = (27, 40);

pub(super) const SCREENS: &[Screen] = &[
    Screen { name: "session-view-options", fixture: &[CAMP_APP], stage: view_options },
    // pagekind: the squad's session has no changed file, so its header draws no button for one.
    Screen { name: "session-squad", fixture: &[CAMP_APP, SQUAD, super::leader::NO_DIFFS], stage: squad },
];

fn view_options(s: &mut App, tx: &mut Tx) -> bool {
    if !sidebar_shown(s) {
        return false;
    }
    crate::shell::navigation::customize::open_menu(s, tx);
    true
}

/// Opens the squad pane, then, once its region is laid out, gives it the board's width. Both stay
/// in memory: the width as the plugin's `Layout.ResizeSide` would set it, which the host does not
/// do yet from a panel's own width, and the sample count only this screen shows.
fn squad(s: &mut App, tx: &mut Tx) -> bool {
    let Route::Session { id, .. } = (*s.route).clone() else { return false };
    if s.find_panel(SQUAD_PLUGIN).is_none() {
        return false;
    }
    if s.tab_state(s.panel_root(&id), SQUAD_PANEL) != 3 {
        s.show_pane_tab(tx, |s| s.show_side_tab(&id, SQUAD_PANEL, None));
        return false;
    }
    let laid_w = s.kernel.slots.get(&crate::panels::SIDE).laid_w.get();
    if laid_w <= 0.0 {
        return false;
    }
    let max_chat = s.chat_width_max(laid_w);
    let chat_w = (s.session_row_available(laid_w) - SQUAD_W).clamp(crate::panels::width::SESSION_MIN_W.min(max_chat), max_chat);
    crate::panels::session_side_mut(s, &id).session_width = Some(chat_w);
    s.kernel.slots.insert(&crate::session::timeline::squad::SAMPLE, Some(SAMPLE_FOUND));
    tx.instant();
    true
}

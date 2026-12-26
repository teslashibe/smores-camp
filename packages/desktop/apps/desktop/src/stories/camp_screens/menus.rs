//! DesktopAttach, DesktopSessionMenu and DesktopPermissions: `attach` (the composer's add menu
//! open), `session-menu` (the open session's row menu in the sidebar) and `permissions` (the
//! composer's permissions menu open over its chip).

use rune::Tx;

use super::{CAMP_APP, Screen, sidebar_shown};
use crate::add_menu::MenuEvent;
use crate::shell::menus::permissions_menu;
use crate::{App, Route};

/// The session menu board's sidebar lists no team members under a session that has them.
const SESSION_MENU: &str = include_str!("../../../assets/camp-screens/session-menu.json");

pub(super) const SCREENS: &[Screen] = &[
    Screen { name: "attach", fixture: &[CAMP_APP], stage: attach },
    Screen { name: "session-menu", fixture: &[CAMP_APP, SESSION_MENU], stage: session_menu },
    Screen { name: "permissions", fixture: &[CAMP_APP], stage: permissions },
];

fn attach(s: &mut App, tx: &mut Tx) -> bool {
    s.add_menu(MenuEvent::Opened { keyboard: false }, tx);
    true
}

fn session_menu(s: &mut App, tx: &mut Tx) -> bool {
    let Route::Session { id, .. } = (*s.route).clone() else { return false };
    if !sidebar_shown(s) {
        return false;
    }
    crate::shell::navigation::row_actions::open_menu_under_row(s, &id, tx);
    true
}

fn permissions(s: &mut App, tx: &mut Tx) -> bool {
    s.permissions_menu(permissions_menu::Event::Opened { keyboard: false }, tx)
}

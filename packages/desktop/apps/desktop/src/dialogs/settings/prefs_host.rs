//! setprefs: what Settings › Preferences reads from the rest of the app. Its Permissions row
//! shows and sets the composer's permission mode ([`crate::session::composer::permissions`]), and
//! a forced screen (`--openwork-screen`) draws its board's sample and changes nothing.

use opencode_i18n::t;

use crate::App;
use crate::session::composer::permissions::{PermissionMode, mode_face, stored_mode, store_mode};

/// The modes in the order the composer's menu lists them.
const MODES: [PermissionMode; 2] = [PermissionMode::AskFirst, PermissionMode::FullAccess];

/// A mode's id in the row's choices.
fn id(mode: PermissionMode) -> &'static str {
    match mode {
        PermissionMode::AskFirst => "ask-first",
        PermissionMode::AcceptEdits => "accept-edits",
        PermissionMode::Auto => "auto",
        PermissionMode::Plan => "plan",
        PermissionMode::FullAccess => "full-access",
    }
}

/// The row's choices: the default first, named "<mode> (Default)", then the rest in menu order.
pub(super) fn permission_modes() -> Vec<(String, String)> {
    let default = PermissionMode::AskFirst;
    std::iter::once(default)
        .chain(MODES.into_iter().filter(|mode| *mode != default))
        .map(|mode| {
            let label = mode_face(mode).label;
            (id(mode).to_owned(), if mode == default { t!("rune.camp.setprefs.permissions.default", mode = label) } else { label.to_owned() })
        })
        .collect()
}

pub(super) fn permission_mode(app: &App) -> &'static str {
    id(stored_mode(app))
}

/// Saves the picked mode as the composer saves it; a forced screen saves nothing. Full access
/// also answers the requests already waiting, as the Auto-accept switch it replaces did: their
/// cards hide once Full access is on, so leaving them would strand the session.
pub(super) fn set_permission_mode(app: &mut App, picked: &str) {
    if board_sample() {
        return;
    }
    if let Some(mode) = MODES.into_iter().find(|mode| id(*mode) == picked) {
        store_mode(app, mode);
        app.set_auto_accept(mode == PermissionMode::FullAccess);
        crate::session::composer::permissions::hold_in_session(app);
    }
}

/// Whether this run draws a design board. The web app has none.
pub(super) fn board_sample() -> bool {
    #[cfg(not(target_arch = "wasm32"))]
    {
        crate::stories::camp_screens::forced()
    }
    #[cfg(target_arch = "wasm32")]
    {
        false
    }
}

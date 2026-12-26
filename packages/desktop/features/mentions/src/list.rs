//! What the popovers and palettes share: the search field, the highlight that follows a query,
//! arrow-key stepping, and the server's `{ data: [..] }` lists.

use opencode_kit::model::SessionInfo;
use opencode_search::query::upsert_latest;
use opencode_ui::palette::Pal;
use opencode_ui::popover::{composer_search_row, composer_search_shell};
use rune::{El, TextEdit, Tx};

use crate::MentionsHost;

pub use opencode_ui::popover::{
    Highlight, composer_boundary as boundary, composer_data_list as data_list, composer_max_height as max_height, cycle,
};

/// The search field over the commands menu and the history list (`editor.tsx:1293, 1360`):
/// `px-2 py-1` round a 13/20 line in `text-base`, its placeholder `text-faint`, no border.
pub fn suggest_search<H: MentionsHost + 'static>(p: &Pal, edit: &TextEdit, label: &str, placeholder: &str) -> El {
    composer_search_row(
        composer_search_shell(p, edit, label, placeholder, false, None)
            .on_edit(|s: &mut H| s.suggest_search_mut())
            .on_input_change(|s: &mut H, tx: &mut Tx| s.suggest_query(tx))
            .on_input_key(|s: &mut H, ev, tx| s.suggest_key(ev, tx)),
    )
}

/// Merges `incoming` sessions into `into` in place, replacing matching ids.
pub fn upsert_sessions(into: &mut Vec<SessionInfo>, incoming: Vec<SessionInfo>) {
    upsert_latest(into, incoming, |s| s.id.clone(), |s| s.updated);
}

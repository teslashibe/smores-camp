//! DesktopCommands and DesktopMentions: `commands` ("/" typed, the commands list open) and
//! `mentions` ("Compare this with @" typed, the fixture's `files` listed).
//!
//! The commands list shows the nine app commands the board draws, offered by the sample session
//! or not, and no other: the app lists them in place of its own for this run
//! ([`commands_board`]), and the list builds its rows from them as it does live, with the board's
//! words. Live, the list shows the commands the app has, those nine first with the same words.

use rune::Tx;

use super::{CAMP_APP, Screen};
use crate::App;

pub(super) const SCREENS: &[Screen] = &[
    Screen { name: "commands", fixture: &[CAMP_APP], stage: commands },
    Screen { name: "mentions", fixture: &[CAMP_APP], stage: mentions },
];

/// Whether the `commands` screen shows: the app's `/` commands are then the nine its board
/// draws (`session::composer::slash`, `builtin_slash_commands`).
pub(crate) fn commands_board() -> bool {
    super::requested().is_some_and(|screen| screen.name == "commands")
}

fn commands(s: &mut App, tx: &mut Tx) -> bool {
    s.open_commands(tx);
    true
}

fn mentions(s: &mut App, tx: &mut Tx) -> bool {
    if !s.focus_composer(tx) {
        return false;
    }
    s.composer.insert("Compare this with ");
    s.open_context(tx);
    true
}

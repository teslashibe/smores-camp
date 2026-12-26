//! DesktopTerminal: `session-terminal`, "Update the pricing page" with a terminal open. A fixture
//! run starts no shell: the terminal shows the fixture's `terminal.lines` and echoes what's typed.
//!
//! `terminal.json` lays the board's lines over the app fixture's, with the board's colours as
//! words the terminal turns into its escapes in the theme the window shows (`{muted}` the path,
//! `{accent}` the prompt's mark, `{success}` "Ready", `{underline}` the address, `{/}` plain), and
//! a steady block cursor (`ESC [2 q`), as the board draws it lit.

use rune::Tx;

use super::{CAMP_APP, Screen, plugin_command};
use crate::App;

const TERMINAL: &str = include_str!("../../../assets/camp-screens/terminal.json");

pub(super) const SCREENS: &[Screen] = &[Screen { name: "session-terminal", fixture: &[CAMP_APP, TERMINAL], stage: terminal }];

fn terminal(s: &mut App, tx: &mut Tx) -> bool {
    plugin_command(s, "terminal.new", tx)
}

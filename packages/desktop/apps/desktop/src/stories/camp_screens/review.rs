//! DesktopReview: `session-review`, "Update the pricing page" with the review pane open on the
//! fixture's `diffs` (pricing.html, +6 −6).

use rune::Tx;

use super::{CAMP_APP, Screen, plugin_command};
use crate::App;

pub(super) const SCREENS: &[Screen] = &[Screen { name: "session-review", fixture: &[CAMP_APP], stage: review }];

fn review(s: &mut App, tx: &mut Tx) -> bool {
    plugin_command(s, "review.open", tx)
}

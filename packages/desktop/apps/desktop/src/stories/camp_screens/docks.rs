//! DesktopQuestion and DesktopPermission: `session-question` ("Add yearly plans to the pricing
//! page" with its question dock) and `session-permission` ("Make the January invoices" with its
//! permission dock). Both asks come from the fixture's `status_events`, so every session screen
//! lists the two sessions under Needs you; these two only open the session that asked.
//!
//! The board shows the first question's first answer chosen. A real question starts with none
//! chosen, so `session-question` picks it in the dock's state, in memory.
//!
//! Three more names check that the docks keep their layout with other asks: `session-question-many`
//! (one question with eight answers, one of them long), `session-question-one` (a question with a
//! single answer, then one with none) and `session-permission-long` (a long command with no
//! Allow always). They show nothing chosen, as a real question arrives.

use rune::Tx;
use session_view::dock::DockHost as _;

use super::{CAMP_APP, Screen, at_rest};
use crate::App;

const QUESTION: &str = include_str!("../../../assets/camp-screens/question.json");
const PERMISSION: &str = include_str!("../../../assets/camp-screens/permission.json");
const QUESTION_MANY: &str = include_str!("../../../assets/camp-screens/question-many.json");
const QUESTION_ONE: &str = include_str!("../../../assets/camp-screens/question-one.json");
const PERMISSION_LONG: &str = include_str!("../../../assets/camp-screens/permission-long.json");

pub(super) const SCREENS: &[Screen] = &[
    // pagekind: neither session has a changed file, so its header draws no button for one.
    Screen { name: "session-question", fixture: &[CAMP_APP, QUESTION, super::leader::NO_DIFFS], stage: first_answer_chosen },
    Screen { name: "session-permission", fixture: &[CAMP_APP, PERMISSION, super::leader::NO_DIFFS], stage: at_rest },
    Screen { name: "session-question-many", fixture: &[CAMP_APP, QUESTION_MANY, super::leader::NO_DIFFS], stage: at_rest },
    Screen { name: "session-question-one", fixture: &[CAMP_APP, QUESTION_ONE, super::leader::NO_DIFFS], stage: at_rest },
    Screen { name: "session-permission-long", fixture: &[CAMP_APP, PERMISSION_LONG, super::leader::NO_DIFFS], stage: at_rest },
];

/// Chooses the first answer of the question on screen, as the board draws it. `false` until the
/// fixture's question has arrived.
fn first_answer_chosen(s: &mut App, _: &mut Tx) -> bool {
    let Some(form) = session_view::dock::question::asking(s) else { return false };
    if let Some(field) = form.fields.first()
        && let Some(first) = field.options.first()
    {
        s.dock_mut().picks.insert(format!("{}/{}", form.id, field.key), vec![first.value.clone()]);
    }
    true
}

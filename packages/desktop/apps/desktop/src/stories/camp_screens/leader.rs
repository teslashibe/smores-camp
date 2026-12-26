//! DesktopFirst, DesktopLeader, DesktopFirstAsk and DesktopFirstAnswer: the camp leader's chat,
//! empty (`leader`), with work passed to Scout and Hoot (`leader-passing`), and a first ask and
//! its answer on the free models (`leader-ask-no-account`, `leader-answer-no-account`). Each is
//! the leader's session at rest with an empty composer, marked as the camp leader's page here
//! and not in its fixture.
//!
//! The first-open boards (the three tour steps and the three Google steps) and the older
//! signed-out name stand on the same empty leader session on the free model: the plugin draws
//! its part over or inside it.

use opencode_plugin_spec::SessionOwnerSpec;
use rune::Tx;

use super::{LEADER, Screen};
use crate::App;
use crate::plugin_host::services::session::owners;

const PASSING: &str = include_str!("../../../assets/camp-screens/leader-passing.json");
const ASK: &str = include_str!("../../../assets/camp-screens/leader-ask.json");
const ANSWER: &str = include_str!("../../../assets/camp-screens/leader-answer.json");
/// The leader's session on the free model, as a signed-out camp has it.
const FREE: &str = include_str!("../../../assets/camp-screens/leader-free.json");

/// A layer for a session board whose header draws no "N files changed" button (DesktopSquad and
/// the two out of credits boards): the app fixture's one changed file belongs to "Update the
/// pricing page", and a fixture answers for whichever session is open.
pub(super) const NO_DIFFS: &str = include_str!("../../../assets/camp-screens/no-diffs.json");

/// The camp leader's session in the camp fixtures.
const LEADER_SESSION: &str = "ses_camp0030aaaaaaaaaaaaaaaa";

pub(super) const SCREENS: &[Screen] = &[
    Screen { name: "leader", fixture: &[LEADER], stage: leader },
    Screen { name: "leader-passing", fixture: &[LEADER, PASSING], stage: leader },
    Screen { name: "leader-ask-no-account", fixture: &[LEADER, ASK], stage: leader },
    Screen { name: "leader-answer-no-account", fixture: &[LEADER, ANSWER], stage: leader },
    Screen { name: "done-no-account", fixture: &[LEADER, FREE], stage: leader },
    Screen { name: "tour-leader", fixture: &[LEADER, FREE], stage: leader },
    Screen { name: "tour-team", fixture: &[LEADER, FREE], stage: leader },
    Screen { name: "tour-home", fixture: &[LEADER, FREE], stage: leader },
    Screen { name: "google", fixture: &[LEADER, FREE], stage: leader },
    Screen { name: "google-waiting", fixture: &[LEADER, FREE], stage: leader },
    Screen { name: "google-done", fixture: &[LEADER, FREE], stage: leader },
];

/// The stage of a screen that is the camp leader's page: the fixture's leader session, marked as
/// the app marks it live.
pub(super) fn leader(s: &mut App, _: &mut Tx) -> bool {
    let spec = SessionOwnerSpec { kind: Some(owners::OwnerKind::Leader.name().to_owned()), icon: Some("face:deer".to_owned()), ..Default::default() };
    owners::set_owner(s, owners::HOST, None, LEADER_SESSION.to_owned(), Some(spec));
    true
}

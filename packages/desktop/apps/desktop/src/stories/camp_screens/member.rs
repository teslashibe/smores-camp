//! DesktopTeamMember, DesktopAddDone and DesktopFirstFile: Scout's page after the morning run
//! (`member-scout`), Juniper's empty page just after joining (`member-added`), and the leader's
//! chat with a saved file (`leader-file`). Each is that session at rest, marked as that person's
//! page here and not in its fixture.

use opencode_plugin_spec::SessionOwnerSpec;
use rune::Tx;

use super::{LEADER, Screen, leader};
use crate::App;
use crate::plugin_host::services::session::owners;

const SCOUT: &str = include_str!("../../../assets/camp-screens/member-scout.json");
const ADDED: &str = include_str!("../../../assets/camp-screens/member-added.json");
const FILE: &str = include_str!("../../../assets/camp-screens/leader-file.json");

pub(super) const SCREENS: &[Screen] = &[
    Screen { name: "member-scout", fixture: &[LEADER, SCOUT, super::AUTO_EXAMPLE], stage: scout },
    Screen { name: "member-added", fixture: &[LEADER, ADDED], stage: juniper },
    Screen { name: "leader-file", fixture: &[LEADER, FILE], stage: leader::leader },
];

/// One team member's page as the boards draw it: the face, the role, when the next job runs
/// and, for a member with no message yet, the first line of the empty page.
struct Member {
    session: &'static str,
    face: &'static str,
    role: &'static str,
    schedule: &'static str,
    starts: Option<&'static str>,
}

fn member(s: &mut App, tx: &mut Tx, member: &Member) -> bool {
    leader::leader(s, tx);
    let spec = SessionOwnerSpec {
        kind: Some(owners::OwnerKind::Member.name().to_owned()),
        icon: Some(member.face.to_owned()),
        badge: Some(member.role.to_owned()),
        note: Some(member.schedule.to_owned()),
        empty_title: member.starts.map(str::to_owned),
        ..Default::default()
    };
    owners::set_owner(s, owners::HOST, None, member.session.to_owned(), Some(spec));
    true
}

fn scout(s: &mut App, tx: &mut Tx) -> bool {
    member(s, tx, &Member { session: "ses_camp0031aaaaaaaaaaaaaaaa", face: "face:fox", role: "Assistant", schedule: "Every weekday at 7:30 am", starts: None })
}

fn juniper(s: &mut App, tx: &mut Tx) -> bool {
    member(s, tx, &Member { session: "ses_camp0033aaaaaaaaaaaaaaaa", face: "face:bird", role: "Weekly update", schedule: "Fridays at 4:00 pm", starts: Some("Juniper starts Friday at 4:00 pm") })
}

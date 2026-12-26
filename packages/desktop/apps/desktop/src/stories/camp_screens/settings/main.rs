//! The setprefs package's Settings screens: Preferences (`settings-general`, DesktopSettingsPrefs),
//! Appearance (`settings-appearance`, DesktopSettingsLook), Notifications
//! (`settings-notifications`, DesktopSettingsNotes) and Shortcuts (`settings-shortcuts`,
//! DesktopSettingsKeys). Where a board draws a value a new install does not have, the stage sets
//! it in memory (a forced screen saves nothing), or the page shows the board's while it draws one
//! (`SettingsHost::board_sample`): Colour scheme's System, which the window's scheme would follow.

use super::super::{CAMP_APP, Screen, settings_page};
use super::VALUES;
use crate::App;

pub(in crate::stories::camp_screens) const SCREENS: &[Screen] = &[
    Screen { name: "settings-appearance", fixture: &[CAMP_APP, VALUES], stage: |s, _| settings_page(s, "appearance") },
    Screen { name: "settings-general", fixture: &[CAMP_APP, VALUES], stage: |s, _| prefs(s) },
    Screen { name: "settings-notifications", fixture: &[CAMP_APP, VALUES], stage: |s, _| settings_page(s, "notifications") },
    Screen { name: "settings-shortcuts", fixture: &[CAMP_APP, VALUES], stage: |s, _| settings_page(s, "shortcuts") },
];

/// The board's Follow-ups: Queue, where a new install steers.
fn prefs(s: &mut App) -> bool {
    s.settings.follow_up = crate::settings::FollowUp::Queue;
    settings_page(s, "general")
}

//! DesktopSettingsServer, DesktopSettingsLab and DesktopSettingsAbout: Settings on Server,
//! Experimental and About. A forced screen draws the boards' samples
//! (`SettingsHost::board_sample`: the Europe line, New question screen on, Version 1.0.0 and "You
//! have the latest version"), which a live window never shows.

use super::super::{CAMP_APP, Screen, settings_page};
use super::VALUES;

pub(in crate::stories::camp_screens) const SCREENS: &[Screen] = &[
    Screen { name: "settings-servers", fixture: &[CAMP_APP, VALUES], stage: |s, _| settings_page(s, "servers") },
    Screen { name: "settings-experimental", fixture: &[CAMP_APP, VALUES], stage: |s, _| settings_page(s, "experimental") },
    Screen { name: "settings-about", fixture: &[CAMP_APP, VALUES], stage: |s, _| settings_page(s, "about") },
];

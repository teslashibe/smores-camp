//! DesktopSettingsExt, DesktopSettingsProjects and DesktopSettingsTrees: Settings on Extensions
//! (the board's one plugin, from this file's own fixture layer, held in memory in place of the
//! app's own and the server's), Folders (the fixture's `projects`: S’mores and Larkfield site)
//! and Worktrees.

use super::super::{CAMP_APP, Screen, settings_page};
use super::VALUES;
use crate::App;
use crate::settings::pages::extensions::Sample;

/// The board's plugin: S’mores Camp, built in.
const EXTENSIONS: &str = include_str!("../../../../assets/camp-screens/settings-extensions.json");

pub(in crate::stories::camp_screens) const SCREENS: &[Screen] = &[
    Screen { name: "settings-extensions", fixture: &[CAMP_APP, VALUES, EXTENSIONS], stage: |s, _| extensions_page(s) },
    Screen { name: "settings-projects", fixture: &[CAMP_APP, VALUES], stage: |s, _| settings_page(s, "projects") },
    Screen { name: "settings-worktrees", fixture: &[CAMP_APP, VALUES], stage: |s, _| settings_page(s, "worktrees") },
];

/// Extensions over the fixture's plugin rows (`extensions.plugins`), which stay in memory.
fn extensions_page(s: &mut App) -> bool {
    let rows = s.fixture_run.fixture["extensions"]["plugins"].as_array().map(|list| {
        list.iter()
            .map(|x| Sample {
                name: x["name"].as_str().unwrap_or_default().to_owned(),
                line: x["line"].as_str().unwrap_or_default().to_owned(),
                built_in: x["builtIn"].as_bool().unwrap_or(false),
            })
            .collect()
    });
    s.kernel.slots.get_mut(&crate::settings::SETTINGS_PAGES).extensions.sample = rows;
    settings_page(s, "extensions")
}

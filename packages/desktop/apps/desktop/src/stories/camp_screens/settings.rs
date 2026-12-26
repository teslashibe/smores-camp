//! DesktopSettings: `settings-providers`, Settings on its Platforms page. Its rows are the
//! board's, from the `platforms` of its own fixture layer, listed as the Camp plugin would list
//! them (`Layout.SetPlatforms`) and held in memory. The other Settings pages are in `settings/`,
//! one file a package.
//!
//! Every Settings screen lays `VALUES` over the app fixture: its `settings` are the values the
//! Settings boards draw where they differ from a new install's (every notification on, one side
//! panel state for every session). They are set in memory and never saved.

use super::{CAMP_APP, Screen, settings_page};
use crate::App;

pub(super) const VALUES: &str = include_str!("../../../assets/camp-screens/settings-values.json");
/// The board's platforms: four connected, seven to add.
const PLATFORMS: &str = include_str!("../../../assets/camp-screens/settings-platforms.json");
/// The plugin whose icons the sample rows' marks are.
const CAMP_PLUGIN: &str = "smore-openwork";

pub(super) mod main;
pub(super) mod system;
pub(super) mod work;

pub(super) const SCREENS: &[Screen] = &[Screen { name: "settings-providers", fixture: &[CAMP_APP, VALUES, PLATFORMS], stage: |s, _| platforms_page(s) }];

fn platforms_page(s: &mut App) -> bool {
    let rows = s.fixture_run.fixture["platforms"].clone();
    if rows.is_array() {
        crate::plugin_host::services::platforms::set_sample(s, CAMP_PLUGIN, &rows);
    }
    settings_page(s, "providers")
}

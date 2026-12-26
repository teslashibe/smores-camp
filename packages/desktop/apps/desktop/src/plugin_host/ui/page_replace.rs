//! `SettingsPageSpec.replaces` (contract 1.24): the host settings page a plugin's page takes the
//! rail's row of. Settings (`features/settings/src/pages/replace.rs`) decides what the row does.

use crate::App;

/// The id of the host page the plugin page under `key` replaces, when it names one.
pub fn settings_page_replaces(app: &App, key: &str) -> Option<String> {
    rune::Tracked::untracked(&app.plugins).listed().find_map(|(_, plugin)| {
        let contribs = plugin.half.contribs.borrow();
        let page = contribs.settings_pages.iter().find(|page| page.key == key)?;
        page.spec.replaces.clone().filter(|id| !id.is_empty())
    })
}

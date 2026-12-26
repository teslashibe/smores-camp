//! The order of the Settings rail's own rows ([`rail`]). Preferences' Layout row, which picked
//! Tabs or Sidebar here with cards, is a select on that page now (`general.rs`).

use opencode_i18n::t;

use super::{Page, replace};
use crate::host::PluginPageMeta;

/// The Settings rail as the boards list it, a group a line: a host page by its id, or a
/// plugin's page by the end of its key (`<plugin>.<name>`), listed while a plugin adds it. A
/// plugin page's row reads as the plugin titles it unless the table gives the words.
const RAIL: &[&[(&str, Option<opencode_i18n::Key>)]] = &[
    &[("general", None), ("appearance", None), ("notifications", None), ("shortcuts", None)],
    &[
        ("account", Some(opencode_i18n::key!("rune.camp.setshell.rail.account"))),
        ("providers", None),
        ("models", None),
        ("extensions", None),
        ("projects", None),
        ("workspaces", None),
        ("servers", None),
        ("pairing", None),
    ],
    &[("experimental", None), ("about", None)],
];

/// One row of the rail.
pub(crate) struct RailRow {
    /// The page it opens.
    pub page: Page,
    pub label: String,
    /// The host page a plugin's page stands in for: the row is lit on that page too.
    pub stands_for: Option<Page>,
}

impl RailRow {
    /// The row is the open page's.
    pub(crate) fn shows(&self, open: &Page) -> bool {
        &self.page == open || self.stands_for.as_ref() == Some(open)
    }
}

/// The rail's groups ([`RAIL`]). Every other page (a plugin's own that the boards don't list,
/// Roles, Secrets) stays in settings search and opens by its id, and has no row here.
pub(crate) fn rail(plugin_pages: &[PluginPageMeta], multiple_servers: bool) -> Vec<Vec<RailRow>> {
    let row = |(name, words): &(&str, Option<opencode_i18n::Key>)| -> Option<RailRow> {
        let words = words.map(|key| opencode_i18n::I18N.text(key).to_owned());
        let page = Page::parse(name);
        if !matches!(page, Page::Plugin(_)) {
            if let Some(meta) = replace::of(plugin_pages, page.id()) {
                return Some(RailRow { page: Page::Plugin(meta.id.clone()), label: words.unwrap_or_else(|| meta.title.clone()), stands_for: Some(page) });
            }
            let label = if page == Page::Servers && multiple_servers { t!("settings.tab.servers") } else { page.tab_label() };
            return Some(RailRow { page, label: words.unwrap_or_else(|| label.to_owned()), stands_for: None });
        }
        let meta = plugin_pages.iter().find(|p| replace::host_page(p).is_none() && (p.id == *name || p.id.rsplit('.').next() == Some(*name)))?;
        Some(RailRow { page: Page::Plugin(meta.id.clone()), label: words.unwrap_or_else(|| meta.title.clone()), stands_for: None })
    };
    RAIL.iter().map(|group| group.iter().filter_map(row).collect::<Vec<_>>()).filter(|group| !group.is_empty()).collect()
}

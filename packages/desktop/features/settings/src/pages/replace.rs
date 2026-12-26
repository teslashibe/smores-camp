//! A plugin's page in a host page's place (`SettingsPageSpec.replaces`): the rail's row for the
//! host page opens the plugin's page. The host page stays what its own id opens
//! (`Layout.OpenSettings("models")`, a search result, a command), so the plugin's page can link
//! to it; the rail's row is lit on both.

use super::Page;
use crate::host::PluginPageMeta;

/// The plugin page that takes host page `id`'s row, when one does. Only the app's own pages
/// can be replaced, and the first plugin to name one keeps it.
pub(crate) fn of<'a>(plugin_pages: &'a [PluginPageMeta], id: &str) -> Option<&'a PluginPageMeta> {
    plugin_pages.iter().find(|p| host_page(p).is_some_and(|page| page.id() == id))
}

/// The host page `meta` replaces.
pub(crate) fn host_page(meta: &PluginPageMeta) -> Option<Page> {
    let page = Page::parse(meta.replaces.as_deref().filter(|id| !id.is_empty())?);
    (!matches!(page, Page::Plugin(_) | Page::Project(..))).then_some(page)
}

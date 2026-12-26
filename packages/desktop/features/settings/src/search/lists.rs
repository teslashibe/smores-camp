//! What the server lists by name, each an entry: the MCPs, plugins and skills Settings ›
//! Extensions shows and the worktrees Settings › Worktrees shows, so a search for a name opens
//! its page on its tab. Read from what the pages last read; [`ask`] asks for it when a visit's
//! search starts.

use std::hash::{DefaultHasher, Hash, Hasher};

use opencode_i18n::t;

use super::{Entry, entry};
use crate::host::SettingsHost;
use crate::pages::{ExtensionsTab, Page, extensions, worktrees};

/// One listed name: its tab on Extensions (none for a worktree), its row's key and its name.
type Name = (Option<ExtensionsTab>, String, String);

fn names(s: &dyn SettingsHost) -> Vec<Name> {
    let ext = &s.settings_pages().extensions;
    let mcps = s.mcp_servers("").unwrap_or_default().iter().map(|m| (Some(ExtensionsTab::Mcps), format!("mcp-{}", m.name), m.name.clone()));
    let plugins = match &ext.plugins {
        Some(Ok(list)) => list.iter().filter(|pl| !pl.is_builtin()).map(|pl| (Some(ExtensionsTab::Plugins), format!("plugin-{}", pl.label()), extensions::plugin_name(pl))).collect(),
        _ => Vec::new(),
    };
    let skills = match &ext.skills {
        extensions::Skills::Loaded(list) => list.iter().map(|sk| (Some(ExtensionsTab::Skills), format!("skill-{}", sk.name), sk.name.clone())).collect(),
        _ => Vec::new(),
    };
    let trees = worktrees::names(s).into_iter().map(|name| (None, String::new(), name));
    mcps.chain(plugins).chain(skills).chain(trees).collect()
}

/// Asks for what [`names`] reads, as opening Extensions and Worktrees does.
pub(super) fn ask(s: &mut dyn SettingsHost) {
    extensions::load(s);
    worktrees::load(s);
}

/// What the entries are made from, for the index's stamp and the rail's.
pub(crate) fn stamp(s: &dyn SettingsHost) -> u64 {
    let mut h = DefaultHasher::new();
    // A row's key names its tab ("mcp-", "plugin-", "skill-"; empty for a worktree).
    for (_, row, name) in names(s) {
        (row, name).hash(&mut h);
    }
    h.finish()
}

pub(super) fn push(s: &dyn SettingsHost, out: &mut Vec<Entry>) {
    for (tab, row, name) in names(s) {
        let (page, id) = match tab {
            Some(_) => (Page::Extensions, row.clone()),
            None => (Page::Worktrees, format!("worktree-{name}")),
        };
        let where_ = match tab {
            Some(ExtensionsTab::Mcps) => format!("{} / {}", page.label(), t!("settings.extensions.tab.mcps")),
            Some(ExtensionsTab::Plugins) => format!("{} / {}", page.label(), t!("settings.extensions.tab.plugins")),
            Some(ExtensionsTab::Skills) => format!("{} / {}", page.label(), t!("settings.extensions.tab.skills")),
            None => page.label().to_owned(),
        };
        // An Extensions row is keyed `setting-<row>`, so opening it scrolls to it; a worktree's
        // row isn't, and its page opens at the top.
        let mut e = entry(format!("{}:{id}", page.id()), &page, &name, &where_, tab.is_some().then_some(row.as_str()), "", "", false);
        e.subtab = tab;
        out.push(e);
    }
}

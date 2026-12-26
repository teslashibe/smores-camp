//! The settings search's own rows on Server, Experimental and About, each a row its page draws
//! (`pages::servers`, `pages::experimental`, `pages::about`) under the key `setting-<target>`.
//! Experimental's Pictures and sound and Model roles come from `pages::experimental::PREFERENCES`.

use opencode_i18n::key;

use crate::pages::Page;

pub(in crate::search) const ROWS: &[crate::search::Row] = &[
    #[cfg(target_os = "macos")]
    (Page::Servers, "settings-server-this", key!("rune.camp.setabout.server.thisMac"), Some(key!("settings.server.section.connection")), Some(key!("rune.camp.setabout.server.localLine")), "local server computer status connected"),
    #[cfg(not(target_os = "macos"))]
    (Page::Servers, "settings-server-this", key!("server.thisComputer"), Some(key!("settings.server.section.connection")), Some(key!("rune.camp.setabout.server.localLine")), "local server status connected"),
    (Page::Servers, "settings-server-other", key!("rune.camp.setabout.server.other"), Some(key!("settings.server.section.connection")), Some(key!("rune.camp.setabout.server.otherLine")), "remote servers add manage ssh address"),
    #[cfg(target_os = "macos")]
    (Page::Servers, "settings-server-data-local", key!("rune.camp.setabout.server.dataMac"), Some(key!("rune.camp.setabout.server.data")), None, "privacy data storage files local computer"),
    #[cfg(not(target_os = "macos"))]
    (Page::Servers, "settings-server-data-local", key!("rune.camp.setabout.server.dataComputer"), Some(key!("rune.camp.setabout.server.data")), None, "privacy data storage files local"),
    (Page::Servers, "settings-server-data-model", key!("rune.camp.setabout.server.dataModel"), Some(key!("rune.camp.setabout.server.data")), None, "privacy data model provider platform"),
    (Page::Experimental, "settings-new-timeline", key!("settings.experimental.row.newTimeline.title"), None, Some(key!("rune.camp.setabout.lab.newTimeline.line")), "timeline turns status"),
    (Page::Experimental, "settings-question-screen", key!("rune.camp.setabout.lab.questionScreen.title"), None, Some(key!("settings.experimental.row.questionComposer.description")), "question answer number key"),
    (Page::Experimental, "settings-tab-groups", key!("settings.experimental.row.tabGroups.title"), None, Some(key!("rune.camp.setabout.lab.tabGroups.line")), "tabs groups sidebar search"),
    (Page::About, "settings-about-camp", key!("rune.camp.setabout.about.name"), None, Some(key!("rune.camp.setabout.about.builtOn")), "version build opencode mit license"),
    (Page::About, "settings-about-updates", key!("plugin.updater.section.title"), None, Some(key!("rune.camp.setabout.about.updatesLine")), "update check download new version release"),
    (Page::About, "settings-about-notices", key!("settings.about.notices.title"), None, Some(key!("rune.camp.setabout.about.noticesLine")), "licenses open source credits opencode"),
];

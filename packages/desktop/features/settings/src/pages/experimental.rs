//! Settings › Experimental as the board draws it: one card of five switches. New timeline, New
//! question screen and Tab groups have nothing behind them in this build, so a press says so and
//! the switch stays as it was; Pictures and sound in the timeline and Model roles are the settings
//! they always were.
//!
//! The experiments the board leaves out keep working as before and stay on this page, the one
//! that owns experiments, out of sight until someone wants one: New Code Mode timeline, Timeline
//! icon tiles, High-readability timeline, Snooze tabs, Sources, Find previews and Styled menus
//! (macOS) from [`PREFERENCES`], MCP Apps, and the host's Developer section with Rewind. Settings
//! search and the palette find each by its name and reveal it here. A row is also drawn after the
//! board's once it holds a choice: a [`PREFERENCES`] row the person set, here or in an earlier
//! version, MCP Apps while it is on or once it was switched in this run, and Rewind while it
//! records. So a choice can always be undone, and a fresh profile draws the board's five alone.
//! The knobs panel and the app-control tools still reach every row of [`PREFERENCES`].

use opencode_i18n::{I18N, Key, key, t};
use opencode_ui::palette::Pal;
use opencode_ui::popup::PopupHost;
use rune::{El, col};

use opencode_kit::servers::ServerKey;

use super::{header, page, section};
use crate::host::SettingsHost;
use crate::jobs::{SettingsJob, SettingsRequest};
use crate::preferences::{PreferenceControl, PreferenceKey, PreferencePage, PreferenceRow, SwitchControl, SwitchWrite};
use crate::{Settings, list};

/// The switches the board draws with nothing behind them: search target, switch key, title, line.
const UNBUILT: [(&str, &str, Key, Key); 3] = [
    ("settings-new-timeline", "new-timeline-switch", key!("settings.experimental.row.newTimeline.title"), key!("rune.camp.setabout.lab.newTimeline.line")),
    ("settings-question-screen", "question-screen-switch", key!("rune.camp.setabout.lab.questionScreen.title"), key!("settings.experimental.row.questionComposer.description")),
    ("settings-tab-groups", "tab-groups-switch", key!("settings.experimental.row.tabGroups.title"), key!("rune.camp.setabout.lab.tabGroups.line")),
];

/// The one the board's sample draws on.
const SAMPLE_ON: &str = "settings-question-screen";

/// The rows of [`PREFERENCES`] the board draws, after [`UNBUILT`] in the order they are listed.
const SHOWN: [&str; 2] = ["settings-transcript-media", "settings-model-roles"];

/// MCP Apps' search target (`search` indexes it while [`mcp_apps_visible`]).
const MCP_APPS: &str = "settings-mcp-apps";

/// The host's Developer section's search target: its Rewind row.
const DEVELOPER: &str = "record-glitches";

/// Whether the page keeps the host's Developer section drawn whatever Rewind says. Switching
/// Rewind off would otherwise take the section, and the focus on its switch, away at once.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Developer {
    /// Drawn while Rewind is on, or while a search or the palette revealed it on this visit.
    #[default]
    WhileOn,
    /// Drawn until the page shows again: Rewind was on when it showed, or was switched here.
    Kept,
}

pub enum DeveloperEvent {
    /// The page showed, from the rail, a search or the palette.
    Shown { rewind: bool },
    /// Rewind's switch was pressed.
    Switched,
}

pub fn step_developer(s: &mut dyn SettingsHost, event: DeveloperEvent) {
    s.settings_pages_mut().developer = match event {
        DeveloperEvent::Shown { rewind: false } => Developer::WhileOn,
        DeveloperEvent::Shown { rewind: true } | DeveloperEvent::Switched => Developer::Kept,
    };
}

/// Explicit save state machine for the server-backed `mcp_apps` toggle.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum McpAppsState {
    #[default]
    Idle,
    Saving {
        server: ServerKey,
        optimistic: bool,
    },
    /// Saved in this run: its row stays on the page for `server`, though the board leaves it out.
    Saved {
        server: ServerKey,
    },
}

pub enum McpAppsEvent {
    Toggle { server: ServerKey, value: bool },
    Saved { server: ServerKey },
}

pub fn step_mcp_apps(state: &mut McpAppsState, event: McpAppsEvent) {
    match event {
        McpAppsEvent::Toggle { server, value } => {
            *state = McpAppsState::Saving { server, optimistic: value };
        }
        McpAppsEvent::Saved { server } => {
            if matches!(state, McpAppsState::Saving { server: s, .. } if *s == server) {
                *state = McpAppsState::Saved { server };
            }
        }
    }
}

/// MCP Apps run on native desktop only, when the active server can be configured.
pub fn mcp_apps_visible(s: &dyn SettingsHost) -> bool {
    #[cfg(target_arch = "wasm32")]
    {
        let _ = s;
        false
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        s.can_write() && s.mcp_apps_flag(&s.active_server_key()).is_some()
    }
}

fn mcp_apps_checked(s: &dyn SettingsHost, server: &ServerKey) -> bool {
    if let McpAppsState::Saving { server: saving, optimistic } = &s.settings_pages().mcp_apps
        && *saving == *server
    {
        return *optimistic;
    }
    s.mcp_apps_flag(server) == Some(true)
}

/// Whether MCP Apps is drawn: while it is on, once it was switched in this run, or while a search
/// reveals it.
fn mcp_apps_drawn(s: &dyn SettingsHost, server: &ServerKey) -> bool {
    let switched = matches!(&s.settings_pages().mcp_apps, McpAppsState::Saving { server: x, .. } | McpAppsState::Saved { server: x } if x == server);
    mcp_apps_visible(s) && (switched || mcp_apps_checked(s, server) || revealed(s, MCP_APPS))
}

fn toggle_mcp_apps(host: &mut dyn SettingsHost) {
    if !host.can_write() {
        return;
    }
    let server = host.active_server_key();
    let next = !mcp_apps_checked(host, &server);
    step_mcp_apps(&mut host.settings_pages_mut().mcp_apps, McpAppsEvent::Toggle { server: server.clone(), value: next });
    host.spawn_job(SettingsJob::ForServer { server: server.clone(), request: SettingsRequest::SetMcpApps { key: server, value: next } });
}

const fn exp_switch(
    target: &'static str,
    control: &'static str,
    title: opencode_i18n::Key,
    description: opencode_i18n::Key,
    get: fn(&Settings) -> bool,
    write: fn(&mut Settings, bool),
    keywords: &'static str,
) -> PreferenceRow {
    PreferenceRow::switch(PreferencePage::Experimental, PreferenceKey::new(target, control), title, description, get, write).keywords(keywords)
}

/// Static descriptors shared between the Experimental page, Settings search (`search::index`), the
/// knobs panel and the app-control tools. The board's two are drawn always, the rest as `kept` says.
pub const PREFERENCES: &[PreferenceRow] = &[
    exp_switch("settings-new-code-mode-timeline", "new-code-mode-timeline-switch", key!("settings.experimental.row.newCodeModeTimeline.title"), key!("settings.experimental.row.newCodeModeTimeline.description"), Settings::new_code_mode_timeline, |x, on| x.new_code_mode_timeline = Some(on), "new code mode timeline flatten execute scripts tools"),
    exp_switch("settings-transcript-media", "transcript-media-switch", key!("rune.camp.setabout.lab.pictures.title"), key!("rune.camp.setabout.lab.pictures.line"), Settings::transcript_media, |x, on| x.transcript_media = Some(on), "pictures sound media images video audio gallery screenshots timeline transcript"),
    exp_switch("settings-model-roles", "model-roles-switch", key!("settings.experimental.row.modelRoles.title"), key!("rune.camp.setabout.lab.modelRoles.line"), Settings::model_roles, |x, on| x.model_roles = Some(on), "roles helpers background tasks subagents general explore title model overrides"),
    exp_switch("settings-timeline-tiles", "timeline-tiles-switch", key!("rune.settings.experimental.row.timelineTiles.title"), key!("rune.settings.experimental.row.timelineTiles.description"), Settings::timeline_tiles, |x, on| x.timeline_tiles = Some(on), "timeline icon tiles squircle pip subagent script shell notice"),
    exp_switch("settings-readability", "readability-switch", key!("rune.settings.experimental.row.readability.title"), key!("rune.settings.experimental.row.readability.description"), Settings::readability, |x, on| x.readability = Some(on), "readability contrast line width measure typography halation font"),
    exp_switch("settings-snooze-tabs", "snooze-tabs-switch", key!("rune.settings.experimental.row.snoozeTabs.title"), key!("rune.settings.experimental.row.snoozeTabs.description"), Settings::snooze_tabs, |x, on| x.snooze_tabs = Some(on), "snooze later remind hide tabs away come back timer"),
    exp_switch("settings-sources", "sources-switch", key!("rune.settings.experimental.row.sources.title"), key!("rune.settings.experimental.row.sources.description"), Settings::sources, |x, on| x.sources = Some(on), "sources web search citations pages links"),
    exp_switch("settings-find-previews", "find-previews-switch", key!("rune.settings.experimental.row.findPreviews.title"), key!("rune.settings.experimental.row.findPreviews.description"), Settings::find_previews, |x, on| x.find_previews = Some(on), "find search preview matches results wheel marker rail jump"),
    #[cfg(target_os = "macos")]
    exp_switch("settings-styled-menus", "styled-menus-switch", key!("rune.settings.experimental.row.styledMenus.title"), key!("rune.settings.experimental.row.styledMenus.description"), Settings::styled_menus, |x, on| x.styled_menus = Some(on), "styled menus drawn popover native nsmenu context menu"),
];

pub fn view<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal) -> El {
    let sample = s.board_sample();
    let unbuilt = UNBUILT.iter().map(|&(target, control, title, line)| {
        let switch = to_edge(crate::switch(p, control, sample && target == SAMPLE_ON)).on_press(|s: &mut H| super::platforms::not_ready(s));
        (target, crate::setting(p, target, I18N.text(title), I18N.text(line), switch))
    });
    let board = PREFERENCES.iter().filter(|row| SHOWN.contains(&row.key.target));
    let left_out = PREFERENCES.iter().filter(|row| !SHOWN.contains(&row.key.target) && kept(s, row.key.target));
    let shown = board.chain(left_out).filter(|row| row.is_visible(s)).filter_map(|row| switch_row(s, p, row));
    let server = s.active_server_key();
    let mcp_apps = mcp_apps_drawn(s, &server).then(|| {
        let switch = to_edge(crate::switch(p, "mcp-apps-switch", mcp_apps_checked(s, &server))).on_press(|host: &mut H| toggle_mcp_apps(host));
        (MCP_APPS, crate::setting(p, MCP_APPS, t!("rune.settings.experimental.row.mcpApps.title"), t!("rune.settings.experimental.row.mcpApps.description"), switch))
    });
    let rows = unbuilt.chain(shown).chain(mcp_apps).collect();
    let card = section(p, "settings-experimental-section", None, list(p, "experimental-list", super::rows(s, p, 20.0, rows)));
    let kept = s.settings_pages().developer == Developer::Kept;
    let developer = (s.settings().record_glitches || kept || revealed(s, DEVELOPER)).then(|| s.developer_section(p)).flatten();
    let body = match developer {
        Some(developer) => col().w_full().gap(16.0).child(card).child(super::revealable(s, p, DEVELOPER, 0.0, developer)),
        None => card,
    };
    page(p, "settings-experimental-page", header(p, t!("settings.tab.experimental"), t!("rune.camp.setabout.lab.description")), body)
}

/// Whether a row the board leaves out is drawn: the person set it, here or in an earlier version,
/// or a search or the palette revealed it on this visit.
fn kept(s: &dyn SettingsHost, target: &str) -> bool {
    let x = s.settings();
    let set = match target {
        "settings-new-code-mode-timeline" => x.new_code_mode_timeline,
        "settings-timeline-tiles" => x.timeline_tiles,
        "settings-readability" => x.readability,
        "settings-snooze-tabs" => x.snooze_tabs,
        "settings-sources" => x.sources,
        "settings-find-previews" => x.find_previews,
        "settings-styled-menus" => x.styled_menus,
        _ => None,
    };
    set.is_some() || revealed(s, target)
}

/// Whether a search or the palette revealed `target` on this visit.
fn revealed(s: &dyn SettingsHost, target: &str) -> bool {
    crate::search::revealed_target(s) == Some(target)
}

/// One of [`PREFERENCES`] as a row, its switch at the row's edge.
fn switch_row<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal, row: &'static PreferenceRow) -> Option<(&'static str, El)> {
    let PreferenceControl::Switch(sw) = row.control else { return None };
    let switch = to_edge(crate::switch(p, row.key.control, sw.current(s))).on_press(move |host: &mut H| toggle(sw, host));
    Some((row.key.target, crate::setting(p, row.key.target, row.title_text(), &row.description_text(s), switch)))
}

/// The board puts a switch's track at the row's edge; the shared switch keeps 4 round its track,
/// so this one gives up the 4 on its outer side and stays inside its row. The focus ring is drawn
/// round the track itself, so it keeps its full width.
fn to_edge(switch: El) -> El {
    switch.pr(0.0)
}

/// Flips one of [`PREFERENCES`]'s settings as `preferences` does for its own rows.
fn toggle(sw: SwitchControl, host: &mut dyn SettingsHost) {
    let next = !sw.current(host);
    if let SwitchWrite::Setting(write) = sw.set {
        crate::change_settings(host, |x| write(x, next));
    }
}

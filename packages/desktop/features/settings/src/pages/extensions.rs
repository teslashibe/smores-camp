//! Settings › Extensions as the board draws it (`DesktopSettingsExt`): what is added to the app,
//! under three tabs (MCPs, Plugins and Skills; the page first opens on Plugins), each a card of
//! the board's rows: a tile with the initial, the name over one line, then the row's controls.
//! Plugins lists the app's own plugins (the host's section) above the server's; MCPs and Skills
//! are the server's, with OpenCode Console's links where it manages them. A tab with nothing,
//! still loading, or that could not load says so in one line. Package plugins keep Check for
//! updates and Update, which hide quietly on older servers (`anomalyco/opencode#63125`,
//! `#64511`, `#64525`, `#64527`).

use std::collections::HashSet;

use opencode_i18n::t;
use opencode_kit::integration::{McpServer, McpStatus};
use opencode_kit::model::{PluginInfo, PluginSource, PluginState, SkillInfo};
use opencode_kit::path;
use opencode_kit::servers::ServerKey;
use opencode_ui::focus::FocusExt;
use opencode_ui::kit_look::{SMALL_MEDIUM, UI, UI_MEDIUM};
use opencode_ui::palette::{Pal, kit};
use opencode_ui::popup::PopupHost;
use opencode_ui::virtual_key::with_prefixed_key;
use opencode_ui::widgets;
use rune::{El, Tx, col, row, text};
use rune_kit::{Badge, ButtonVariant, ControlSize};

use super::console_link::{ConsoleSources, console_signed_in, load_failed, mcp_row_parts, skill_name};
use super::plugin_update::{self, Effect as UpdateEffect, Event as UpdateEvent, State as UpdateState};
use super::projects::{letter_tile, path_line, row_line, row_name, tiled_row};
use super::{ExtensionsTab, Page, header_with, page};
use crate::host::SettingsHost;
use crate::jobs::{SettingsJob, SettingsRequest};

/// Ephemeral state held by Settings › Extensions for the selected server.
pub struct State {
    pub server: ServerKey,
    pub active_dir: Option<String>,
    pub plugins: Option<Result<Vec<PluginInfo>, ()>>,
    pub skills: Skills,
    pub sources: ConsoleSources,
    pub updates: UpdateState,
    /// Servers whose `/api/plugin/{check,update}` answered 404/405/501; cleared on reconnect.
    pub unsupported_update_servers: HashSet<ServerKey>,
    /// A forced screen's plugin rows, in memory, drawn in place of the app's and the server's.
    pub sample: Option<Vec<Sample>>,
}

impl Default for State {
    fn default() -> Self {
        Self {
            server: ServerKey::sidecar(),
            active_dir: None,
            plugins: None,
            skills: Skills::default(),
            sources: ConsoleSources::default(),
            updates: UpdateState::default(),
            unsupported_update_servers: HashSet::new(),
            sample: None,
        }
    }
}

/// Where the server's skills stand on the page.
#[derive(Clone, Debug, Default)]
pub enum Skills {
    /// Asked and not answered yet: the page read a new server, or Retry was pressed.
    #[default]
    Reading,
    /// The read failed with nothing listed before: the tab says so, with Retry.
    Failed,
    /// The server's skills. A refresh that fails (`skill.updated`) keeps the list it had.
    Loaded(Vec<SkillInfo>),
}

pub enum SkillsEvent {
    /// A read started afresh.
    Asked,
    /// A read answered: the skills, or nothing when it failed.
    Answered(Option<Vec<SkillInfo>>),
}

pub fn step_skills(state: &mut Skills, event: SkillsEvent) {
    *state = match (std::mem::take(state), event) {
        (_, SkillsEvent::Asked) => Skills::Reading,
        (_, SkillsEvent::Answered(Some(list))) => Skills::Loaded(list),
        (Skills::Loaded(list), SkillsEvent::Answered(None)) => Skills::Loaded(list),
        (_, SkillsEvent::Answered(None)) => Skills::Failed,
    };
}

/// One plugin row a forced screen lists: its name, its line, and whether it is built in.
#[derive(Clone, Debug, Default)]
pub struct Sample {
    pub name: String,
    pub line: String,
    pub built_in: bool,
}

fn default_dir_for(s: &dyn SettingsHost, server: &ServerKey) -> Option<String> {
    if *server != s.active_server_key() {
        return None;
    }
    s.server_directory().filter(|d| !d.is_empty()).map(str::to_owned)
}

/// The page opens on the tab it was left on (Plugins at first, as the board shows it) and reads
/// what the server has.
pub fn load(s: &mut dyn SettingsHost) {
    fetch(s);
}

/// Reads the server's plugins, skills, MCPs, integrations, and Console extension sources.
fn fetch(s: &mut dyn SettingsHost) {
    let key = s.settings_pages().server.key.clone();
    let active_dir = s.active_session_directory();
    let st = &mut s.settings_pages_mut().extensions;
    if st.server != key {
        st.server = key.clone();
        st.plugins = None;
        step_skills(&mut st.skills, SkillsEvent::Asked);
        st.sources = ConsoleSources::default();
        let unsupported = st.unsupported_update_servers.contains(&key);
        let _ = plugin_update::step(&mut st.updates, UpdateEvent::ServerChanged { unsupported });
    }
    st.active_dir = active_dir.clone();
    s.sync_mcp("");
    if let Some(dir) = active_dir.as_deref().filter(|d| !d.is_empty()) {
        s.sync_mcp(dir);
    }
    s.sync_catalogs(active_dir.as_deref());
    let default_dir = default_dir_for(s, &key);
    s.spawn_job(SettingsJob::ForServer {
        server: key.clone(),
        request: SettingsRequest::LoadExtensions { server: key, active_dir, default_dir },
    });
}

/// Steps the plugin-update state machine and executes its returned side effects.
pub fn dispatch_update(s: &mut dyn SettingsHost, event: UpdateEvent, _tx: &mut Tx) {
    let server = s.settings_pages().extensions.server.clone();
    let effects = plugin_update::step(&mut s.settings_pages_mut().extensions.updates, event);
    for effect in effects {
        match effect {
            UpdateEffect::Check { attempt } => {
                s.spawn_job(SettingsJob::ForServer {
                    server: server.clone(),
                    request: SettingsRequest::CheckPluginUpdates {
                        server: server.clone(),
                        attempt,
                    },
                });
            }
            UpdateEffect::Update { id, target } => {
                s.spawn_job(SettingsJob::ForServer {
                    server: server.clone(),
                    request: SettingsRequest::UpdatePlugin {
                        server: server.clone(),
                        id,
                        target,
                    },
                });
            }
            UpdateEffect::Refresh => {
                s.spawn_job(SettingsJob::ForServer {
                    server: server.clone(),
                    request: SettingsRequest::ReloadPlugins {
                        server: server.clone(),
                    },
                });
            }
            UpdateEffect::Failed { message } => {
                s.toast_fail(t!("common.requestFailed").into(), message);
            }
            UpdateEffect::MarkServerUnsupported => {
                s.settings_pages_mut().extensions.unsupported_update_servers.insert(server.clone());
            }
        }
    }
}

fn on_extensions_page(s: &dyn SettingsHost) -> bool {
    s.settings_open() && s.settings_pages().page == Page::Extensions
}

/// Called on `plugin.updated` SSE: refreshes the plugin list when Settings › Extensions is open.
pub fn on_plugin_updated(s: &mut dyn SettingsHost) {
    if !on_extensions_page(s) || s.settings_pages().extensions.server != s.active_server_key() {
        return;
    }
    let server = s.settings_pages().extensions.server.clone();
    s.spawn_job(SettingsJob::ForServer {
        server: server.clone(),
        request: SettingsRequest::ReloadPlugins { server },
    });
}

/// Called on `skill.updated` SSE: refreshes the skill list when Settings › Extensions is open
/// (`packages/client/src/solid/data.ts:1522-1540`, `opencode#66813`).
pub fn on_skill_updated(s: &mut dyn SettingsHost) {
    if !on_extensions_page(s) || s.settings_pages().extensions.server != s.active_server_key() {
        return;
    }
    reload_skills(s);
}

/// Called on `config.updated` SSE: refreshes Console extension sources when Extensions is open.
pub fn on_config_updated(s: &mut dyn SettingsHost) {
    if !on_extensions_page(s) || s.settings_pages().extensions.server != s.active_server_key() {
        return;
    }
    reload_sources(s);
}

/// Clears cached `Unsupported` update state for `server` on reconnect so an upgraded server can
/// advertise plugin updates again without restarting the app.
pub fn on_server_reconnected(s: &mut dyn SettingsHost, server: &ServerKey) {
    let st = &mut s.settings_pages_mut().extensions;
    let removed = st.unsupported_update_servers.remove(server);
    if removed && st.server == *server {
        let _ = plugin_update::step(&mut st.updates, UpdateEvent::ServerChanged { unsupported: false });
    }
    if on_extensions_page(s) && s.settings_pages().extensions.server == *server {
        fetch(s);
    }
}

fn select_tab(s: &mut dyn SettingsHost, tab: ExtensionsTab, tx: &mut Tx) {
    tx.instant();
    s.settings_pages_mut().tab = tab;
}

fn reload_sources(s: &mut dyn SettingsHost) {
    let st = &s.settings_pages().extensions;
    let (server, active_dir) = (st.server.clone(), st.active_dir.clone());
    let default_dir = default_dir_for(s, &server);
    s.spawn_job(SettingsJob::ForServer {
        server: server.clone(),
        request: SettingsRequest::ReloadConsoleSources { server, active_dir, default_dir },
    });
}

fn retry_plugins(s: &mut dyn SettingsHost, _tx: &mut Tx) {
    let server = s.settings_pages().extensions.server.clone();
    s.settings_pages_mut().extensions.plugins = None;
    s.spawn_job(SettingsJob::ForServer {
        server: server.clone(),
        request: SettingsRequest::ReloadPlugins { server },
    });
}

fn reload_skills(s: &mut dyn SettingsHost) {
    let server = s.settings_pages().extensions.server.clone();
    s.spawn_job(SettingsJob::ForServer {
        server: server.clone(),
        request: SettingsRequest::ReloadSkills { server },
    });
}

/// Skills' Retry: the tab says it is reading, then lists the skills or says the read failed
/// again.
fn retry_skills(s: &mut dyn SettingsHost, _tx: &mut Tx) {
    step_skills(&mut s.settings_pages_mut().extensions.skills, SkillsEvent::Asked);
    reload_skills(s);
}

pub fn view<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal) -> El {
    let tab = s.settings_pages().tab;
    let (id, content) = match tab {
        ExtensionsTab::Mcps => ("mcps", mcps::<H>(s, p)),
        ExtensionsTab::Plugins => ("plugins", plugins::<H>(s, p)),
        ExtensionsTab::Skills => ("skills", skills::<H>(s, p)),
    };
    let panel = col()
        .key("settings-extensions-panel")
        .role("tabpanel")
        .labelled_by(format!("settings-extensions-tab-{id}"))
        .w_full()
        .gap(16.0)
        .children(content);
    let body = col().key("settings-extensions").w_full().gap(16.0).child(tabs::<H>(p, tab)).child(panel);
    let check = (tab == ExtensionsTab::Plugins).then(|| check_button::<H>(s, p)).flatten();
    let actions = match (check, super::servers::switcher(s, p)) {
        (Some(c), Some(sw)) => Some(row().gap(8.0).center_y().child(c).child(sw)),
        (c, sw) => c.or(sw),
    };
    page(p, "settings-extensions-page", header_with(p, t!("settings.tab.extensions"), description(), actions), body)
}

/// The page's line under its title: the board's names the Mac; other systems keep the server's.
pub fn description() -> &'static str {
    if cfg!(target_os = "macos") { t!("rune.camp.setext.extensions.description") } else { t!("settings.extensions.description") }
}

/// `.oc-tab`: 28 tall, 10 in, 13 on 20 at 500; the chosen one on the selected surface.
fn tab_face(p: &Pal, id: &'static str, label: &'static str, picked: bool) -> El {
    let words = text(label).font(UI_MEDIUM).color(if picked { p.text } else { p.muted });
    let words = if picked { words } else { words.group_color(p.text) };
    let face = with_prefixed_key("settings-extensions-tab-", id, |k| row().key(k))
        .role("tab")
        .label(label)
        .focusable(true)
        .focus_selected(picked)
        .controls(if picked { "settings-extensions-panel" } else { "" })
        .focus_default(p)
        .hover_group_focus()
        .h(28.0)
        .px(10.0)
        .center()
        .radius(6.0)
        .child(words);
    if picked { face.fill(p.layer3) } else { face.hover(p.hover) }
}

/// `.oc-ptabs`: the three kinds, 4 apart.
fn tabs<H: SettingsHost + 'static>(p: &Pal, on: ExtensionsTab) -> El {
    let faces: Vec<El> = [
        (ExtensionsTab::Mcps, "mcps", t!("settings.extensions.tab.mcps")),
        (ExtensionsTab::Plugins, "plugins", t!("settings.extensions.tab.plugins")),
        (ExtensionsTab::Skills, "skills", t!("settings.extensions.tab.skills")),
    ]
    .into_iter()
    .map(|(tab, id, label)| tab_face(p, id, label, tab == on).on_press(move |s: &mut H, tx: &mut Tx| select_tab(s, tab, tx)))
    .collect();
    row().key("settings-extensions-tabs").role("tablist").label(t!("rune.camp.setext.extensions.kinds")).focus_group().gap(4.0).children(faces)
}

/// `.oc-badge.success`: Built in, on a plugin that comes with the app.
pub fn built_in_badge(p: &Pal) -> El {
    let b = Badge::new(t!("settings.plugins.builtin")).font(SMALL_MEDIUM);
    match p.look {
        Some(_) => b.colors(p.v2.success.bg, p.v2.success.fg, None).build(&kit(p)),
        None => b.build(&kit(p)).border_layout(),
    }
    .key("built-in")
}

/// One line in the muted colour: what a tab says when it has nothing to list yet.
fn say(p: &Pal, key: &str, words: &str) -> El {
    text(words.to_owned()).key(key.to_owned()).font(UI).color(p.muted).wrap()
}

/// A row's line, or none when it has no words.
fn line(p: &Pal, words: &str) -> Option<El> {
    (!words.is_empty()).then(|| row_line(p, words))
}

/// The rows' card, or the tab's line when there are none, then Console's failure if it failed.
fn finish<H: SettingsHost + 'static>(p: &Pal, key: &str, rows: Vec<El>, empty: &str, sources_failed: bool) -> Vec<El> {
    let mut out = vec![if rows.is_empty() { say(p, &format!("{key}-empty"), empty) } else { crate::rows::list(p, key, rows) }];
    if sources_failed {
        out.push(load_failed::<H>(p, "settings-extensions-sources-failed", t!("settings.extensions.sources.loadFailed"), t!("common.retry"), |s: &mut dyn SettingsHost, _: &mut Tx| reload_sources(s)));
    }
    out
}

fn plugins_has_packages(st: &State) -> bool {
    st.plugins.as_ref().and_then(|r| r.as_ref().ok()).is_some_and(|list| list.iter().any(|pl| pl.package_source().is_some()))
}

/// Check for updates, over the plugins, once the server lists a package plugin and can check.
fn check_button<H: SettingsHost + 'static>(s: &H, p: &Pal) -> Option<El> {
    let st = &s.settings_pages().extensions;
    (st.sample.is_none() && plugins_has_packages(st) && plugin_update::supported(&st.updates)).then(|| {
        let checking = plugin_update::checking(&st.updates);
        let label = if checking { t!("settings.plugins.checking") } else { t!("settings.plugins.check") };
        widgets::button(label, ButtonVariant::GhostMuted)
            .control_size(ControlSize::Regular)
            .disabled(checking)
            .on_press(|s: &mut H, tx: &mut Tx| dispatch_update(s, UpdateEvent::CheckRequested, tx))
            .build(&kit(p))
            .key("settings-plugins-check")
            .busy(checking)
    })
}

fn sorted_mcps(s: &dyn SettingsHost, dir: &str) -> Vec<McpServer> {
    let active = (!dir.is_empty()).then(|| s.mcp_servers(dir)).flatten();
    let mut list: Vec<McpServer> = s.mcp_servers("").unwrap_or_default().iter()
        .map(|srv| active.and_then(|a| a.iter().find(|item| item.name == srv.name)).cloned().unwrap_or_else(|| srv.clone()))
        .collect();
    list.sort_by(|a, b| rune::text::compare_names(&a.name, &b.name));
    list
}

/// What an MCP's row says under its name: how its connection is.
fn mcp_line(sources: &ConsoleSources, m: &McpServer) -> String {
    let wants_sign_in = sources.managed(&m.name).is_some_and(|c| c.needs_connection) && m.status == McpStatus::Connected;
    let words = match &m.status {
        _ if wants_sign_in => t!("mcp.status.needs_auth"),
        McpStatus::Connected => t!("mcp.status.connected"),
        McpStatus::Pending => t!("common.loading"),
        McpStatus::Disabled => t!("mcp.status.disabled"),
        McpStatus::Failed(why) if !why.trim().is_empty() => return why.trim().to_owned(),
        McpStatus::Failed(_) => t!("mcp.status.failed"),
        McpStatus::NeedsAuth(_) => t!("mcp.status.needs_auth"),
    };
    words.to_owned()
}

fn mcps<H: SettingsHost + 'static>(s: &H, p: &Pal) -> Vec<El> {
    let st = &s.settings_pages().extensions;
    if s.mcp_servers("").is_none() {
        return vec![say(p, "settings-mcps-loading", t!("common.loading"))];
    }
    let dir = st.active_dir.as_deref().unwrap_or("");
    let rows: Vec<El> = sorted_mcps(s, dir)
        .iter()
        .map(|m| {
            let (_, name, badge, trailing) = mcp_row_parts(s, p, dir, &st.sources, "settings-mcp", m, UI_MEDIUM, true);
            tiled_row(&format!("mcp-{}", m.name), letter_tile(&m.name), name, badge, line(p, &mcp_line(&st.sources, m)), vec![trailing])
        })
        .collect();
    finish::<H>(p, "settings-mcps", rows, t!("project.settings.extensions.empty.mcps.title"), st.sources.failed())
}

/// What a server plugin goes by: its id, its package, or its folder's name. Settings search
/// names it the same way.
pub(crate) fn plugin_name(pl: &PluginInfo) -> String {
    match &pl.source {
        PluginSource::Local { path: dir } if pl.id.as_deref().is_none_or(str::is_empty) => path::basename(dir).to_owned(),
        _ => pl.label(),
    }
}

/// A server plugin's line: why it failed, else where it comes from (its package, or its folder
/// from the server's home folder, drawn left to right).
fn plugin_line(s: &dyn SettingsHost, p: &Pal, server: &ServerKey, pl: &PluginInfo, name: &str) -> Option<El> {
    if let PluginState::Failed { error, .. } = &pl.state {
        return line(p, error.lines().next().unwrap_or_default());
    }
    match &pl.source {
        PluginSource::Package { target, .. } if target != name => line(p, target),
        PluginSource::Package { version, .. } => line(p, version.as_deref().unwrap_or_default()),
        PluginSource::Local { path: dir } => Some(path_line(p, &s.home_short(server, dir))),
        _ => None,
    }
}

/// Update on a package plugin the server says is outdated, Updating while it updates.
fn update_button<H: SettingsHost + 'static>(st: &State, p: &Pal, pl: &PluginInfo, name: &str) -> Option<El> {
    if !plugin_update::supported(&st.updates) {
        return None;
    }
    let (target, outdated, updating) = pl.package_source()?;
    let v = plugin_update::view(&st.updates, target, outdated, updating);
    (v.outdated || v.updating).then(|| {
        let target_owned = target.to_owned();
        let words = if v.updating { t!("settings.plugins.updating") } else { t!("settings.plugins.update") };
        let btn = widgets::button(words, ButtonVariant::GhostMuted)
            .control_size(ControlSize::Regular)
            .disabled(v.updating)
            .on_press(move |s: &mut H, tx: &mut Tx| dispatch_update(s, UpdateEvent::UpdateRequested { target: target_owned.clone() }, tx))
            .build(&kit(p));
        with_prefixed_key("settings-plugin-update-", target, |k| btn.key(k)).label(t!("settings.plugins.update.label", name = name)).busy(v.updating)
    })
}

fn plugins<H: SettingsHost + 'static>(s: &H, p: &Pal) -> Vec<El> {
    let st = &s.settings_pages().extensions;
    if let Some(sample) = &st.sample {
        if sample.is_empty() {
            return vec![say(p, "settings-plugins-empty", t!("project.settings.extensions.empty.plugins.title"))];
        }
        let rows = sample
            .iter()
            .map(|x| tiled_row(&format!("plugin-{}", x.name), letter_tile(&x.name), row_name(p, &x.name), None, line(p, &x.line), x.built_in.then(|| built_in_badge(p)).into_iter().collect()))
            .collect();
        return vec![crate::rows::list(p, "settings-plugins", rows)];
    }
    let mut out: Vec<El> = s.plugin_extensions_section(p).into_iter().collect();
    match &st.plugins {
        None if out.is_empty() => out.push(say(p, "settings-plugins-loading", t!("common.loading"))),
        None => {}
        Some(Err(())) => out.push(load_failed::<H>(p, "settings-extensions-plugins-failed", t!("settings.extensions.plugins.loadFailed"), t!("common.retry"), retry_plugins)),
        Some(Ok(list)) => {
            let rows: Vec<El> = list
                .iter()
                .filter(|pl| !pl.is_builtin())
                .map(|pl| {
                    let name = plugin_name(pl);
                    let trailing = update_button::<H>(st, p, pl, &name).into_iter().collect();
                    tiled_row(&format!("plugin-{}", pl.label()), letter_tile(&name), row_name(p, &name), None, plugin_line(s, p, &st.server, pl, &name), trailing)
                })
                .collect();
            if !rows.is_empty() {
                out.push(crate::rows::list(p, "settings-plugins", rows));
            }
        }
    }
    if out.is_empty() {
        out.push(say(p, "settings-plugins-empty", t!("project.settings.extensions.empty.plugins.title")));
    }
    out
}

fn skills<H: SettingsHost + 'static>(s: &H, p: &Pal) -> Vec<El> {
    let st = &s.settings_pages().extensions;
    let list = match &st.skills {
        Skills::Reading => return vec![say(p, "settings-skills-loading", t!("common.loading"))],
        Skills::Failed => return vec![load_failed::<H>(p, "settings-extensions-skills-failed", t!("rune.camp.setext.skills.loadFailed"), t!("common.retry"), retry_skills)],
        Skills::Loaded(list) => list,
    };
    let mut sorted: Vec<&SkillInfo> = list.iter().collect();
    sorted.sort_by(|a, b| rune::text::compare_names(&a.name, &b.name));
    let signed_in = console_signed_in(s, st.active_dir.as_deref());
    let rows: Vec<El> = sorted
        .into_iter()
        .map(|sk| {
            let name = skill_name::<H>(p, &st.sources, signed_in, format!("settings-skill-console-{}", sk.name), sk, UI_MEDIUM);
            let folder = (!sk.path.is_empty()).then(|| path_line(p, &s.home_short(&st.server, &sk.path)));
            tiled_row(&format!("skill-{}", sk.name), letter_tile(&sk.name), name, None, folder, Vec::new())
        })
        .collect();
    finish::<H>(p, "settings-skills", rows, t!("project.settings.extensions.empty.skills.title"), st.sources.failed())
}

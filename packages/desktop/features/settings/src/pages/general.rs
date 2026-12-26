//! Settings › Preferences, as DesktopSettingsPrefs draws it: General (Language, Layout, Sessions
//! in the sidebar, Follow-ups, Keep running in the background, Keep the side panel open across
//! sessions, Spellcheck, Terminal shell, Permissions) and Privacy (Share anonymous usage).
//!
//! The rows the page had that the board leaves out are on Advanced (`more.rs`), with the Timeline
//! section and the sections plugins put on this page (`page: "general"`, the updater's Updates).
//! Auto-accept permissions is Permissions' Full access here, or the palette's Auto-accept
//! command; Help and feedback is the palette's Send feedback.

use opencode_i18n::{key, t};
use opencode_ui::palette::Pal;
use opencode_ui::popup::PopupHost;
use rune::{El, Tx, col};

use super::{header, page};
use crate::host::SettingsHost;
use crate::jobs::{SettingsJob, SettingsRequest};
use crate::new_navigation::NavMode;
use crate::preferences::{self, ChoiceCurrent, ChoiceWrite, PreferenceKey, PreferencePage, PreferenceRow, RowDescription};
use crate::{Choice as _, FollowUp, Settings, change_settings, list, setting, switch};

/// The languages a forced screen lists, in the board's order. setprefsfix: the language the app
/// is in comes after them when it is not one of them, so `--language ar` still shows a choice.
const BOARD_LANGUAGES: &[&str] = &["en", "es", "fr", "de"];

fn current_locale(_: &dyn SettingsHost) -> &str {
    opencode_i18n::locale().id()
}

fn languages(s: &dyn SettingsHost) -> Vec<(String, String)> {
    let all = opencode_i18n::locales();
    let current = opencode_i18n::locale().id();
    let forced = BOARD_LANGUAGES.iter().copied().chain((!BOARD_LANGUAGES.contains(&current)).then_some(current));
    let listed: Vec<_> = if s.board_sample() { forced.filter_map(|id| all.iter().find(|l| l.id() == id)).collect() } else { all.iter().collect() };
    listed.into_iter().map(|l| (l.id().to_owned(), l.label().to_owned())).collect()
}

/// Layout's choices: Side tabs (the sidebar), Top tabs, and Inbox, which has nothing behind it yet.
fn layouts(_: &dyn SettingsHost) -> Vec<(String, String)> {
    [("side", key!("settings.general.row.interfaceMode.side")), ("top", key!("settings.general.row.interfaceMode.top")), ("inbox", key!("settings.general.row.interfaceMode.inbox"))]
        .into_iter()
        .map(|(id, label)| (id.to_owned(), opencode_i18n::I18N.text(label).to_owned()))
        .collect()
}

fn layout(st: &Settings) -> &'static str {
    match st.new_navigation.mode {
        NavMode::Tabs => "top",
        NavMode::Sessions => "side",
    }
}

fn pick_layout(s: &mut dyn SettingsHost, id: &str, tx: &mut Tx) {
    let mode = match id {
        "side" => NavMode::Sessions,
        "top" => NavMode::Tabs,
        _ => return super::platforms::not_ready(s),
    };
    change_settings(s, |x| x.new_navigation.mode = mode);
    s.sync_tab_layout(tx);
}

/// The Terminal shell choices of Settings' server (`createShellOptions`): Auto first, then each
/// shell it lists by name (by path where two share one), and the configured one when unlisted.
fn shells(s: &dyn SettingsHost) -> Vec<(String, String)> {
    let mut out = vec![(String::new(), t!("settings.general.row.shell.autoDefault").to_owned())];
    let pages = s.settings_pages();
    let Some(st) = pages.servers.shells.get(&pages.server.key) else { return out };
    for (path, name, acceptable) in &st.list {
        let shown = if st.list.iter().filter(|(_, n, _)| n == name).count() > 1 { path } else { name };
        out.push((shown.clone(), if *acceptable { shown.clone() } else { format!("{shown} ({})", t!("settings.general.row.shell.terminalOnly")) }));
    }
    if !st.current.is_empty() && !out.iter().any(|(v, _)| *v == st.current) {
        out.push((st.current.clone(), st.current.clone()));
    }
    out
}

fn permission_modes(s: &dyn SettingsHost) -> Vec<(String, String)> {
    s.permission_modes()
}

fn permission_mode(s: &dyn SettingsHost) -> &str {
    s.permission_mode()
}

fn current_shell(s: &dyn SettingsHost) -> &str {
    let pages = s.settings_pages();
    pages.servers.shells.get(&pages.server.key).map_or("", |st| st.current.as_str())
}

/// Sets the shell in the server's global config; the choice goes back if the write fails. A
/// forced screen writes nothing.
fn set_shell(s: &mut dyn SettingsHost, value: &str, _: &mut Tx) {
    if s.board_sample() || current_shell(s) == value {
        return;
    }
    let key = s.settings_pages().server.key.clone();
    let st = s.settings_pages_mut().servers.shells.entry(key.clone()).or_default();
    let previous = std::mem::replace(&mut st.current, value.to_owned());
    s.spawn_job(SettingsJob::ForServer { server: key.clone(), request: SettingsRequest::SetServerShell { key, value: value.to_owned(), previous } });
}

/// How many times Preferences asks again for the shells before it stops ([`poll`]).
const SHELL_TRIES: u8 = 6;

/// Preferences asking Settings' server again for its shells ([`poll`]). Opening the page, or the
/// server coming back, starts over from [`ShellAsk::Idle`].
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum ShellAsk {
    /// Nothing asked again yet: the page's own ask may still answer.
    #[default]
    Idle,
    /// Asked again `tries` times; the next ask is due at `next_at`.
    Retrying { tries: u8, next_at: f64 },
    /// Asked [`SHELL_TRIES`] times with no shells back: Terminal shell shows Auto until the page
    /// opens again or the server comes back.
    GaveUp,
}

/// Asks Settings' server for its shells again while Preferences shows and none have come back:
/// 2 s after the page's own ask, then 4, 8, 16, 30 and 30 s apart, [`SHELL_TRIES`] times in all.
/// Opening the page asks too, but a restart can reopen Settings here while the server is still
/// starting: that answer has no shells, and Terminal shell would show Auto instead of the saved
/// shell. A forced screen keeps its sample.
pub fn poll(s: &mut dyn SettingsHost, now: f64, tx: &mut Tx) {
    let pages = s.settings_pages();
    if !s.settings_open() || pages.page != super::Page::General || s.board_sample() {
        return;
    }
    let ask = pages.shells;
    let answered = pages.servers.shells.get(&pages.server.key).is_some_and(|st| !st.list.is_empty());
    // While the server can't be reached, wait from the start again: it asks once it is back.
    if answered || super::servers::inventory::selected(s).availability.pages_connection().is_none() {
        if ask != ShellAsk::Idle {
            s.settings_pages_mut().shells = ShellAsk::Idle;
        }
        return;
    }
    let next = match ask {
        ShellAsk::Idle => ShellAsk::Retrying { tries: 0, next_at: now + 2.0 },
        ShellAsk::Retrying { tries, next_at } if now >= next_at && tries >= SHELL_TRIES => ShellAsk::GaveUp,
        ShellAsk::Retrying { tries, next_at } if now >= next_at => {
            let key = s.settings_pages().server.key.clone();
            s.spawn_job(SettingsJob::ForServer { server: key.clone(), request: SettingsRequest::LoadServerShells { key } });
            ShellAsk::Retrying { tries: tries + 1, next_at: now + f64::from(2u32 << (tries + 1).min(4)).min(30.0) }
        }
        ShellAsk::Retrying { .. } | ShellAsk::GaveUp => return,
    };
    s.settings_pages_mut().shells = next;
    // A failed answer brings no frame when the next ask is due, so ask for one.
    if let ShellAsk::Retrying { next_at, .. } = next {
        tx.wake_at(next_at);
    }
}

/// A Preferences switch, named by its row's title for screen readers.
const fn gen_switch(target: &'static str, control: &'static str, title: opencode_i18n::Key, description: opencode_i18n::Key, get: fn(&Settings) -> bool, write: fn(&mut Settings, bool)) -> PreferenceRow {
    PreferenceRow::switch(PreferencePage::General, PreferenceKey::new(target, control), title, description, get, write).label_static()
}

const fn gen_select(
    target: &'static str,
    control: &'static str,
    title: opencode_i18n::Key,
    description: opencode_i18n::Key,
    options: fn(&dyn SettingsHost) -> Vec<(String, String)>,
    current: ChoiceCurrent,
    write: ChoiceWrite,
) -> PreferenceRow {
    PreferenceRow::select(PreferencePage::General, PreferenceKey::new(target, control), title, RowDescription::Static(description), options, current, write)
}

/// The General section's rows, in the board's order.
pub(crate) const MAIN_PREFERENCES: &[PreferenceRow] = &[
    gen_select(
        "settings-language",
        "settings-language-select",
        key!("settings.general.row.language.title"),
        key!("rune.camp.setprefs.language.description"),
        languages,
        ChoiceCurrent::Borrowed(current_locale),
        ChoiceWrite::Host(|s, id, _| s.set_language(id)),
    )
    .keywords("language locale translation"),
    gen_select(
        "settings-navigation-mode",
        "settings-navigation-mode-select",
        key!("navigation.setting.mode.title"),
        key!("rune.camp.setprefs.layout.description"),
        layouts,
        ChoiceCurrent::Static(layout),
        ChoiceWrite::Host(pick_layout),
    )
    .keywords("tabs sessions navigation sidebar layout top side inbox vertical horizontal"),
    gen_switch("settings-sessions-sidebar", "sessions-sidebar-switch", key!("rune.settings.general.row.sessionsSidebar.title"), key!("rune.settings.general.row.sessionsSidebar.description"), |s| s.sessions_sidebar.shown(false), |x, on| x.sessions_sidebar = x.sessions_sidebar.choose(on))
        .read_host(|h| h.sessions_in_sidebar())
        .keywords("sessions sidebar list folders new session hide show"),
    PreferenceRow::choice::<FollowUp>(
        PreferencePage::General,
        PreferenceKey::new("settings-follow-up-behavior", "settings-follow-up-behavior-select"),
        key!("rune.camp.setprefs.followUps.title"),
        RowDescription::Static(key!("rune.camp.setprefs.followUps.description")),
        |s| s.follow_up.name(),
        |x, id| x.follow_up = FollowUp::parse(Some(id)),
    )
    .keywords("queue steer follow up"),
    #[cfg(not(target_arch = "wasm32"))]
    PreferenceRow::switch_host(
        PreferencePage::General,
        PreferenceKey::new("settings-keep-service-running", "keep-service-running-switch"),
        key!("settings.general.row.keepServiceRunning.title"),
        key!("rune.camp.setprefs.keepRunning.description"),
        |s| s.keep_service_running,
        |s, on| s.set_keep_service_running(on),
    )
    .label_static()
    .keywords("background service server quit exit close stop"),
    gen_switch("settings-shared-side-panel", "shared-side-panel-switch", key!("rune.camp.setprefs.sidePanel.title"), key!("settings.general.row.sharedSidePanel.description"), |s| s.shared_side_panel, |x, on| x.shared_side_panel = on)
        .keywords("right side panel review sidebar persist keep open sessions switch"),
    gen_switch("settings-spellcheck", "spellcheck-switch", key!("settings.general.row.spellcheck.title"), key!("rune.camp.setprefs.spellcheck.description"), |s| s.spellcheck, |x, on| x.spellcheck = on).keywords("spelling spell check dictionary"),
    gen_select(
        "settings-general-shell",
        "settings-general-shell-select",
        key!("settings.general.row.shell.title"),
        key!("rune.camp.setprefs.shell.description"),
        shells,
        ChoiceCurrent::Borrowed(current_shell),
        ChoiceWrite::Host(set_shell),
    )
    .keywords("terminal shell bash zsh fish powershell pwsh cmd"),
    gen_select(
        "settings-permissions",
        "settings-permissions-select",
        key!("rune.camp.composer.permissions"),
        key!("rune.camp.setprefs.permissions.description"),
        permission_modes,
        ChoiceCurrent::Borrowed(permission_mode),
        ChoiceWrite::Host(|s, id, _| s.set_permission_mode(id)),
    )
    .keywords("permissions approve allow auto accept ask first edits plan full access default"),
];

/// Privacy's one row, as the board draws it. Camp shares no usage yet, so the switch reads off
/// and pressing it says so; a forced screen shows the board's, on.
fn privacy<H: SettingsHost + 'static>(s: &H, p: &Pal) -> El {
    let title = t!("rune.camp.setprefs.usage.title");
    let control = switch(p, "share-usage-switch", s.board_sample()).padding(0.0).label_static(title).on_press(|s: &mut H| super::platforms::not_ready(s));
    let row = setting(p, "settings-share-usage", title, t!("rune.camp.setprefs.usage.description"), control);
    super::section(p, "settings-privacy-section", Some(t!("rune.camp.setprefs.privacy")), list(p, "settings-privacy-list", vec![row]))
}

#[inline(never)]
fn build_general_section<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal) -> El {
    let rows = super::rows(s, p, 20.0, preferences::render_rows(s, p, MAIN_PREFERENCES));
    super::section(p, "settings-general-section", Some(t!("settings.general.section.general")), list(p, "settings-list", rows))
}

#[inline(never)]
pub fn view<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal) -> El {
    let shared_inputs = (
        super::pal_key(p),
        (crate::rows_wrap(), crate::compact()),
        opencode_i18n::locale().id(),
        opencode_ui::scroller::device_scale().to_bits(),
        (opencode_ui::style::touch_controls(), opencode_ui::style::hover_none(), opencode_ui::style::settled_software()),
    );
    // Read through the host, so not tracked: the shells arrive from the server after the page opens.
    let host_inputs = (s.sessions_in_sidebar(), s.permission_mode().to_owned(), s.permission_modes(), current_shell(s).to_owned(), shells(s));
    let general_inputs = (shared_inputs, s.narrow(), host_inputs);
    // Isolate the native rows from contributed plugin sections so background plugin updates
    // (e.g. `plugin:updater`) rebuild only their own small card.
    let general = rune::region_with("settings-general-section", general_inputs, || build_general_section(s, p));
    let body = col().w_full().gap(16.0).child(general).child(privacy(s, p));
    page(p, "settings-general-page", header(p, t!("settings.tab.preferences"), t!("rune.camp.setprefs.prefs.description")), body)
}

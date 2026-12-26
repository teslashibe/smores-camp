//! setprefsfix: Settings › Advanced (`more`), the rows DesktopSettingsPrefs, DesktopSettingsLook
//! and DesktopSettingsNotes leave out, so each saved setting keeps a place to change it. The rail
//! has no row for it, as the boards draw none: the palette's Open advanced settings, settings
//! search (its rows, and the page by its name) and its id (`more`, or `advanced`) open it.
//!
//! General: where new sessions start and their worktree, Show agent, Pinch to zoom, Close to
//! tray on Windows, the narrow window's diff wrapping and title bar, Terminal placement, Option as
//! Meta on macOS and the Windows shells' prompt marks. Then the Timeline section (`timeline.rs`);
//! Appearance: Terminal font, Smooth timeline, Text rendering and Renderer; Desktop notifications:
//! Message previews; Sound effects: each event's sound and the interface's; and the sections
//! plugins put on Preferences (`page: "general"`, the updater's Updates).

use std::borrow::Cow;

use opencode_i18n::{key, t};
use opencode_ui::palette::Pal;
use opencode_ui::popup::PopupHost;
use opencode_ui::style::UI;
use opencode_ui::terminal_font::{ResolveMode, TERMINAL_FALLBACK, is_live_resolvable, resolve_custom};
use rune::{Color, El, Family, TextStyle, Tx, col, el, row, text};

use super::appearance::find;
use super::{BODY, header, page, select, select_some, text_field};
use crate::host::SettingsHost;
use crate::preferences::{self, ChoiceCurrent, ChoiceWrite, PreferenceKey, PreferencePage, PreferenceRow, RowDescription};
use crate::types::{DockPlacement, NotifyKind, Renderer, RendererOverride, TERMINAL_FONTS, TerminalMarkShell, TextRenderer};
use crate::{Choice as _, Settings, StartIn, TitlebarPosition, Worktree, change_settings, list, prefs, set_terminal_placement, setting, setting_with, switch};

const GENERAL: opencode_i18n::Key = key!("settings.general.section.general");
const LOOK: opencode_i18n::Key = key!("settings.general.section.appearance");
const NOTIFICATIONS: opencode_i18n::Key = key!("settings.general.section.notifications");
const SOUNDS: opencode_i18n::Key = key!("settings.general.section.sounds");

/// What an empty Terminal font field applies: IBM Plex Mono, the terminal's default and the
/// design's (`Settings::default().terminal_font`).
const TERMINAL_DEFAULT: usize = 1;
/// The face a typed family is saved over: OpenMono, which `lib.rs` `terminal_face` reads a typed
/// name on.
const TERMINAL_TYPED: usize = 3;

fn is_macos(_: &Settings, _: &dyn SettingsHost) -> bool {
    cfg!(target_os = "macos")
}

/// New sessions start in: Default directory names the folder the server reports (`GET /api/location`).
fn start_in_description(st: &Settings, s: &dyn SettingsHost) -> Cow<'static, str> {
    match (st.start_in, s.server_directory()) {
        (StartIn::Directory, Some(dir)) => Cow::Owned(t!("rune.settings.newSession.startIn.directoryDescription", directory = dir)),
        (StartIn::Directory, None) => Cow::Borrowed(t!("rune.settings.newSession.startIn.directoryUnknown")),
        (StartIn::Project, _) => Cow::Borrowed(t!("rune.settings.newSession.startIn.description")),
    }
}

fn worktree_description(st: &Settings, _: &dyn SettingsHost) -> Cow<'static, str> {
    Cow::Borrowed(match st.worktree {
        Worktree::Default => t!("rune.settings.newSession.worktree.defaultDescription"),
        Worktree::New => t!("rune.settings.newSession.worktree.newDescription"),
        Worktree::LastUsed => t!("rune.settings.newSession.worktree.lastUsedDescription"),
    })
}

fn toggle_terminal_mark(s: &mut dyn SettingsHost, id: &'static str) {
    change_settings(s, |x| {
        if x.terminal_marks.iter().any(|m| m == id) {
            x.terminal_marks.retain(|m| m != id);
        } else {
            x.terminal_marks.push(id.to_owned());
        }
    });
}

/// A General switch, named by its title for screen readers as every switch on this page is.
const fn more_switch(target: &'static str, control: &'static str, title: opencode_i18n::Key, description: opencode_i18n::Key, get: fn(&Settings) -> bool, write: fn(&mut Settings, bool)) -> PreferenceRow {
    PreferenceRow::switch(PreferencePage::More, PreferenceKey::new(target, control), title, description, get, write).section(GENERAL).label_static()
}

const fn more_choice<C: crate::Choice>(target: &'static str, control: &'static str, title: opencode_i18n::Key, description: RowDescription, get: fn(&Settings) -> &'static str, write: fn(&mut Settings, &str)) -> PreferenceRow {
    PreferenceRow::choice::<C>(PreferencePage::More, PreferenceKey::new(target, control), title, description, get, write).section(GENERAL)
}

/// The General section's rows above Terminal placement, as Preferences had them.
pub(crate) const PREFERENCES: &[PreferenceRow] = &[
    more_choice::<StartIn>("settings-new-session-start", "settings-new-session-start-select", key!("rune.settings.newSession.startIn.title"), RowDescription::Dynamic(start_in_description), |s| s.start_in.name(), |x, id| x.start_in = StartIn::parse(Some(id)))
        .search_description(key!("rune.settings.newSession.startIn.description"))
        .keywords("new session start project default directory folder"),
    more_choice::<Worktree>("settings-new-session-worktree", "settings-new-session-worktree-select", key!("rune.settings.newSession.worktree.title"), RowDescription::Dynamic(worktree_description), |s| s.worktree.name(), |x, id| x.worktree = Worktree::parse(Some(id)))
        .search_description(key!("rune.settings.newSession.worktree.defaultDescription"))
        .keywords("worktree workspace checkout new last used")
        .visible(|st, _| st.start_in == StartIn::Project),
    more_switch("settings-show-custom-agents", "show-agent", key!("settings.general.row.showCustomAgents.title"), key!("settings.general.row.showCustomAgents.description"), |s| s.show_agent, |x, on| x.show_agent = on).omit_search_description(),
    PreferenceRow::switch_host_tx(
        PreferencePage::More,
        PreferenceKey::new("settings-pinch-zoom", "pinch-zoom-switch"),
        key!("settings.general.row.pinchZoom.title"),
        key!("settings.general.row.pinchZoom.description"),
        |s| s.pinch_zoom,
        |s, on, tx| s.set_pinch_zoom(on, tx),
    )
    .section(GENERAL)
    .label_static()
    .omit_search_description(),
    #[cfg(windows)]
    more_switch("settings-close-to-tray", "close-to-tray-switch", key!("rune.settings.general.row.closeToTray.title"), key!("rune.settings.general.row.closeToTray.description"), |s| s.close_to_tray, |x, on| x.close_to_tray = on)
        .keywords("close minimize hide tray background taskbar notification area windows")
        .omit_search_description(),
    more_switch("settings-mobile-diff-wrap", "mobile-diff-wrap-switch", key!("plugin.review.settings.wrapLines.title"), key!("plugin.review.settings.wrapLines.description"), |s| s.mobile_diff_wrap, |x, on| x.mobile_diff_wrap = on)
        .keywords("diff wrap lines")
        .omit_search_description(),
    more_switch("settings-mobile-titlebar-bottom", "mobile-titlebar-bottom-switch", key!("settings.general.row.mobileTitlebarBottom.title"), key!("settings.general.row.mobileTitlebarBottom.description"), |s| s.mobile_titlebar == TitlebarPosition::Bottom, |x, on| x.mobile_titlebar = if on { TitlebarPosition::Bottom } else { TitlebarPosition::Top })
        .visible(|_, s| s.narrow())
        .unindexed(),
];

/// macOS's Option as Meta, under Terminal placement.
pub(crate) const TAIL_PREFERENCES: &[PreferenceRow] = &[more_switch("terminal-option-meta", "terminal-option-meta-switch", key!("rune.settings.general.row.terminalOptionMeta.title"), key!("rune.settings.general.row.terminalOptionMeta.description"), |s| s.terminal_option_meta, |x, on| x.terminal_option_meta = on)
    .keywords("terminal option alt meta esc keyboard")
    .visible(is_macos)
    .omit_search_description()];

/// Appearance's switch; Terminal font, Text rendering and Renderer are drawn here ([`look_rows`]).
pub(crate) const LOOK_PREFERENCES: &[PreferenceRow] = &[PreferenceRow::switch(
    PreferencePage::More,
    PreferenceKey::new("settings-smooth-timeline", "smooth-timeline-switch"),
    key!("rune.settings.experimental.row.smoothTimeline.title"),
    key!("rune.settings.experimental.row.smoothTimeline.description"),
    Settings::smooth_timeline,
    |x, on| x.smooth_timeline = Some(on),
)
.section(LOOK)
.label_static()
.read_host(|host| host.settings().effective_smooth_timeline(host.is_settled_software()))
.keywords("motion animation pending working queue steer tray delivery")];

pub(crate) const NOTIFY_PREFERENCES: &[PreferenceRow] = &[PreferenceRow::switch(
    PreferencePage::More,
    PreferenceKey::new("settings-notifications-previews", "notify-previews"),
    key!("rune.settings.notifications.previews.title"),
    key!("rune.settings.notifications.previews.description"),
    |s| s.notify.previews,
    |x, on| x.notify.previews = on,
)
.section(NOTIFICATIONS)
.label_static()
.keywords("desktop notifications message previews reply error privacy screen share")];

fn preview_sound(s: &mut dyn SettingsHost, id: &str) {
    if id != "none" {
        s.play_sound(id);
    }
}

fn sound_options(_: &dyn SettingsHost) -> Vec<(String, String)> {
    std::iter::once(("none".to_owned(), t!("sound.option.none").to_owned()))
        .chain(prefs::SOUNDS.iter().map(|(id, l)| ((*id).to_owned(), opencode_i18n::I18N.text(*l).to_owned())))
        .collect()
}

fn agent_sound(s: &dyn SettingsHost) -> &str { s.settings().sounds.agent.as_deref().unwrap_or("none") }
fn permissions_sound(s: &dyn SettingsHost) -> &str { s.settings().sounds.permissions.as_deref().unwrap_or("none") }
fn questions_sound(s: &dyn SettingsHost) -> &str { s.settings().sounds.questions.as_deref().unwrap_or("none") }
fn errors_sound(s: &dyn SettingsHost) -> &str { s.settings().sounds.errors.as_deref().unwrap_or("none") }

/// Picks sound `id` (or none, which switches the sound off on Notifications too) and plays it,
/// as Desktop previews a pick.
fn pick_sound(s: &mut dyn SettingsHost, kind: NotifyKind, id: &str) {
    let picked = (id != "none").then_some(id);
    change_settings(s, |x| x.sounds.pick(kind, picked));
    if let Some(id) = picked {
        s.play_sound(id);
    }
}

const fn sound_row(target: &'static str, control: &'static str, title: opencode_i18n::Key, description: opencode_i18n::Key, current: fn(&dyn SettingsHost) -> &str, write: fn(&mut dyn SettingsHost, &str, &mut Tx), keywords: &'static str) -> PreferenceRow {
    PreferenceRow::select(PreferencePage::More, PreferenceKey::new(target, control), title, RowDescription::Static(description), sound_options, ChoiceCurrent::Borrowed(current), ChoiceWrite::Host(write))
        .section(SOUNDS)
        .keywords(keywords)
        .preview(preview_sound)
}

pub(crate) const SOUND_PREFERENCES: &[PreferenceRow] = &[
    sound_row("settings-sounds-agent-sound", "settings-sounds-agent-select", key!("settings.general.sounds.agent.title"), key!("settings.general.sounds.agent.description"), agent_sound, |s, id, _| pick_sound(s, NotifyKind::Agent, id), "sound audio agent pick choose"),
    sound_row("settings-sounds-permissions-sound", "settings-sounds-permissions-select", key!("settings.general.sounds.permissions.title"), key!("settings.general.sounds.permissions.description"), permissions_sound, |s, id, _| pick_sound(s, NotifyKind::Permission, id), "sound audio permissions pick choose"),
    sound_row("settings-sounds-questions-sound", "settings-sounds-questions-select", key!("settings.general.sounds.questions.title"), key!("settings.general.sounds.questions.description"), questions_sound, |s, id, _| pick_sound(s, NotifyKind::Question, id), "sound audio questions mcp elicitation input pick choose"),
    sound_row("settings-sounds-errors-sound", "settings-sounds-errors-select", key!("settings.general.sounds.errors.title"), key!("settings.general.sounds.errors.description"), errors_sound, |s, id, _| pick_sound(s, NotifyKind::Error, id), "sound audio errors pick choose"),
    PreferenceRow::switch(
        PreferencePage::More,
        PreferenceKey::new("settings-sounds-interface", "sounds-interface-switch"),
        key!("settings.general.sounds.interface.title"),
        key!("settings.general.sounds.interface.description"),
        |s| s.sounds.interface,
        |x, on| x.sounds.interface = on,
    )
    .section(SOUNDS)
    .label_static()
    .keywords("sound audio interface effects wordmark logo"),
];

/// Whether the Terminal font's typed name waits to be applied. A keystroke that names neither a
/// bundled face nor an installed family waits ([`Self::Pending`]) until the name resolves or the
/// field is committed (Enter, leaving the field or the page, closing Settings), so typing does not
/// probe the registry, write the settings file and redraw the terminal for every letter.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum TerminalFontEdit {
    #[default]
    Synced,
    Pending,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum TerminalFontEvent {
    Changed { live_ready: bool },
    Commit,
}

/// Steps the edit; true when the typed name should be applied now.
fn step_terminal_edit(state: &mut TerminalFontEdit, event: TerminalFontEvent) -> bool {
    match (*state, event) {
        (_, TerminalFontEvent::Changed { live_ready: true }) | (TerminalFontEdit::Pending, TerminalFontEvent::Commit) => {
            *state = TerminalFontEdit::Synced;
            true
        }
        (_, TerminalFontEvent::Changed { live_ready: false }) => {
            *state = TerminalFontEdit::Pending;
            false
        }
        (TerminalFontEdit::Synced, TerminalFontEvent::Commit) => false,
    }
}

/// The terminal font a typed name sets: a bundled face by its name ("CommitMono" too), the
/// default for an empty field, else the typed family over OpenMono.
fn terminal_target(typed: &str) -> (usize, &str) {
    let found = if typed.is_empty() { Some(TERMINAL_DEFAULT) } else { find(&TERMINAL_FONTS, typed).or_else(|| find(&["CommitMono"], typed).map(|_| 0)) };
    match found {
        Some(i) => (i, ""),
        None => (TERMINAL_TYPED, typed),
    }
}

fn terminal_saved(st: &Settings, index: usize, custom: &str) -> bool {
    st.terminal_font == index && st.terminal_font_name == custom
}

fn terminal_changed(s: &mut dyn SettingsHost, tx: &mut Tx) {
    let typed = s.settings_pages().fonts.terminal.text.trim().to_owned();
    let (index, custom) = terminal_target(&typed);
    let live_ready = custom.is_empty() || is_live_resolvable(custom);
    let apply = step_terminal_edit(&mut s.settings_pages_mut().fonts.terminal_edit, TerminalFontEvent::Changed { live_ready });
    if apply && !terminal_saved(s.settings(), index, custom) {
        s.set_terminal_font(index, custom, tx);
    }
}

fn take_pending_terminal_font(s: &mut dyn SettingsHost) -> Option<(usize, String)> {
    if !step_terminal_edit(&mut s.settings_pages_mut().fonts.terminal_edit, TerminalFontEvent::Commit) {
        return None;
    }
    let typed = s.settings_pages().fonts.terminal.text.trim().to_owned();
    let (index, custom) = terminal_target(&typed);
    (!terminal_saved(s.settings(), index, custom)).then(|| (index, custom.to_owned()))
}

fn terminal_commit(s: &mut dyn SettingsHost, tx: &mut Tx) {
    if let Some((index, custom)) = take_pending_terminal_font(s) {
        s.set_terminal_font(index, &custom, tx);
    }
}

/// Applies a Terminal font typed and not yet applied, on leaving Advanced or closing Settings.
pub(crate) fn commit_terminal_font_on_leave(s: &mut dyn SettingsHost) {
    if let Some((index, custom)) = take_pending_terminal_font(s) {
        s.apply_terminal_font(index, &custom);
    }
}

/// The face the Terminal font field draws its name in: the terminal's own.
fn terminal_face(st: &Settings) -> TextStyle {
    let custom = st.terminal_font_name.trim();
    let family = if !custom.is_empty() {
        Family::Named(resolve_custom(custom, ResolveMode::Live).unwrap_or(TERMINAL_FALLBACK))
    } else {
        match st.terminal_font {
            0 => Family::Named("CommitMono, OpenMono, OpenMono Icons"),
            1 => Family::Named("IBM Plex Mono, OpenMono, OpenMono Icons"),
            2 => Family::SystemMono,
            _ => Family::Named(TERMINAL_FALLBACK),
        }
    };
    let mut face = TextStyle::new(13.0, 400.0).lh(16.0);
    face.family = family;
    face
}

#[inline(never)]
fn terminal_placement_row(p: &Pal, control: El) -> (&'static str, El) {
    let help = t!("rune.settings.general.row.terminalPlacement.description");
    let help = if cfg!(windows) { format!("{help} {}", t!("rune.settings.general.row.terminalPlacement.wslFolder")) } else { help.to_owned() };
    ("terminal-placement", setting(p, "terminal-placement", t!("rune.settings.general.row.terminalPlacement.title"), &help, control))
}

#[inline(never)]
fn placement_radio_face(p: &Pal, pl: DockPlacement, label: &'static str, on: bool) -> El {
    use opencode_ui::focus::FocusExt;
    row()
        .key(format!("placement-{}", pl.name()))
        .role("radio")
        .label_static(label)
        .focus_selected(on)
        .focus_default(p)
        .h(24.0)
        .px(10.0)
        .center()
        .radius(4.0)
        .fill(if on { p.bg_base } else { Color::TRANSPARENT })
        .hover(if on { p.bg_base } else { p.hover })
        .child(text(label).font(UI).color(if on { p.text } else { p.muted }))
}

/// Side or Bottom: where the terminal opens.
#[inline(never)]
fn placement<H: SettingsHost + 'static>(s: &H, p: &Pal) -> El {
    let current = s.settings().terminal_placement;
    let items = [(DockPlacement::Side, t!("rune.settings.general.row.terminalPlacement.side")), (DockPlacement::Bottom, t!("rune.settings.general.row.terminalPlacement.bottom"))]
        .map(|(pl, label)| placement_radio_face(p, pl, label, current == pl).on_press(move |s: &mut H, tx: &mut Tx| set_terminal_placement(s, pl, tx)));
    row().key("terminal-placement-control").role("radiogroup").labelled_by("title").focus_group().gap(2.0).padding(2.0).radius(6.0).fill(p.layer2).children(items)
}

/// A Windows shell's prompt marks row.
#[inline(never)]
fn terminal_mark_row(p: &Pal, shell: TerminalMarkShell, control: El) -> (&'static str, El) {
    let description = match shell {
        TerminalMarkShell::Cmd => t!("rune.settings.general.row.terminalMarks.descriptionCmd").to_owned(),
        TerminalMarkShell::GitBash | TerminalMarkShell::Wsl => t!("rune.settings.general.row.terminalMarks.descriptionBash", shell = shell.label()),
        TerminalMarkShell::Pwsh | TerminalMarkShell::PowerShell => t!("rune.settings.general.row.terminalMarks.description", shell = shell.label()),
    };
    let title = t!("rune.settings.general.row.terminalMarks.title", shell = shell.label());
    (shell.setting_key(), setting(p, shell.setting_key(), &title, &description, control))
}

#[inline(never)]
fn general_section<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal) -> El {
    let mut rows = preferences::render_rows(s, p, PREFERENCES);
    rows.push(terminal_placement_row(p, placement(s, p)));
    preferences::push_rows(s, p, TAIL_PREFERENCES, &mut rows);
    if cfg!(windows) {
        for shell in TerminalMarkShell::ALL {
            let id = shell.id();
            let on = s.settings().terminal_marks.iter().any(|m| m == id);
            let control = switch(p, &format!("{}-switch", shell.setting_key()), on)
                .label(t!("rune.settings.general.row.terminalMarks.title", shell = shell.label()))
                .on_press(move |s: &mut H| toggle_terminal_mark(s, id));
            rows.push(terminal_mark_row(p, shell, control));
        }
    }
    super::section(p, "settings-more-general-section", Some(t!("settings.general.section.general")), list(p, "settings-more-general-list", super::rows(s, p, 20.0, rows)))
}

fn pick_text_renderer(s: &mut dyn SettingsHost, id: &str, _: &mut Tx) {
    s.set_text_renderer(TextRenderer::parse(Some(id)));
}

fn pick_renderer(s: &mut dyn SettingsHost, id: &str, _: &mut Tx) {
    s.set_renderer(Renderer::parse(Some(id)));
}

/// Text rendering's description, and what the choice falls back to here when it does.
fn text_rendering_note(s: &dyn SettingsHost) -> String {
    match s.text_rendering_fallback_reason() {
        Some(reason) if !reason.is_empty() => format!("{} {reason}.", t!("rune.textRendering.description")),
        _ => t!("rune.textRendering.description").to_owned(),
    }
}

/// Renderer's description, the renderer in use and any override, and Restart to apply under them
/// when the saved choice is not the one this run started with.
fn renderer_about<H: SettingsHost + 'static>(s: &H, p: &Pal) -> El {
    let desc = if cfg!(target_arch = "wasm32") { t!("rune.renderer.description.web") } else { t!("rune.renderer.description") };
    let launch = s.renderer_override().map_or_else(|| s.launch_renderer(), RendererOverride::renderer);
    let active = if s.active_renderer().is_cpu() {
        t!("rune.renderer.active.cpu")
    } else if launch == Renderer::Cpu {
        t!("rune.renderer.active.gpuForEffect")
    } else {
        t!("rune.renderer.active.gpu")
    };
    let status = match s.renderer_override() {
        Some(RendererOverride::Env(mode)) => format!("{active} {}", t!("rune.renderer.override.env", mode = mode.label())),
        Some(RendererOverride::Flag(mode)) => format!("{active} {}", t!("rune.renderer.override.flag", mode = mode.label())),
        None => active.to_owned(),
    };
    let block = col().gap(6.0).child(text(desc).font(BODY).color(p.muted).wrap()).child(text(status).key("setting-settings-renderer-status").font(BODY).color(p.muted).wrap());
    match restart_button::<H>(s, p) {
        Some(restart) => block.child(el().pt(2.0).self_start().child(restart)),
        None => block,
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn restart_button<H: SettingsHost + 'static>(s: &H, p: &Pal) -> Option<El> {
    if s.renderer_override().is_some() || s.settings().renderer == s.launch_renderer() {
        return None;
    }
    Some(
        opencode_ui::widgets::button(t!("rune.renderer.restart"), rune_kit::ButtonVariant::Neutral)
            .on_press(|s: &mut H, tx: &mut Tx| s.relaunch(tx))
            .build(&opencode_ui::palette::kit(p))
            .key("settings-renderer-restart"),
    )
}

#[cfg(target_arch = "wasm32")]
fn restart_button<H: SettingsHost + 'static>(_: &H, _: &Pal) -> Option<El> {
    None
}

/// Appearance's rows: Terminal font, Smooth timeline, Text rendering and Renderer.
#[inline(never)]
fn look_section<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal) -> El {
    let st = s.settings();
    let title = t!("settings.general.row.terminalFont.title");
    let field = text_field::<H>(p, "settings-terminal-font-input", title, TERMINAL_FONTS[TERMINAL_DEFAULT], &s.settings_pages().fonts.terminal, terminal_face(st), |st| &mut st.fonts.terminal, terminal_changed, Some(terminal_commit));
    let mut rows = vec![("settings-terminal-font", setting(p, "settings-terminal-font", title, t!("settings.general.row.terminalFont.description"), field))];
    preferences::push_rows(s, p, LOOK_PREFERENCES, &mut rows);
    let renderers = TextRenderer::ALL
        .iter()
        .map(|r| match r.support() {
            rune::SmoothingSupport::No(reason) => (r.name().to_owned(), format!("{} ({reason})", r.label()), false),
            _ => (r.name().to_owned(), r.label().to_owned(), true),
        })
        .collect();
    let text_rendering = select_some(s, p, "settings-text-renderer-select", t!("rune.textRendering.title"), renderers, st.text_renderer.name(), pick_text_renderer);
    rows.push(("settings-text-renderer", setting(p, "settings-text-renderer", t!("rune.textRendering.title"), &text_rendering_note(s), text_rendering)));
    let renderer = select(s, p, "settings-renderer-select", t!("rune.renderer.title"), Renderer::ALL.iter().map(|r| (r.name().to_owned(), r.label().to_owned())).collect(), st.renderer.name(), pick_renderer);
    rows.push(("settings-renderer", setting_with(p, "settings-renderer", t!("rune.renderer.title"), renderer_about(s, p), renderer, false)));
    super::section(p, "settings-more-look-section", Some(t!("settings.general.section.appearance")), list(p, "settings-more-look-list", super::rows(s, p, 20.0, rows)))
}

#[inline(never)]
fn rows_section<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal, key: &str, title: opencode_i18n::Key, rows: &[PreferenceRow]) -> El {
    let rows = super::rows(s, p, 20.0, preferences::render_rows(s, p, rows));
    super::section(p, key, Some(opencode_i18n::I18N.text(title)), list(p, &format!("{key}-list"), rows))
}

pub fn view<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal) -> El {
    // What the native sections read from the host rather than from saved settings, so they are
    // rebuilt when it changes; the plugins' sections outside them rebuild on their own ticks.
    let host_inputs = (
        super::pal_key(p),
        (crate::rows_wrap(), crate::compact(), s.narrow()),
        opencode_i18n::locale().id(),
        opencode_ui::scroller::device_scale().to_bits(),
        (opencode_ui::style::touch_controls(), opencode_ui::style::hover_none(), opencode_ui::style::settled_software()),
        s.server_directory().map(str::to_owned),
        (s.active_renderer().is_cpu(), s.launch_renderer(), s.renderer_override(), s.is_settled_software(), s.text_rendering_fallback_reason()),
    );
    let native = rune::region_with("settings-more-native", host_inputs, || {
        col()
            .w_full()
            .gap(32.0)
            .child(general_section(s, p))
            .child(super::timeline::section(s, p))
            .child(look_section(s, p))
            .child(rows_section(s, p, "settings-more-notifications-section", NOTIFICATIONS, NOTIFY_PREFERENCES))
            .child(rows_section(s, p, "settings-more-sounds-section", SOUNDS, SOUND_PREFERENCES))
    });
    let body = col().w_full().gap(32.0).child(native).children(s.plugin_sections_for_page(p, "general"));
    page(p, "settings-more-page", header(p, t!("settings.timeline.advanced"), t!("rune.camp.setprefs.more.description")), body)
}

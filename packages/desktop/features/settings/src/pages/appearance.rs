//! Settings › Appearance, as DesktopSettingsLook draws it: Colour scheme, Theme (the design's
//! two, S’mores and OpenCode, then any a plugin or a theme file adds), the Interface and Code
//! fonts as 240 pt fields in their own faces, Zoom and Reduce motion.
//!
//! The rows the page had that the board leaves out are on Advanced (`more.rs`): Terminal font,
//! Smooth timeline, Text rendering and Renderer.

use opencode_i18n::{key, t};
use opencode_ui::palette::Pal;
use opencode_ui::popup::PopupHost;
use opencode_ui::terminal_font::is_live_resolvable;
use rune::{El, Family, TextEdit, TextStyle, Tx};

use super::{header, page, select_wide, text_field};
use crate::host::SettingsHost;
use crate::preferences::{self, ChoiceCurrent, ChoiceWrite, PreferenceKey, PreferencePage, PreferenceRow, RowDescription, map_options};
use crate::types::{CODE_FONTS, Font, ReduceMotion, Scheme, TERMINAL_FONTS, UI_FONTS, ZOOM_LEVELS};
use crate::{Settings, list, setting};

/// Desktop's defaults, each field's placeholder (`sansDefault`, `monoDefault`).
const UI_DEFAULT: &str = "Inter";
const CODE_DEFAULT: &str = "IBM Plex Mono";

/// The zoom levels a forced screen lists: the board's three, in percent.
const BOARD_ZOOM: &[&str] = &["100", "110", "125"];

/// The font fields as typed.
#[derive(Default)]
pub struct Fields {
    pub ui: TextEdit,
    pub code: TextEdit,
    /// The terminal's, on Advanced (`more.rs`).
    pub terminal: TextEdit,
    /// Whether the terminal's typed name waits to be applied (`more::TerminalFontEdit`).
    pub(crate) terminal_edit: super::more::TerminalFontEdit,
}

impl Fields {
    /// The fields for the saved fonts: each font's name, a default's too, as the board shows it.
    pub fn from(s: &Settings) -> Fields {
        let named = |custom: &str, name: &str| TextEdit::new(if custom.is_empty() { name } else { custom });
        Fields {
            ui: named(&s.ui_font_name, UI_FONTS[s.ui_font.min(UI_FONTS.len() - 1)].name),
            code: named(&s.code_font_name, CODE_FONTS[s.code_font.min(CODE_FONTS.len() - 1)].name),
            terminal: named(&s.terminal_font_name, TERMINAL_FONTS[s.terminal_font.min(TERMINAL_FONTS.len() - 1)]),
            terminal_edit: super::more::TerminalFontEdit::Synced,
        }
    }

    pub fn blur(&mut self) {
        self.ui.focused = false;
        self.code.focused = false;
        self.terminal.focused = false;
    }
}

/// The bundled face a typed name is: matched without case or spaces.
pub(super) fn find(names: &[&str], typed: &str) -> Option<usize> {
    let squash = |s: &str| s.chars().filter(|c| !c.is_whitespace()).collect::<String>().to_lowercase();
    let typed = squash(typed);
    names.iter().position(|n| squash(n) == typed)
}

fn resolve_bundled_font<'a>(fonts: &[Font], typed: &'a str) -> (usize, &'a str) {
    let names: Vec<&str> = fonts.iter().map(|f| f.name).collect();
    match if typed.is_empty() { Some(0) } else { find(&names, typed) } {
        Some(i) => (i, ""),
        None => (0, typed),
    }
}

fn ui_changed(s: &mut dyn SettingsHost, tx: &mut Tx) {
    let typed = s.settings_pages().fonts.ui.text.trim().to_owned();
    let (index, custom) = resolve_bundled_font(&UI_FONTS, &typed);
    s.set_ui_font(index, custom, tx);
}

/// The Code font, which the board says is used in code, files and the terminal, so the terminal
/// takes the same face (Advanced's Terminal font sets it apart again). A typed name the system
/// does not have changes only the code font: the terminal could not draw it.
fn code_changed(s: &mut dyn SettingsHost, tx: &mut Tx) {
    let typed = s.settings_pages().fonts.code.text.trim().to_owned();
    let (index, custom) = resolve_bundled_font(&CODE_FONTS, &typed);
    s.set_code_font(index, custom, tx);
    let terminal = if custom.is_empty() { find(&TERMINAL_FONTS, CODE_FONTS[index].name).map(|i| (i, "")) } else { is_live_resolvable(custom).then_some((3, custom)) };
    if let Some((i, name)) = terminal
        && (s.settings().terminal_font != i || s.settings().terminal_font_name != name)
    {
        s.set_terminal_font(i, name, tx);
        s.settings_pages_mut().fonts.terminal = TextEdit::new(if name.is_empty() { TERMINAL_FONTS[i] } else { name });
    }
}

fn pick_zoom(s: &mut dyn SettingsHost, id: &str, tx: &mut Tx) {
    tx.instant();
    s.set_zoom_level(id.parse::<f32>().unwrap_or(100.0) / 100.0);
}

/// The themes the design lists, by id: S’mores, then OpenCode.
const THEMES: [(&str, opencode_i18n::Key); 2] = [
    (opencode_ui::themes::DEFAULT_PREF, key!("rune.camp.setprefs.theme.smores")),
    (opencode_ui::themes::DEFAULT, key!("rune.camp.setprefs.theme.opencode")),
];

/// setprefsfix: a theme the select lists after the design's two: one a plugin (`AddTheme`) or a
/// theme file added, or the saved theme when it is another the app has (an older profile's), so
/// the select names the theme in use. A forced screen lists the design's two.
fn listed_extra(s: &dyn SettingsHost, id: &str) -> bool {
    use opencode_ui::themes::{CONTRAST, is_bundled};
    !s.board_sample() && id != CONTRAST && !THEMES.iter().any(|(own, _)| *own == id) && (!is_bundled(id) || id == s.settings().theme)
}

fn theme_options(s: &dyn SettingsHost) -> Vec<(String, String)> {
    let own = THEMES.iter().map(|(id, label)| ((*id).to_owned(), opencode_i18n::I18N.text(*label).to_owned()));
    let extra: Vec<(String, String)> = opencode_ui::themes::all().iter().filter(|t| listed_extra(s, &t.id)).map(|t| (t.id.clone(), t.name.clone())).collect();
    own.chain(extra).collect()
}

/// The theme the select shows: the saved one when it lists it, else S’mores, which is what an id
/// no theme answers to paints (`themes::index`). The saved id stays as it is until a pick.
fn shown_theme(s: &dyn SettingsHost) -> &str {
    let saved = s.settings().theme.as_str();
    let listed = THEMES.iter().any(|(id, _)| *id == saved) || (listed_extra(s, saved) && opencode_ui::themes::all().iter().any(|t| t.id == saved));
    if listed { saved } else { opencode_ui::themes::DEFAULT_PREF }
}

fn theme_description(_: &Settings, s: &dyn SettingsHost) -> std::borrow::Cow<'static, str> {
    std::borrow::Cow::Borrowed(match shown_theme(s) {
        opencode_ui::themes::DEFAULT => t!("rune.camp.setprefs.theme.opencodeDescription"),
        opencode_ui::themes::DEFAULT_PREF => t!("rune.camp.setprefs.theme.smoresDescription"),
        id if opencode_ui::themes::is_bundled(id) => t!("rune.camp.setprefs.theme.keptDescription"),
        _ => t!("rune.camp.setprefs.theme.addedDescription"),
    })
}

/// The scheme in use. A forced screen shows its board's, System, while its window keeps the
/// scheme it was started in (`--scheme`), which the setting would change.
fn shown_scheme(s: &dyn SettingsHost) -> &str {
    if s.board_sample() { Scheme::System.name() } else { s.settings().scheme.name() }
}

const COLOR_SCHEME: PreferenceRow = PreferenceRow::select(
    PreferencePage::Appearance,
    PreferenceKey::new("settings-color-scheme", "settings-color-scheme-select"),
    key!("rune.camp.setprefs.scheme.title"),
    RowDescription::Static(key!("rune.camp.setprefs.scheme.description")),
    |_| map_options(&Scheme::ALL, Scheme::name, Scheme::label),
    ChoiceCurrent::Borrowed(shown_scheme),
    ChoiceWrite::Host(|s, id, tx| s.set_scheme(Scheme::parse(id), tx)),
)
.keywords("dark mode light mode system color colour scheme");

const THEME: PreferenceRow = PreferenceRow::select(
    PreferencePage::Appearance,
    PreferenceKey::new("settings-theme", "settings-theme-select"),
    key!("settings.general.row.theme.title"),
    RowDescription::Dynamic(theme_description),
    theme_options,
    ChoiceCurrent::Borrowed(shown_theme),
    ChoiceWrite::Host(|s, id, tx| s.set_theme(id, tx)),
)
.search_description(key!("rune.camp.setprefs.theme.smoresDescription"))
.keywords("theme colours colors smores opencode");

const REDUCE_MOTION: PreferenceRow = PreferenceRow::select(
    PreferencePage::Appearance,
    PreferenceKey::new("settings-reduce-motion", "settings-reduce-motion-select"),
    key!("settings.appearance.row.reduceMotion.title"),
    RowDescription::Static(key!("rune.camp.setprefs.reduceMotion.description")),
    |_| map_options(&ReduceMotion::ALL, ReduceMotion::name, ReduceMotion::label),
    ChoiceCurrent::Static(|s| s.reduce_motion.name()),
    ChoiceWrite::Host(|s, id, _| s.set_reduce_motion(ReduceMotion::parse(Some(id)))),
)
.keywords("animation accessibility");

pub(crate) const PREFERENCES: &[PreferenceRow] = &[COLOR_SCHEME, THEME, REDUCE_MOTION];

/// Zoom's choices, the level in use among them; a forced screen lists the board's.
fn zoom_levels(s: &dyn SettingsHost, current: &str) -> Vec<(String, String)> {
    let mut levels: Vec<(String, String)> = ZOOM_LEVELS.iter().map(|l| (format!("{}", (l * 100.0).round() as i32), opencode_i18n::percent(f64::from(*l)))).collect();
    if s.board_sample() {
        levels.retain(|(id, _)| BOARD_ZOOM.contains(&id.as_str()));
    }
    if !levels.iter().any(|(id, _)| id == current) {
        levels.push((current.to_owned(), opencode_i18n::percent(f64::from(s.zoom_level()))));
        levels.sort_by_key(|(id, _)| id.parse::<i32>().unwrap_or(0));
    }
    levels
}

fn face(family: Family) -> TextStyle {
    let mut t = TextStyle::new(13.0, 400.0).lh(16.0);
    t.family = family;
    t
}

pub fn view<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal) -> El {
    let f = &s.settings_pages().fonts;
    let zoom = s.settings().zoom_percent(s.zoom_level());
    let (ui, code, zoom_title) = (t!("rune.camp.setprefs.uiFont.title"), t!("rune.camp.setprefs.codeFont.title"), t!("settings.appearance.row.zoom.title"));
    let rows = vec![
        preferences::render_row(s, p, &COLOR_SCHEME),
        preferences::render_row(s, p, &THEME),
        (
            "settings-ui-font",
            setting(p, "settings-ui-font", ui, t!("rune.camp.setprefs.uiFont.description"), text_field::<H>(p, "settings-ui-font-input", ui, UI_DEFAULT, &f.ui, face(Family::Sans), |st| &mut st.fonts.ui, ui_changed, None)),
        ),
        (
            "settings-code-font",
            setting(p, "settings-code-font", code, t!("rune.camp.setprefs.codeFont.description"), text_field::<H>(p, "settings-code-font-input", code, CODE_DEFAULT, &f.code, face(Family::Mono), |st| &mut st.fonts.code, code_changed, None)),
        ),
        (
            "settings-zoom",
            setting(p, "settings-zoom", zoom_title, t!("rune.camp.setprefs.zoom.description"), select_wide(s, p, "settings-zoom-select", zoom_title, zoom_levels(s, &zoom), &zoom, pick_zoom)),
        ),
        preferences::render_row(s, p, &REDUCE_MOTION),
    ];
    let card = list(p, "appearance-list", super::rows(s, p, 20.0, rows));
    page(p, "settings-appearance-page", header(p, t!("settings.general.section.appearance"), t!("rune.camp.setprefs.look.description")), card)
}

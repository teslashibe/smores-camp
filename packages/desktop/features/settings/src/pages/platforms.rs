//! Settings › Platforms as the board draws it: each platform a row with its mark on a tile, its
//! name over one line, then Connected and Disconnect, or Connect. The rows are a plugin's
//! (`Layout.SetPlatforms`, [`SettingsHost::platform_rows`]) when one lists any; `providers.rs`
//! draws the server's own in the same rows while none does.

use opencode_i18n::t;
use opencode_ui::palette::{Pal, kit};
use opencode_ui::widgets::button;
use rune::{El, Tx, col, icon, text};
use rune_kit::{Badge, ButtonVariant};

use super::providers::{Event, Removal, step_accounts};
use super::{header_with, page, section};
use crate::host::{PlatformRow, SettingsHost};

/// The S’more flame as the boards draw it on a tile, in a 20 by 26 box.
const FLAME: &str = "M10 1 C 13.6 7.2 17.5 10.6 17.5 16 A 7.5 7.5 0 1 1 2.5 16 C 2.5 10.6 6.4 7.2 10 1 Z";

/// The lines that name the Mac, by the server's id for the platform. Other systems keep the
/// line the row had before.
pub(super) const MAC_LINES: &[(&str, opencode_i18n::Key)] = &[
    ("claude-agent", opencode_i18n::key!("rune.camp.setshell.platforms.line.claudeCode")),
    ("ollama", opencode_i18n::key!("rune.camp.setshell.platforms.line.localModels")),
    ("lmstudio", opencode_i18n::key!("rune.camp.setshell.platforms.line.localModels")),
];

/// The line that names the Mac for platform `id`, on a Mac.
pub(super) fn mac_line(id: &str) -> Option<&'static str> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    MAC_LINES.iter().find(|(known, _)| *known == id).map(|(_, key)| opencode_i18n::I18N.text(*key))
}

/// `.oc-tile.l.own` with a platform's 22 pt mark in the text colour.
pub(super) fn mark_tile(p: &Pal, mark: impl Into<rune::IconSource>) -> El {
    crate::rows::tile(p, icon(mark, 22.0).key("mark").color(p.text))
}

/// `.oc-tile.l.own` with the flame, 12 by 16, which keeps its own colour in every theme.
pub(super) fn flame_tile(p: &Pal) -> El {
    let flame = rune::color::hex("#FF6A2B").unwrap_or(p.bg_accent);
    let picture = rune::Shape::new().fill_svg(FLAME, flame).view_box(20.0, 26.0);
    crate::rows::tile(p, rune::canvas(picture).key("mark").size(12.0, 16.0).a11y_hidden())
}

/// `.oc-badge.success`: Connected.
pub(super) fn connected_badge(p: &Pal) -> El {
    let b = Badge::new(t!("dialog.provider.connected")).font(opencode_ui::kit_look::SMALL_MEDIUM);
    match p.look {
        Some(_) => b.colors(p.v2.success.bg, p.v2.success.fg, None).build(&kit(p)),
        None => b.build(&kit(p)).border_layout(),
    }
    .key("connected")
}

/// `.oc-btn.outline`: no fill and a real 1 pt edge in the flat look, the theme's own otherwise.
pub(super) fn outline_button<H: 'static>(p: &Pal, key: String, words: &str, press: impl Fn(&mut H, &mut Tx) + 'static) -> El {
    let b = button(words, ButtonVariant::Outline).on_press(press);
    if p.look.is_none() {
        return b.build(&kit(p)).key(key);
    }
    b.skin_with(|skin| rune_kit::ButtonSkin { ring: None, ..opencode_ui::kit_look::button_skin(ButtonVariant::Outline, skin) }).build(&kit(p)).border(1.0, p.border).key(key)
}

/// One line for a control with nothing behind it in this build.
pub(super) fn not_ready(s: &mut dyn SettingsHost) {
    s.toast_say(t!("rune.camp.setshell.notReady").to_owned(), String::new());
}

/// Runs a row's plugin command, or says it is not ready when no plugin answers to it.
pub(super) fn run(s: &mut dyn SettingsHost, command: &str, tx: &mut Tx) {
    if !s.run_platform_command(command, tx) {
        not_ready(s);
    }
}

/// The key of a row's button: Disconnect on a connected row, Connect on the rest.
pub fn button_key(connected: bool, id: &str) -> String {
    format!("settings-{}-{id}", if connected { "disconnect" } else { "connect" })
}

fn ask_disconnect(s: &mut dyn SettingsHost, name: &str, command: &str, tx: &mut Tx) {
    step_accounts(s, Event::Ask(Removal::Platform { name: name.to_owned(), command: command.to_owned() }), tx);
}

fn row<H: SettingsHost + 'static>(p: &Pal, r: &PlatformRow) -> El {
    let tile = match &r.mark {
        Some(mark) => mark_tile(p, mark.clone()),
        None => flame_tile(p),
    };
    let mut trailing = Vec::new();
    if r.connected {
        trailing.push(connected_badge(p));
        if let Some(command) = r.disconnect.clone() {
            let name = r.name.clone();
            trailing.push(
                button(t!("common.disconnect"), ButtonVariant::Ghost)
                    .on_press(move |s: &mut H, tx: &mut Tx| ask_disconnect(s, &name, &command, tx))
                    .build(&kit(p))
                    .key(button_key(true, &r.id))
                    .label(t!("rune.camp.setshell.platforms.disconnect", name = r.name.as_str())),
            );
        }
    } else {
        // A row with no command behind Connect still has the button, which says so when pressed.
        let command = r.connect.clone();
        let connect = outline_button(p, button_key(false, &r.id), t!("common.connect"), move |s: &mut H, tx: &mut Tx| match &command {
            Some(command) => run(s, command, tx),
            None => not_ready(s),
        });
        // Read aloud, each button names its platform (the words on it stay the board's).
        trailing.push(connect.label(t!("provider.connect.title", provider = r.name.as_str())));
    }
    crate::rows::tiled(p, &format!("platform-{}", r.id), tile, &r.name, &r.line, trailing)
}

/// The page over a plugin's rows: Connected, then each group of the rest under its heading.
pub fn view<H: SettingsHost + 'static>(p: &Pal, rows: &[PlatformRow]) -> El {
    let mut body = col().key("settings-providers").w_full().gap(16.0);
    if rows.is_empty() {
        body = body.child(text(t!("rune.camp.setshell.platforms.empty")).key("settings-platforms-empty").font(opencode_ui::kit_look::UI).color(p.muted).wrap());
    }
    let connected: Vec<El> = rows.iter().filter(|r| r.connected).map(|r| row::<H>(p, r)).collect();
    if !connected.is_empty() {
        body = body.child(section(p, "connected-providers-section", Some(t!("settings.providers.section.connected")), crate::rows::list(p, "connected-providers", connected)));
    }
    let mut groups: Vec<(Option<&str>, Vec<El>)> = Vec::new();
    for r in rows.iter().filter(|r| !r.connected) {
        let group = r.group.as_deref().filter(|g| !g.is_empty());
        match groups.iter_mut().find(|(name, _)| *name == group) {
            Some((_, list)) => list.push(row::<H>(p, r)),
            None => groups.push((group, vec![row::<H>(p, r)])),
        }
    }
    for (at, (name, list)) in groups.into_iter().enumerate() {
        let title = name.unwrap_or(t!("settings.providers.section.popular"));
        body = body.child(section(p, &format!("platforms-group-{at}"), Some(title), crate::rows::list(p, &format!("platforms-{at}"), list)));
    }
    page(p, "settings-providers-page", header_with(p, t!("settings.providers.title"), t!("settings.providers.description"), None), body)
}

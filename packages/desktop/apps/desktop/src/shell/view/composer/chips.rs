//! The closed controls of the bar under the editor, as the composer boards draw them: a 32
//! square add button, the agent and the effort as plain words, the permission mode and the
//! model as 28 tall chips, and no chevrons. What a press opens (the add menu, the pickers, the
//! permissions menu) belongs to those menus: each control here keeps the key its menu hangs from
//! (`add`, `agent`, `model`, `effort`, `permissions`).

use opencode_i18n::t;
use opencode_pickers::menu::{EntryFocus, Gesture};
use rune::{Icon, Spring, TextStyle};
use session_view::composer::CONTROL;

use super::super::*;
use crate::session::composer::permissions::{self, PermissionMode};

/// The boards' chip and word text: 13 on a 20 line.
pub(super) const WORD: TextStyle = UI.lh(20.0);
pub(super) const CHIP_H: f32 = 28.0;
pub(super) const CHIP_PAD: f32 = 8.0;
pub(super) const CHIP_GAP: f32 = 6.0;
const RADIUS: f32 = 6.0;
/// Between the provider and the model in the model's chip.
pub(super) const SEP: &str = "/";

/// The boards' `mic`.
static MIC: Icon = Icon {
    name: "composer-mic",
    view: 24.0,
    body: r#"<rect x="9" y="3" width="6" height="11" rx="3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};

/// The add button at the start of the bar. It opens and closes the add menu as before. While the
/// menu is open it looks as it does at rest, as the attach board draws it: no fill, a muted plus.
pub(super) fn add(s: &App, p: &Pal) -> El {
    let open = s.kernel.slots.get(&crate::add_menu::ADD_MENU).open();
    let mut b = el()
        .key("add")
        .role("button")
        .label_static(t!("ui.promptInput.add"))
        .has_popup(rune::HasPopup::Menu)
        .expanded(open)
        .size(CONTROL, CONTROL)
        .radius(RADIUS)
        .center()
        .focus_inset(p)
        .child(icon(&super::super::chrome::ROW_PLUS, 16.0).color(p.icon_muted))
        .on_press(|s: &mut App, tx: &mut Tx| {
            if s.kernel.slots.get(&crate::add_menu::ADD_MENU).open() {
                s.close_add_menu(crate::add_menu::Close::Outside, tx);
            } else {
                s.open_add_menu(tx);
            }
            crate::popover::motion::toggled(&s.diag.knobs, tx, s.kernel.slots.get(&crate::add_menu::ADD_MENU).open());
        });
    if crate::popup::PRESS_ON_DOWN {
        b = b.press_on_down();
    }
    b = b.hover(p.hover).press(p.pressed);
    if !open {
        b = b.help(t!("ui.promptInput.add")).help_keys(crate::keymap::Bind::Attach.keycaps()).help_above();
    }
    crate::add_menu::shell_hidden(s, b)
}

/// The plus mark the landing page draws where the add button will be: a mark, not a control.
pub(super) fn landing_mark(p: &Pal) -> El {
    icon(&super::super::chrome::ROW_PLUS, 16.0).key("landing-mark").color(p.icon_muted).a11y_hidden()
}

/// The landing page's one word, where the model's chip will be.
pub(super) fn landing_word(p: &Pal) -> El {
    text(t!("rune.camp.composer.landing.chip")).key("landing-word").font(WORD).color(p.muted)
}

/// Opens `kind`'s list as its own trigger does: at the pointer's press without moving the keys
/// into the list, with the first entry focused otherwise.
fn open_picker(s: &mut App, kind: Kind, tx: &mut Tx) {
    let pointer = !tx.by_keys() && !tx.focus_visible() && tx.focused() == Some(kind.key());
    let gesture = if pointer { Gesture::Pointer } else { Gesture::Keyboard(EntryFocus::First) };
    s.open_picker_with(kind, gesture, tx);
    match s.pickers().open() {
        Some(Kind::Model) => tx.instant(),
        Some(_) => crate::popover::motion::opening(&s.diag.knobs, tx),
        None => {}
    }
}

/// What every picker's closed control carries: its name with what is picked, the popup it
/// opens, its help with the shortcut, and the press that opens its list.
fn picker_control(s: &App, p: &Pal, kind: Kind, current: &str, face: El) -> El {
    let open = s.pickers().open() == Some(kind);
    let drawer = s.picker_uses_drawer(kind);
    let base = kind.choose_label();
    let current = current.trim();
    let named = if current.is_empty() || current == base { face.label_static(base) } else { face.label(format!("{base}: {current}")) };
    let mut b = named
        .role("button")
        .has_popup(if kind == Kind::Model || drawer { rune::HasPopup::Dialog } else { rune::HasPopup::Menu })
        .expanded(open)
        .radius(RADIUS)
        .motion(Spring::NONE)
        .focus_inset(p)
        .on_press(move |s: &mut App, tx: &mut Tx| open_picker(s, kind, tx));
    if kind != Kind::Model {
        b = b.press_on_down();
    }
    if open {
        return b.fill(p.hover);
    }
    b = b.hover(p.hover).press(p.pressed);
    if drawer {
        return b;
    }
    let keys = match kind {
        Kind::Agent => Some(crate::keymap::Bind::Agent),
        Kind::Model => Some(crate::keymap::Bind::Model),
        Kind::Effort => Some(crate::keymap::Bind::Variant),
        Kind::Speed | Kind::Project => None,
    };
    let b = b.help(base).help_above();
    match keys {
        Some(bind) => b.help_keys(bind.keycaps()),
        None => b,
    }
}

/// The agent or the effort: a plain word in the muted colour, as tall as a chip.
pub(super) fn word(s: &App, p: &Pal, kind: Kind, label: &str) -> El {
    let open = s.pickers().open() == Some(kind);
    let face = row()
        .key(kind.key())
        .h(CHIP_H)
        .center_y()
        .child(text(label.to_owned()).font(WORD).color(if open { p.text } else { p.muted }));
    picker_control(s, p, kind, label, face)
}

/// The effort's word. "Default", the absence of a choice, shows only while the pointer is over
/// the composer, the keys are on the word, or its list is open, and keeps its room meanwhile.
pub(super) fn effort(s: &App, p: &Pal, variant: &str) -> El {
    let default = model::is_default_effort(variant);
    let label = if default { t!("common.default").to_owned() } else { model::effort_label(variant) };
    let b = word(s, p, Kind::Effort, &label).opacity_motion(rune::Anim::INSTANT);
    let shown = opencode_ui::style::hover_none() || !default || s.pickers().open() == Some(Kind::Effort);
    el().key("effort-slot").child(if shown { b } else { b.group_opacity(0.0, 1.0) })
}

/// The effort a preset carries, beside the model's chip. The model's list sets it.
pub(super) fn preset_effort(p: &Pal, variant: &str) -> El {
    text(model::effort_label(variant)).key("preset-effort").font(WORD).color(p.muted)
}

/// The closed permission mode: the shield and the mode's name. While its menu is open the chip
/// is filled, as the permissions board draws it and as an open picker's control is.
pub(super) fn permission(s: &App, p: &Pal, mode: PermissionMode) -> El {
    let face = permissions::mode_face(mode);
    let open = s.permissions_menu_open();
    let b = row()
        .key("permissions")
        .role("button")
        .label_static(face.label)
        .h(CHIP_H)
        .px(CHIP_PAD)
        .gap(CHIP_GAP)
        .radius(RADIUS)
        .center_y()
        .motion(Spring::NONE)
        .focus_inset(p)
        .child(icon(face.icon, 16.0).color(p.text))
        .child(text(face.label).font(WORD).color(p.text));
    if !permissions::supported(mode) {
        return b.disabled(true).focusable(false).description(t!("rune.camp.menus.permissions.notReady", mode = face.label));
    }
    let b = b.description_static(face.line).has_popup(rune::HasPopup::Menu).expanded(open).on_press(permissions::chip_pressed);
    if open { b.fill(p.hover) } else { b.hover(p.hover).press(p.pressed) }
}

/// What the closed model shows.
pub(super) struct ModelFace<'a> {
    pub provider: Option<&'a str>,
    pub name: &'a str,
    /// A badge a plugin gave the model, and whether it is a critical one.
    pub badge: Option<(&'a str, bool)>,
    /// The speed a preset runs at, when it is not the standard one: its name and its bolts.
    pub speed: Option<(&'a str, u8)>,
}

/// A speed mark's glyph and how far a second bolt sits after the first, as the model's list
/// draws them.
pub(super) const SPEED: f32 = 11.0;
pub(super) const BOLT_STEP: f32 = 8.0;

/// The speed a preset runs at: a clock for a slower one, a bolt or two for a faster one.
fn speed_mark(p: &Pal, bolts: u8) -> El {
    let bolt = || icon(&opencode_pickers::presets::BOLT, SPEED).color(p.text);
    let face = match bolts {
        0 => icon(&opencode_pickers::presets::CLOCK, SPEED).color(p.text),
        1 => bolt(),
        _ => row().center_y().child(bolt()).child(bolt().ml(BOLT_STEP - SPEED)),
    };
    row().key("speed-mark").center_y().a11y_hidden().child(face)
}

/// The closed model: its provider, a faint slash and its name, then a preset's speed mark and
/// any badge a plugin gave it.
pub(super) fn model_chip(s: &App, p: &Pal, model: &ModelFace<'_>, presets: bool, whole: bool) -> El {
    let mut face = row().key(Kind::Model.key()).h(CHIP_H).px(CHIP_PAD).gap(CHIP_GAP).center_y().shrink().min_w(0.0);
    // Short of room the provider goes first and the name fades at its end; the label keeps both.
    if let Some(provider) = model.provider.filter(|_| whole) {
        face = face
            .child(text(provider.to_owned()).key("model-provider").font(WORD).color(p.muted).shrink().truncate_fade())
            .child(text(SEP).key("model-sep").font(WORD).color(p.faint));
    }
    face = face.child(text(model.name.to_owned()).key("model-name").font(WORD).color(p.text).shrink().truncate_fade());
    if let Some((_, bolts)) = model.speed {
        face = face.child(speed_mark(p, bolts));
    }
    if let Some((label, critical)) = model.badge {
        face = face.child(
            text(label.to_owned())
                .key("model-badge")
                .font(opencode_pickers::view::TRIGGER_BADGE)
                .color(if critical { p.danger } else { p.faint }),
        );
    }
    let mut current = model.provider.map_or_else(|| model.name.to_owned(), |provider| format!("{provider} {SEP} {}", model.name));
    if let Some((speed, _)) = model.speed {
        current.push(' ');
        current.push_str(speed);
    }
    let b = picker_control(s, p, Kind::Model, &current, face);
    if presets { b.preserve_focus_on_press(true) } else { b }
}

/// The mic before Send. `ready`: dictation can start, so a press starts it. Otherwise the
/// button says in one line that dictation is not ready.
pub(super) fn mic(s: &App, p: &Pal, ready: bool) -> El {
    let b = el()
        .key("mic")
        .role("button")
        .label_static(t!("rune.command.prompt.dictate"))
        .size(CONTROL, CONTROL)
        .radius(RADIUS)
        .center()
        .motion(Spring::NONE)
        .preserve_focus_on_press(true)
        // Tab goes from the bar's last picker to Send; the shortcut still starts a dictation.
        .tab_index(-1)
        .focus_inset(p)
        .hover(p.hover)
        .press(p.pressed)
        .help_above()
        .child(icon(&MIC, 16.0).color(p.icon_muted));
    if !ready {
        return b.help(t!("rune.camp.composer.dictate.notReady"));
    }
    b.help(t!("rune.command.prompt.dictate"))
        .help_keys(crate::dictation::mic_keycaps(s))
        .on_press(crate::dictation::press_mic)
}

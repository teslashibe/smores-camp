//! `ui.checkbox` and `ui.radio`: the 16 pt control beside its label, as the control sheet draws
//! them (10 between box and words, 13/20 label, a muted second line), flat in the control colours
//! in a theme with `kit_look::Look` and with the kit's sheen and hairline elsewhere.

use opencode_ui::kit_look::{Look, UI};
use rune::{Color, El, Icon, Shadow, col, el, icon as rune_icon, row, text};

/// What a checkbox's box shows: nothing, the check, or the dash of one whose set is ticked in
/// part (`[data-indeterminate]`).
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Mark {
    None,
    Check,
    Dash,
}

/// `checkbox.tsx`'s `checkbox-v2-icon--minus`.
static CHECKBOX_DASH: Icon = Icon {
    name: "checkbox-dash",
    view: 16.0,
    body: r#"<path d="M12.75 8H3.25" stroke="currentColor" stroke-linejoin="round" stroke-width="1"/>"#,
};

/// The 16 pt control at `top` in its stack. Flat: a 1 pt `border-strong` edge on the base, or the
/// `on` colour when active.
fn toggle_control(k: &rune_kit::Kit, look: Option<Look>, radius: f32, top: f32, base: Color, active: bool, disabled: bool) -> El {
    let c = &k.c;
    let control = el().key("control").size(16.0, 16.0).absolute(0.0, top).radius(radius);
    if let Some(look) = look {
        return if active { control.fill(look.on) } else { control.fill(base).border(1.0, c.border_strong) };
    }
    let hairline = Shadow { spread: 0.5, color: c.border_strong, inset: true, ..Shadow::default() };
    let mut control = control.box_shadow(hairline);
    control = if active {
        control.fill(c.bg_accent).gradient(k.light_on(0.2, c.bg_accent), k.light(0.0))
    } else {
        control.fill(base)
    };
    if !disabled {
        control = control.hover(if active { over(k.on(c.contrast_hover, c.bg_accent), c.bg_accent) } else { over(c.hover, base) });
    }
    control
}

/// The box alone: 16 square with `top` 0 (a list row's own tick), or 2 down in a 16 by 20 stack
/// beside a label. Radius 4, 3 when it shows the dash; ticked it is filled and carries the check.
pub(super) fn checkbox_box(k: &rune_kit::Kit, look: Option<Look>, mark: Mark, disabled: bool, layer: bool, top: f32) -> El {
    let c = &k.c;
    let base = if layer { c.layer_01 } else { c.bg_base };
    let ink = look.map_or(c.icon_contrast, |l| l.on_ink);
    let radius = if look.is_some() && mark == Mark::Dash { 3.0 } else { 4.0 };
    let mut control = toggle_control(k, look, radius, top, base, mark != Mark::None, disabled)
        .center()
        .child(rune_icon(&rune_theme_opencode::icons::CHECK, 16.0).key("check").color(ink).opacity(if mark == Mark::Check { 1.0 } else { 0.0 }));
    if mark == Mark::Dash {
        control = control.child(match look {
            // The sheet's mixed mark: an 8 by 2 bar.
            Some(_) => el().key("dash").size(8.0, 2.0).absolute(4.0, 7.0).fill(ink),
            None => rune_icon(&CHECKBOX_DASH, 16.0).key("dash").absolute(0.0, 0.0).color(ink),
        });
    }
    let box_el = el().key("stack").size(16.0, 16.0 + 2.0 * top).child(control);
    if disabled { box_el.layer_opacity(0.5) } else { box_el }
}

pub(super) fn checkbox_widget(k: &rune_kit::Kit, look: Option<Look>, label: &str, description: &str, mark: Mark, disabled: bool, layer: bool) -> El {
    let c = &k.c;
    let mut words = col().key("text").grow(1.0).shrink().min_w(0.0).child(text(label.to_owned()).key("label").font(UI).color(c.text_base));
    if !description.is_empty() {
        words = words.child(text(description.to_owned()).key("description").font(UI).color(c.text_muted));
    }
    let r = row().role("checkbox").label(label.to_owned()).checked(mark == Mark::Check).gap(10.0).items_start().disabled(disabled)
        .child(checkbox_box(k, look, mark, false, layer, 2.0).a11y_hidden())
        .child(words.a11y_hidden());
    if disabled { r.layer_opacity(0.5) } else { r }
}

/// `top` over `bottom`, as CSS layers paint.
fn over(top: Color, bottom: Color) -> Color {
    let a = top.a + bottom.a * (1.0 - top.a);
    if a <= 0.0 {
        return Color::TRANSPARENT;
    }
    let mix = |t: f32, b: f32| (t * top.a + b * bottom.a * (1.0 - top.a)) / a;
    Color { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a }
}

/// A radio item: the 16 pt round control 2 down in its 16 by 20 stack, the 13 pt label on its
/// `label_lh` line and the description under it in `tone` when given. Chosen, it carries a 6 pt
/// dot: flat in the control colours, else with the kit's depth and drop.
#[allow(clippy::too_many_arguments)]
pub(super) fn radio_widget(k: &rune_kit::Kit, look: Option<Look>, label: &str, description: &str, checked: bool, disabled: bool, tone: Option<Color>, label_lh: f32) -> El {
    let c = &k.c;
    let mut control = toggle_control(k, look, 8.0, 2.0, c.bg_base, checked, disabled);
    if checked {
        let dot = el().key("dot").size(6.0, 6.0).absolute(5.0, 5.0).radius(3.0);
        control = control.child(match look {
            Some(look) => dot.fill(look.on_ink),
            None => k.elevate(
                dot.fill(c.knob_on)
                    .gradient(k.on(c.depth_top, c.knob_on), k.on(c.depth_bottom, c.knob_on))
                    .box_shadow(Shadow { spread: 0.5, color: c.icon_contrast, inset: true, ..Shadow::default() }),
                &k.elevation.elements,
            ),
        });
    }
    if disabled {
        control = control.layer_opacity(0.5);
    }
    let ink = if disabled { c.text_muted } else { c.text_base };
    let mut words = col().key("text").grow(1.0).shrink().min_w(0.0).child(text(label.to_owned()).key("label").font(UI.lh(label_lh)).color(ink));
    if !description.is_empty() {
        let ink = if disabled { c.text_faint } else { tone.unwrap_or(c.text_muted) };
        words = words.child(text(description.to_owned()).key("description").font(UI.features("\"tnum\"")).color(ink));
    }
    row().role("radio").label(label.to_owned()).gap(10.0).items_start().focus_selected(checked).disabled(disabled)
        .child(el().key("stack").size(16.0, 20.0).child(control).a11y_hidden())
        .child(words.a11y_hidden())
}

//! The shared controls' sizes and looks, as the S’more design's control sheet draws them.
//!
//! Sizes (heights, padding, radii, text styles) apply to every theme. The flat colour look applies
//! only to a theme that names the sheet's control tokens (`background-bg-tint`, `control-bg-on`,
//! ...), which the S’more theme does: other themes keep their own fills, edges and shadows.

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::sync::Arc;

use rune::{Color, Shadow, TextStyle, Theme};
use rune_kit::{
    BadgeMetrics, BySize, ButtonMetrics, ButtonSkin, ButtonVariant, CheckboxColors, CheckboxMetrics, FieldMetrics,
    FocusRingMetrics, IconButtonMetrics, Kit, ProgressMetrics, RadioLook, SegmentedLook, SegmentedMetrics, SwitchLook,
    SwitchMetrics,
};

use crate::palette::Pal;

/// The control colours a theme adds for the sheet's flat look.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Look {
    /// `background-bg-tint`: the 6% ink wash under neutral buttons, badges and segmented tracks.
    pub tint: Color,
    /// `background-bg-contrast-hover`: the primary button under the pointer.
    pub contrast_hover: Color,
    /// `control-bg-on`: a switch that is on, a ticked box, a chosen radio.
    pub on: Color,
    /// `control-bg-off`: a switch that is off.
    pub off: Color,
    /// `control-fg-on`: the switch's knob and the tick on `on`.
    pub on_ink: Color,
    /// `shadow-overlay`: the one drop under a dialog.
    pub overlay_shadow: Color,
    /// `shadow-floating`: the one drop under a popover or menu.
    pub floating_shadow: Color,
}

impl Look {
    /// The look of a theme that names every one of its tokens.
    pub fn read(t: &Theme) -> Option<Look> {
        Some(Look {
            tint: t.try_color("background-bg-tint")?,
            contrast_hover: t.try_color("background-bg-contrast-hover")?,
            on: t.try_color("control-bg-on")?,
            off: t.try_color("control-bg-off")?,
            on_ink: t.try_color("control-fg-on")?,
            overlay_shadow: t.try_color("shadow-overlay")?,
            floating_shadow: t.try_color("shadow-floating")?,
        })
    }

    /// A dialog's elevation: one soft drop, no ring (`0 24px 60px`).
    pub fn overlay(&self) -> [Shadow; 4] {
        [drop(24.0, 60.0, 0.0, self.overlay_shadow), NONE, NONE, NONE]
    }

    /// A popover's elevation: one soft drop and its 1 pt edge (`0 16px 40px`, `border-muted`).
    pub fn floating(&self, edge: Color) -> [Shadow; 4] {
        [drop(16.0, 40.0, 0.0, self.floating_shadow), NONE, drop(0.0, 0.0, 1.0, edge), NONE]
    }
}

const NONE: Shadow = Shadow { x: 0.0, y: 0.0, blur: 0.0, spread: 0.0, color: Color::TRANSPARENT, inset: false };

fn drop(y: f32, blur: f32, spread: f32, color: Color) -> Shadow {
    Shadow { y, blur, spread, color, ..NONE }
}

/// Button heights by control size: compact 28, the app's own 32, and the web-style 36.
pub const BUTTON_COMPACT: f32 = 28.0;
pub const BUTTON: f32 = 32.0;
pub const BUTTON_WEB: f32 = 36.0;
/// A field's height: 32 in the app, 40 on a web-style page.
pub const FIELD: f32 = 32.0;
pub const FIELD_WEB: f32 = 40.0;
/// The web-style pages' corner radius (buttons, inputs, text areas, popovers, toasts).
pub const RADIUS_WEB: f32 = 10.0;

/// Body text 13/20 at the design's weights: 400, and 500 for labels.
pub const UI: TextStyle = TextStyle::new(13.0, 400.0).lh(20.0);
pub const UI_MEDIUM: TextStyle = TextStyle::new(13.0, 500.0).lh(20.0);
/// Small labels 12/16 at 500: badges, segmented items, group titles.
pub const SMALL_MEDIUM: TextStyle = TextStyle::new(12.0, 500.0).lh(16.0);
pub const SMALL: TextStyle = TextStyle::new(12.0, 400.0).lh(16.0);
/// A dialog's title 15/20 at 500.
pub const TITLE: TextStyle = TextStyle::new(15.0, 500.0).lh(20.0);

/// The web-style pages' text 14/20 in Geist: 500 on buttons, 400 in inputs.
pub fn web_text(weight: f32) -> TextStyle {
    TextStyle::new(14.0, weight).lh(20.0).family(rune::Family::Named("Geist"))
}

/// Whether the active theme draws the sheet's flat look.
pub fn flat(p: &Pal) -> bool {
    p.look.is_some()
}

/// OpenCode's kit with the sheet's sizes, and in a theme with a [`Look`] its flat colours.
pub(crate) fn kit_from(p: &Pal) -> Kit {
    let mut k = rune_theme_opencode::kit(p.dark).clone();
    // The kit's controls ring in the app's `border-focus` (`assets/theme.json`), the same as
    // `crate::focus`, in the default theme too.
    k.c.border_focus = p.v2.border_focus;
    sizes(&mut k);
    if p.theme == 0 {
        return k;
    }
    let c = &mut k.c;
    (c.page, c.bg_base, c.bg_deep, c.layer_01, c.layer_02, c.layer_03, c.layer_04) = (p.bg_deep, p.bg_base, p.bg_deep, p.layer1, p.layer2, p.layer3, p.q.layer4);
    (c.bg_contrast, c.bg_accent, c.bg_button_neutral, c.bg_icon_button_contrast) = (p.contrast, p.bg_accent, p.q.neutral, p.q.submit);
    (c.text_base, c.text_muted, c.text_faint, c.text_accent, c.text_contrast, c.submit_fg) = (p.text, p.muted, p.faint, p.accent, p.q.contrast_text, p.q.submit_text);
    (c.icon_base, c.icon_muted, c.icon_faint, c.icon_contrast, c.submit_icon) = (p.icon, p.icon_muted, p.icon_faint, p.icon_contrast, p.q.submit_text);
    (c.border_base, c.border_muted, c.border_strong) = (p.border, p.border_muted, p.q.border_strong);
    (c.hover, c.pressed, c.scrim, c.submit_highlight) = (p.hover, p.pressed, p.scrim, Color::TRANSPARENT);
    let v = &p.v2;
    (c.bg_inverse, c.text_inverse, c.icon_inverse, c.icon_accent) = (v.bg_inverse, v.text_inverse, v.icon_inverse, v.icon_accent);
    for (state, theirs, fg) in [(&mut c.success, v.success, p.diff_add), (&mut c.danger, v.danger, p.diff_del), (&mut c.warning, v.warning, p.warning), (&mut c.info, v.info, p.info)] {
        *state = rune_kit::StateColors { fg, icon: fg, ..theirs };
    }
    // The system contrast theme (`forced-colors: active`): fields draw a text-colour edge and
    // focus as a ring in its highlight, the accent there (opencode#65100).
    k.forced = crate::palette::is_contrast(p.theme).then_some(p.bg_accent);
    if let Some(look) = p.look {
        colours(&mut k, p, look);
    }
    k
}

/// The sheet's sizes, for every theme.
fn sizes(k: &mut Kit) {
    let ty = &mut k.ty;
    (ty.ui, ty.ui_medium, ty.ui_compact) = (UI, UI_MEDIUM, UI);
    (ty.small, ty.small_medium) = (TextStyle::new(11.0, 400.0).lh(12.0), TextStyle::new(11.0, 500.0).lh(12.0));
    let button = |height: f32, padding_x: f32, radius: f32| ButtonMetrics { height, padding_x, radius, icon: 16.0 };
    // A button's 12 pt padding sits inside its 1 pt edge (16 on a web-style page).
    k.metrics.button = Some(BySize {
        mini: button(20.0, 7.0, 4.0),
        small: button(24.0, 9.0, 4.0),
        regular: button(BUTTON_COMPACT, 13.0, 6.0),
        large: button(BUTTON, 13.0, 6.0),
        extra_large: button(BUTTON_WEB, 17.0, RADIUS_WEB),
    });
    let icon_button = |size: f32, radius: f32, icon: f32| IconButtonMetrics { size, radius, icon };
    k.metrics.icon_button = Some(BySize {
        mini: icon_button(20.0, 4.0, 14.0),
        small: icon_button(24.0, 6.0, 16.0),
        regular: icon_button(28.0, 6.0, 16.0),
        large: icon_button(32.0, 6.0, 16.0),
        extra_large: icon_button(36.0, RADIUS_WEB, 16.0),
    });
    // One switch at every size: 32 by 20, a 16 pt knob 2 pt in.
    let switch = SwitchMetrics { track_width: 32.0, track_height: 20.0, knob_width: 16.0, knob_height: 16.0, inset: 2.0 };
    k.metrics.switch = Some(BySize { mini: switch, small: switch, regular: switch, large: switch, extra_large: switch });
    // A field's 10 pt padding sits inside its 1 pt edge.
    k.metrics.field = Some(FieldMetrics { height: FIELD, large_height: FIELD_WEB, padding_x: 11.0, ..FieldMetrics::kit(k) });
    k.metrics.select = Some(rune_kit::SelectMetrics { chevron: 14.0, ..rune_kit::SelectMetrics::kit(k) });
    k.metrics.focus_ring = Some(FocusRingMetrics { width: 2.0, offset: 2.0 });
    k.metrics.checkbox_metrics = Some(CheckboxMetrics { gap: 10.0, label_line_height: 20.0, description_line_height: 20.0, ..CheckboxMetrics::kit(k) });
    k.metrics.segmented = Some(SegmentedMetrics { height: 28.0, padding_x: 8.0, radius: 6.0, inset: 2.0, gap: 0.0 });
    k.metrics.badge = Some(BadgeMetrics { height: 16.0, padding_x: 6.0, radius: 4.0, ..BadgeMetrics::kit(k) });
    k.metrics.progress = Some(ProgressMetrics { height: 6.0, track_radius: 3.0, fill_radius: 3.0, ..ProgressMetrics::kit(k) });
}

/// The sheet's flat colours, for a theme with a [`Look`].
fn colours(k: &mut Kit, p: &Pal, look: Look) {
    // Flat buttons: no bevel, edge or drop, and the primary's own hover colour.
    k.elevation.button_neutral = Default::default();
    k.elevation.button_contrast = Default::default();
    k.elevation.switch_on = Default::default();
    k.elevation.switch_off = Default::default();
    k.elevation.elements = Default::default();
    (k.c.submit_hover, k.c.knob, k.c.knob_on) = (look.contrast_hover, look.on_ink, look.on_ink);
    k.metrics.switch_look = Some(SwitchLook::flat(k));
    k.metrics.checkbox = Some(CheckboxColors {
        fill: look.on,
        border: look.on,
        mark: look.on_ink,
        unchecked_fill: Some(p.bg_base),
        unchecked_border: Some(p.q.border_strong),
        size: 16.0,
        radius: 3.0,
        border_width: 1.0,
    });
    k.metrics.radio_look = Some(RadioLook {
        border_width: 1.0,
        unchecked_fill: Some(p.bg_base),
        unchecked_border: Some(p.q.border_strong),
        checked_fill: Some(look.on),
        checked_border: Some(look.on),
        dot_fill: Some(look.on_ink),
        ..RadioLook::flat(k)
    });
    k.metrics.segmented_look = Some(SegmentedLook {
        track_fill: look.tint,
        track_border_width: 0.0,
        indicator_fill: p.layer1,
        // The chosen segment's `0 0 0 1px` ring.
        indicator_border_width: 1.0,
        indicator_border_color: p.border_muted,
        active_ink: p.text,
        inactive_ink: p.muted,
        ..SegmentedLook::kit(k)
    });
    // A field's edge is one 1 pt line, with no drop under it. A view that draws the edge as a
    // real border builds with [`Variant::Field`], which leaves this ring out.
    k.elevation = k.elevation.clone().with_input(vec![Shadow { spread: 1.0, color: p.border, inset: true, ..NONE }]);
    k.metrics.badge = Some(BadgeMetrics { border_width: 0.0, ..k.metrics.badge.unwrap_or_else(|| BadgeMetrics::kit(k)) });
    k.metrics.progress = Some(ProgressMetrics { border_width: 0.0, ..k.metrics.progress.unwrap_or_else(|| ProgressMetrics::kit(k)) });
}

/// A kit for one control whose look the shared kit cannot carry beside the others.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Variant {
    /// A web-style page's controls: Geist 14/20, 40 pt inputs and 10 pt corners, the input's edge
    /// left to the caller ([`field_edge`]).
    Web,
    /// A field whose caller draws its 1 pt edge as a real border ([`field_edge`]).
    Field,
    /// The switch: its off and on tracks in the control colours.
    Switch,
    /// The segmented control: 12/16 labels at 500.
    Segmented,
}

type VariantKey = (usize, u64, bool, bool, bool, Variant);

thread_local! {
    static VARIANTS: RefCell<(u64, HashMap<VariantKey, Arc<Kit>>)> = RefCell::new((0, HashMap::new()));
    /// The muted text and icon colours of the flat look last asked for on this thread: what a
    /// ghost button built without a palette at hand draws in.
    static GHOST: Cell<Option<(Color, Color)>> = const { Cell::new(None) };
}

/// Remembers whether `p` draws the flat look, for [`button_skin`].
pub(crate) fn note(p: &Pal) {
    GHOST.set(p.look.map(|_| (p.muted, p.icon_muted)));
}

/// [`crate::palette::kit`] changed for one control, cached per theme generation.
pub fn variant(p: &Pal, v: Variant) -> Arc<Kit> {
    note(p);
    let generation = crate::themes::generation();
    let key = (p.theme, p.generation, p.dark, rune::theme::blends_srgb(), p.readable, v);
    VARIANTS.with(|cell| {
        let mut cache = cell.borrow_mut();
        if cache.0 != generation {
            *cache = (generation, HashMap::new());
        }
        Arc::clone(cache.1.entry(key).or_insert_with(|| Arc::new(variant_from(p, v))))
    })
}

fn variant_from(p: &Pal, v: Variant) -> Kit {
    let mut k = kit_from(p);
    match v {
        Variant::Web => {
            (k.ty.ui, k.ty.ui_compact, k.ty.ui_medium) = (web_text(400.0), web_text(400.0), web_text(500.0));
            k.metrics.field = Some(FieldMetrics { height: FIELD_WEB, padding_x: 13.0, radius: RADIUS_WEB, ..k.metrics.field.unwrap_or_else(|| FieldMetrics::kit(&k)) });
            if p.look.is_some() {
                k.c.bg_base = p.layer1;
                k.elevation = k.elevation.clone().with_input(Vec::<Shadow>::new());
            }
        }
        Variant::Field => {
            if p.look.is_some() {
                k.elevation = k.elevation.clone().with_input(Vec::<Shadow>::new());
            }
        }
        Variant::Switch => {
            if let Some(look) = p.look {
                (k.c.layer_04, k.c.bg_accent) = (look.off, look.on);
            }
        }
        Variant::Segmented => k.ty.ui = SMALL_MEDIUM,
    }
    k
}

/// The 1 pt edge of a field built with [`Variant::Field`] or [`Variant::Web`], as a real border:
/// `border-base` in the app, `border-strong` on a web-style page.
pub fn field_edge(p: &Pal, field: rune::El, web: bool) -> rune::El {
    if p.look.is_none() {
        return field;
    }
    field.border(1.0, if web { p.q.border_strong } else { p.border })
}

/// A button's skin in the flat look: no sheen, half opacity when disabled, and a ghost button in
/// the muted text colour. Other themes keep the kit's skin.
pub fn button_skin(variant: ButtonVariant, skin: ButtonSkin) -> ButtonSkin {
    let Some((muted, icon_muted)) = GHOST.get() else { return skin };
    let skin = ButtonSkin { sheen: None, disabled_opacity: 0.5, ..skin };
    match variant {
        ButtonVariant::Ghost | ButtonVariant::GhostMuted => ButtonSkin { ink: muted, icon: icon_muted, ..skin },
        _ => skin,
    }
}

/// A select's trigger as the sheet draws it: 32 tall with no edge or fill, its value 13/20 at 500
/// 8 in, and the 14 pt chevron 8 from the right.
pub fn select_trigger(select: rune_kit::Select, k: &Kit) -> rune::El {
    select.control_size(rune_kit::ControlSize::Large).trigger(k).pl(8.0).pr(8.0)
}

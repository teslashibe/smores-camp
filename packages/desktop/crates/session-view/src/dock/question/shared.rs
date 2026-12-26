//! Shared question dock UI building blocks used by the composer-integrated dock, its option
//! list, and its header: the parts DesktopQuestion draws.

use opencode_kit::model::{Field, FieldKind};
use rune::{Anim, Color, Curve, Easing, El, KeyEvent, Spring, TextEdit, TextStyle, Transition, Tx, col, el, icon, row, text};
use rune_theme_opencode::icons as ic;

use super::*;
use crate::dock::camp;
use crate::dock::face_transition;
use crate::focus::FocusExt;
use crate::palette::Pal;
use crate::style::readable;

/// `option-description` (`packages/session-ui/src/components/question-prompt.css`).
pub(super) const DESC: TextStyle = TextStyle::new(12.0, 400.0).lh(16.0);

pub(super) const PANE_GAP: f32 = 8.0;
pub(super) const MIN_H: f32 = 240.0;
pub(super) const FOLD: Spring = Spring::new(0.3, 0.0);
/// What the card needs around its answers: its padding and edge, the header, the progress bar,
/// the question, the answer field, the buttons and the gaps between them.
const CHROME_H: f32 = 236.0;

pub(super) fn dock_fade<S: DockHost>(s: &S) -> Transition {
    if s.reduced_motion() { Transition::none() } else { face_transition(s.knobs()) }
}

pub(super) fn max_dock_h<S: DockHost>(s: &S) -> Option<f32> {
    s.dock_pane_h().map(|h| (h - PANE_GAP).max(MIN_H))
}

/// Hidden-bar details scroller (`question-prompt.css:77-85`).
pub(super) fn details_scroll(tab: usize, max: Option<f32>, outer: El, inner: El) -> El {
    let d = crate::scroller::scroller(format!("q-details-{tab}")).hidden(outer, inner);
    match max {
        Some(m) => d.max_h(((m - 120.0) * 0.45).max(48.0)),
        None => d,
    }
}

pub(super) fn prompt_text(p: &Pal, prompt: &str, max_lines: Option<usize>) -> El {
    let q = text(prompt.to_owned()).key("q-text").dir(rune::Direction::Auto).font(camp::LEGEND).color(p.text).wrap_anywhere();
    readable(p, match max_lines { Some(n) => q.max_lines(n), None => q })
}

/// The answers scroll inside a hidden-bar viewport once they outgrow the room the pane leaves. The
/// viewport reaches 6 pt past the answers on each side and 4 above and below, so a highlighted
/// answer's wash is not clipped.
pub(super) fn options_scroll<S: DockHost>(s: &S, form_id: &str, tab: usize, answers: El) -> El {
    let outer = col().w_full().shrink().min_h(0.0).mx(-6.0).my(-4.0).transition(dock_fade(s));
    let outer = match max_dock_h(s) {
        Some(m) => outer.max_h((m - CHROME_H).max(96.0)),
        None => outer,
    };
    crate::scroller::scroller(format!("q-scroll-{form_id}-{tab}")).hidden(outer, answers.px(6.0).py(4.0))
}

pub(super) fn set_modality<S: DockHost>(s: &mut S, f: &Form, m: InputModality) {
    step(&mut dock(s, f).state, Event::Modality(m));
}

pub(super) fn hover_option<S: DockHost>(s: &mut S, bound: &BoundRequest, option: usize) {
    if !bound.matches_context(s) {
        return;
    }
    let pending = with_asking(s, |id, session, fields| {
        if id != bound.id || session != bound.session {
            return None;
        }
        let d = s.dock();
        let (tab, focus) = place_for(d, id, fields);
        if editing_key(d, id, &fields[tab].key) {
            return None;
        }
        Some((d.state.for_form(id).is_none(), focus))
    })
    .flatten();
    let Some((needs_ensure, focus)) = pending else { return };
    let d = s.dock_mut();
    if needs_ensure {
        (d.tab, d.focus) = (0, focus);
        step(&mut d.state, Event::Ensure { form: &bound.id, focus });
    }
    step(&mut d.state, Event::Highlight { option, modality: InputModality::Pointer });
}

fn option_value_at(field: &Field, i: usize) -> Option<&str> {
    if field.kind == FieldKind::Boolean {
        match i {
            0 => Some("true"),
            1 => Some("false"),
            _ => None,
        }
    } else {
        field.options.get(i).map(|o| o.value.as_str())
    }
}

#[inline(never)]
pub(super) fn option_value(f: &Form, tab: usize, i: usize) -> Option<String> {
    option_value_at(&f.fields[tab], i).map(str::to_owned)
}

fn resting_option_for(d: &Dock, form_id: &str, field: &Field) -> usize {
    if d.picks.is_empty() {
        return 0;
    }
    let key = format!("{form_id}/{}", field.key);
    let Some(picks) = d.picks.get(&key) else {
        return 0;
    };
    if field.kind == FieldKind::Boolean {
        ["true", "false"].into_iter().position(|v| picks.iter().any(|p| p == v)).unwrap_or(0)
    } else {
        field.options.iter().position(|o| picks.iter().any(|p| p.as_str() == o.value.as_str())).unwrap_or(0)
    }
}

#[inline(never)]
pub(super) fn resting_option_in(d: &Dock, f: &Form, tab: usize) -> usize {
    resting_option_for(d, &f.id, &f.fields[tab])
}

fn pick_focus_for(d: &Dock, form_id: &str, field: &Field) -> usize {
    if has_custom(field) && !d.custom.is_empty() && d.custom_on(&format!("{form_id}/{}", field.key)) {
        row_count(field)
    } else {
        resting_option_for(d, form_id, field)
    }
}

#[inline(never)]
pub(super) fn pick_focus_in(d: &Dock, f: &Form, tab: usize) -> usize {
    pick_focus_for(d, &f.id, &f.fields[tab])
}

#[inline(never)]
pub(super) fn place_for(d: &Dock, form_id: &str, fields: &[Field]) -> (usize, usize) {
    match d.state.for_form(form_id) {
        Some(_) => (d.tab.min(fields.len() - 1), d.focus),
        None => (0, pick_focus_for(d, form_id, &fields[0])),
    }
}

#[inline(never)]
pub(super) fn place_in(d: &Dock, f: &Form) -> (usize, usize) {
    place_for(d, &f.id, &f.fields)
}

#[inline(never)]
pub(super) fn ensure_dock<'a>(d: &'a mut Dock, f: &Form) -> &'a mut Dock {
    if d.state.for_form(&f.id).is_none() {
        let focus = pick_focus_in(d, f, 0);
        (d.tab, d.focus) = (0, focus);
        step(&mut d.state, Event::Ensure { form: &f.id, focus });
    }
    d
}

pub(super) fn editing_key(d: &Dock, form_id: &str, field_key: &str) -> bool {
    !d.typed.is_empty()
        && d.typed.iter().any(|(k, t)| {
            t.focused && k.strip_prefix(form_id).and_then(|rest| rest.strip_prefix('/')) == Some(field_key)
        })
}

fn has_typed_text_for(d: &Dock, form_id: &str, field_key: &str, trimmed: bool) -> bool {
    !d.typed.is_empty()
        && d.typed.get(&format!("{form_id}/{field_key}")).is_some_and(|t| {
            if trimmed { !t.text.trim().is_empty() } else { !t.text.is_empty() }
        })
}

#[inline(never)]
pub(super) fn has_typed_text_in(d: &Dock, f: &Form, tab: usize, trimmed: bool) -> bool {
    has_typed_text_for(d, &f.id, &f.fields[tab].key, trimmed)
}

#[inline(never)]
pub(super) fn problem_in(d: &Dock, f: &Form, tab: usize) -> Option<Problem> {
    let field = &f.fields[tab];
    let k = f.key(tab);
    let n = d.picks.get(&k).map_or(0, Vec::len) + usize::from(d.custom_on(&k) && has_typed_text_in(d, f, tab, true));
    if n == 0 {
        // A lone question is answered or turned down, never sent empty (`Dock::answer`), so Submit
        // says so in the dock: a toast would land over Submit and take the next press and Escape.
        return (field.required || f.fields.len() == 1).then_some(match field.min_items {
            Some(min) if min > 1 => Problem::Min(min),
            _ => Problem::Required,
        });
    }
    if let Some(min) = field.min_items && n < min { return Some(Problem::Min(min)); }
    if let Some(max) = field.max_items && n > max { return Some(Problem::Max(max)); }
    None
}

#[inline(never)]
pub(super) fn initial_focus_for(d: &Dock, form_id: &str, fields: &[Field]) -> String {
    let (tab, _) = place_for(d, form_id, fields);
    let field = &fields[tab];
    let n = row_count(field);
    if n == 0 || (!d.custom.is_empty() && d.custom_on(&format!("{form_id}/{}", field.key)) && has_typed_text_for(d, form_id, &field.key, false)) {
        "q-input".to_owned()
    } else {
        format!("q-options-{tab}")
    }
}

pub(super) fn press_option<S: DockHost>(s: &mut S, bound: &BoundRequest, i: usize, tx: &mut Tx) {
    let Some(f) = asking_for(s, bound) else { return };
    s.dock().note_interacted(&f.id);
    let (tab, _) = place(s, &f);
    select(s, &f, tab, i);
    let d = dock(s, &f);
    d.focus = i;
    let modality = InputModality::from_visible(tx.focus_visible());
    step(&mut d.state, Event::Highlight { option: i, modality });
}

pub(super) struct OptionContent<'a> {
    pub role: &'static str,
    pub multi: bool,
    pub idx: usize,
    pub label: &'a str,
    pub desc: &'a str,
    pub picked: bool,
    pub instant: bool,
}

/// An answer as the board lists it: its radio (or box when several may be picked) 2 pt down, then
/// the answer 13/20 at 500 in the muted text colour, 10 pt after it, and any description below.
pub(super) fn attach_option_content(base: El, p: &Pal, opt: OptionContent<'_>) -> El {
    let main = col()
        .key("main").grow(1.0).shrink().min_w(0.0).gap(2.0)
        .child(text(opt.label.to_owned()).key("label").dir(rune::Direction::Auto).font(camp::WORDS_MED).color(p.muted).wrap_anywhere())
        .children((!opt.desc.is_empty()).then(|| text(opt.desc.to_owned()).key("description").dir(rune::Direction::Auto).font(DESC).color(p.faint).wrap_anywhere()));
    let base = base.key(format!("q-opt-{}", opt.idx))
        .role(opt.role)
        .label(opt.label.to_owned())
        .checked(opt.picked);
    let base = if opt.desc.is_empty() { base } else { base.description(opt.desc.to_owned()) };
    base
        .no_focus_ring()
        .child(mark(p, opt.multi, opt.picked, opt.instant))
        .child(main)
}

/// The board's 32 pt square button with a 16 pt glyph in the muted icon colour.
pub(super) fn header_icon_btn(p: &Pal, key: &'static str, label: &'static str, glyph: El, live: bool) -> El {
    let b = el().key(key).role("button").label(label).size(32.0, 32.0).radius(6.0).center().child(glyph);
    if live { b.focus_default(p).help(label).help_above().hover(p.hover).press(p.pressed) } else { b.opacity(0.5).disabled(true).focusable(false) }
}

pub(super) struct CustomInputSpec<S> {
    pub font: TextStyle,
    /// What a screen reader calls the field.
    pub label: &'static str,
    pub placeholder: &'static str,
    pub ink: Color,
    pub placeholder_ink: Color,
    pub on_focus: fn(&mut S, &Form, usize),
    pub on_change: fn(&mut S, &Form, usize),
    pub on_key: fn(&mut S, Form, &KeyEvent, &mut Tx) -> bool,
}

#[inline(never)]
fn custom_input_face(p: &Pal, edit: &TextEdit, spellcheck: bool, font: TextStyle, words: (&'static str, &'static str), inks: (Color, Color)) -> El {
    let (label, placeholder) = words;
    crate::style::field(edit, font)
        .key("q-input")
        .spellcheck(spellcheck)
        .label(label)
        .landmark_entry()
        .dir(rune::Direction::Auto)
        .dir_by_paragraph()
        .wrap_anywhere()
        .w_full()
        .animate_edit_layout()
        .color(inks.0)
        .placeholder(placeholder, inks.1)
        .caret(p.text, p.selection)
        .selection_style(p.field_selection)
}

/// Shared `dir="auto"` custom-answer `textarea` + scroller (`session-question-dock-classic.tsx:725`, `question-prompt.css:361-420`).
pub(super) fn build_custom_input<S: DockHost>(s: &S, p: &Pal, f: &Form, bound: &std::rc::Rc<BoundRequest>, tab: usize, live: bool, spec: CustomInputSpec<S>) -> El {
    let empty_edit = TextEdit::new("");
    let edit = s.dock().typed.get(&f.key(tab)).unwrap_or(&empty_edit);
    let (id, field_key) = (f.id.clone(), f.fields[tab].key.clone());
    let (on_focus, on_change, on_key) = (spec.on_focus, spec.on_change, spec.on_key);
    let mut input = custom_input_face(p, edit, s.composer_spellcheck(), spec.font, (spec.label, spec.placeholder), (spec.ink, spec.placeholder_ink));
    if live {
        let (b_edit, b_focus, b_change, b_key) = (
            std::rc::Rc::clone(bound),
            std::rc::Rc::clone(bound),
            std::rc::Rc::clone(bound),
            std::rc::Rc::clone(bound),
        );
        input = input
            .on_edit_opt(move |s: &mut S| {
                if !asking_matches(s, &b_edit) {
                    return None;
                }
                Some(s.dock_mut().typed_mut(&id, &field_key))
            })
            .on_focus_change(move |s: &mut S, focused: bool, _tx: &mut Tx| {
                if focused && let Some(f) = asking_for(s, &b_focus) {
                    s.composer_edit_mut().focused = false;
                    on_focus(s, &f, place(s, &f).0);
                }
            })
            .on_input_change(move |s: &mut S, _| {
                if let Some(f) = asking_for(s, &b_change) {
                    on_change(s, &f, place(s, &f).0);
                }
            })
            .on_input_key(move |s: &mut S, ev, tx| {
                let Some(f) = asking_for(s, &b_key) else { return false };
                s.dock_dictation_key(ev, tx) || on_key(s, f, ev, tx)
            });
    } else {
        input = input.disabled(true).focusable(false);
    }
    let line_h = spec.font.line_px();
    let max_h = FIELD_MAX_LINES * line_h;
    // Size to content up to 6 lines (`w_full()`, not `.grow(1.0)`): a vertical scrollport with
    // `.grow(1.0)` sets `flex-basis: 0` on its inner viewport inside `wrap_scroll_area`, which
    // collapses the field to its 1-line `min_h`.
    crate::scroller::scroller(format!("q-input-scroll-{tab}"))
        .build::<S>(p, col().w_full().min_w(0.0).min_h(line_h).max_h(max_h), input)
}

/// `--question-feedback-duration: 120ms` (`question-prompt.css`, `[data-keyboard="true"]` = 0s).
pub(super) fn feedback(keyboard: bool) -> Anim {
    if keyboard { Anim::INSTANT } else { Anim::new(Curve::tween(0.12, Easing::EASE)) }
}

/// The board's progress bar: a 6 pt track in the tint with the flame filling the share of
/// questions reached, the one being answered included.
pub(super) fn progress_bar(p: &Pal, tab: usize, total: usize) -> El {
    let track = p.look.map_or(p.q.neutral, |look| look.tint);
    row()
        .key("q-progress")
        .role("progressbar")
        .label(opencode_i18n::t!("session.question.progress", current = tab + 1, total = total))
        .range_value((tab + 1) as f64, 0.0, total as f64)
        .w_full()
        .h(6.0)
        .radius(3.0)
        .fill(track)
        .clip_soft(0.0)
        .child(el().key("q-progress-done").grow((tab + 1) as f32).h(6.0).radius(3.0).fill(p.bg_accent))
        .children((tab + 1 < total).then(|| el().key("q-progress-left").grow((total - tab - 1) as f32).h(6.0)))
}

/// The board's radio: a 16 pt ring, the chosen one in `control-bg-on` around a 9 pt dot, the rest
/// in the strong border colour. Where several answers may be picked it is a box with a tick.
pub(super) fn mark(p: &Pal, multi: bool, picked: bool, keyboard: bool) -> El {
    let on = p.look.map_or(p.text, |look| look.on);
    let b = el().key("box").size(16.0, 16.0).mt(2.0).center().radius(if multi { 4.0 } else { 8.0 }).motion(Spring::NONE)
        .border(1.0, if picked { on } else { p.q.border_strong });
    let b = if multi && picked { b.fill(on) } else { b };
    let inner = if multi {
        icon(&ic::CHECK, 14.0).key("check").color(p.look.map_or(p.bg_base, |look| look.on_ink))
    } else {
        el().key("dot").size(9.0, 9.0).radius(4.5).fill(on)
    };
    b.child(inner.opacity(if picked { 1.0 } else { 0.0 }).opacity_motion(feedback(keyboard)))
}

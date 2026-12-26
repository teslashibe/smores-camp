//! The question dock in the composer's white card, as DesktopQuestion draws it: the header with
//! how far along the questions are, a progress bar, the question over its answers, a field for
//! the person's own answer, and Back, Next or Submit at the bottom.

mod inner;

use rune::{El, Key, KeyEvent, TextStyle, Tx, col};

use super::shared::{
    CustomInputSpec, build_custom_input, dock_fade, hover_option, max_dock_h, options_scroll,
    press_option, progress_bar,
};
use super::composer_fold;
use super::*;
use crate::dock::camp::{self, Kind};
use crate::palette::Pal;
use crate::style::readable;
use inner::{
    OptionKeyAction, OptionsListParams, build_details, build_options_list, classify_option_key,
    field_box, footer_row, prompt_has_markdown,
};

/// The answer field's words (`question-answer-composer.css:164`).
const COMPOSER_INPUT: TextStyle = TextStyle::new(13.0, 400.0).lh(20.0);

#[inline(never)]
fn active_option_ops(
    s: &dyn ops::DockOps,
    f: &Form,
    tab: usize,
    n: usize,
    editing_here: bool,
) -> Option<usize> {
    if n == 0 || editing_here {
        return None;
    }
    let d = s.dock();
    match d.state.for_form(&f.id) {
        // Before the keys reach an answer they stand on the chosen one, so the first arrow
        // moves the choice on instead of landing on the answer already chosen.
        Some(a) => a.active_option.filter(|&i| i < n).or_else(|| {
            let chosen = d.picks.get(&f.key(tab)).is_some_and(|p| !p.is_empty());
            (chosen && !f.multi(tab)).then(|| resting_option_dock(d, f, tab).min(n - 1))
        }),
        None => Some(resting_option_dock(d, f, tab).min(n - 1)),
    }
}

pub fn face<S: DockHost>(s: &S, p: &Pal, f: &Form, bound: std::rc::Rc<BoundRequest>) -> Vec<El> {
    let (tab, _) = place(s, f);
    let (field, multi, k) = (&f.fields[tab], f.multi(tab), f.key(tab));
    let editing_here = editing(s, f, tab);
    let n = row_count(field);
    let (minimized, reduced, max, live) = (
        s.dock().is_minimized(&f.id),
        s.reduced_motion(),
        max_dock_h(s),
        !busy(s, f),
    );
    let active = active_option_ops(s, f, tab, n, editing_here);
    let keyboard = s.dock().state.for_form(&f.id).is_some_and(|a| a.modality == InputModality::Keyboard);

    let text_of = field_prompt(field);
    let markdown_el = prompt_has_markdown(minimized, text_of).then(|| {
        readable(
            p,
            col()
                .key("q-text")
                .w_full()
                .child(crate::timeline::parts::markdown_view::<S>(
                    p, text_of, 1.0, false,
                )),
        )
    });
    let checked = (!minimized)
        .then(|| s.dock().state.for_form(&f.id).and_then(|a| a.checked))
        .flatten();
    let prob = (checked == Some(tab)).then(|| problem(s, f, tab)).flatten();
    let legend = build_details(p, tab, max, text_of, minimized, markdown_el, prob);
    let card = col()
        .key("question")
        .role("region")
        .label_static(opencode_i18n::t!("session.question.title"))
        .w_full()
        .padding(16.0)
        .gap(10.0)
        .transition(dock_fade(s))
        .child(composer_fold::header::<S>(p, f, &bound, tab, minimized, live));
    if minimized {
        return vec![card.child(legend)];
    }
    let total = f.fields.len();
    let progress = (total > 1).then(|| progress_bar(p, tab, total));

    let options = (n > 0).then(|| {
        let list = rows(field);
        let picks: &[String] = s.dock().picks.get(&k).map_or(&[], Vec::as_slice);
        let answers = build_options_list(
            p,
            OptionsListParams { tab, text_of, list: &list, picks, multi, reduced, live, active, keyboard },
            &|answers| {
                let b = std::rc::Rc::clone(&bound);
                answers.on_key(move |s: &mut S, ev, tx| key_for_ops(s, &b, ev, tx))
            },
            &|row_el, i| {
                let b_hover = std::rc::Rc::clone(&bound);
                let b_press = std::rc::Rc::clone(&bound);
                row_el
                    .on_hover_change(move |s: &mut S, inside: bool, _tx: &mut Tx| {
                        if inside {
                            hover_option(s, &b_hover, i);
                        }
                    })
                    .on_press(move |s: &mut S, tx: &mut Tx| press_option(s, &b_press, i, tx))
            },
        );
        options_scroll(s, &f.id, tab, answers)
    });
    let fieldset = col().key("q-fieldset").w_full().child(legend).children(options);

    // The person's own answer; a draft they set aside stays in the faint colour
    // (`session-question-dock-classic.tsx:195-200,689-700`, `opencode#67990`).
    let own = has_custom(field).then(|| {
        let on = s.dock().custom_on(&k);
        let typed = s.dock().typed.get(&k);
        let has_text = typed.is_some_and(|t| !t.text.trim().is_empty());
        let empty = typed.is_none_or(|t| t.text.is_empty() && !t.is_composing());
        let words = opencode_i18n::t!("rune.camp.docks.question.placeholder");
        let input = build_custom_input::<S>(
            s,
            p,
            f,
            &bound,
            tab,
            live,
            CustomInputSpec {
                font: COMPOSER_INPUT,
                label: opencode_i18n::t!("rune.camp.docks.question.answerLabel"),
                placeholder: words,
                ink: if !on && has_text { p.faint } else { p.text },
                placeholder_ink: p.faint.alpha(0.0),
                on_focus: activate_kept_draft::<S>,
                on_change: |s, f, tab| {
                    let (k, empty, multi) =
                        (f.key(tab), !has_typed_text(s, f, tab, false), f.multi(tab));
                    let d = dock(s, f);
                    if empty {
                        d.custom.remove(&k);
                    } else {
                        mark_custom_active(d, &k, multi);
                    }
                },
                on_key: typed_key_with::<S>,
            },
        );
        let boxed = field_box(p, input, empty.then_some(words));
        if !live {
            return boxed;
        }
        let b_field = std::rc::Rc::clone(&bound);
        boxed.preserve_focus_on_press(true).press_on_down().on_press(move |s: &mut S, tx: &mut Tx| {
            let Some(f) = asking_for(s, &b_field) else { return };
            s.dock().note_interacted(&f.id);
            let (tab, _) = place(s, &f);
            s.composer_edit_mut().focused = false;
            activate_kept_draft(s, &f, tab);
            if !editing(s, &f, tab) {
                focus_field_end_ops(s, &f, tab);
            }
            tx.focus("q-input", false);
        })
    });

    let advance_label = if f.last(tab) { opencode_i18n::t!("ui.common.submit") } else { opencode_i18n::t!("ui.common.next") };
    let b_adv = std::rc::Rc::clone(&bound);
    let advance = camp::button::<S>(
        p,
        "q-next",
        advance_label,
        Kind::Primary,
        live.then(|| move |s: &mut S, tx: &mut Tx| {
            if let Some(f) = asking_for(s, &b_adv) {
                next(s, &f, tx)
            }
        }),
    );
    let advance = if live { advance.help(advance_label).help_keys(submit_keys()).help_above() } else { advance };
    let back = (tab > 0).then(|| {
        let label = opencode_i18n::t!("ui.common.back");
        let b_back = std::rc::Rc::clone(&bound);
        let b = camp::button::<S>(
            p,
            "q-back",
            label,
            Kind::Ghost,
            live.then(|| move |s: &mut S, tx: &mut Tx| {
                if let Some(f) = asking_for(s, &b_back) {
                    s.dock().note_interacted(&f.id);
                    jump(s, &f, tab - 1, tx);
                }
            }),
        );
        if live { b.help(label).help_keys(crate::keymap::Bind::QuestionBack.keycaps()).help_above() } else { b }
    });
    vec![
        card.children(progress)
            .child(fieldset)
            .children(own)
            .child(footer_row(dock_fade(s), back, advance)),
    ]
}

/// Composer question dock keys (`listKeys` + `nav`, `packages/app/src/session/requests/session-question-dock-classic.tsx:346-465,524-530`, `opencode#67989`, `opencode#68047`).
#[inline]
pub fn key<S: DockHost>(s: &mut S, ev: &KeyEvent, tx: &mut Tx) -> bool {
    key_ops(s, ev, tx)
}

#[inline(never)]
fn key_ops(s: &mut dyn ops::DockOps, ev: &KeyEvent, tx: &mut Tx) -> bool {
    let Some(bound) = s.dock().rendered_for(DockKind::Question) else { return false };
    key_for_ops(s, &bound, ev, tx)
}

#[inline(never)]
fn key_for_ops(s: &mut dyn ops::DockOps, bound: &BoundRequest, ev: &KeyEvent, tx: &mut Tx) -> bool {
    let Some(f) = asking_for_ops(s, bound) else { return false };
    key_with_ops(s, f, ev, tx)
}

#[inline(never)]
fn key_with_ops(s: &mut dyn ops::DockOps, f: Form, ev: &KeyEvent, tx: &mut Tx) -> bool {
    let (tab, _) = place_dock(s.dock(), &f);
    let editing_here = editing_key_dock(s.dock(), &f.id, &f.fields[tab].key) || tx.focused() == Some("q-input");
    if !editing_here && !focus_in_dock(tx.focused()) {
        return false;
    }
    if s.dock_busy(&f.id) {
        return is_busy_key(ev, tx);
    }
    if ev.key == Key::Escape {
        if editing_here {
            leave_composer_field_ops(s, &f, tab, tx);
        } else {
            step(
                &mut ensure_dock_mut(s.dock_mut(), &f).state,
                Event::Modality(InputModality::Keyboard),
            );
            ops::question_dismiss(s, &f, tx);
        }
        return true;
    }
    if ops::question_step_back_or_advance(s, &f, tab, ev, true, enter_answer_ops, tx) {
        return true;
    }
    if s.dock().is_minimized(&f.id)
        || editing_here
        || ev.mods.alt
        || ev.mods.ctrl
        || ev.mods.cmd
        || matches!(ev.key, Key::Command(_))
    {
        return false;
    }
    let field = &f.fields[tab];
    let (n, allow_custom) = (row_count(field), has_custom(field));
    let active = active_option_ops(s, &f, tab, n, false);
    let action = {
        let ro: &dyn ops::DockOps = s;
        classify_option_key(
            ev,
            tx.focused(),
            tx.key_repeat(),
            n,
            allow_custom,
            active,
            &|| has_typed_text_dock(ro.dock(), &f, tab, true),
        )
    };
    match action {
        OptionKeyAction::Pass => false,
        OptionKeyAction::Consume => true,
        OptionKeyAction::JumpToField => {
            s.dock().note_interacted(&f.id);
            jump_to_field_ops(s, &f, tab, tx);
            true
        }
        OptionKeyAction::Highlight(to) => {
            s.dock().note_interacted(&f.id);
            // A radio group moves its choice with the arrows.
            if !f.multi(tab) {
                ops::question_select(s, &f, tab, to);
            }
            highlight_option_ops(s, &f, tab, to, true, tx);
            true
        }
        OptionKeyAction::Submit => {
            if ops::question_begin_submit_key(s, &f, tx) {
                enter_answer_ops(s, &f, tab, tx);
            }
            true
        }
        OptionKeyAction::TypeIntoCustom => {
            let (k, multi) = (f.key(tab), f.multi(tab));
            let d = ensure_dock_mut(s.dock_mut(), &f);
            step(&mut d.state, Event::Modality(InputModality::Keyboard));
            mark_custom_active(d, &k, multi);
            let edit = focus_field_end_ops(s, &f, tab);
            edit.key(ev, None);
            edit.mark_edited();
            tx.focus("q-input", false);
            true
        }
        OptionKeyAction::Pick(i) => {
            s.dock().note_interacted(&f.id);
            ops::question_select(s, &f, tab, i);
            let d = ensure_dock_mut(s.dock_mut(), &f);
            d.focus = i;
            step(
                &mut d.state,
                Event::Highlight {
                    option: i,
                    modality: InputModality::Keyboard,
                },
            );
            // Picking never sends: Next does, as the board's button says.
            reveal_option(&f.id, tab, i, tx);
            true
        }
    }
}

#[inline(never)]
fn focus_field_end_ops<'a>(s: &'a mut dyn ops::DockOps, f: &Form, tab: usize) -> &'a mut TextEdit {
    ops::question_enter_field(s, f, tab);
    let edit = s.dock_mut().typed_mut(&f.id, &f.fields[tab].key);
    let end = edit.text.len();
    edit.set_selection(end, end);
    edit
}

#[inline(never)]
fn highlight_option_ops(
    s: &mut dyn ops::DockOps,
    f: &Form,
    tab: usize,
    i: usize,
    instant: bool,
    tx: &mut Tx,
) {
    if instant {
        tx.instant();
    }
    let d = ensure_dock_mut(s.dock_mut(), f);
    d.focus = i;
    step(
        &mut d.state,
        Event::Highlight {
            option: i,
            modality: InputModality::Keyboard,
        },
    );
    reveal_option(&f.id, tab, i, tx);
}

#[inline(never)]
fn jump_to_field_ops(s: &mut dyn ops::DockOps, f: &Form, tab: usize, tx: &mut Tx) {
    ops::question_activate_kept_draft(s, f, tab);
    s.set_question_modality(f, InputModality::Keyboard);
    focus_field_end_ops(s, f, tab);
    tx.focus("q-input", false);
}

/// Escapes `q-input` back to the answers, or to Next when there are none, while keeping the draft
/// (`packages/app/src/session/requests/session-question-dock-classic.tsx:891-900`).
#[inline(never)]
fn leave_composer_field_ops(s: &mut dyn ops::DockOps, f: &Form, tab: usize, tx: &mut Tx) {
    blur_typing_in(s.dock_mut(), f, tab);
    let n = row_count(&f.fields[tab]);
    if n == 0 {
        s.set_question_modality(f, InputModality::Keyboard);
        tx.focus("q-next", true);
    } else {
        let rest = ops::question_land_composer_resting(s, f, tab, n);
        s.set_question_modality(f, InputModality::Keyboard);
        reveal_option(&f.id, tab, rest, tx);
    }
}

#[inline(never)]
fn enter_answer_ops(s: &mut dyn ops::DockOps, f: &Form, tab: usize, tx: &mut Tx) {
    let has_typed = s.dock().custom_on(&f.key(tab)) && has_typed_text_dock(s.dock(), f, tab, true);
    let editing_here = editing_key_dock(s.dock(), &f.id, &f.fields[tab].key) || tx.focused() == Some("q-input");
    let in_list = tx
        .focused()
        .is_some_and(|k| k.starts_with("q-options-") || k.starts_with("q-opt-"))
        || (tx.focused().is_none() && !has_typed);
    if in_list
        && let Some(i) = active_option_ops(s, f, tab, row_count(&f.fields[tab]), editing_here)
        && !f.multi(tab)
    {
        ops::question_select(s, f, tab, i);
    }
    ops::question_next(s, f, tx);
}

/// Composer focus landing on arrival/tab switch (`session-question-dock-classic.tsx:274-284,337-343,392`).
#[inline]
pub(super) fn land<S: DockHost>(s: &mut S, f: &Form, tab: usize, tx: &mut Tx) {
    land_ops(s, f, tab, tx);
}

#[inline(never)]
pub(super) fn land_ops(s: &mut dyn ops::DockOps, f: &Form, tab: usize, tx: &mut Tx) {
    let n = row_count(&f.fields[tab]);
    if has_custom(&f.fields[tab])
        && (n == 0 || (s.dock().custom_on(&f.key(tab)) && has_typed_text_dock(s.dock(), f, tab, false)))
    {
        step(&mut ensure_dock_mut(s.dock_mut(), f).state, Event::ActiveOption(None));
        ops::question_enter_field(s, f, tab);
        tx.focus_when_shown("q-input", false);
    } else if n > 0 {
        let rest = ops::question_land_composer_resting(s, f, tab, n);
        reveal_option(&f.id, tab, rest, tx);
    }
}

fn advance_next(s: &mut dyn ops::DockOps, f: &Form, _tab: usize, tx: &mut Tx) {
    ops::question_next(s, f, tx);
}

#[inline]
fn typed_key_with<S: DockHost>(s: &mut S, f: Form, ev: &KeyEvent, tx: &mut Tx) -> bool {
    typed_key_with_ops(s, f, ev, tx)
}

/// Composer custom-field keys (`session-question-dock-classic.tsx:880-942`).
#[inline(never)]
fn typed_key_with_ops(s: &mut dyn ops::DockOps, f: Form, ev: &KeyEvent, tx: &mut Tx) -> bool {
    let (tab, _) = place_dock(s.dock(), &f);
    if s.dock_busy(&f.id) {
        return is_busy_key(ev, tx);
    }
    if ev.key == Key::Escape {
        leave_composer_field_ops(s, &f, tab, tx);
        return true;
    }
    if ops::question_step_back_or_advance(s, &f, tab, ev, true, advance_next, tx) {
        return true;
    }
    if ev.mods.cmd || ev.mods.ctrl {
        return s.dock_shortcut(ev, tx);
    }
    let n = row_count(&f.fields[tab]);
    if ev.key == Key::Up && !ev.mods.shift && !ev.mods.alt && n > 0 {
        let collapsed = s
            .dock()
            .typed
            .get(&f.key(tab))
            .is_none_or(|t| !t.is_composing() && t.anchor == t.focus);
        if collapsed && tx.input_at_visual_edge("q-input", true) == Some(true) {
            s.dock().note_interacted(&f.id);
            stop_typing_in(s.dock_mut(), &f, tab);
            highlight_option_ops(s, &f, tab, n - 1, false, tx);
            return true;
        }
    }
    ops::question_handle_typed_enter(s, &f, tab, ev, tx)
}

fn reveal_option(form_id: &str, tab: usize, i: usize, tx: &mut Tx) {
    tx.focus(format!("q-options-{tab}"), false);
    tx.scroll_into_view_in(format!("q-scroll-{form_id}-{tab}"), format!("q-opt-{i}"));
}

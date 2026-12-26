//! Non-generic chrome, option-list layout, and keyboard classification helpers outlined from
//! [`super`].

use rune::{Color, El, Key, KeyEvent, col, row, text};

use super::super::shared::{OptionContent, attach_option_content, details_scroll, prompt_text};
use super::super::{Enter, Problem, digit_option, enter, focus_in_options};
use crate::dock::camp;
use crate::palette::Pal;

#[inline(never)]
pub(super) fn prompt_has_markdown(minimized: bool, text_of: &str) -> bool {
    // Open prompts with Markdown render formatted; folded clamps to 2 lines (`session-question-dock-classic.tsx:1060`, `opencode#68559`).
    !minimized
        && (text_of.contains('\n')
            || text_of.contains('`')
            || text_of.contains("**")
            || text_of.contains("- "))
}

/// The question over its answers, the board's legend: 14/22 at 500 with 4 pt under it, and any
/// problem with the answer below it. A long question scrolls on its own.
#[inline(never)]
pub(super) fn build_details(
    p: &Pal,
    tab: usize,
    max: Option<f32>,
    text_of: &str,
    minimized: bool,
    markdown_el: Option<El>,
    problem: Option<Problem>,
) -> El {
    let question = markdown_el.unwrap_or_else(|| prompt_text(p, text_of, minimized.then_some(2)));
    let prob = problem.map(|err| problem_alert(p, err));
    details_scroll(
        tab,
        max,
        col().w_full().shrink().min_h(0.0).pb(if minimized { 0.0 } else { 4.0 }),
        col().w_full().gap(4.0).child(question).children(prob),
    )
}

pub(super) struct OptionsListParams<'a> {
    pub(super) tab: usize,
    pub(super) text_of: &'a str,
    pub(super) list: &'a [(String, String, String)],
    pub(super) picks: &'a [String],
    pub(super) multi: bool,
    pub(super) reduced: bool,
    pub(super) live: bool,
    pub(super) active: Option<usize>,
    /// The person moves with keys, so the active answer shows its wash.
    pub(super) keyboard: bool,
}

/// The answers, 10 pt apart: a radio group for one answer, a list of boxes when several may be
/// picked. The group is the one Tab stop and points at the active answer.
#[inline(never)]
pub(super) fn build_options_list(
    p: &Pal,
    params: OptionsListParams<'_>,
    wire_list: &dyn Fn(El) -> El,
    wire_option: &dyn Fn(El, usize) -> El,
) -> El {
    let (list_role, row_role) = if params.multi { ("listbox", "option") } else { ("radiogroup", "radio") };
    let mut list_el = col()
        .key(format!("q-options-{}", params.tab))
        .w_full()
        .gap(10.0)
        .role(list_role)
        .label(params.text_of.to_owned())
        .multiselectable(params.multi)
        .focusable(params.live)
        .landmark_entry()
        .no_focus_ring();
    if let Some(idx) = params.active {
        list_el = list_el.active_descendant(format!("q-opt-{idx}"));
    }
    let mut answers = wire_list(list_el);
    for (i, (value, label, desc)) in params.list.iter().enumerate() {
        let picked = params.picks.contains(value);
        let base = option_row(p, params.keyboard && params.active == Some(i));
        let row_el = attach_option_content(
            base,
            p,
            OptionContent { role: row_role, multi: params.multi, idx: i, label, desc, picked, instant: params.reduced },
        );
        let row_el = if params.live {
            wire_option(row_el.focusable(false), i)
        } else {
            row_el.disabled(true).focusable(false)
        };
        answers = answers.child(row_el);
    }
    answers
}

#[inline(never)]
pub(super) fn problem_alert(p: &Pal, err: Problem) -> El {
    let msg = match err {
        Problem::Required => opencode_i18n::t!("session.question.problem.required").to_owned(),
        Problem::Min(n) => opencode_i18n::plural!("session.question.problem.min", n),
        Problem::Max(n) => opencode_i18n::plural!("session.question.problem.max", n),
    };
    text(msg)
        .key("q-problem")
        .role("alert")
        .font(camp::WORDS)
        .color(p.danger)
        .wrap()
}

/// The board's answer field: 32 pt tall, 10 in from its 1 pt edge, 6 pt corners, on the page
/// colour. It grows with the answer up to six lines. An empty field's words are drawn over it,
/// where the tree reports them, as the composer draws its own; the field keeps them for
/// assistive technology.
#[inline(never)]
pub(super) fn field_box(p: &Pal, input: El, placeholder: Option<&str>) -> El {
    let shown = placeholder.map(|words| {
        rune::el()
            .key("q-placeholder")
            .inert()
            .a11y_hidden()
            .pin(Some(0.0), Some(0.0), Some(0.0), None)
            .child(text(words.to_owned()).font(camp::WORDS).color(p.faint).max_lines(1).shrink().min_w(0.0))
    });
    // A border takes no room here, so the padding counts the 1 pt edge. The box only passes a
    // press on its edge to the field, so assistive technology sees the field alone.
    row()
        .key("q-field")
        .role("presentation")
        .focusable(false)
        .w_full()
        .min_h(32.0)
        .px(11.0)
        .py(6.0)
        .radius(6.0)
        .fill(p.bg_base)
        .border(1.0, p.border)
        .center_y()
        .child(col().key("q-field-body").grow(1.0).shrink().min_w(0.0).child(input).children(shown))
}

/// Back at the left once past the first question, then Next, or Submit on the last.
#[inline(never)]
pub(super) fn footer_row(fade: rune::Transition, back: Option<El>, advance: El) -> El {
    row()
        .key("question-footer")
        .w_full()
        .mt(4.0)
        .gap(8.0)
        .center_y()
        .transition(fade)
        .children(back)
        .child(rune::el().grow(1.0))
        .child(advance)
}

#[inline(never)]
fn option_nav_target(
    key: &Key,
    active: Option<usize>,
    n: usize,
    allow_custom: bool,
) -> Option<Option<usize>> {
    match key {
        Key::Down => match active {
            None => Some(Some(0)),
            Some(i) if i + 1 >= n && allow_custom => Some(None),
            Some(i) if i + 1 >= n => Some(Some(0)),
            Some(i) => Some(Some(i + 1)),
        },
        Key::Up => Some(Some(active.filter(|&i| i > 0).map_or(n - 1, |i| i - 1))),
        Key::Home => Some(Some(0)),
        Key::End => Some(Some(n - 1)),
        _ => None,
    }
}

/// One answer's row. Moving through the answers with keys washes the active one, 6 pt past the
/// row on each side and 4 above and below, without moving anything.
#[inline(never)]
fn option_row(p: &Pal, active: bool) -> El {
    row()
        .w_full()
        .items_start()
        .gap(10.0)
        .mx(-6.0)
        .px(6.0)
        .my(-4.0)
        .py(4.0)
        .radius(6.0)
        .fill(if active { p.hover } else { Color::TRANSPARENT })
}

#[derive(Clone, Copy)]
pub(super) enum OptionKeyAction {
    Pass,
    Consume,
    JumpToField,
    Highlight(usize),
    Submit,
    TypeIntoCustom,
    Pick(usize),
}

#[allow(clippy::too_many_arguments)]
#[inline(never)]
pub(super) fn classify_option_key(
    ev: &KeyEvent,
    focused: Option<&str>,
    key_repeat: bool,
    n: usize,
    allow_custom: bool,
    active: Option<usize>,
    has_typed: &dyn Fn() -> bool,
) -> OptionKeyAction {
    if n == 0 && allow_custom && ev.key == Key::Down && !ev.mods.shift {
        return OptionKeyAction::JumpToField;
    }
    if !focus_in_options(focused) {
        return OptionKeyAction::Pass;
    }
    let forward_jump = if opencode_i18n::direction() == opencode_i18n::Direction::Rtl {
        ev.key == Key::Left
    } else {
        ev.key == Key::Right
    };
    if allow_custom
        && !ev.mods.shift
        && (forward_jump || (ev.key == Key::Tab && (focused.is_none() || n == 0 || !has_typed())))
    {
        return OptionKeyAction::JumpToField;
    }
    if n > 0
        && let Some(target) = option_nav_target(&ev.key, active, n, allow_custom)
    {
        return match target {
            Some(to) => OptionKeyAction::Highlight(to),
            None => OptionKeyAction::JumpToField,
        };
    }
    let enter_kind = enter(ev);
    if enter_kind == Some(Enter::Submit) {
        return OptionKeyAction::Submit;
    }
    if let Key::Text(t) = &ev.key
        && allow_custom
        && t.chars().count() == 1
        && !t.chars().any(char::is_control)
        && t != " "
        && !(n > 0
            && matches!(
                t.as_str(),
                "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9"
            ))
    {
        return OptionKeyAction::TypeIntoCustom;
    }
    let digit = digit_option(ev);
    if digit == Some(n) && allow_custom {
        return if key_repeat {
            OptionKeyAction::Consume
        } else {
            OptionKeyAction::JumpToField
        };
    }
    let pick_idx =
        if matches!(&ev.key, Key::Text(t) if t == " ") || enter_kind == Some(Enter::Select) {
            active
        } else {
            digit
        };
    let Some(index) = pick_idx.filter(|&i| i < n) else {
        return OptionKeyAction::Pass;
    };
    if key_repeat {
        OptionKeyAction::Consume
    } else {
        OptionKeyAction::Pick(index)
    }
}

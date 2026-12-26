//! Explicit question-dock UI state machine ([`State`], [`Event`], [`Effect`], [`step`]) and
//! composer-mode question header / fold controls (`session-question-dock-classic.tsx`,
//! `question-answer-composer.css:283-412`, `opencode#68559`).

use rune::machine::Effects;
use rune::{El, Tx, el, icon, row, text};
use rune_theme_opencode::icons as ic;

use super::shared::{FOLD, header_icon_btn};
use super::*;
use crate::dock::camp;
use crate::palette::Pal;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum InputModality {
    #[default]
    Pointer,
    Keyboard,
}

impl InputModality {
    pub(super) fn from_visible(visible: bool) -> Self {
        if visible { Self::Keyboard } else { Self::Pointer }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum FoldPhase {
    #[default]
    Open,
    Minimized,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ActiveForm {
    pub form: String,
    pub fold: FoldPhase,
    pub modality: InputModality,
    pub active_option: Option<usize>,
    pub checked: Option<usize>,
}

/// Explicit UI state machine for the active question form in [`Dock`].
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum State {
    #[default]
    Idle,
    Active(ActiveForm),
}

impl State {
    pub fn for_form(&self, id: &str) -> Option<&ActiveForm> {
        match self {
            Self::Active(a) if a.form == id => Some(a),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Event<'a> {
    Ensure { form: &'a str, focus: usize },
    Forget(&'a str),
    Modality(InputModality),
    ActiveOption(Option<usize>),
    Highlight { option: usize, modality: InputModality },
    Checked(Option<usize>),
    Fold { minimized: bool },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Effect {
    MorphFold,
    FocusMinimize(bool),
    LandOpen,
}

/// Pure transition function for [`Dock`]'s active UI state machine.
pub fn step(state: &mut State, event: Event<'_>) -> Effects<Effect> {
    match event {
        Event::Ensure { form, focus } => {
            if state.for_form(form).is_none() {
                *state = State::Active(ActiveForm {
                    form: form.to_owned(),
                    fold: FoldPhase::default(),
                    modality: InputModality::Pointer,
                    active_option: Some(focus),
                    checked: None,
                });
            }
            Effects::none()
        }
        Event::Forget(form) => {
            if state.for_form(form).is_some() {
                *state = State::Idle;
            }
            Effects::none()
        }
        Event::Modality(m) => {
            if let State::Active(a) = state {
                a.modality = m;
            }
            Effects::none()
        }
        Event::ActiveOption(opt) => {
            if let State::Active(a) = state {
                a.active_option = opt;
            }
            Effects::none()
        }
        Event::Highlight { option, modality } => {
            if let State::Active(a) = state {
                (a.active_option, a.modality) = (Some(option), modality);
            }
            Effects::none()
        }
        Event::Checked(tab) => {
            if let State::Active(a) = state {
                a.checked = tab;
            }
            Effects::none()
        }
        Event::Fold { minimized } => {
            let State::Active(a) = state else { return Effects::none() };
            match (a.fold, minimized) {
                (FoldPhase::Open, true) => {
                    let vis = a.modality == InputModality::Keyboard;
                    a.fold = FoldPhase::Minimized;
                    Effects::two(Effect::MorphFold, Effect::FocusMinimize(vis))
                }
                (FoldPhase::Minimized, false) => {
                    a.fold = FoldPhase::Open;
                    Effects::two(Effect::MorphFold, Effect::LandOpen)
                }
                _ => Effects::none(),
            }
        }
    }
}

pub(super) fn run_dock_event<S: DockHost>(s: &mut S, f: &Form, tab: usize, event: Event<'_>, tx: &mut Tx) {
    for effect in step(&mut dock(s, f).state, event) {
        match effect {
            Effect::MorphFold => {
                tx.animated();
                tx.motion_curve(FOLD);
                tx.follow_edge();
            }
            Effect::FocusMinimize(visible) => {
                tx.focus("q-minimize", visible);
            }
            Effect::LandOpen => super::composer::land(s, f, tab, tx),
        }
    }
}

/// Folds/restores the composer-mode question (`session-question-dock-classic.tsx:813-835`, `opencode#68559`).
fn set_fold<S: DockHost>(s: &mut S, f: &Form, minimized: bool, tx: &mut Tx) {
    if !busy(s, f) && s.dock().is_minimized(&f.id) != minimized {
        let (tab, _) = place(s, f);
        if minimized {
            stop_typing(s, f, tab);
        }
        run_dock_event(s, f, tab, Event::Fold { minimized }, tx);
    }
}

/// The board's minus button folds the question to its header and prompt; the plus brings it back.
fn fold_button<S: DockHost>(p: &Pal, bound: &std::rc::Rc<BoundRequest>, minimized: bool, live: bool) -> El {
    let (label, glyph) = if minimized {
        (opencode_i18n::t!("session.question.restore"), &camp::PLUS)
    } else {
        (opencode_i18n::t!("session.question.minimize"), &camp::MINUS)
    };
    let b = header_icon_btn(p, "q-minimize", label, icon(glyph, 16.0).key("fold-glyph").color(p.icon_muted), live).expanded(!minimized);
    if !live {
        return b;
    }
    let b_press = std::rc::Rc::clone(bound);
    b.on_press(move |s: &mut S, tx: &mut Tx| {
        if let Some(f) = asking_for(s, &b_press) {
            step(&mut dock(s, &f).state, Event::Modality(InputModality::from_visible(tx.focus_visible())));
            set_fold(s, &f, !minimized, tx);
        }
    })
}

/// The board draws no way to turn a question down with the pointer; Escape does it. A folded
/// question shows an X for it beside the plus, left of it so the plus keeps the minus's place.
fn dismiss_button<S: DockHost>(p: &Pal, bound: &std::rc::Rc<BoundRequest>, live: bool) -> El {
    let b = header_icon_btn(p, "q-dismiss", opencode_i18n::t!("ui.common.dismiss"), icon(&ic::CLOSE, 16.0).color(p.icon_muted), live);
    if !live {
        return b;
    }
    let b_press = std::rc::Rc::clone(bound);
    b.help_keys([opencode_i18n::t!("common.key.esc")]).on_press(move |s: &mut S, tx: &mut Tx| {
        if let Some(f) = asking_for(s, &b_press) {
            ops::question_dismiss(s, &f, tx);
        }
    })
}

/// The board's header: "Question", how far along the questions are, and the fold button at the
/// right. A single question leaves out the count; a folded one adds the X.
pub(super) fn header<S: DockHost>(p: &Pal, f: &Form, bound: &std::rc::Rc<BoundRequest>, tab: usize, minimized: bool, live: bool) -> El {
    let total = f.fields.len();
    let count = (total > 1).then(|| {
        text(opencode_i18n::t!("session.question.progress", current = tab + 1, total = total))
            .key("q-count")
            .font(camp::WORDS)
            .color(p.muted)
            .max_lines(1)
            .shrink()
            .min_w(0.0)
    });
    row()
        .key("q-header")
        .w_full()
        .h(32.0)
        .gap(8.0)
        .center_y()
        .child(text(opencode_i18n::t!("session.question.title")).key("q-title").font(camp::WORDS_MED).color(p.text).max_lines(1))
        .children(count)
        .child(el().grow(1.0))
        .children(minimized.then(|| dismiss_button::<S>(p, bound, live)))
        .child(fold_button::<S>(p, bound, minimized, live))
}

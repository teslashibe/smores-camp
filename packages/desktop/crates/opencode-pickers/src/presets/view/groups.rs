//! The model picker as the S’more boards draw it (DesktopModelPicker): a search field, the models
//! by account, then "Add a platform". An account that can still run lists first, with what is
//! left of it beside its name. An account that is out of usage lists last under a rule, greyed
//! and not for choosing. Free models past the first three fold under one row.
//!
//! What an account's heading says is worked out here, from what the app knows:
//! - every model of the account carries a critical `Models.SetBadges` label: the account is out
//!   of usage and the label is its caption;
//! - only some of its models carry one: each of those lists last in the account, greyed and not
//!   for choosing, with its label beside its name;
//! - a model of the account carries any other label: the label trails the model's name and the
//!   caption says what the numbers are for;
//! - the account is connected with the person's own key: the caption says so.
//!
//! A forced screen stages the rest of the board's sample notes with [`stage`].

use opencode_kit::model::Model;
use opencode_search::case_fold::contains_fold;
use opencode_ui::palette::Pal;
use opencode_ui::popover as pop;
use opencode_ui::popover::board;
use opencode_ui::virtual_key::with_prefixed_key;
use rune::{Align, El, Icon, Side, Spring, TextStyle, Tx, col, el, icon, row, text};

use crate::presets::actions::choose_row;
use crate::presets::state::{Entry, Row, active_row_in, entries, listed_models, model_account_name, number_rows};
use crate::{Kind, ModelAction, PickerHost, Pickers, menu};

/// Free models an account lists before the rest fold under "N more free models".
const FREE_SHOWN: usize = 3;
/// The list never grows past this; it scrolls.
const LIST_MAX: f32 = 580.0;
/// The board puts the popover 84 pt in from the composer's leading edge (the composer starts at
/// 285 and the popover at 369), its bottom 6 pt over the composer's top edge, which is 112 pt up
/// from the pane's bottom.
const FROM_COMPOSER: f32 = 84.0;
const OVER_COMPOSER: f32 = 6.0;
const FROM_BOTTOM: f32 = 112.0;
/// With no composer to measure from: 96 pt in from the pane's leading edge, as the board has it.
const FROM_LEFT: f32 = 96.0;
/// Under a new session's composer: 6 pt below it.
const UNDER_COMPOSER: f32 = 6.0;
/// Room kept to the window's edge, and to the top of the pane the picker opens over.
const EDGE: f32 = 8.0;
/// What trails a model's name takes this much of the row at most, so the name keeps its room.
const META_MAX: f32 = 132.0;
/// The rule and the button under the list, with the gaps around them.
const FOOT: f32 = 2.0 + 9.0 + 2.0 + board::ROW_H;

const BUTTON: TextStyle = TextStyle::new(13.0, 500.0).lh(20.0);

/// The S’mores flame, as the boards' own account tile draws it.
static FLAME: Icon = Icon {
    name: "board-flame",
    view: 26.0,
    body: r##"<path transform="translate(3 0)" d="M10 1 C 13.6 7.2 17.5 10.6 17.5 16 A 7.5 7.5 0 1 1 2.5 16 C 2.5 10.6 6.4 7.2 10 1 Z" fill="#ff6a2b"/>"##,
};

/// Whether "N more free models" has been pressed since the picker opened.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Fold {
    #[default]
    Folded,
    Open,
}

#[derive(Clone, Copy, Debug)]
pub enum FoldEvent {
    /// "N more free models" was pressed.
    Unfold,
    /// The picker opened or closed.
    Reset,
}

pub fn step(fold: &mut Fold, event: FoldEvent) {
    *fold = match event {
        FoldEvent::Unfold => Fold::Open,
        FoldEvent::Reset => Fold::Folded,
    };
}

/// One account's sample note on a forced screen, where the app has no source for it yet.
#[derive(Clone, Debug, Default)]
pub struct Sample {
    /// The provider id the account's models carry.
    pub provider: String,
    pub caption: Option<String>,
    /// The account is out of usage.
    pub out: bool,
    /// Free models said to be folded away, when the account has none to fold.
    pub more: usize,
}

/// What a forced screen shows beyond what the app knows.
#[derive(Clone, Debug, Default)]
pub struct Staged {
    pub accounts: Vec<Sample>,
    /// What trails a model's name, by model key (`provider:id`): its context size.
    pub sizes: Vec<(String, String)>,
}

/// What the picker keeps beside the one list's own state (`PresetMenuState::camp`).
#[derive(Clone, Debug, Default)]
pub struct Camp {
    fold: Fold,
    /// A forced screen's sample notes. Opening and closing the picker leaves them.
    staged: Staged,
}

impl Camp {
    /// The picker opened or closed.
    pub(in crate::presets) fn reset(&mut self) {
        step(&mut self.fold, FoldEvent::Reset);
    }
}

/// Sets a forced screen's sample notes. They live in the picker's state, in memory only.
pub fn stage(pk: &mut Pickers, staged: Staged) {
    pk.preset_menu.camp.staged = staged;
}

/// Whether the picker draws as the boards do: the theme the app paints with has the S’more look
/// in one of its two appearances. A palette's own `look` says the same of the one being drawn
/// with; this is for what has no palette at hand (which rows a list has, which keys it takes).
pub fn on() -> bool {
    [false, true].into_iter().any(|dark| opencode_ui::palette::pal(dark).look.is_some())
}

/// What the list needs from its host.
pub(in crate::presets) struct Reads<'r> {
    /// A model's `Models.SetBadges` label and whether it is critical, by model key.
    pub badge: &'r dyn Fn(&str) -> Option<(String, bool)>,
    /// Whether a provider is connected with the person's own key.
    pub own_key: &'r dyn Fn(&str) -> bool,
    /// Whether a provider waits to be connected: its account leaves the list.
    pub waiting: &'r dyn Fn(&str) -> bool,
}

/// One account of the catalog: its models and what its heading says.
struct Account<'a> {
    name: String,
    provider: &'a str,
    models: Vec<&'a Model>,
    caption: Option<String>,
    out: bool,
    /// Models that are out of usage in an account that is not: each with its critical label.
    limited: Vec<(&'a Model, String)>,
    free: bool,
    /// A forced screen's count of folded free models.
    sample_more: usize,
    /// Its provider waits to be connected: neither listed nor drawn as out of usage.
    waiting: bool,
}

impl Account<'_> {
    /// Models folded under "N more free models" while `folded`.
    fn hidden(&self, folded: bool) -> usize {
        if folded && self.free { (self.models.len() - self.limited.len()).saturating_sub(FREE_SHOWN) } else { 0 }
    }

    fn is_limited(&self, key: &str) -> bool {
        self.limited.iter().any(|(m, _)| *m.key == *key)
    }
}

fn accounts<'a>(pk: &'a Pickers, reads: &Reads<'_>) -> Vec<Account<'a>> {
    let mut out: Vec<Account<'a>> = Vec::new();
    for model in listed_models(pk) {
        let name = model_account_name(pk, model);
        match out.iter_mut().find(|a| a.name == name) {
            Some(account) => account.models.push(model),
            None => out.push(Account { name, provider: model.provider(), models: vec![model], caption: None, out: false, limited: Vec::new(), free: false, sample_more: 0, waiting: false }),
        }
    }
    let staged = &pk.preset_menu.camp.staged;
    for account in &mut out {
        let labels: Vec<(&Model, String, bool)> = account.models.iter().filter_map(|m| (reads.badge)(&m.key).map(|(label, critical)| (*m, label, critical))).collect();
        let sample = staged.accounts.iter().find(|s| s.provider == account.provider);
        let spent = labels.len() == account.models.len() && labels.iter().all(|(_, _, critical)| *critical);
        account.out = spent || sample.is_some_and(|s| s.out);
        account.free = account.models.iter().all(|m| crate::presets::free::is_free_model(pk, m) || m.free());
        // Free models need no key: only a paid account waits to be connected.
        account.waiting = !account.free && (reads.waiting)(account.provider);
        account.sample_more = sample.map_or(0, |s| s.more);
        account.caption = sample
            .and_then(|s| s.caption.clone())
            .or_else(|| spent.then(|| labels[0].1.clone()))
            .or_else(|| labels.iter().any(|(_, _, critical)| !critical).then(|| opencode_i18n::t!("rune.camp.popover.per_million").to_owned()))
            .or_else(|| (reads.own_key)(account.provider).then(|| opencode_i18n::t!("rune.camp.popover.own_key").to_owned()));
        if !account.out {
            account.limited = labels.into_iter().filter(|(_, _, critical)| *critical).map(|(model, label, _)| (model, label)).collect();
        }
    }
    out
}

fn folded(pk: &Pickers) -> bool {
    pk.preset_menu.camp.fold == Fold::Folded && pk.search.text.trim().is_empty()
}

/// The list for choosing from: accounts and models that are out of usage leave it (they are
/// drawn, not for choosing), and free models past the first three leave it while they are folded.
pub(in crate::presets) fn arrange<'a>(pk: &'a Pickers, reads: &Reads<'_>, list: Vec<Entry<'a>>) -> Vec<Entry<'a>> {
    let accounts = accounts(pk, reads);
    let folded = folded(pk);
    // The notes above the accounts, then each account's heading and rows with its place in the
    // order the server lists the providers in.
    let mut notes = Vec::new();
    let mut groups: Vec<(usize, usize, Vec<Entry<'a>>)> = Vec::new();
    // Whether the heading in hand keeps its rows; an account out of usage drops them all.
    let mut keep = true;
    let mut account: Option<&Account<'_>> = None;
    for entry in list {
        match &entry {
            Entry::Heading { label } => {
                account = accounts.iter().find(|a| a.name == *label);
                keep = !account.is_some_and(|a| a.out || a.waiting);
                if keep {
                    let provider = account.map_or("", |a| a.provider);
                    let place = pk.catalog.provider_order.iter().position(|id| id == provider).unwrap_or(usize::MAX);
                    let shown = if account.is_some_and(|a| a.hidden(folded) > 0) { FREE_SHOWN } else { usize::MAX };
                    groups.push((place, shown, vec![entry]));
                }
            }
            Entry::Row { .. } if !keep => {}
            Entry::Row { row, .. } if account.is_some_and(|a| a.is_limited(&row.model.key)) => {}
            Entry::Row { .. } => match groups.last_mut() {
                Some((_, _, group)) => group.push(entry),
                None => notes.push(entry),
            },
            _ => notes.push(entry),
        }
    }
    groups.sort_by_key(|(place, _, _)| *place);
    // With nothing typed an account lists its models in the order the server gives them; a
    // search keeps its best match first.
    let place_of = |entry: &Entry<'a>| match entry {
        Entry::Row { row, .. } => pk.catalog.models.iter().position(|m| m.key == row.model.key).map_or(usize::MAX, |at| at + 1),
        _ => 0,
    };
    for (_, shown, mut group) in groups {
        if pk.search.text.is_empty() {
            group.sort_by_cached_key(place_of);
        }
        group.truncate(shown.saturating_add(1));
        notes.extend(group);
    }
    number_rows(notes)
}

fn reads_of<'r, S: PickerHost>(s: &'r S) -> (impl Fn(&str) -> Option<(String, bool)> + 'r, impl Fn(&str) -> bool + 'r, impl Fn(&str) -> bool + 'r) {
    let badge = move |key: &str| s.model_budget(key);
    let own_key = move |provider: &str| {
        let integrations = &s.pickers().catalog.provider_integrations;
        s.picker_own_key(integrations.get(provider).map_or(provider, String::as_str))
    };
    let waiting = move |provider: &str| s.picker_waiting(provider);
    (badge, own_key, waiting)
}

/// The whole layer: the scrim that closes the picker and the popover over the composer.
pub(super) fn layer<S: PickerHost>(s: &S, p: &Pal) -> Vec<El> {
    let scrim = pop::scrim_with::<S>("picker-presets-dismiss", |s: &S| s.knobs(), |s: &mut S, tx| {
        s.close_picker_with(menu::CloseReason::Outside, tx);
    })
    .press_on_down()
    .press_focuses_below()
    // The picker holds the keyboard as a dialog does; a press outside it still lands here.
    .modal_exempt(true);

    let pk = s.pickers();
    let (badge, own_key, waiting) = reads_of(s);
    let reads = Reads { badge: &badge, own_key: &own_key, waiting: &waiting };
    let accounts = accounts(pk, &reads);
    let list = entries(s);
    let active = active_row_in(&list, &pk.preset_menu.active);
    // The board ticks the model in use, whatever effort it runs at.
    let current = s.selection().model.key();
    let tuning = super::super::tune::current_effort_bar(s, p);
    let connect = s.picker_model_actions().contains(&ModelAction::Connect);

    let [win_w, win_h] = rune::memo::layout_size("zoom").unwrap_or([1200.0, 800.0]);
    let width = board::W_MODEL.min((win_w - 2.0 * EDGE).max(240.0));
    let side = s.picker_presets_side();
    let rtl = opencode_i18n::direction() == opencode_i18n::Direction::Rtl;
    let pane = rune::memo::window_layout("panel-body");
    let composer = rune::memo::window_layout("composer");
    // The popover's leading edge, `inset` in from the leading edge of `of` and kept inside the
    // window. Right to left the runtime mirrors the anchor, so the x is the popover's right edge,
    // as far in from the right edge of `of`.
    let lead = |of: [f32; 4], inset: f32| {
        let (x, low, high) = if rtl { (of[0] + of[2] - inset, EDGE + width, win_w - EDGE) } else { (of[0] + inset, EDGE, win_w - EDGE - width) };
        x.clamp(low, high.max(low)).round()
    };
    let (anchor, gap, room) = match (side, pane, composer) {
        // Over the composer, and never over the row above the pane.
        (Side::Top, Some(pane), composer) => {
            let bottom = (pane[1] + pane[3] - FROM_BOTTOM).min(composer.map_or(f32::MAX, |c| c[1] + OVER_COMPOSER));
            let x = composer.map_or_else(|| lead(pane, FROM_LEFT), |c| lead(c, FROM_COMPOSER));
            (Some([x, bottom.round(), 0.0, 0.0]), 0.0, bottom - pane[1] - EDGE)
        }
        // Whole points, so the frame's hairline stays sharp under a composer centred on a half.
        (_, _, Some(c)) => (Some([lead(c, FROM_COMPOSER), c[1].round(), 0.0, c[3].round()]), UNDER_COMPOSER, win_h - (c[1] + c[3]) - UNDER_COMPOSER - EDGE),
        _ => (None, UNDER_COMPOSER, win_h * 0.5),
    };
    let chrome = 2.0 * (board::PAD + 1.0) + board::ROW_H + board::GAP_LIST + if connect { FOOT } else { 0.0 } + tuning.as_ref().map_or(0.0, |(_, height)| *height);
    let max_h = LIST_MAX.min(room - chrome).max(96.0);

    let active_key = active.map(|r| format!("model-presets-row-{}", r.id)).unwrap_or_default();
    // The words in the empty field are drawn here, 2 pt in as a browser's input draws them.
    let hint = pk.search.text.is_empty().then(|| {
        text(opencode_i18n::t!("dialog.model.search.placeholder"))
            .key("model-presets-hint")
            .a11y_hidden()
            .font(board::ROW)
            .color(p.faint)
            .absolute(2.0, (board::ROW_H - 20.0) / 2.0)
    });
    let field = row()
        .key("model-presets-input")
        .grow(1.0)
        .min_w(0.0)
        .h_full()
        .pl(2.0)
        .center_y()
        .children(hint)
        .child(super::search_input::<S>(s, p, active_key, ""));
    let mut surface = board::surface(p, "model-presets", width, board::PAD, board::GAP_LIST)
        .role("dialog")
        .label_static(opencode_i18n::t!("rune.camp.popover.label"))
        .motion(Spring::NONE)
        .instant_changes()
        .preserve_focus_on_press(true)
        .on_press(|_: &mut S| {})
        // Tab stays inside, on the field, "more" and "Add a platform"; Escape on a button closes.
        .modal_tx(false, |s: &mut S, tx| s.close_picker_with(menu::CloseReason::Escape, tx))
        .child(board::search(p, "model-presets-field", field).preserve_focus_on_press(true))
        .child(list_body::<S>(s, p, &accounts, &list, active, pk.standard_key_ref(&current), max_h));
    if let Some((control, _)) = tuning {
        surface = surface.child(control);
    }
    if connect {
        surface = surface.child(board::separator(p)).child(add_platform::<S>(p));
    }
    let placed = match anchor {
        Some(rect) => surface.anchored_rect(rect, side, Align::Start, gap).anchored_flip(false).anchored_flip_align(false),
        None => pop::place_pinned(s.knobs(), surface, Kind::Model.key(), side, Align::Start, gap),
    };
    vec![scrim, placed]
}

fn list_body<S: PickerHost>(
    s: &S,
    p: &Pal,
    accounts: &[Account<'_>],
    list: &[Entry<'_>],
    active: Option<&Row<'_>>,
    current: &str,
    max_h: f32,
) -> El {
    let pk = s.pickers();
    let query = pk.search.text.trim();
    let folded = folded(pk);
    let staged_sizes = &pk.preset_menu.camp.staged.sizes;
    let trailing = |model: &Model| -> Option<String> {
        s.model_budget(&model.key)
            .filter(|(_, critical)| !critical)
            .map(|(label, _)| label)
            .or_else(|| staged_sizes.iter().find(|(key, _)| **key == *model.key).map(|(_, size)| size.clone()))
    };
    let matches = |account: &Account<'_>, model: &Model| query.is_empty() || contains_fold(&model.name, query) || contains_fold(&account.name, query);

    let mut body = col()
        .key("model-presets-list")
        .role("listbox")
        .label_static(opencode_i18n::t!("rune.camp.popover.label"))
        .w_full()
        .gap(board::GAP_LIST);
    let mut any = false;
    // The account whose rows are being added, to close it with its models that are out of usage
    // and its "more" row.
    let mut open: Option<&Account<'_>> = None;
    let close = |account: Option<&Account<'_>>| {
        let limited = account.into_iter().flat_map(|a| a.limited.iter().filter(|(m, _)| matches(a, m)).map(|(m, label)| out_row(p, m, Some(label.clone()))));
        limited.chain(account.and_then(|a| more_row::<S>(p, a, folded))).collect::<Vec<El>>()
    };
    for entry in list {
        match entry {
            Entry::Heading { label } => {
                body = body.children(close(open));
                open = accounts.iter().find(|a| a.name == *label);
                any = true;
                let provider = open.map_or("", |a| a.provider);
                body = body.child(heading(p, label, provider, open.and_then(|a| a.caption.clone()), false));
            }
            Entry::Row { row: r, .. } => {
                any = true;
                let lit = active.is_some_and(|a| a.id == r.id);
                let chosen = *r.model.key == *current;
                body = body.child(model_row::<S>(p, r, trailing(r.model), lit, chosen));
            }
            // Notes of the list the boards do not draw.
            _ => {}
        }
    }
    body = body.children(close(open));

    let mut first = true;
    for account in accounts.iter().filter(|a| a.out && !a.waiting) {
        let models: Vec<&&Model> = account.models.iter().filter(|m| matches(account, m)).collect();
        if models.is_empty() {
            continue;
        }
        let mut block = col().key(["model-presets-out-", account.provider].concat()).w_full().gap(board::GAP_LIST);
        if first && any {
            // `.oc-pgrp.out.first`: 6 pt of room, a rule, then 4 pt before the heading.
            block = block.mt(6.0).child(el().key("board-rule").w_full().h(1.0).mb(2.0).fill(p.border_muted));
        }
        first = false;
        any = true;
        block = block.child(heading(p, &account.name, account.provider, account.caption.clone(), true));
        for model in models {
            block = block.child(out_row(p, model, None));
        }
        body = body.child(block);
    }

    if !any {
        // A search that finds nothing says so; with nothing typed the list is still coming or
        // there is none to show.
        let line = if !query.is_empty() && !pk.catalog.models.is_empty() {
            opencode_i18n::t!("dialog.model.empty")
        } else if pk.models_loaded() {
            opencode_i18n::t!("rune.camp.popover.none")
        } else {
            opencode_i18n::t!("rune.camp.popover.loading")
        };
        body = body.child(
            row().key("model-presets-empty").w_full().h(board::ROW_H).px(board::ROW_PAD).center_y().child(
                text(line).font(board::ROW).color(p.faint).shrink().min_w(0.0).truncate_fade(),
            ),
        );
    }
    // A list cut short shows a menu's thumb over its end, so the rows keep their width.
    let viewport = col().w_full().max_h(max_h).shrink().min_h(0.0);
    opencode_ui::scroller::scroller("model-presets-scroll").bar(opencode_ui::scroller::Bar::MenuScroll).always_visible().build::<S>(p, viewport, body)
}

/// An account's heading: its tile, its name, then what is left of it at the row's end.
fn heading(p: &Pal, name: &str, provider: &str, caption: Option<String>, out: bool) -> El {
    let glyph = if provider == "smore" {
        &FLAME
    } else {
        opencode_ui::provider_mark::icon_for(provider, None, None).unwrap_or_else(|| opencode_ui::provider_mark::mark(provider))
    };
    // The flame is 12 by 16 in its tile; a platform's mark is 14 square in the ink of the words.
    let mark = if provider == "smore" {
        el().key("preset-flame").role("img").size(12.0, 16.0).child(icon(glyph, 16.0).role("none").ml(-2.0))
    } else {
        icon(glyph, 14.0).color(p.text).a11y_hidden()
    };
    let mut tile = el()
        .key("preset-tile")
        .a11y_hidden()
        .size(20.0, 20.0)
        .radius(4.0)
        .fill(p.look.map_or(p.layer2, |look| look.tint))
        .center()
        .child(mark);
    if out {
        tile = tile.opacity(0.5);
    }
    row()
        .key(super::heading_key(name))
        .w_full()
        .px(8.0)
        .pt(8.0)
        .pb(4.0)
        .gap(8.0)
        .center_y()
        .child(tile)
        .child(text(name.to_owned()).font(board::TITLE).color(if out { p.muted } else { p.text }).shrink().min_w(0.0).truncate_fade())
        .child(el().grow(1.0))
        .children(caption.map(|caption| text(caption).key("preset-caption").font(board::NOTE).color(p.muted).shrink().min_w(0.0).truncate_fade()))
}

fn model_row<S: PickerHost>(p: &Pal, r: &Row<'_>, trailing: Option<String>, lit: bool, chosen: bool) -> El {
    let id = r.id.clone();
    with_prefixed_key("model-presets-row-", r.id.as_str(), |key| {
        let mut line = board::option(p, key, chosen)
            .role("option")
            .label(r.model.name.to_string())
            .checked(chosen)
            .preserve_focus_on_press(true)
            .child(board::words(p, r.model.name.to_string(), chosen).key("preset-name"));
        if lit && !chosen {
            line = line.fill(p.hover);
        }
        // A long label is cut with a fade before it takes the name's room.
        line.children(trailing.map(|label| board::meta(p, label, chosen).key("preset-meta").max_w(META_MAX).shrink().min_w(0.0).truncate_fade()))
            .children(chosen.then(|| board::check(p)))
            .on_press(move |s: &mut S, tx: &mut Tx| {
                tx.instant();
                choose_row(s, &id, tx);
            })
    })
}

/// A model that is out of usage: its name, greyed, with nothing to press. `label` says why beside
/// it, for a model whose account's heading does not.
fn out_row(p: &Pal, model: &Model, label: Option<String>) -> El {
    row()
        .key(["model-presets-out-row-", model.key.as_ref()].concat())
        .role("option")
        .label(model.name.to_string())
        .disabled(true)
        .w_full()
        .h(board::ROW_H)
        .px(board::ROW_PAD)
        .center_y()
        .gap(board::ROW_PAD)
        .child(text(model.name.to_string()).font(board::ROW).color(p.faint).grow(1.0).shrink().min_w(0.0).truncate_fade())
        .children(label.map(|label| board::meta(p, label, false).key("preset-meta").max_w(META_MAX).shrink().min_w(0.0).truncate_fade()))
}

/// "N more free models": unfolds the account's free models past the first three.
fn more_row<S: PickerHost>(p: &Pal, account: &Account<'_>, folded: bool) -> Option<El> {
    let hidden = account.hidden(folded);
    let count = if hidden > 0 { hidden } else if folded { account.sample_more } else { 0 };
    if count == 0 {
        return None;
    }
    let label = opencode_i18n::plural!("rune.camp.popover.more_free", count);
    let line = board::option(p, ["model-presets-more-", account.provider].concat(), false)
        .role("button")
        .label(label.clone())
        .expanded(false)
        .tab_index(0)
        .preserve_focus_on_press(true)
        .child(text(label).font(board::ROW).color(p.muted).grow(1.0).shrink().min_w(0.0).truncate_fade());
    // A forced screen's sample count has no models behind it, so its row unfolds nothing.
    Some(if hidden == 0 {
        line
    } else {
        line.on_press(|s: &mut S, tx: &mut Tx| {
            tx.instant();
            step(&mut s.pickers_mut().preset_menu.camp.fold, FoldEvent::Unfold);
            // The row is gone once it has unfolded, so the keyboard goes back to the field.
            s.pickers_mut().search.focused = true;
            tx.focus("model-presets-search", false);
        })
    })
}

/// "Add a platform": closes the picker and opens the app's own way to connect one.
fn add_platform<S: PickerHost>(p: &Pal) -> El {
    let label = opencode_i18n::t!("rune.camp.popover.add_platform");
    row()
        .key("model-presets-add")
        .role("button")
        .label_static(label)
        .tab_index(0)
        .w_full()
        .h(board::ROW_H)
        .px(12.0)
        .gap(8.0)
        .center()
        .radius(board::ROW_RADIUS)
        .hover(p.hover)
        .child(icon(&board::PLUS, board::ICON).color(p.muted))
        .child(text(label).font(BUTTON).color(p.muted))
        .on_press(|s: &mut S, tx: &mut Tx| {
            tx.instant();
            s.close_picker(false);
            s.picker_model_action(ModelAction::Connect, tx);
        })
}

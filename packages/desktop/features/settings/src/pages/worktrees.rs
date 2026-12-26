//! Settings › Worktrees as the board draws it (`DesktopSettingsTrees`): a card with where new
//! sessions start, then a card with every worktree the server keeps for the folders (or one line
//! that there are none yet), each with its folder from the home folder, how many sessions it
//! holds and in which folder, when its latest session was last active, its sessions, and Delete;
//! the toolbar's ⋯ menu deletes those without sessions, or all of them
//! (`settings/workspaces/workspaces.tsx`). Deleting runs through `delete`'s machine, its
//! confirmations in `dialog`.

pub mod delete;
mod dialog;
mod filter;
mod inspect;
mod list;
mod runtime;

use std::borrow::Cow;

use opencode_i18n::t;
use opencode_kit::model::SessionInfo;
use opencode_kit::path;
use opencode_ui::popup::{self, Item, Menu, MenuButton as _, PopupHost};
use opencode_ui::virtual_key::with_prefixed_key;
use rune::{Align, El, TextStyle, Tx, col, el, icon, row, text};
use rune_theme_opencode::icons as ic;
use opencode_ui::focus::FocusExt;
use opencode_ui::kit_look::{UI, UI_MEDIUM};
use opencode_ui::palette::Pal;

pub use self::delete::{Effect, Event, Inspection, Machine, Phase, Preflight, Run, Scope, Skip, Target};
pub use self::dialog::dialog;
pub use self::inspect::relative_time;
pub(crate) use self::inspect::inspect_on_server;
pub use self::runtime::{dispatch, poll};

use self::filter::project_menu;
use self::inspect::messages;
use self::list::{Worktree, selection, sessions_in, worktrees};
use self::runtime::Due;
use super::{header_with, page};
use crate::Choice as _;
use crate::host::SettingsHost;

const BODY: TextStyle = TextStyle::new(13.0, 400.0).lh(16.0);
const NAME: TextStyle = TextStyle::new(13.0, 500.0).lh(16.0);
/// The row Settings search reveals: where new sessions start.
const START: &str = "worktrees-start";
/// `.settings-workspaces-active`: 11 on 11 at 440.
const ACTIVE: TextStyle = TextStyle::new(11.0, 400.0).lh(11.0);

#[derive(Default)]
pub struct State {
    /// The deletes' machine.
    pub delete: Machine,
    /// Its timers on the app clock (ms).
    timers: Vec<(i64, Due)>,
    /// The toolbar's project menu (`projectFilter`), back to All projects each time the page opens.
    pub filter: Filter,
}

/// Each listed worktree's name as its row shows it, its folder's: Settings search finds them.
pub(crate) fn names(s: &dyn SettingsHost) -> Vec<String> {
    worktrees(s, None).iter().map(|w| path::basename(&w.dir).to_owned()).collect()
}

impl State {
    /// True while a worktree inspect/delete/collapse timer or pending removal is in flight.
    pub fn has_pending_work(&self) -> bool {
        !self.timers.is_empty() || !self.delete.removed.is_empty()
    }
}

/// Which project's worktrees the page lists.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum Filter {
    #[default]
    All,
    Project(String),
}

/// `.settings-workspaces-row-motion`: a deleted row closes to nothing over 150 ms and fades
/// over 120 ms, both ease-out.
pub(crate) const COLLAPSE: rune::Anim = rune::Anim::new(rune::Curve::tween(delete::COLLAPSE_MS as f32 / 1000.0, rune::Easing::EASE_OUT));
const FADE: rune::Anim = rune::Anim::new(rune::Curve::tween(0.12, rune::Easing::EASE_OUT));

/// Asks for each Git project's worktrees.
pub fn load(s: &mut dyn SettingsHost) {
    let ids: Vec<String> = s.projects().iter().map(|p| p.id.clone()).collect();
    for id in ids {
        s.list_worktrees(&id);
    }
}

pub fn view<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal) -> El {
    view_for(s, p, None)
}

/// Worktrees, of project `only` alone on its own pages (`SettingsWorkspaces projectID`).
pub fn view_for<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal, only: Option<&str>) -> El {
    let selected = selection(s, only);
    let list = worktrees(s, selected.as_deref());
    let empty = list.is_empty();
    let active = s.active_session_directory();
    let server = s.active_server_key();
    let n = list.len();
    let closing = |w: &Worktree| s.settings_pages().worktrees.delete.row(&server, path::trim(&w.dir)).1;
    let rows: Vec<El> = list
        .iter()
        .enumerate()
        .map(|(i, w)| {
            let divided = i + 1 < n && !(i + 2 == n && closing(&list[i + 1]));
            worktree_row(s, p, w, active.as_deref(), i + 1 < n, divided, selected.is_some())
        })
        .collect();
    // Keep the empty-state wrapper mounted so deleting the last worktree smoothly animates it
    // open over 150 ms ease-out while fading opacity over 120 ms (`settings.css:1967-1999`).
    // `.oc-empty` in its card: 20 above and below, its two lines 2 apart, both muted.
    let empty_content = col()
        .key("settings-workspaces-empty")
        .w_full()
        .pt(20.0)
        .pb(20.0)
        .gap(2.0)
        .child(text(t!("settings.workspaces.empty")).font(UI_MEDIUM).color(p.muted).wrap())
        .child(text(t!("settings.workspaces.empty.description")).font(UI).color(p.muted).wrap());
    let empty_motion = col()
        .key("settings-workspaces-empty-motion")
        .w_full()
        .clip_soft(0.0)
        .opacity(if empty { 1.0 } else { 0.0 })
        .opacity_motion(FADE)
        .child(empty_content);
    let empty_motion = if empty { empty_motion } else { empty_motion.h(0.0) };
    // The card's own edge stands 1 in the flat look, inside the 16 the rows keep from it.
    let pad = if crate::rows_wrap() { 14.0 } else { 16.0 } - if p.look.is_some() { 1.0 } else { 0.0 };
    let rows = col().key("settings-workspaces-rows").w_full().child(empty_motion).children(rows);
    let rows = if empty { rows } else { rows.py(pad) };
    let inventory = crate::rows::list(p, "settings-workspaces-inventory", vec![rows]);
    let worktrees = col()
        .w_full()
        .children((!empty).then(|| toolbar(s, p, &list, active, only.is_none().then_some(selected.as_deref()))))
        .child(inventory);
    let body = col().w_full().gap(16.0).children(only.is_none().then(|| start_card(s, p))).child(worktrees);
    let body = if s.narrow_sm() || !s.narrow() { body } else { col().w_full().px(12.0).child(body) };
    let switcher = if only.is_none() { super::servers::switcher(s, p) } else { None };
    page(p, "settings-workspaces-page", header_with(p, t!("settings.tab.workspaces"), t!("settings.workspaces.description"), switcher), body)
}

/// `.oc-row` with its select: where new sessions start (`Settings.worktree`), the select as
/// wide as its longest choice with its chevron at its end, as the board's is. While new sessions
/// start in the server's folder instead (`Settings.start_in`), its line says so, and a pick
/// starts them in the folder again.
fn start_card<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal) -> El {
    let options: Vec<(String, String)> = [
        ("default", t!("settings.workspaces.default.local")),
        ("new", t!("settings.workspaces.default.new")),
        ("last-used", t!("settings.workspaces.default.lastUsed")),
    ]
    .into_iter()
    .map(|(id, words)| (id.to_owned(), words.to_owned()))
    .collect();
    let widest = options.iter().map(|(_, words)| rune::text::measure(words, &[], UI_MEDIUM, None).0).fold(0.0, f32::max);
    let title = t!("settings.workspaces.default.title");
    // 8 before the words and 28 after them, the chevron's 14 inside the 28.
    let select = super::select(s, p, "settings-worktrees-start-select", title, options, s.settings().worktree.name(), pick_start).min_w(widest + 36.0).justify_between();
    // setextfix: the app ignores this choice while new sessions start in the server's folder.
    let about = match (s.settings().start_in, s.server_directory()) {
        (crate::StartIn::Project, _) => Cow::Borrowed(t!("settings.workspaces.default.description")),
        (crate::StartIn::Directory, Some(dir)) => Cow::Owned(t!("rune.settings.newSession.startIn.directoryDescription", directory = s.home_short(&s.active_server_key(), dir))),
        (crate::StartIn::Directory, None) => Cow::Borrowed(t!("rune.settings.newSession.startIn.directoryUnknown")),
    };
    let row = crate::rows::setting(p, START, title, &about, select);
    crate::rows::list(p, "settings-worktrees-start", vec![super::revealable(s, p, START, 16.0, row)])
}

/// A pick here is where new sessions start, so they start in the folder from now on.
fn pick_start(s: &mut dyn SettingsHost, id: &str, _tx: &mut Tx) {
    crate::change_settings(s, |x| {
        x.start_in = crate::StartIn::Project;
        x.worktree = crate::Worktree::parse(Some(id));
    });
}

fn pick_bulk_delete(s: &mut dyn SettingsHost, picked: Option<&str>, unused: &[Target], all: &[Target], active: &Option<String>, tx: &mut Tx) {
    let (scope, targets) = match picked {
        Some("unused") => (Scope::Unused, unused.to_vec()),
        Some("all") => (Scope::All, all.to_vec()),
        _ => return,
    };
    tx.instant();
    dispatch(s, Event::ConfirmOpened { scope, active: active.clone(), targets });
}

fn toolbar<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal, list: &[Worktree], active: Option<String>, filter: Option<Option<&str>>) -> El {
    let busy = s.settings_pages().worktrees.delete.busy();
    let all: Vec<Target> = list.iter().map(|w| w.target(s)).collect();
    let unused: Vec<Target> = list.iter().filter(|w| sessions_in(s, &w.dir).is_empty()).map(|w| w.target(s)).collect();
    let open = s.popup().open_at("settings-workspaces-more");
    let dots = row()
        .key("settings-workspaces-more")
        .role("button")
        .label_static(t!("common.moreOptions"))
        .size(20.0, 20.0)
        .center()
        .radius(4.0)
        .focus_default(p)
        .child(icon(&ic::OUTLINE_DOTS, 16.0).color(p.icon_muted));
    let dots = if busy {
        dots.disabled(true).opacity(0.5).hit().cursor(rune::Cursor::NotAllowed)
    } else {
        let dots = if open { dots.fill(p.pressed) } else { dots.hover(p.hover) };
        dots.press(p.pressed).menu_button("settings-workspaces-more", move |s: &mut H, tx: &mut Tx| {
            let mut menu = Menu::new(t!("common.moreOptions")).align(Align::End).gap(4.0);
            if !unused.is_empty() {
                menu = menu.item(Item::new("unused", t!("settings.workspaces.deleteWithoutSessions"))).separator();
            }
            menu = menu.item(Item::new("all", t!("settings.workspaces.deleteAll")).danger(true)).hug();
            let (all, unused, active) = (all.clone(), unused.clone(), active.clone());
            popup::open(s, menu, "settings-workspaces-more", tx, move |s: &mut H, picked, tx| pick_bulk_delete(s, picked, &unused, &all, &active, tx));
        })
    };
    let count = text(opencode_i18n::plural!("settings.workspaces.count", list.len())).font(NAME).color(p.text);
    let filter_el = filter.and_then(|f| project_menu(s, p, f));
    if crate::rows_wrap() {
        let mut actions = row().key("settings-workspaces-toolbar-actions").w_full().gap(4.0).center_y();
        if let Some(f) = filter_el {
            actions = actions.justify_between().child(f).child(dots);
        } else {
            actions = actions.child(dots);
        }
        return col()
            .key("settings-workspaces-toolbar")
            .w_full()
            .pb(8.0)
            .gap(8.0)
            .items_start()
            .child(count)
            .child(actions);
    }
    row()
        .key("settings-workspaces-toolbar")
        .w_full()
        .pb(8.0)
        .gap(16.0)
        .center_y()
        .child(count.grow(1.0).shrink().min_w(0.0))
        .child(row().key("settings-workspaces-toolbar-actions").gap(4.0).center_y().children(filter_el).child(dots))
}

fn open_delete_one(s: &mut dyn SettingsHost, active: Option<String>, target: Target, tx: &mut Tx) {
    tx.instant();
    dispatch(s, Event::ConfirmOpened { scope: Scope::One, active, targets: vec![target] });
}

fn worktree_row<H: SettingsHost + 'static>(s: &H, p: &Pal, w: &Worktree, active: Option<&str>, followed: bool, divided: bool, filtered: bool) -> El {
    let linked = sessions_in(s, &w.dir);
    let server = s.active_server_key();
    let machine = &s.settings_pages().worktrees.delete;
    let wt_key = path::trim(&w.dir);
    let (deleting, collapsing) = machine.row(&server, wt_key);
    let busy = machine.busy();
    let base = path::basename(&w.dir).to_owned();
    let shown = s.home_short(&server, &w.dir);
    let parent = shown.strip_suffix(&base).unwrap_or_default().to_owned();
    let confirm = t!("workspace.delete.confirm", name = base);
    let delete = with_prefixed_key("settings-worktree-delete-", wt_key, |k| row().key(k))
        .role("button")
        .label(confirm)
        .size(20.0, 20.0)
        .center()
        .radius(4.0)
        .focus_default(p)
        .child(icon(&ic::OUTLINE_TRASH, 16.0).color(p.icon_muted));
    let target = w.target(s);
    let active_dir = active.map(str::to_owned);
    let delete = if busy {
        delete.disabled(true).opacity(0.5).hit().cursor(rune::Cursor::NotAllowed)
    } else {
        delete.hover(p.hover).press(p.pressed).on_press(move |s: &mut H, tx: &mut Tx| open_delete_one(s, active_dir.clone(), target.clone(), tx))
    };
    let meta = if filtered {
        row().child(text(opencode_i18n::plural!("settings.workspaces.sessions.filtered", linked.len())).font(BODY).color(p.faint))
    } else {
        let label = opencode_i18n::plural!("settings.workspaces.sessions", linked.len(), project = w.name);
        let (before, after) = label.rfind(&w.name).map_or((label.as_str(), ""), |at| (&label[..at], &label[at + w.name.len()..]));
        row()
            .gap(0.0)
            .children((!before.is_empty()).then(|| text(before.to_owned()).font(BODY).color(p.faint)))
            .children(label.rfind(&w.name).map(|_| text(w.name.clone()).font(BODY).color(p.muted)))
            .children((!after.is_empty()).then(|| text(after.to_owned()).font(BODY).color(p.faint)))
    };
    let compact = crate::rows_wrap();
    // setextfix: a folder reads left to right in every language.
    let folder = text(shown.clone())
        .font(BODY)
        .color(p.text)
        .spans(vec![rune::Span::new(parent.len(), shown.len()).weight(500.0)])
        .dir(rune::Direction::Ltr)
        .shrink()
        .min_w(0.0);
    let folder = if compact { folder.wrap_anywhere() } else { folder.truncate().help_when_truncated(shown).help_above() };
    let faint = |words: String| text(words).font(ACTIVE).color(p.faint);
    let now_ms = s.now_minute_ms();
    let status = if compact {
        None
    } else if deleting {
        Some(faint(t!("workspace.lifecycle.deleting").to_owned()).key("settings-worktree-deleting"))
    } else {
        linked.first().filter(|x| x.updated > 0).map(|x| {
            faint(relative_time(now_ms, x.updated))
                .key("settings-worktree-active")
                .focusable(true)
                .focus_default(p)
                .help(t!("settings.workspaces.lastActiveSession").to_owned())
                .help_above()
        })
    };
    let mut r = with_prefixed_key("settings-worktree-", wt_key, |k| col().key(k))
        .w_full()
        .gap(12.0)
        .pb(if divided { 20.0 } else { 0.0 })
        .mb(if divided { 20.0 } else { 0.0 })
        .child(
            row()
                .w_full()
                .gap(20.0)
                .items_start()
                .child(col().grow(1.0).shrink().min_w(0.0).gap(8.0).child(row().w_full().min_w(0.0).child(folder)).child(meta))
                .child(row().gap(12.0).center_y().children(status).children((!deleting).then_some(delete))),
        );
    if !linked.is_empty() {
        r = r.child(sessions(now_ms, p, &linked));
    }
    let r = r.children(followed.then(|| {
        el().pin(Some(0.0), None, Some(0.0), Some(0.0))
            .h(0.5)
            .fill(p.border)
            .opacity(if divided { 1.0 } else { 0.0 })
            .opacity_motion(FADE)
    }));
    let motion = with_prefixed_key("settings-worktree-motion-", wt_key, |k| col().key(k))
        .w_full()
        .clip_soft(0.0)
        .opacity(if collapsing { 0.0 } else { 1.0 })
        .opacity_motion(FADE)
        .child(r);
    if collapsing { motion.h(0.0) } else { motion }
}

fn sessions(now_ms: i64, p: &Pal, linked: &[&SessionInfo]) -> El {
    let n = linked.len();
    let rows = linked.iter().enumerate().map(|(i, x)| {
        let time = (n > 1 && x.updated > 0).then(|| text(relative_time(now_ms, x.updated)).font(BODY).color(p.faint));
        let title = if x.title.is_empty() { t!("rune.session.untitled").to_owned() } else { x.title.to_string() };
        with_prefixed_key("settings-worktree-session-", x.id.as_str(), |k| row().key(k))
            .w_full()
            .py(10.0)
            .pl(12.0)
            .pr(16.0)
            .gap(12.0)
            .center_y()
            .border_sides([0.0, 0.0, if i + 1 < n { 0.5 } else { 0.0 }, 0.0], p.border)
            .border_layout()
            .child(text(title).font(BODY).color(p.text).truncate().grow(1.0).shrink().min_w(0.0))
            .children(time)
    });
    col()
        .key("settings-worktree-sessions")
        .w_full()
        .radius(6.0)
        .fill(p.bg_base)
        .border(0.5, p.border)
        .border_layout()
        .clip_soft(0.0)
        .children(rows)
}

//! The sidebar's View options popover (`DesktopSidebar`, `.oc-viewpop`): how the list groups and
//! sorts, what it shows, and Mark all as read and Reset filters. Its state is one slot, open or
//! shut, moved only by [`step`]; its selects open the app's own pickers over it.

use opencode_feature_settings::new_navigation::{GroupBy, ManualGroupBy, SidebarSort};
use opencode_i18n::t;
use opencode_kernel::{AppOverlays as _, KernelBuilder, OverlayRegistration, Slot};
use opencode_ui::kit_look::{UI, UI_MEDIUM, select_trigger};
use opencode_ui::palette::{Pal, kit};
use opencode_ui::popover::{board, scrim_with};
use opencode_ui::popup::{self, Menu, MenuButton as _};
use opencode_ui::widgets::button;
use rune::{Align, El, Icon, Side, Tx, col, el, row, text};
use rune_kit::{ButtonVariant, Checkbox, Select};

use crate::App;

pub(crate) const OVERLAY_ID: &str = "overlay.view_options";
const KEY: &str = "view-options";
const GROUP: &str = "view-options-group";
const SORT: &str = "view-options-sort";
/// `.oc-viewpop`: its leading edge 28 before the button's, its top 2 under the button.
const INSET: f32 = 28.0;
const BELOW: f32 = 2.0;
/// How near the window's edge it may come.
const EDGE: f32 = 8.0;
/// `.oc-pop-foot`: 4 wider than the popover's inside at each end.
const FOOT_OUT: f32 = 4.0;
/// `.oc-select select`: 8 before the value, 28 after it for the chevron, so a select is as wide
/// as its longest choice and 36 more.
const SELECT_ROOM: f32 = 36.0;
/// Local stand-in (squad): the board's boxes are the browser's own checkbox, whose tick runs
/// from 20% to 80% of the box with a stroke 16% of its height, larger than the kit's 10 point
/// mark. Drawn at the 14 points a checkbox gives its own mark, so 1 in from the 16 point box.
static TICK: Icon = Icon { name: "view-options-tick", view: 14.0, body: r#"<path d="M2.2 7l3.2 3.2L11.8 2.2" fill="none" stroke="currentColor" stroke-width="2.56"/>"# };

/// The popover: shut, or open under its button.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum ViewOptions {
    #[default]
    Closed,
    Open,
}

/// What moves it: its button's press, or a dismissal (Escape, a press outside, a pick that ends it).
#[derive(Clone, Copy, Debug)]
pub(crate) enum Event {
    Press,
    Dismiss,
}

/// What a move asks of the app.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Effect {
    None,
    Opened,
    Closed,
}

static STATE: Slot<ViewOptions> = Slot::new();

pub(crate) fn step(state: ViewOptions, event: Event) -> (ViewOptions, Effect) {
    match (state, event) {
        (ViewOptions::Closed, Event::Press) => (ViewOptions::Open, Effect::Opened),
        (ViewOptions::Open, Event::Press | Event::Dismiss) => (ViewOptions::Closed, Effect::Closed),
        (ViewOptions::Closed, Event::Dismiss) => (ViewOptions::Closed, Effect::None),
    }
}

pub(crate) fn is_open(s: &App) -> bool {
    s.kernel.slots.try_get(&STATE).is_some_and(|v| *v == ViewOptions::Open)
}

pub(crate) fn toggle(s: &mut App, tx: &mut Tx) {
    send(s, Event::Press, tx);
}

pub(crate) fn close(s: &mut App, tx: &mut Tx) {
    send(s, Event::Dismiss, tx);
}

fn send(s: &mut App, event: Event, tx: &mut Tx) {
    let now = s.kernel.slots.try_untracked(&STATE).copied().unwrap_or_default();
    let (next, effect) = step(now, event);
    if next != now {
        s.kernel.slots.insert(&STATE, next);
    }
    match effect {
        Effect::Opened => {
            // Focus goes back to the button when it shuts.
            s.on_overlay_opened(OVERLAY_ID, Some(super::ANCHOR.to_owned()));
            tx.instant();
            tx.focus(format!("{GROUP}-trigger"), tx.focus_visible());
        }
        Effect::Closed => {
            s.on_overlay_closed(OVERLAY_ID);
            tx.instant();
        }
        Effect::None => {}
    }
}

pub(super) fn register(builder: &mut KernelBuilder<App>) {
    builder.register_slot(&STATE);
    builder.register_overlay(
        OverlayRegistration::<App>::new(OVERLAY_ID)
            .with_is_open(is_open)
            .with_render(crate::overlays::layer::SURFACE_POPOVER, |s, cx| {
                let p = &crate::palette::pal(s.dark(cx));
                layer(s, p)
            })
            .with_dismiss(close),
    );
    builder.schedule(crate::tick::stage::REACT_SHELL, "view_options.anchor", |s, _, tx| shut_when_hidden(s, tx));
}

/// Shuts the popover once its button leaves the screen (the sidebar hidden, Settings open, the
/// window too narrow for the sidebar), so it never comes back by itself with the button.
fn shut_when_hidden(s: &mut App, tx: &mut Tx) -> bool {
    let open = s.kernel.slots.try_untracked(&STATE).is_some_and(|v| *v == ViewOptions::Open);
    if !open || super::anchor_shown(s) {
        return false;
    }
    close(s, tx);
    true
}

/// The scrim that shuts it and the popover under its button. Nothing while the button is off
/// screen.
fn layer(s: &App, p: &Pal) -> Vec<El> {
    let Some(at) = rune::memo::window_layout(super::ANCHOR) else { return Vec::new() };
    let [win_w, _] = rune::memo::layout_size("zoom").unwrap_or([1200.0, 800.0]);
    let w = board::W_VIEW;
    // Right to left the runtime mirrors the anchor, so the x is the popover's right edge.
    let x = if opencode_i18n::direction() == opencode_i18n::Direction::Rtl {
        (at[0] + at[2] + INSET).clamp(EDGE + w, (win_w - EDGE).max(EDGE + w))
    } else {
        (at[0] - INSET).clamp(EDGE, (win_w - EDGE - w).max(EDGE))
    };
    let scrim = scrim_with::<App>("view-options-dismiss", |s: &App| &s.diag.knobs, close)
        .press_on_down()
        .press_focuses_below()
        .modal_exempt(true);
    let nav = &s.settings.new_navigation;
    let surface = board::surface(p, KEY, w, board::PAD, board::GAP)
        .role("dialog")
        .label_static(t!("navigation.view.title"))
        .motion(rune::Spring::NONE)
        .instant_changes()
        .preserve_focus_on_press(true)
        .on_press(|_: &mut App| {})
        // Tab stays inside; Escape shuts it.
        .modal_tx(false, close)
        .child(group_select(s, p))
        .child(sort_select(s, p))
        .child(rule("view-options-rule-show", p))
        .child(text(t!("rune.navigation.view.row")).key("view-options-show").font(board::TITLE).color(p.faint))
        // Not kept as a setting yet: drawn as on the board, ticked, and a press says so.
        .child(pick(p, "view-options-recent", t!("rune.camp.squad.recentSessions"), None, true, not_ready))
        .child(pick(p, "view-options-helpers", t!("navigation.setting.subagents.title"), Some(t!("navigation.setting.subagents.description")), nav.subagents, |s, _| {
            s.change_settings(|x| x.new_navigation.subagents = !x.new_navigation.subagents);
        }))
        // A row names its server only while there are two; with one, a press says when it will.
        .child(pick(p, "view-options-server", t!("rune.camp.squad.whereItRuns"), None, nav.show_server, |s, _| {
            s.change_settings(|x| x.new_navigation.show_server = !x.new_navigation.show_server);
            if crate::servers::registry::visible(s).len() < 2 {
                crate::status_toast::say(s, t!("rune.camp.squad.whereItRunsOne"), "");
            }
        }))
        .child(rule("view-options-rule-foot", p))
        .child(footer(p, w));
    vec![scrim, surface.anchored_rect([x.round(), at[1], 0.0, at[3]], Side::Bottom, Align::Start, BELOW).anchored_flip(false).anchored_flip_align(false)]
}

/// Group by: Status, Folder or Don’t group; sorted by Manual, Folder or Don’t group.
fn group_select(s: &App, p: &Pal) -> El {
    let nav = &s.settings.new_navigation;
    if nav.manual_list() {
        let options = [ManualGroupBy::Project, ManualGroupBy::None].map(|g| (g.name().to_owned(), g.label().to_owned()));
        return select_row(s, p, GROUP, t!("navigation.setting.groupBy.title"), options.to_vec(), nav.manual_group_by.name(), |s, id, _| {
            let next = ManualGroupBy::parse(Some(id));
            s.change_settings(|x| x.new_navigation.manual_group_by = next);
        });
    }
    let options = [GroupBy::Status, GroupBy::Project, GroupBy::None].map(|g| (g.name().to_owned(), g.label().to_owned()));
    select_row(s, p, GROUP, t!("navigation.setting.groupBy.title"), options.to_vec(), nav.group_by.effective(0).name(), |s, id, _| {
        let next = GroupBy::parse(Some(id));
        s.change_settings(|x| x.new_navigation.group_by = next);
    })
}

/// Sort by: Updated (every session, newest first), Created, Attention, or Manual (the open tabs
/// in your own order). Created and Attention have no order behind them yet.
fn sort_select(s: &App, p: &Pal) -> El {
    let options = vec![
        (SidebarSort::Recent.name().to_owned(), SidebarSort::Recent.label().to_owned()),
        ("created".to_owned(), t!("rune.camp.squad.sortCreated").to_owned()),
        ("attention".to_owned(), t!("rune.camp.squad.sortAttention").to_owned()),
        (SidebarSort::Manual.name().to_owned(), SidebarSort::Manual.label().to_owned()),
    ];
    select_row(s, p, SORT, t!("rune.navigation.sort.title"), options, s.settings.new_navigation.sidebar_sort.name(), |s, id, tx| {
        if id != SidebarSort::Recent.name() && id != SidebarSort::Manual.name() {
            return not_ready(s, tx);
        }
        let next = SidebarSort::parse(Some(id));
        s.change_settings(|x| x.new_navigation.sidebar_sort = next);
        s.sync_tab_layout(tx);
    })
}

/// `.oc-pop-row`: the label in the muted ink, the select at the end, as wide as its longest choice.
fn select_row(s: &App, p: &Pal, key: &'static str, label: &'static str, options: Vec<(String, String)>, current: &str, pick: fn(&mut App, &str, &mut Tx)) -> El {
    let anchor = format!("{key}-trigger");
    let shown = options.iter().find(|(id, _)| id == current).map_or_else(String::new, |(_, l)| l.clone());
    let widest = options.iter().map(|(_, l)| rune::text::measure(l, &[], UI_MEDIUM, None).0).fold(0.0, f32::max).ceil();
    let open = s.popup.open_at(&anchor);
    let current = current.to_owned();
    let trigger = select_trigger(Select::new(key.to_owned(), &[shown.as_str()]).current(Some(&shown)).label(label.to_owned()).open(open), &kit(p))
        .w(widest + SELECT_ROOM)
        .justify_between()
        .menu_button(anchor.clone(), move |s: &mut App, tx: &mut Tx| {
            let menu = Menu::picker(label, options.clone(), &current).gap(6.0);
            popup::open(s, menu, anchor.clone(), tx, move |s: &mut App, picked, tx| {
                if let Some(id) = picked {
                    tx.instant();
                    pick(s, id, tx);
                }
            });
        });
    row()
        .key(format!("{key}-row"))
        .w_full()
        .gap(12.0)
        .center_y()
        .justify_between()
        .child(text(label).key("label").font(UI).color(p.muted).shrink().min_w(0.0).truncate())
        .child(trigger)
}

/// `.oc-pick`: the app's checkbox, its box on the first line (2 under its top), its words 10 after
/// it, the name in medium weight and its description under it in the muted ink.
fn pick(p: &Pal, key: &'static str, label: &'static str, description: Option<&'static str>, checked: bool, toggle: fn(&mut App, &mut Tx)) -> El {
    let words = col()
        .w_full()
        .mt(-2.0)
        .child(text(label).key("label").font(UI_MEDIUM).color(p.text).wrap())
        .children(description.map(|d| text(d).key("description").font(UI).color(p.muted).wrap()));
    let mut c = Checkbox::new(checked).label(label).icon(&TICK).wrap().content(words);
    if let Some(d) = description {
        c = c.description(d);
    }
    c.on_toggle_tx(move |s: &mut App, tx: &mut Tx| toggle(s, tx)).build(&kit(p)).key(key).w_full().items_start().pt(2.0)
}

/// `.oc-pop-sep`, keyed so two can stand in one popover.
fn rule(key: &'static str, p: &Pal) -> El {
    el().key(key).w_full().child(board::separator(p))
}

/// `.oc-pop-foot`: Mark all as read at the start, Reset filters at the end, ghost buttons.
fn footer(p: &Pal, w: f32) -> El {
    let k = kit(p);
    row()
        .key("view-options-foot")
        .w(w - 2.0 * (board::PAD + 1.0) + 2.0 * FOOT_OUT)
        .ml(-FOOT_OUT)
        .gap(4.0)
        .center_y()
        .child(button(t!("rune.navigation.view.markAll"), ButtonVariant::Ghost).on_press(|s: &mut App, _: &mut Tx| mark_all_read(s)).build(&k).key("view-options-read"))
        .child(el().grow(1.0))
        .child(button(t!("rune.navigation.view.reset"), ButtonVariant::Ghost).on_press(reset).build(&k).key("view-options-reset"))
}

/// Marks every unread session in the list as read.
fn mark_all_read(s: &mut App) {
    let (input, _) = super::super::cached_view(s);
    let keys: Vec<_> = input.sessions.iter()
        .filter(|r| r.status == super::super::model::Status::Unread && !r.archived)
        .map(|r| (r.server.clone(), r.id.clone()))
        .collect();
    crate::view::sidebar::project_head::mark_read(s, &keys);
}

/// The board's defaults: grouped by status, sorted by Updated, helpers shown, where it runs not.
fn reset(s: &mut App, tx: &mut Tx) {
    let resort = s.settings.new_navigation.sidebar_sort != SidebarSort::Recent;
    s.change_settings(|x| {
        let nav = &mut x.new_navigation;
        nav.group_by = GroupBy::Status;
        nav.sidebar_sort = SidebarSort::Recent;
        nav.subagents = true;
        nav.show_server = false;
    });
    if resort {
        s.sync_tab_layout(tx);
    }
}

/// What a control with nothing behind it yet says when pressed.
fn not_ready(s: &mut App, _: &mut Tx) {
    crate::status_toast::say(s, t!("rune.camp.setshell.notReady"), "");
}

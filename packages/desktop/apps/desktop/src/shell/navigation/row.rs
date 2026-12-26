//! Session and draft row views, inline row actions, and session context menu for New navigation
//! (`packages/app/src/shell/navigation/{row,row-actions}.tsx`, `opencode#67793`).

use opencode_feature_settings::new_navigation::RowAction;
use opencode_i18n::t;
use opencode_kernel::Slot;
use opencode_ui::focus::FocusExt;
use opencode_ui::palette::Pal;
use opencode_ui::virtual_key::{format_u64, with_prefixed_key, with_stack_key_parts};
use rune::{Color, El, GrowthSpec, Tx, col, el, icon, row, text};
use rune_theme_opencode::icons as ic;

use super::row_actions::{ArchiveAction, STATUS_OVERHANG, actions_clear, inline_actions, open_session_menu, visible_action_count};
use super::view_model::{DraftRow, NavServer, Row, Section, SectionHeading, SessionRow, Status, SubagentAction, SubagentMore, SubagentView};
use crate::App;
use crate::session_menu::{Spot, Target};
use crate::view::sidebar::camp;
use crate::view::sidebar::row_motion::{self, GLIDE};
use crate::view::sidebar::section_head::{FADE, fade};

mod design;
mod items;
mod nesting;
mod pinned;

pub(crate) use design::{Design, LINE_GAP, Shown, TWO_LINE_H, slot_age_el, slot_age_width};
use design::{end_text_el, end_text_width};
pub(crate) use pinned::{PinActions, PinDetails, PinTitle};
use items::{SUB_META, end_label};
use nesting::{Nesting, nesting_of, row_start};

/// The design's rows sit 1 pt apart (`.oc-grp`).
pub(super) const ROW_GAP: f32 = camp::GROUP_ROW_GAP;

#[allow(clippy::too_many_arguments)]
pub(super) fn render_row(
    s: &App,
    p: &Pal,
    r: &Row,
    selected: bool,
    pos: usize,
    size: usize,
    shown: Shown,
    servers: &[NavServer],
    under_project: bool,
    under_server: bool,
    actions: &[RowAction],
) -> El {
    let el = match r {
        Row::Draft(d) => render_draft_row(s, p, d, selected, pos, size),
        Row::Session(sr) => {
            let row_el = render_session_row(s, p, sr, selected, pos, size, shown, servers, under_project, under_server, actions);
            if sr.more.is_empty() {
                row_el
            } else {
                let nesting = nesting_of(Design::of(shown, under_project, under_server), under_project);
                let mut stack = col().w_full().gap(ROW_GAP).child(row_el);
                // push_node appends these as it returns from each subtree, deepest first.
                for more in &sr.more {
                    stack = stack.child(render_subagent_more(p, nesting, more));
                }
                stack
            }
        }
    };
    // Every move, between sections, to or from the pins, or a jump within a section, mounts the
    // row under a new key: it fades out where it was and in where it lands, as Manual's rows do
    // (`row_motion`), while its slots fold.
    el.transition(row_motion::fade(*s.appearance_state.reduced_motion))
}

#[allow(clippy::too_many_arguments)]
pub(super) fn render_section_rows(
    s: &App,
    p: &Pal,
    sec: &Section,
    selected: Option<&str>,
    shown: Shown,
    servers: &[NavServer],
    actions: &[RowAction],
) -> El {
    let under_project = matches!(sec.heading, Some(SectionHeading::Project { .. }));
    let under_server = matches!(sec.heading, Some(SectionHeading::Server { .. }));
    let size = sec.rows.len();
    let mut list = col().w_full().gap(ROW_GAP).growth(GrowthSpec { spring: GLIDE, ..GrowthSpec::default() });
    for (idx, r) in sec.rows.iter().enumerate() {
        let row_el = render_row(s, p, r, selected == Some(r.selection_key()), idx + 1, size, shown, servers, under_project, under_server, actions);
        list = list.child(slot(s, el().key(r.vkey(&sec.id)).w_full().child(row_el)));
    }
    list
}

/// A row's place in a growth stack (the list's virtual rows, the Running shelf). The row inside
/// keeps its full height, so a row fading in arrives whole rather than cropped to a place that is
/// still opening. The place folds open and shut on `GLIDE` with no hold, so the place a row
/// leaves closes as the one it lands in opens, and the rows between glide. A folding section's
/// rows wipe shut or open as Manual's do (`row_motion::fold`).
pub(super) fn slot(s: &App, wrap: El) -> El {
    wrap.fold_glide(GLIDE).transition(row_motion::fold(*s.appearance_state.reduced_motion))
}

fn render_draft_row(s: &App, p: &Pal, d: &DraftRow, selected: bool, pos: usize, size: usize) -> El {
    // Keep the fixed-height wrapper on both selected and inactive rows so `nav-draft-{id}` keeps one path.
    let wrap = col().key(format!("nav-draft-wrap-{}", d.draft.id)).w_full().h(camp::ROW_H);
    if selected
        && !s.settings_open()
        && let Some(slot) = s.kernel.slots.try_untracked(&crate::view::COMPOSER_EDITOR_REGION)
    {
        let uid = d.uid.as_str().to_owned();
        let id = d.draft.id.as_ref().to_owned();
        return wrap.retained(&slot.sidebar_draft_region, move |s: &App, cx: &mut rune::Cx<App>| {
            let p = &crate::view::WindowPalette::sync_retained(s, cx);
            let title = crate::tabs::draft_title(super::drafts::draft_text_untracked(s, &id));
            crate::view::note_draft_title_rendered(s, &id);
            render_draft_row_inner(p, &uid, &id, title, true, pos, size)
        });
    }
    let title = crate::tabs::draft_title(Some(&d.draft.preview));
    wrap.child(render_draft_row_inner(p, d.uid.as_str(), d.draft.id.as_ref(), title, selected, pos, size))
}

fn render_draft_row_inner(p: &Pal, uid: &str, id: &str, title: String, selected: bool, pos: usize, size: usize) -> El {
    let ver = {
        use std::hash::{Hash, Hasher};
        let mut h = std::hash::DefaultHasher::new();
        (
            (p.theme, p.generation, p.dark, p.forced, p.readable, opencode_ui::readability::stamp()),
            opencode_i18n::locale().id(),
            session_view::scroller::device_scale().to_bits(),
            (uid, id, title.as_str(), selected, pos, size),
        )
            .hash(&mut h);
        h.finish()
    };
    with_prefixed_key("nav-draft-", id, |draft_key| {
        rune::memo(draft_key, ver, || {
            let uid = uid.to_owned();
            row()
                .key(draft_key)
                .role("button")
                .label(title.clone())
                .focus_selected(selected)
                .position_in_set(pos, size)
                .w_full()
                .h(camp::ROW_H)
                .px(camp::ROW_PAD)
                .gap(camp::ROW_PART_GAP)
                .center_y()
                .radius(camp::RADIUS)
                .clip_x()
                .fill(if selected { p.layer3 } else { Color::TRANSPARENT })
                .hover(if selected { p.layer3 } else { p.hover })
                .focus_inset(p)
                .on_press(move |s: &mut App, tx: &mut Tx| s.select_tab(&uid, tx))
                // The pencil stands where a session's tile does, so the titles line up.
                .child(el().size(20.0, 20.0).center().child(icon(&camp::NEW_SESSION, 16.0).color(p.muted)))
                .child(
                    css_cut(&title, text(title.clone()).font(if selected { camp::ROW_ON } else { camp::ROW }).color(p.text).grow(1.0).shrink().min_w(0.0))
                        .dir(rune::Direction::Auto),
                )
        })
    })
}

/// A title cut with "…" where the design's `text-overflow: ellipsis` cuts it. Rune cuts a line
/// only once it runs half a device pixel past its box and keeps a cut that runs as far past it;
/// the design cuts and fits to the box's edge. A box half a pixel narrower lands both on the edge.
fn css_cut(title: &str, label: El) -> El {
    // CSS keeps the last space that fits before an ellipsis. Rune trims it unless it
    // belongs to an atomic span. Unpadded spans keep the original text and advances.
    // Bound the work for a draft whose first line may be an entire pasted document.
    const SPACE: rune::PillStyle = rune::PillStyle::new().bg(Color::TRANSPARENT).pad_x(0.0).margin_x(0.0);
    let spaces = title.match_indices(' ').take(192).map(|(i, _)| (i..i + 1, SPACE));
    label.pills(spaces).truncate().mr(0.5 / session_view::scroller::device_scale())
}

const TOGGLE_SIZE: f32 = 20.0;

/// Which row's helpers fold button has keyboard focus. With a pointer, an open branch's button
/// shows only then: the design's row keeps its time and mark under the pointer.
pub(super) static FOLD_FOCUS: Slot<FoldFocus> = Slot::new();

#[derive(Default)]
pub(super) enum FoldFocus {
    #[default]
    Away,
    /// Row `uid`'s fold button has keyboard focus.
    On(Box<str>),
}

enum FoldFocusEvent<'a> {
    Gained(&'a str),
    Lost(&'a str),
}

impl FoldFocus {
    /// The state `ev` leads to, or `None` when it stays as it is.
    fn step(&self, ev: FoldFocusEvent<'_>) -> Option<Self> {
        match (self, ev) {
            (Self::On(on), FoldFocusEvent::Gained(uid)) if &**on == uid => None,
            (_, FoldFocusEvent::Gained(uid)) => Some(Self::On(uid.into())),
            (Self::On(on), FoldFocusEvent::Lost(uid)) if &**on == uid => Some(Self::Away),
            (_, FoldFocusEvent::Lost(_)) => None,
        }
    }

    fn on(&self, uid: &str) -> bool {
        matches!(self, Self::On(on) if &**on == uid)
    }
}

fn note_fold_focus(s: &mut App, ev: FoldFocusEvent<'_>) {
    if let Some(next) = s.kernel.slots.untracked(&FOLD_FOCUS).step(ev) {
        *s.kernel.slots.get_mut(&FOLD_FOCUS) = next;
    }
}

/// The helpers' fold button. `live`: drawn, pressable and in the accessibility tree. With a pointer,
/// an open branch's button is none of these until Tab reaches it, so a press on the row's time or
/// mark opens the session as the design's row does; the row's menu folds and opens the branch with
/// the pointer or a screen reader. A click never focuses it, so a branch it opens doesn't leave
/// focus on a button no one sees.
fn subagent_toggle(p: &Pal, sr: &SessionRow, view: SubagentView, live: bool) -> El {
    let key = sr.session.key.clone();
    let uid = sr.uid().to_owned();
    let name = t!("navigation.setting.subagents.title");
    let label = if view.folded() { t!("navigation.section.expand", name = name) } else { t!("navigation.section.collapse", name = name) };
    let toggle = el().key(format!("nav-sub-toggle-{}", sr.uid()))
        .role("button")
        .label(label.clone())
        .expanded(!view.folded())
        .focusable(true)
        .keyboard_focus_only()
        .focus_inset(p)
        .pin(None, None, Some(camp::ROW_PAD - 4.0), None)
        .size(TOGGLE_SIZE, TOGGLE_SIZE)
        .radius(4.0)
        .center()
        .on_focus_change(move |s: &mut App, focused, tx: &mut Tx| {
            note_fold_focus(s, if focused && tx.focus_visible() { FoldFocusEvent::Gained(&uid) } else { FoldFocusEvent::Lost(&uid) });
        })
        .child(icon(&ic::CHEVRON_DOWN, 14.0).color(p.icon_muted)
            .icon_rotation(if view.folded() { -std::f32::consts::FRAC_PI_2 } else { 0.0 })
            .mirror_in_rtl());
    if !live {
        // A focusable element takes presses where it's drawn; drawn at no group opacity it takes
        // none and still takes Tab, which only a static opacity of 0 would stop.
        return toggle.group_opacity(0.0, 0.0).a11y_hidden();
    }
    toggle.help(label).hover(p.layer2).on_press(move |s: &mut App, tx: &mut Tx| {
        tx.instant();
        super::subagents::set(s, &key, view.step(SubagentAction::ToggleBranch));
    })
}

fn render_subagent_more(p: &Pal, nesting: Nesting, more: &SubagentMore) -> El {
    let mut depth_buf = [0u8; 20];
    let depth = format_u64(more.depth as u64, &mut depth_buf);
    let ver = {
        use std::hash::{DefaultHasher, Hash, Hasher};
        let mut h = DefaultHasher::new();
        (
            (p.theme, p.generation, p.dark, p.forced, p.readable, opencode_ui::readability::stamp()),
            opencode_i18n::locale().id(),
            session_view::scroller::device_scale().to_bits(),
            (nesting as u8, more.parent_key.as_str(), more.parent_uid.as_str(), more.count, more.depth, more.expanded),
        )
            .hash(&mut h);
        h.finish()
    };
    with_stack_key_parts(&["nav-sub-more-wrap-", more.parent_uid.as_str(), "-", depth], |wrap_key| {
        rune::memo(wrap_key, ver, || {
            let start = row_start(nesting, more.depth);
            let label = if more.expanded { t!("ui.common.showLess").to_owned() } else { t!("navigation.subagents.viewAll", count = more.count) };
            let btn_key = more.element_key();
            let parent_key = more.parent_key.clone();
            let view = if more.expanded { SubagentView::All } else { SubagentView::Preview };
            el().key(wrap_key).w_full()
                .child(
                    row().key(btn_key).role("button").label(label.clone()).expanded(more.expanded)
                        .w_full().h(camp::CHILD_H).pl(start).pr(camp::ROW_PAD).center_y().radius(camp::RADIUS).hover(p.hover).focus_inset(p)
                        .on_press(move |s: &mut App, tx: &mut Tx| {
                            tx.instant();
                            super::subagents::set(s, &parent_key, view.step(SubagentAction::ToggleLimit));
                        })
                        .child(text(label).font(camp::META).color(p.faint).truncate()),
                )
        })
    })
}

#[allow(clippy::too_many_arguments)]
fn render_session_row(
    s: &App,
    p: &Pal,
    sr: &SessionRow,
    selected: bool,
    pos: usize,
    size: usize,
    shown: Shown,
    servers: &[NavServer],
    under_project: bool,
    under_server: bool,
    actions: &[RowAction],
) -> El {
    let info = &sr.session;
    let design = Design::of(shown, under_project, under_server);
    let nesting = nesting_of(design, under_project);
    // A session leads with its folder's tile, a helper with its number.
    let tile = design.tile();
    let stacked = design.two_line() || sr.hidden_until_reply;
    let target_mark = Target::on(&info.server, &info.id, Spot::Row);
    let marked = s.kernel.slots.get(&crate::session_menu::MENUS).on.as_ref() == Some(&target_mark);
    let muted = crate::session_menu::preferences::muted(&info.server, &info.id);
    let has_draft = crate::view::sidebar::pins::session_has_draft(s, &info.server, &info.id, selected);
    let multi_selected = with_prefixed_key("nav:", &sr.session.key, |sel_key| {
        crate::view::sidebar::selection::is_selected(s, sel_key)
    });
    let hover_none = session_view::style::hover_none();
    // Read outside the row's memo so the sidebar region follows Tab onto an open fold button.
    let fold_focused = sr.subagents.is_some() && !hover_none && s.kernel.slots.get(&FOLD_FOCUS).on(sr.uid());
    // The age is Show on row's Time, on by default as the design draws it.
    let age = design.shows_time().then(|| AgeBucket::of(s.now_minute_ms(), info.activity));
    let server_label = design.shows_server().then(|| items::server_name(s, servers, &info.server));
    // Read `PIN_DRAG` outside the row's `rune::memo` so the sidebar region subscribes to it; the
    // row's drag offset and lifted flag join `row_ver` so only rows whose place changes rebuild.
    let draggable = sr.pinned && sr.depth == 0 && !sr.archived;
    let (drag_offset, drag_lifted) = if draggable {
        let drag = s.kernel.slots.get(&super::pin_drag::PIN_DRAG);
        (drag.offset(sr.uid()), drag.lifted(sr.uid()))
    } else {
        (0.0, false)
    };
    let heard = s.session_browser_heard(&info.server, &info.id);
    let row_ver = {
        use std::hash::{Hash, Hasher};
        let mut h = std::hash::DefaultHasher::new();
        (
            (p.theme, p.generation, p.dark, p.forced, p.readable, opencode_ui::readability::stamp()),
            opencode_i18n::locale().id(),
            session_view::scroller::device_scale().to_bits(),
            (hover_none, fold_focused),
            (rune::Tracked::id(&s.appearance_state.icons), rune::Tracked::version(&s.appearance_state.icons)),
            (&*info.key, &*info.uid, info.server.as_str(), info.id.as_str(), info.parent_id.as_deref(), &*info.title),
            (&*info.directory, info.project_id.as_deref(), &*info.project_name, sr.ordinal),
            (info.running_children, info.status, info.activity, info.archived, info.hidden),
            (sr.status, sr.depth, sr.subagents, sr.pinned, selected, sr.archived, sr.hidden_until_reply, ArchiveAction::for_row(sr)),
            (drag_offset.to_bits(), drag_lifted),
            (pos, size, under_project, under_server, marked, muted, has_draft, multi_selected, heard),
            (design, actions, server_label.as_deref(), age),
        )
            .hash(&mut h);
        h.finish()
    };

    let h = design.height_at(sr.depth);
    let row_el = with_prefixed_key("nav-row-", sr.uid(), |row_key| {
        rune::memo(row_key, row_ver, || {
            let title = crate::tabs::tab_title(&info.title);
            // Reserve the trailing slot beside the status column; the title stays at its
            // usual depth when the last running subagent disappears.
            // Where nothing hovers, the helpers' fold button keeps its own room at the row's end.
            let end_pad = camp::ROW_PAD + if sr.subagents.is_some() && hover_none { TOGGLE_SIZE + 4.0 } else { 0.0 };
            let (srv_open, id_open) = (info.server.clone(), info.id.clone());
            let (srv_hover, id_hover) = (info.server.clone(), info.id.clone());
            let (srv_menu, id_menu, archived, pinned, archive_action) = (
                info.server.clone(),
                info.id.clone(),
                sr.archived,
                sr.pinned,
                ArchiveAction::for_row(sr),
            );
            let uid_menu = sr.uid().to_owned();
            let helpers_menu = sr.subagents.map(|view| (sr.session.key.clone(), view));
            let act_menu = info.activity;
            let act_count = visible_action_count(&super::row_actions::ActionRow::of(sr), actions);
            // The actions take the status column's place, ending on it, and cover the time column
            // beside it; the title only gives way to whatever reaches past those.
            let (mark, mark_w) = match sr.status {
                Status::Idle if muted => Some((crate::view::sidebar::pins::muted_mark(p), 16.0)),
                st => camp::mark(p, st),
            }
            .unzip();
            // A draft takes the status column when there's no mark, as side tabs' rows do.
            let draft_beside = has_draft && mark.is_some();
            // `.m` then the mark, 10 apart, at the row's end: neither shrinks, so a long title
            // stops before them.
            let age_label = age.map(AgeBucket::format);
            let end_text = if stacked { None } else { end_label(sr, age) };
            let slot_age = end_text.as_deref();
            let highlighted = selected || multi_selected;
            let meta_font = if highlighted { camp::META_ON } else { camp::META };
            let lone_draft = has_draft && mark.is_none();
            let mark_w = mark_w.unwrap_or(if lone_draft { 16.0 } else { 0.0 });
            let slot_w = slot_age.map_or(0.0, |a| end_text_width(a, meta_font)) + mark_w + if slot_age.is_some() && mark_w > 0.0 { camp::ROW_PART_GAP } else { 0.0 };
            let trail = slot_w + if draft_beside { 16.0 + camp::ROW_PART_GAP } else { 0.0 };
            let always_show_actions = act_count > 0 && (marked || hover_none);
            let hover_actions = act_count > 0 && !always_show_actions;
            // On touch (`hover_none`), inline actions stay visible; keep the status mark beside them
            // instead of hiding it, since inactive titles share `p.muted`.
            let keep_status = hover_none && act_count > 0 && (mark.is_some() || slot_age.is_some());
            let actions_span = if keep_status { actions_clear(act_count) - STATUS_OVERHANG } else { 0.0 };
            let end_clear = if keep_status {
                0.0
            } else {
                (actions_clear(act_count) - STATUS_OVERHANG - trail - 6.0).max(0.0)
            };
            let inline = inline_actions(p, sr, actions, always_show_actions, 20.0);
            // `.oc-srow`: strong ink, 500 on the selected row; a helper's title is quieter.
            let title_color = if sr.archived { p.faint } else if sr.depth > 0 { p.muted } else { p.text };
            let meta = p.faint;
            let title_font = if highlighted { camp::ROW_ON } else { camp::ROW };
            let lane = |hovered: bool| {
                let label = text(title.clone()).font(title_font).color(title_color);
                let label = label.grow(1.0).shrink().min_w(0.0).dir(rune::Direction::Auto);
                // Under the actions the title keeps its full-width layout and fades out at the lane's
                // end before them, as side tabs' rows do (`sections/row.rs`).
                let title_el = if hovered {
                    row().key("title").grow(1.0).shrink().min_w(0.0).h_full().center_y()
                        .clip_fade_x_linear(0.0, FADE).child(label.truncate_fade_width(0.0).mr(-end_clear))
                } else {
                    css_cut(&title, label)
                };
                row().h(20.0).center_y().child(title_el)
            };
            // The title's lane: the actions overlay its end, so the title fades out left of them while
            // the time and status columns stay put. On hover `rest` fades out under a copy inset by
            // `end_clear`, a zero-rebuild swap that never shifts the row.
            let space = el().key("space").grow(1.0).shrink().min_w(0.0).h(20.0);
            let space = if hover_actions && end_clear > 0.0 {
                space
                    .child(lane(false).key("rest").w_full().group_opacity(1.0, 0.0))
                    // Not `w_full`: a full width would override the pin's end inset.
                    .child(lane(true).key("hovered").pin(Some(0.0), Some(0.0), Some(end_clear), Some(0.0)).a11y_hidden().group_opacity(0.0, 1.0))
            } else if always_show_actions && end_clear > 0.0 {
                space.child(lane(true).w_full().pr(end_clear))
            } else {
                space.child(lane(false).w_full())
            };
            // Status sits in one column at the row's end, on the first line: the activity ring while
            // working, a dot when unread (blue), waiting on you (yellow) or failed (red), or the muted
            // bell. Every row reserves it; on hover the actions replace it and the time beside it.
            // The design keeps `.m` and the mark under the pointer while helpers list and has no fold
            // button. A branch whose helpers are hidden (folded, or all finished) shows the button in
            // that place under the pointer; an open branch's shows there only while Tab is on it.
            let fold_on_hover = sr.subagents.is_some_and(SubagentView::folded) && !hover_none;
            let line1 = row()
                .key("line1")
                .w_full()
                .gap(camp::ROW_PART_GAP)
                .center_y()
                .child(space)
                .children((trail > 0.0).then(|| {
                    // Never shrinks: a long title squeezing it moved the title's end under the actions.
                    let trail = row()
                        .key("trail")
                        .gap(camp::ROW_PART_GAP)
                        .center_y()
                        .children((draft_beside && !keep_status).then(|| el().key("nav-row-draft").size(16.0, 16.0).center().child(crate::view::sidebar::pins::draft_mark(p))))
                        .children(slot_age.map(|a| end_text_el(a, meta_font, meta)))
                        .children(match mark {
                            Some(mark) => Some(el().key("nav-row-status").center().child(mark)),
                            None if has_draft => Some(el().key("nav-row-status").size(16.0, 16.0).center().child(crate::view::sidebar::pins::draft_mark(p))),
                            None => None,
                        });
                    match () {
                        _ if keep_status => trail.mr(actions_span),
                        _ if always_show_actions => trail.opacity(0.0),
                        _ if hover_actions || fold_on_hover || fold_focused => trail.group_opacity(1.0, 0.0),
                        _ => trail,
                    }
                }))
                .children(inline);
            let line2 = design.second_line(p, &info.project_name, server_label.as_deref(), age_label.as_deref(), meta);
            let hidden = sr.hidden_until_reply.then(|| fade(text(t!("navigation.archived.hidden")).font(SUB_META).color(p.faint), SUB_META));
            let stack = col().grow(1.0).shrink().min_w(0.0).gap(design.line_gap()).child(line1).children(line2).children(hidden);
            let leading = tile.then(|| camp::tile(p, &info.project_name, (sr.depth > 0).then_some(sr.ordinal)));

            let sel_press = format!("nav:{}", sr.session.key);
            let sel_ctx = sel_press.clone();
            let uid_press = sr.uid().to_owned();
            let row_el = row()
                .key(row_key.to_owned())
                .role("button")
                .label(title)
                .focus_selected(selected)
                .position_in_set(pos, size)
                .w_full()
                .min_h(h)
                .pl(row_start(nesting, sr.depth))
                .pr(end_pad)
                .pt(if stacked { 6.0 } else { 0.0 })
                .pb(if stacked { design.pad_bottom() } else { 0.0 })
                .gap(design.gap());
            // Two-line rows hang their tile, time and status from the first line.
            let row_el = if stacked { row_el.items_start() } else { row_el.center_y() };
            let row_el = row_el
                .radius(camp::RADIUS)
                .focus_inset(p)
                .hover_group_focus()
                .fill(if highlighted || marked { p.layer3 } else { Color::TRANSPARENT })
                .hover(if highlighted { p.layer3 } else { p.hover })
                .on_press(move |s: &mut App, tx: &mut Tx| {
                    if draggable && super::pin_drag::take_press(s, &uid_press) {
                        return;
                    }
                    if crate::view::sidebar::selection::handle_press(s, &sel_press, tx) {
                        return;
                    }
                    // Opening a hidden session shows it again, as opening it from search does.
                    if archive_action == ArchiveAction::ShowAgain {
                        super::hide::unhide(s, &srv_open, &id_open);
                    }
                    use crate::session_menu::SessionMenuHost as _;
                    s.open_session(&srv_open, &id_open, tx);
                })
                .on_hover_change(move |s: &mut App, inside, tx: &mut Tx| {
                    tx.live_only();
                    if srv_hover == *crate::servers::runtime::active(s) {
                        s.hover_prefetch(&id_hover, inside, tx);
                    }
                })
                .on_secondary_press(move |s: &mut App, press, tx| {
                    if crate::view::sidebar::selection::handle_context_menu(s, &sel_ctx, press, tx) {
                        return;
                    }
                    open_session_menu(s, &srv_menu, &id_menu, &uid_menu, act_menu, pinned, archived, archive_action, helpers_menu.clone(), press, tx);
                })
                .children(leading)
                .child(stack)
                .children(heard.map(|tab| crate::view::sidebar::pins::speaker_mark(p, tab)))
                .children(sr.subagents.map(|view| {
                    let toggle = subagent_toggle(p, sr, view, hover_none || view.folded() || fold_focused);
                    if fold_on_hover { toggle.group_opacity(0.0, 1.0) } else { toggle }
                }));
            let row_el = if draggable {
                pinned_drag(row_el, sr.uid(), drag_offset, drag_lifted)
            } else if !sr.pinned && !sr.archived && sr.depth == 0 && info.parent_id.is_none() && !info.id.is_empty() {
                super::folder_drag::source(row_el, info.uid.clone())
            } else {
                row_el
            };
            if muted || has_draft {
                let tab_status = match sr.status {
                    Status::Working => Some(rune_kit::shell::TabItemStatus::Busy),
                    Status::Approval | Status::Question => Some(rune_kit::shell::TabItemStatus::Attention),
                    Status::Failed => Some(rune_kit::shell::TabItemStatus::Failed),
                    Status::Unread => Some(rune_kit::shell::TabItemStatus::Unread),
                    Status::Idle => None,
                };
                row_el.description(crate::view::sidebar::pins::row_description(tab_status, muted, has_draft))
            } else {
                row_el
            }
        })
    });

    // The design joins a parent to its helpers with the indent alone: no stem and no guide lines.
    row_el
}

/// A pinned row reorders by dragging (`pin_drag.rs`): it reports where it lays out, follows the
/// pointer above its neighbours while lifted, and steps aside as another passes it.
fn pinned_drag(row_el: El, uid: &str, offset: f32, lifted: bool) -> El {
    let (rect_uid, drag_uid) = (uid.to_owned(), uid.to_owned());
    let row_el = row_el
        .on_layout_tx(move |s: &mut App, rect: [f32; 4], tx: &mut Tx| {
            tx.live_only();
            super::pin_drag::note_rect(s, &rect_uid, rect);
        })
        .on_drag(move |s: &mut App, d: &mut rune::Drag, tx: &mut Tx| super::pin_drag::on_drag(s, &drag_uid, d, tx))
        .offset(0.0, offset);
    if lifted {
        row_el.raise().offset_motion(rune::Anim::INSTANT)
    } else {
        row_el.offset_motion(GLIDE)
    }
}

/// Quantized age bucket for a row's relative timestamp ("now", "5m", "2h", "3d", "2w", "4mo",
/// "1y"). Depends solely on the floor-minute delta `(now - then).div_euclid(60_000)`; formatted with
/// the active locale inside `rune::memo` so memo hits allocate nothing and stay invariant across
/// minute ticks that format to the same label.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum AgeBucket {
    Now,
    Minutes(i64),
    Hours(i64),
    Days(i64),
    Weeks(i64),
    Months(i64),
    Years(i64),
}

impl AgeBucket {
    #[inline]
    pub(crate) fn of(now: i64, then: i64) -> Self {
        let m = (now - then).div_euclid(60_000);
        let (h, d) = (m.div_euclid(60), m.div_euclid(1_440));
        if m < 1 {
            Self::Now
        } else if m < 60 {
            Self::Minutes(m)
        } else if h < 24 {
            Self::Hours(h)
        } else if d < 7 {
            Self::Days(d)
        } else if d < 35 {
            Self::Weeks(d / 7)
        } else if d / 30 < 12 {
            Self::Months(d / 30)
        } else {
            Self::Years((d / 365).max(1))
        }
    }

    /// Formats the bucket with no "ago": "now", then "5m", "2h", "3d", "2w", "4mo", "1y".
    pub(crate) fn format(self) -> String {
        match self {
            Self::Now => t!("rune.navigation.age.now").into(),
            Self::Minutes(count) => t!("rune.navigation.age.minutes", count = count),
            Self::Hours(count) => t!("rune.navigation.age.hours", count = count),
            Self::Days(count) => t!("rune.navigation.age.days", count = count),
            Self::Weeks(count) => t!("rune.navigation.age.weeks", count = count),
            Self::Months(count) => t!("rune.navigation.age.months", count = count),
            Self::Years(count) => t!("rune.navigation.age.years", count = count),
        }
    }
}

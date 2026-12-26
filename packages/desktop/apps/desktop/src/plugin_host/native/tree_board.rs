//! The Camp look's change tree (`.oc-tree` on the DesktopReview board): the session's changed
//! files under their folders, each row 28 tall with 6 under it, names in 13 / 20 mono, a file's
//! change letter at its end and the shown file on the third layer. A filter lists the files that
//! match, each with its folder. Keys, roles and the keyboard are the classic tree's (`tree.rs`),
//! so the panel works the same in either look.

use std::collections::HashMap;
use std::rc::Rc;

use rune::{Color, El, GrowthSpec, TextStyle, Tx, col, el, icon, row, text};
use rune_kit::diff::FileStatus;

use super::diff::session_review;
use super::tree::{change_tree_key, picked};
use crate::App;
use crate::files::split::TreePickAttach;
use crate::palette::Pal;

/// A row (`.oc-tree-row`) and the column's gap under it (`.oc-tree`'s 6).
const ROW_H: f32 = 28.0;
const PITCH: f32 = ROW_H + 6.0;
/// A folder's chevron starts 8 in (`.oc-tree-row`) and takes the 12 before its name, so names
/// start 20 in at the top level (`.oc-tree-row:not(.dir)`) and 12 more each level down.
const DIR_IN: f32 = 8.0;
const CHEVRON: f32 = 12.0;
const LEVEL: f32 = 12.0;
const NAME: TextStyle = TextStyle::new(13.0, 400.0).mono().lh(20.0);
/// `.mod`: the boards ask 600, which ships no file; Medium is the nearest weight the app has.
const LETTER: TextStyle = TextStyle::new(12.0, 500.0).mono().lh(16.0);
const NOTE: TextStyle = TextStyle::new(12.0, 400.0).lh(16.0);
const WORDS: TextStyle = TextStyle::new(13.0, 400.0).lh(20.0);

/// The changed files under their folders (the classic tree's `change_tree`).
pub(super) fn change_tree(app: &App, p: &Pal, sid: &str, kinds: Rc<HashMap<String, String>>, selected: Option<String>, pick: Option<TreePickAttach>) -> El {
    #[cfg(not(target_arch = "wasm32"))]
    if app.can_open_in() {
        let _ = app.kernel.slots.get(&crate::open_in::OPEN_IN).options();
    }
    let review = session_review(app, sid);
    let count = review.map_or(0, |r| r.tree.visible_len());
    let version = review.map_or(0, crate::review::SessionReview::tree_visible_ids_version);
    let (sid_keys, sid_rows) = (sid.to_owned(), sid.to_owned());
    let pal = *p;
    let list = col()
        .key("review-tree-rows")
        .w_full()
        .growth(GrowthSpec::default())
        .role("tree")
        .label_static(opencode_i18n::t!("settings.timeline.row.turnDiffs.title"))
        // One Tab stop; Up and Down move through the rows, Right and Left open, close, step in and out.
        .focus_group()
        .on_key({
            let sid = sid.to_owned();
            move |s: &mut App, ev: &rune::KeyEvent, tx: &mut Tx| change_tree_key(s, &sid, ev, tx)
        })
        .virtual_rows_key_with(
            count,
            PITCH,
            move |s: &App, i, emit| match session_review(s, &sid_keys).and_then(|r| r.tree.row(i)) {
                Some((_, tr)) => opencode_ui::virtual_key::emit_prefixed_key("rt:", tr.id, emit),
                None => emit("rt:empty"),
            },
            move |s: &App, i| {
                let Some(sr) = session_review(s, &sid_rows) else { return el().h(PITCH) };
                let Some((node, tr)) = sr.tree.row(i) else { return el().h(PITCH) };
                let on = selected.as_deref() == Some(tr.id);
                let key = format!("rt:{}", tr.id);
                let depth = tr.depth as f32 * LEVEL;
                let item = if node.dir {
                    let open = sr.tree.is_expanded(tr.id);
                    let glyph = if open { &rune_theme_opencode::icons::CHEVRON_DOWN } else { &rune_theme_opencode::icons::CHEVRON_RIGHT };
                    let pill = pill(&pal, &key, on, DIR_IN + depth)
                        .child(icon(glyph, CHEVRON).mirror_in_rtl().color(pal.icon_muted))
                        .child(name(&pal, node.name.as_str(), on))
                        .children(sr.folder_label(tr.id).map(|l| text(l).font(NOTE).color(pal.faint).ml(6.0).truncate().shrink().min_w(0.0)));
                    let (id, sid) = (tr.id.to_owned(), sid_rows.clone());
                    slot(pill, node.name.as_str(), on)
                        .expanded(open)
                        .on_press(move |s: &mut App, tx: &mut Tx| {
                            tx.instant();
                            if let Some(open) = session_review(s, &sid).map(|sr| sr.tree.is_expanded(&id)) {
                                s.expand_review_dir(&sid, &id, !open);
                            }
                        })
                } else {
                    let status = node.data.as_ref().map(|m| m.status).or_else(|| kind_status(kinds.get(tr.id)?));
                    let pill = pill(&pal, &key, on, DIR_IN + CHEVRON + depth)
                        .child(name(&pal, node.name.as_str(), on))
                        .child(el().grow(1.0))
                        .children(status.map(|st| letter(&pal, st)));
                    picked(slot(pill, node.name.as_str(), on), &pick, tr.id)
                };
                let item = item.role("treeitem").level(tr.depth + 1).position_in_set(i + 1, count);
                crate::open_in::context(item, tr.id.to_owned())
            },
        )
        .virtual_rows_version(version);
    scroll(p, "review-tree", list)
}

/// The files a filter matches, in the tree's order, each with its folder (the classic tree's
/// `filtered`). Only the shown file is lit: Enter in the filter shows the first row.
pub(super) fn filtered(app: &App, p: &Pal, sid: &str, query: &str, kinds: Rc<HashMap<String, String>>, selected: Option<String>, pick: Option<TreePickAttach>) -> El {
    let Some((found, version)) = session_review(app, sid)
        .map(|r| r.filtered_paths_cached(query))
        .filter(|(list, _)| !list.is_empty())
    else {
        // The line sits where the first row would; the column under it takes the rest, as the
        // panel grows the tree to fill the pane.
        let line = row()
            .key("review-filter-empty")
            .w_full()
            .h(ROW_H)
            .px(8.0)
            .center_y()
            .role("status")
            .child(text(opencode_i18n::t!("rune.files.noMatches")).font(WORDS).color(p.muted).truncate().shrink().min_w(0.0));
        return col().w_full().grow(1.0).min_h(0.0).child(line);
    };
    let found: Rc<[String]> = opencode_code_view::data::review::sort_review_paths(&found).into();
    let keys = Rc::clone(&found);
    let sid_rows = sid.to_owned();
    let pal = *p;
    let count = found.len();
    let list = col()
        .key("review-filter-rows")
        .w_full()
        .growth(GrowthSpec::default())
        .role("listbox")
        .label_static(opencode_i18n::t!("settings.timeline.row.turnDiffs.title"))
        .focus_group()
        .virtual_rows_key_with(
            count,
            PITCH,
            move |_s: &App, i, emit| opencode_ui::virtual_key::emit_prefixed_key("rf:", &keys[i], emit),
            move |s: &App, i| {
                let path = &found[i];
                let status = session_review(s, &sid_rows)
                    .and_then(|sr| sr.meta.iter().find(|m| &m.path == path).map(|m| m.status))
                    .or_else(|| kind_status(kinds.get(path)?));
                let on = selected.as_deref() == Some(path.as_str());
                let (dir, base) = (opencode_kit::path::parent(path), opencode_kit::path::basename(path));
                let pill = pill(&pal, &format!("rf:{path}"), on, DIR_IN)
                    .child(name(&pal, base, on))
                    .children((!dir.is_empty()).then(|| {
                        text(opencode_ui::one_line::one_line(dir).into_owned()).font(NOTE).color(pal.faint).dir(rune::Direction::Ltr).ml(6.0).truncate().shrink().min_w(0.0)
                    }))
                    .child(el().grow(1.0))
                    .children(status.map(|st| letter(&pal, st)));
                let item = picked(slot(pill, path, on), &pick, path).role("option").checked(on).position_in_set(i + 1, count);
                crate::open_in::context(item, path.clone())
            },
        )
        .virtual_rows_version(version);
    scroll(p, "review-filter-scroll", list)
}

/// A row's 28 tall face: the third layer when it's the shown file, else the hover colour while
/// the pointer is over its row or the keyboard is on it, with the focus ring inside its edge.
fn pill(p: &Pal, key: &str, on: bool, start: f32) -> El {
    let face = row().w_full().h(ROW_H).pl(start).pr(8.0).center_y().radius(6.0).focus_ring_for(
        key.to_owned(),
        opencode_ui::focus::WIDTH,
        opencode_ui::focus::INSET,
        opencode_ui::focus::color(p),
    );
    if on { return face.fill(p.layer3) }
    face.fill(Color::TRANSPARENT).group_fill(p.hover)
}

/// The row a pill sits in, with the 6 under it: the tree item a press or the keyboard reaches.
fn slot(pill: El, label: &str, on: bool) -> El {
    col().w_full().h(PITCH).pb(6.0).hover_group().no_focus_ring().label(label.to_owned()).focus_selected(on).child(pill)
}

fn name(p: &Pal, name: &str, on: bool) -> El {
    let ink = if on { crate::palette::token(p.dark, "text-strong").unwrap_or(p.text) } else { p.muted };
    text(opencode_ui::one_line::one_line(name).into_owned()).font(NAME).color(ink).dir(rune::Direction::Ltr).truncate().shrink().min_w(0.0)
}

/// A file's change letter (`.mod`): M, A, D or R in the weak ink.
fn letter(p: &Pal, status: FileStatus) -> El {
    let mark = match status {
        FileStatus::Added => "A",
        FileStatus::Deleted => "D",
        FileStatus::Renamed => "R",
        _ => "M",
    };
    text(mark).font(LETTER).color(p.muted).ml(6.0)
}

/// The plugin's `kinds` mark (`add`, `del`, `mix`) for a file the server didn't describe.
fn kind_status(kind: &str) -> Option<FileStatus> {
    match kind {
        "add" => Some(FileStatus::Added),
        "del" => Some(FileStatus::Deleted),
        "mix" => Some(FileStatus::Modified),
        _ => None,
    }
}

/// The rows' scroller, its thumb over the rows so they keep the column's width.
fn scroll(p: &Pal, key: &str, rows: El) -> El {
    let viewport = col().w_full().grow(1.0).min_h(0.0);
    col().w_full().grow(1.0).min_h(0.0).child(
        opencode_ui::scroller::scroller(key)
            .bar(opencode_ui::scroller::Bar::ScrollView)
            .build::<App>(p, viewport, rows),
    )
}

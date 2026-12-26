//! The `@` list over the composer, as DesktopMentions draws it: the boards' popover
//! ([`board::surface`]), 360 pt wide, its rows in sections under their titles (Attached, Files,
//! Folders, Sessions, Helpers, Skills, then Plugins for what plugins offer). A file or folder row
//! is the board's 16 pt glyph, the name in IBM Plex Mono and, at its end, the folder it is in. The
//! list shows whole rows only: past the commands board's height, or past the room over the
//! composer, it scrolls, and a long folder mounts only the rows near the view. With no rows it
//! says in one line why: the folder is still loading, it couldn't be read, it is empty, or nothing
//! matches. A bare `@` over a folder with nothing to list says why the same way, above the
//! helpers it lists instead.

use std::collections::HashMap;
use std::rc::Rc;

use opencode_ui::palette::Pal;
use opencode_ui::popover::{ViewportWindow, board};
use opencode_ui::style::SESSION as SPEECH_BUBBLE;
use rune::{Cx, El, Icon, TextStyle, Tx, col, el, icon, row, text};
use rune_theme_opencode::icons as ic;

use crate::search::Phase;
use crate::{AttachedItem, Item, Kind, MentionsHost, attachment, index};

/// One status line and the gap under it, above the rows of a bare `@` over a folder with nothing
/// to list.
const STATUS_H: f32 = board::ROW_H + board::GAP_MENU;

/// The boards' file and folder glyphs (`file.svg`, `folder.svg`): a 24 grid, 1.6 strokes.
static FILE: Icon = Icon {
    name: "camp-lists-file",
    view: 24.0,
    body: r#"<path d="M6 3h9l5 5v13H6Z M14 3v6h6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
static FOLDER: Icon = Icon {
    name: "camp-lists-folder",
    view: 24.0,
    body: r#"<path d="M3 6h6l2 3h10v10H3Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};

/// A file or folder's name: IBM Plex Mono 13/20, regular in the lit row too, as the board measures.
const NAME: TextStyle = TextStyle::new(13.0, 400.0).family(rune::Family::Named("IBM Plex Mono, OpenMono")).lh(20.0);
/// The note at a row's end stops here and fades, so the name keeps its room.
const META_MAX: f32 = 160.0;
/// A section's title row: 8 above, a 16 pt line, 4 below.
const TITLE_H: f32 = 28.0;
/// The tallest the rows get before they scroll: the commands board's heading and nine rows.
const MOST_H: f32 = TITLE_H + 9.0 * (board::ROW_H + board::GAP_MENU);
/// Rows kept when the room over the composer is shorter than that.
const LEAST_ROWS: usize = 3;
/// `bottom: 112px`: the list's bottom edge sits 6 pt down over the composer's top edge.
const OVERLAP: f32 = 6.0;
/// A list with more rows than this mounts only the rows near the view.
const WINDOW_AFTER: usize = 24;

/// One part of the list: a section's title, or a row (its index in the items).
#[derive(Clone, Copy)]
enum Part {
    Title(u8),
    Row(usize),
}

impl Part {
    fn height(self) -> f32 {
        match self {
            Part::Title(_) => TITLE_H,
            Part::Row(_) => board::ROW_H,
        }
    }
}

/// The popover over the composer, its left edge on the composer's.
pub fn view<H: MentionsHost + 'static>(s: &H, p: &Pal, cx: &Cx<H>) -> Option<El> {
    let query = s.mention_query()?;
    let composer_w = cx
        .layout_with("composer", |r| if r[2].is_finite() && r[2] > 0.0 { r[2].round().to_bits() } else { 0 })
        .map_or(0.0, f32::from_bits);
    let width = if composer_w > 0.0 { board::W_MENTIONS.min(composer_w) } else { board::W_MENTIONS };
    let items = index::mention_items_shared(s);
    let limit = room().map_or(MOST_H, |room| (room - 2.0 * (board::PAD_MENU + 1.0)).min(MOST_H));
    // One keyed column whatever it holds, so the one line keeps its place while the folder
    // loads (its words change where they stand) and what leaves goes at once, as rows do.
    let body = col().key("mentions-body").w_full().gap(board::GAP_MENU).instant_changes();
    let body = if items.is_empty() {
        body.child(empty_line(s, p, query))
    } else if query.is_empty() && !items.iter().any(index::is_entry) {
        // A bare `@` over a folder with nothing to list: why, then what it lists instead.
        body.child(empty_line(s, p, query)).child(rows(s, p, &items, limit - STATUS_H))
    } else {
        body.child(rows(s, p, &items, limit))
    };
    Some(
        board::surface(p, "mentions", width, board::PAD_MENU, board::GAP_MENU)
            .role("listbox")
            .label(opencode_i18n::t!("rune.composer.mentions"))
            .above("composer", -OVERLAP)
            .anchored_flip(false)
            // A press anywhere on it leaves the composer focused: a blur would close the list
            // under the pointer before its row's press landed.
            .preserve_focus_on_press(true)
            .child(body)
            .on_press(|_: &mut H| {}),
    )
}

/// The height a list over the composer may take: from its bottom edge, 6 pt down the composer,
/// up to 8 pt under the window's top (and its safe area), or 8 pt under the hero of a page that
/// shows one (the camp leader's or a team member's empty page, whose last lines are
/// `empty-line` and `empty-title`), so the list never covers it.
fn room() -> Option<f32> {
    let top = rune::memo::window_layout_with("composer", |r| r[1].round().to_bits()).map(f32::from_bits)?;
    let bottom = |key: &str| rune::memo::window_layout_with(key, |r| (r[1] + r[3]).round().to_bits()).map(f32::from_bits);
    let hero = bottom("empty-line").or_else(|| bottom("empty-title"));
    let ceiling = hero.unwrap_or_else(|| opencode_ui::style::safe_area()[0]) + 8.0;
    Some(top + OVERLAP - ceiling)
}

/// A row's section: the open files and the rest of the files share one.
fn section(item: &Item) -> u8 {
    match index::group(item) {
        1 => 2,
        g => g,
    }
}

/// A section's title, in the words the app already heads these things with elsewhere: the
/// palette's files, the sidebar's folders and sessions, Settings' helpers, skills and plugins.
fn section_title(section: u8) -> &'static str {
    match section {
        0 => opencode_i18n::t!("ui.promptInput.attachmentsSection"),
        3 => opencode_i18n::t!("rune.sidebar.folders"),
        4 => opencode_i18n::t!("sidebar.sessions"),
        5 => opencode_i18n::t!("navigation.setting.subagents.title"),
        6 => opencode_i18n::t!("settings.extensions.tab.skills"),
        7 => opencode_i18n::t!("settings.extensions.tab.plugins"),
        _ => opencode_i18n::t!("palette.group.files"),
    }
}

/// The one line of a list with no rows: the folder is loading, couldn't be read, is empty
/// (a bare `@`), or nothing matches the query.
fn empty_line(s: &dyn MentionsHost, p: &Pal, query: &str) -> El {
    let words = match index::folder_phase(s) {
        Phase::Loading => opencode_i18n::t!("rune.camp.lists.loading"),
        Phase::Failed => opencode_i18n::t!("rune.camp.lists.failed"),
        Phase::Ready if query.is_empty() => opencode_i18n::t!("rune.camp.lists.empty"),
        Phase::Ready => opencode_i18n::t!("ui.promptInput.noMatchingItems"),
    };
    row()
        .key("mentions-empty")
        .role("status")
        .w_full()
        .h(board::ROW_H)
        .px(board::ROW_PAD)
        .center_y()
        .child(text(words).font(board::ROW).color(p.muted).shrink().min_w(0.0).truncate_fade())
}

/// The sections and their rows in a scroll `limit` tall at most that ends on a whole row. Past
/// [`WINDOW_AFTER`] rows only those near the view (and the lit one) are built; each run of the
/// others is one spacer as tall as they are.
fn rows<H: MentionsHost + 'static>(s: &H, p: &Pal, items: &[Item], limit: f32) -> El {
    let active = s.mention_active();
    let attachments = if items.iter().any(|i| i.kind == Kind::Attachment) { s.mention_attachments() } else { Vec::new() };
    let attached: HashMap<&str, &AttachedItem> = attachments.iter().map(|a| (a.id.as_str(), a)).collect();
    let folder = opencode_kit::path::basename(&s.active_directory()).to_owned();
    let mut parts = Vec::with_capacity(items.len() + 6);
    let mut last = None;
    for (idx, item) in items.iter().enumerate() {
        let section = section(item);
        if last != Some(section) {
            parts.push(Part::Title(section));
            last = Some(section);
        }
        parts.push(Part::Row(idx));
    }
    let mut tops = Vec::with_capacity(parts.len());
    let mut y = 0.0;
    for part in &parts {
        tops.push(y);
        y += part.height() + board::GAP_MENU;
    }
    let total = y - board::GAP_MENU;
    let height = shown_height(&parts, &tops, total, limit);
    let window = (items.len() > WINDOW_AFTER && total > height)
        .then(|| ViewportWindow::read("mentions-scroll", "mentions-list", height).clamped(total, height));
    let mut out = Vec::with_capacity(if window.is_some() { 40 } else { parts.len() });
    let mut skipped: Option<(usize, f32)> = None;
    for (part, top) in parts.iter().zip(&tops) {
        let built = match *part {
            Part::Title(section) => Some(board::title(p, section_title(section))),
            Part::Row(idx) => {
                let item = &items[idx];
                let on = active == Some(item.key.as_str());
                (on || window.is_none_or(|w| w.contains(*top, board::ROW_H)))
                    .then(|| mention_row::<H>(p, item, on, &folder, &attached).position_in_set(idx + 1, items.len()))
            }
        };
        if let Some(part_el) = built {
            flush(&mut out, &mut skipped);
            out.push(part_el);
        } else if let Some((_, h)) = &mut skipped {
            *h += board::GAP_MENU + part.height();
        } else {
            skipped = Some((out.len(), part.height()));
        }
    }
    flush(&mut out, &mut skipped);
    let list = col().key("mentions-list").w_full().gap(board::GAP_MENU).children(out);
    let mut viewport = col().w_full().h(height);
    if window.is_some() {
        // Opt out of the GPU's pose-only scroll so crossing a band wakes the view.
        viewport = viewport.on_scroll_offset(|_| {});
    }
    opencode_ui::scroller::scroller("mentions-scroll").build::<H>(p, viewport, list)
}

/// How tall the scroll is: everything when it fits under `limit`, else down to the last row that
/// ends inside it, and never less than the first three rows.
fn shown_height(parts: &[Part], tops: &[f32], total: f32, limit: f32) -> f32 {
    let mut fit = 0.0_f32;
    let mut least = 0.0_f32;
    let mut seen = 0;
    for (part, top) in parts.iter().zip(tops) {
        if let Part::Row(_) = part {
            let end = top + board::ROW_H;
            seen += 1;
            if end <= limit + 0.5 {
                fit = end;
            }
            if seen <= LEAST_ROWS {
                least = end;
            }
        }
    }
    fit.max(least).min(total)
}

/// One spacer for a run of parts that aren't built, as tall as they and the gaps between them.
fn flush(out: &mut Vec<El>, skipped: &mut Option<(usize, f32)>) {
    if let Some((at, h)) = skipped.take() {
        out.push(el().key(format!("mentions-gap-{at}")).w_full().h(h));
    }
}

/// `.oc-opt`: the glyph, the name and the note at the end. A file or folder's name is IBM Plex
/// Mono and its note the folder it is in; a session's note is its folder's name, a skill's, an
/// attachment's or a plugin item's its description. Moving the pointer over a row lights it; a
/// press picks it.
fn mention_row<H: MentionsHost + 'static>(
    p: &Pal,
    item: &Item,
    on: bool,
    folder: &str,
    attached: &HashMap<&str, &AttachedItem>,
) -> El {
    let glyph: Option<&'static Icon> = match item.kind {
        Kind::Attachment => None,
        Kind::Reference if index::is_plugin(item) => Some(&ic::EXTENSIONS),
        Kind::Reference => Some(&FOLDER),
        Kind::File => Some(if index::is_folder(item) { &FOLDER } else { &FILE }),
        Kind::Session => Some(&SPEECH_BUBBLE),
        Kind::Agent => Some(&ic::BRAIN),
        Kind::Skill => Some(&ic::POST_SKILL),
    };
    let lead = match glyph {
        Some(glyph) => icon(glyph, board::ICON).color(p.muted),
        None => attachment::row_icon(p, item.key.strip_prefix("attachment:").and_then(|id| attached.get(id)).copied(), &item.label),
    };
    let path = matches!(item.kind, Kind::File | Kind::Reference) && !index::is_plugin(item);
    let shown = if path {
        item.label.trim_start_matches('@').trim_end_matches(['/', '\\']).to_owned()
    } else {
        rune::text::collapse_whitespace(&item.label).into_owned()
    };
    let name = if path {
        text(shown.clone()).font(NAME).color(p.text).grow(1.0).shrink().min_w(0.0).truncate_fade()
    } else {
        board::words(p, shown.clone(), on)
    };
    let note = if item.kind == Kind::File { folder.to_owned() } else { rune::text::collapse_whitespace(&item.description).into_owned() };
    let meta = (!note.is_empty()).then(|| board::meta(p, note, on).shrink().min_w(0.0).max_w(META_MAX).truncate_fade());
    let hover_key: Rc<str> = Rc::from(item.key.as_str());
    let press_key = Rc::clone(&hover_key);
    board::option(p, ["mention-", item.key.as_str()].concat(), on)
        .role("option")
        .label(shown)
        .focus_selected(on)
        .preserve_focus_on_press(true)
        // Rows land in place as search results arrive rather than sliding.
        .instant_changes()
        .child(lead)
        .child(name)
        .children(meta)
        // The pointer lights a row at once (`onPointerMove`), not through an animated hover fill.
        .on_pointer_move_local(move |s: &mut H, _, tx: &mut Tx| s.suggest_pointed(&hover_key, tx))
        // Picks on release over the row it went down on, and for VoiceOver.
        .on_press(move |s: &mut H, tx: &mut Tx| {
            if s.auto_focus_composer(tx) {
                s.composer_mut().focused = true;
            }
            s.suggest_pick(&press_key, tx);
        })
}

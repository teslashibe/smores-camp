//! The `/` list over the composer, as DesktopCommands draws it: the boards' popover
//! ([`board::surface`]) with the heading "Commands" and one row per command, its `/name` in IBM
//! Plex Mono in an 88 pt column, its title, then its line in the muted ink, and no key hints.
//! The list shows whole rows only: past nine rows, or past the room over the composer, they
//! scroll. Rows read lazily from the shared `Slash::projection`, and a long list mounts only the
//! rows near the view.

use std::rc::Rc;

use opencode_ui::popover::{ViewportWindow, board, composer_search_shell};
use rune::{Cx, El, TextStyle, Tx, col, el, row, text};
use session_view::palette::Pal;

use super::{Item, SlashHost, resolve_matches};
use crate::suggestions::machine::Popover;
use crate::suggestions::popover::pick_suggestion;
use crate::suggestions::{SuggestionsHost, suggest_key, suggest_pointed, suggest_query};

/// `.oc-cmdpop .c`: the `/name` column, at least 88 pt; a longer name widens its own row's
/// column up to [`NAME_MAX`] and fades past it.
const NAME_W: f32 = 88.0;
const NAME_MAX: f32 = 200.0;
const NAME: TextStyle = TextStyle::new(13.0, 400.0).family(rune::Family::Named("IBM Plex Mono, OpenMono")).lh(20.0);
const NAME_ON: TextStyle = TextStyle::new(13.0, 500.0).family(rune::Family::Named("IBM Plex Mono, OpenMono")).lh(20.0);
/// The board shows nine rows; more scroll.
const MOST_ROWS: usize = 9;
/// Rows kept when the room over the composer is shorter than that.
const LEAST_ROWS: usize = 3;
/// `bottom: 112px`: the list's bottom edge sits 6 pt down over the composer's top edge.
const OVERLAP: f32 = 6.0;
/// A list longer than this mounts only the rows near the view.
const WINDOW_AFTER: usize = 24;
/// The heading row: 8 above, a 16 pt line, 4 below.
const TITLE_H: f32 = 28.0;
const PITCH: f32 = board::ROW_H + board::GAP_MENU;

fn item_at<'a>(list: &'a [Item], indices: Option<&[usize]>, idx: usize) -> &'a Item {
    match indices {
        Some(ids) => &list[ids[idx]],
        None => &list[idx],
    }
}

/// The `/` popover over the composer, its left edge on the composer's.
pub fn commands_view<H: SlashHost + SuggestionsHost + 'static>(
    s: &H,
    p: &Pal,
    cx: &Cx<H>,
) -> Option<El> {
    let state = &s.slash_suggest().state;
    let list_state = state.commands()?;
    let query = list_state.query.as_str();
    let active = list_state.active.id();
    let has_search = matches!(state, Popover::CommandMenu(_));
    let composer_w = cx
        .layout_with("composer", |r| if r[2].is_finite() && r[2] > 0.0 { r[2].round().to_bits() } else { 0 })
        .map_or(0.0, f32::from_bits);
    let width = if composer_w > 0.0 { board::W_COMMANDS.min(composer_w) } else { board::W_COMMANDS };
    let (list, indices) = resolve_matches(s, query)?;
    let list_ref = list.as_ref();
    let indices_ref = indices.as_deref();
    let count = indices_ref.map_or(list_ref.len(), |ids| ids.len());
    let label = opencode_i18n::t!("ui.promptInput.commands");
    // The commands menu ("+", then Commands) searches in the boards' field, its placeholder the
    // slash (`editor.tsx:201-211`); a typed `/` filters by the draft's first word.
    let search = has_search.then(|| {
        let active_key = active.and_then(|id| {
            (0..count).map(|idx| item_at(list_ref, indices_ref, idx)).find(|item| item.id == id).map(|item| item.row_key.as_str())
        });
        let field = composer_search_shell(p, &s.slash_suggest().search, label, "/", true, active_key)
            .grow(1.0)
            .min_w(0.0)
            .on_edit(|s: &mut H| &mut s.suggest_mut().search)
            .on_input_change(|s: &mut H, tx: &mut Tx| suggest_query(s, tx))
            .on_input_key(|s: &mut H, ev, tx| suggest_key(s, ev, tx));
        board::search(p, "commands-search", field).preserve_focus_on_press(true)
    });
    let chrome = 2.0 * (board::PAD_MENU + 1.0) + TITLE_H + board::GAP_MENU + if has_search { PITCH } else { 0.0 };
    let shown = visible_rows(count, room().map(|room| room - chrome));
    let body = if count == 0 {
        row()
            .key("commands-empty")
            .role("status")
            .w_full()
            .h(board::ROW_H)
            .px(board::ROW_PAD)
            .center_y()
            .child(text(opencode_i18n::t!("ui.promptInput.noMatchingItems")).font(board::ROW).color(p.muted))
    } else {
        rows::<H>(p, count, shown, |idx| item_at(list_ref, indices_ref, idx), |idx| active == Some(item_at(list_ref, indices_ref, idx).id.as_str()))
    };
    Some(
        board::surface(p, "commands", width, board::PAD_MENU, board::GAP_MENU)
            .role("listbox")
            .label(label)
            .above("composer", -OVERLAP)
            .anchored_flip(false)
            // A press anywhere on it leaves the composer focused: a blur would close the list
            // under the pointer before its row's press landed.
            .preserve_focus_on_press(true)
            .children(search)
            .child(board::title(p, label))
            .child(body)
            .on_press(|_: &mut H| {}),
    )
}

/// How many rows show at once: all of them up to nine, fewer when the room over the composer
/// (`room`, after the frame and the heading) holds fewer whole rows, but never fewer than three.
fn visible_rows(count: usize, room: Option<f32>) -> usize {
    let most = count.min(MOST_ROWS);
    let Some(room) = room else { return most };
    let fit = ((room + board::GAP_MENU) / PITCH).floor().max(0.0) as usize;
    most.min(fit.max(LEAST_ROWS))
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

/// The rows in a scroll `shown` rows tall. Past [`WINDOW_AFTER`] rows only those near the view
/// (and the lit one) are built; each run of the others is one spacer as tall as they are.
fn rows<'a, H: SlashHost + SuggestionsHost + 'static>(
    p: &Pal,
    count: usize,
    shown: usize,
    item: impl Fn(usize) -> &'a Item,
    is_active: impl Fn(usize) -> bool,
) -> El {
    let height = shown as f32 * PITCH - board::GAP_MENU;
    let total = count as f32 * PITCH - board::GAP_MENU;
    let window = (count > WINDOW_AFTER && total > height)
        .then(|| ViewportWindow::read("commands-scroll", "commands-list", height).clamped(total, height));
    let mut out = Vec::with_capacity(if window.is_some() { 32 } else { count });
    let mut skipped: Option<(usize, usize)> = None;
    for idx in 0..count {
        let on = is_active(idx);
        if on || window.is_none_or(|w| w.contains(idx as f32 * PITCH, board::ROW_H)) {
            flush(&mut out, &mut skipped);
            out.push(command_row::<H>(p, item(idx), on).position_in_set(idx + 1, count));
        } else if let Some((_, n)) = &mut skipped {
            *n += 1;
        } else {
            skipped = Some((idx, 1));
        }
    }
    flush(&mut out, &mut skipped);
    let list = col().key("commands-list").w_full().gap(board::GAP_MENU).children(out);
    let mut viewport = col().w_full().h(height);
    if window.is_some() {
        // Opt out of the GPU's pose-only scroll so crossing a band wakes the view.
        viewport = viewport.on_scroll_offset(|_| {});
    }
    opencode_ui::scroller::scroller("commands-scroll").build::<H>(p, viewport, list)
}

/// One spacer for a run of rows that aren't built, as tall as the rows and the gaps between them.
fn flush(out: &mut Vec<El>, skipped: &mut Option<(usize, usize)>) {
    if let Some((first, n)) = skipped.take() {
        out.push(el().key(format!("commands-gap-{first}")).w_full().h(n as f32 * PITCH - board::GAP_MENU));
    }
}

/// `.oc-opt`: the `/name`, the title, then the line, which fades where the row ends. The lit row
/// is all medium weight. Moving the pointer over a row lights it; a press picks it.
fn command_row<H: SlashHost + SuggestionsHost + 'static>(p: &Pal, item: &Item, on: bool) -> El {
    let words = if on { board::ROW_ON } else { board::ROW };
    let hover_id: Rc<str> = Rc::from(item.id.as_str());
    let press_id = Rc::clone(&hover_id);
    let name = row().min_w(NAME_W).max_w(NAME_MAX).child(
        text(item.label.clone()).font(if on { NAME_ON } else { NAME }).color(p.text).shrink().min_w(0.0).truncate_fade(),
    );
    // A title that is just the name (a server command's is: `/goal  goal`) and a line that only
    // repeats either (`/mcp`: "Toggle MCPs" twice) say nothing more, so they're left out. A title
    // that only capitalises the name (`/undo  Undo`) is the board's, so it stays.
    let repeats = |again: &str| [item.name.as_str(), item.title.as_str()].iter().any(|said| again.trim().eq_ignore_ascii_case(said.trim()));
    let titled = !item.title.trim().is_empty() && item.title.trim() != item.name.trim();
    let title = titled.then(|| text(rune::text::collapse_whitespace(&item.title).into_owned()).font(words).color(p.text).shrink().min_w(0.0).truncate_fade());
    let line = (!item.description.trim().is_empty() && !repeats(&item.description))
        .then(|| text(item.description.clone()).font(words).color(p.muted).grow(1.0).shrink().min_w(0.0).truncate_fade());
    let label = if titled { [item.label.as_str(), " ", item.title.as_str()].concat() } else { item.label.clone() };
    board::option(p, item.row_key.clone(), on)
        .role("option")
        .label(label)
        .focus_selected(on)
        .preserve_focus_on_press(true)
        // Rows refilter as the query changes; they land in place rather than sliding.
        .instant_changes()
        .child(name)
        .children(title)
        .children(line)
        // The pointer lights a row at once (`onPointerMove`), not through an animated hover fill.
        .on_pointer_move_local(move |s: &mut H, _, tx: &mut Tx| suggest_pointed(s, &hover_id, tx))
        // Picks on release over the row it went down on, and for VoiceOver.
        .on_press(move |s: &mut H, tx: &mut Tx| pick_suggestion(s, &press_id, tx))
}

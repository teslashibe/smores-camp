//! The grid's painted overlays: finished-command marks in the margin, the phase-locked cursor,
//! hovered link underlines, and the input method's composition.

use rune::{El, LineCap, Shape, Span, TextStyle, canvas, el, rich, text};
use opencode_ui::palette::Pal;
use opencode_ui::virtual_key::with_u64_key;
use terminal::{CellFlags, CursorShape, RenderedCell, TerminalRow, TerminalSnapshot};

use super::PAD_X;
use super::hover_cache::{self, HoverSpans};
use super::rows::cell_fg_color;
use crate::{HoverLink, input};

/// Finished commands (the shell's OSC 133 marks): a dot in the margin beside each one's prompt,
/// the success colour for exit 0 and the danger colour for any other, saying how it ended.
/// Coordinates are relative to the `PAD_Y`-offset marks container (`terminal-marks-region` or
/// `terminal-marks-a11y`).
pub(super) fn render_marks<'a>(
    p: &'a Pal,
    snap: &'a TerminalSnapshot,
    cell_h: f32,
) -> impl Iterator<Item = El> + 'a {
    let dot = 6.0;
    snap.marks.iter().map(move |&(row, mark)| {
        let took = took(mark.ms);
        let (color, said) = match mark.exit {
            Some(0) => (p.success, opencode_i18n::t!("rune.terminal.mark.ok", duration = took)),
            Some(code) => (p.danger, opencode_i18n::t!("rune.terminal.mark.failed", code = code.to_string(), duration = took)),
            None => (p.muted, opencode_i18n::t!("rune.terminal.mark.finished", duration = took)),
        };
        with_u64_key("terminal-mark-", u64::from(row), |k| el().key(k))
            .absolute((PAD_X - dot) / 2.0, f32::from(row) * cell_h + (cell_h - dot) / 2.0)
            .size(dot, dot)
            .radius(dot / 2.0)
            .fill(color)
            .role("image")
            .label(said.clone())
            .help(said)
    })
}

/// A command's run time as the mark says it: `340 ms`, `2.4 s`, `3 min 5 s`.
fn took(ms: u32) -> String {
    match ms {
        0..1_000 => format!("{ms} ms"),
        1_000..60_000 => format!("{:.1} s", f64::from(ms) / 1_000.0),
        _ => format!("{} min {} s", ms / 60_000, ms / 1_000 % 60),
    }
}

/// The cursor on its cell. A focused block is the design's (`.oc-term .cur`): solid in the
/// cursor's colour, as wide as its cells rounded to whole points, with the character under it in
/// the background's colour; it stays mounted, see-through, while its blink is off. A bar, an
/// underline and an unfocused screen's hollow block are drawn as vectors. On either half of a
/// wide character every shape covers both its cells from the first, as Ghostty draws it.
pub(super) fn render_cursor(
    p: &Pal,
    snap: &TerminalSnapshot,
    (cell_w, cell_h): (f32, f32),
    style: TextStyle,
    focused: bool,
    lit: bool,
) -> El {
    let row = snap.screen_rows.get(usize::from(snap.cursor.row));
    let col = if snap.cursor.wide_tail { snap.cursor.col.saturating_sub(1) } else { snap.cursor.col };
    let cell = row.and_then(|r| r.cells.get(usize::from(col)));
    let cells = if snap.cursor.wide_tail { 2 } else { cell.map_or(1, |c| c.width.clamp(1, 2)) };
    let x = f32::from(col) * cell_w;
    let y = f32::from(snap.cursor.row) * cell_h;
    let cur_w = f32::from(cells) * cell_w;
    let color = snap.cursor_color.to_rune();

    if focused && snap.cursor.shape == CursorShape::Block {
        let under = row.zip(cell).filter(|_| lit).and_then(|(row, cell)| under_cursor(row, cell, style));
        return el()
            .key("terminal-cursor")
            // The caret a reader follows is the screen's text selection; this draws it.
            .a11y_hidden()
            .absolute(x, y)
            .size(cur_w.round(), cell_h)
            .fill(if lit { color } else { color.alpha(0.0) })
            // The character drawn again over the block stays inside it, so a glyph that reaches
            // past its cells never paints over its neighbour.
            .clip_soft(0.0)
            .children(under.map(|(ch, st)| text(ch).font(st).color(snap.bg.to_rune())))
            .instant_changes()
            .transition(rune::Transition::none())
            .inert();
    }
    let mut shape = Shape::new();
    if !focused || snap.cursor.shape == CursorShape::HollowBlock {
        if !focused || lit {
            let stroke = p.text.alpha(0.75);
            shape = shape.stroke_with(
                vec![
                    [0.5, 0.5],
                    [cur_w - 0.5, 0.5],
                    [cur_w - 0.5, cell_h - 0.5],
                    [0.5, cell_h - 0.5],
                ],
                true,
                1.0,
                LineCap::Butt,
                stroke,
            );
        }
    } else if lit {
        match snap.cursor.shape {
            CursorShape::Bar => {
                shape = shape.fill(
                    vec![[0.0, 0.0], [2.0, 0.0], [2.0, cell_h], [0.0, cell_h]],
                    color,
                );
            }
            CursorShape::Underline => {
                let uy = (cell_h - 2.0).max(0.0);
                shape = shape.fill(
                    vec![[0.0, uy], [cur_w, uy], [cur_w, cell_h], [0.0, cell_h]],
                    color,
                );
            }
            // A focused block is the solid box above; a hollow one took the first branch.
            CursorShape::Block | CursorShape::HollowBlock => {}
        }
    }

    canvas(shape)
        .key("terminal-cursor")
        // The caret a reader follows is the screen's text selection; this draws it.
        .a11y_hidden()
        .absolute(x, y)
        .size(cur_w, cell_h)
        .instant_changes()
        .transition(rune::Transition::none())
        .inert()
}

/// The character in the cursor's cell (a wide one's first) and the style the grid draws it in;
/// `None` on a blank cell.
fn under_cursor(row: &TerminalRow, cell: &RenderedCell, style: TextStyle) -> Option<(String, TextStyle)> {
    let ch = row.cell_string(cell);
    if ch.trim().is_empty() || cell.flags.contains(CellFlags::INVISIBLE) {
        return None;
    }
    let mut st = style;
    if cell.flags.contains(CellFlags::BOLD) {
        st.weight = 700.0;
    }
    st.italic = cell.flags.contains(CellFlags::ITALIC);
    Some((ch, st))
}

/// The composition over the cells from the cursor on, on the terminal's background so the cells
/// under it don't show through, underlined as marked text is, with a caret where the input
/// method puts it.
pub(super) fn render_preedit(
    pre: &input::Preedit,
    snap: &TerminalSnapshot,
    x: f32,
    y: f32,
    cell_h: f32,
    style: TextStyle,
) -> El {
    let fg = snap.fg.to_rune();
    let caret = pre.cursor.map(|(start, _)| rune::text::advance(pre.text.get(..start).unwrap_or(&pre.text), style));
    let mut span = Span::new(0, pre.text.len()).color(fg);
    span.underline = Some(fg);
    el().key("terminal-preedit")
        .absolute(x, y)
        .h(cell_h)
        .fill(snap.bg.to_rune())
        .inert()
        .child(rich(pre.text.clone(), vec![span]).font(style))
        .children(caret.map(|cx| el().key("terminal-preedit-caret").absolute(cx, 0.0).size(1.0, cell_h).fill(snap.cursor_color.to_rune())))
}

/// Resolves the hovered link spans (via the row-identity `HoverSpanCache`) and whether the
/// viewport should show `Cursor::Pointer`, keeping both link underline painting and follow-cursor
/// updates inside the retained screen island with zero link scans or heap allocations on hits.
pub(super) fn hovered_link_state(
    ws_key: &str,
    tab_id: &str,
    snap: &TerminalSnapshot,
    hover: HoverLink,
) -> (HoverSpans, bool) {
    if snap.mouse_tracking {
        return (HoverSpans::Empty, false);
    }
    match hover {
        HoverLink::None => (HoverSpans::Empty, false),
        HoverLink::Plain { col, row } => (hover_cache::span(ws_key, tab_id, snap, col, row), false),
        HoverLink::Followable { col, row } => {
            let spans = hover_cache::span(ws_key, tab_id, snap, col, row);
            let follows = !spans.is_empty();
            (spans, follows)
        }
    }
}

/// The link under the pointer, underlined in its own colour (Windows Terminal and Ghostty do).
pub(super) fn render_hovered_links<'a>(
    p: &'a Pal,
    snap: &'a TerminalSnapshot,
    hovered: &'a [(u16, u16, u16)],
    cell_w: f32,
    cell_h: f32,
) -> impl Iterator<Item = El> + 'a {
    hovered.iter().map(move |&(r, a, b)| {
        let color = snap
            .screen_rows
            .get(usize::from(r))
            .and_then(|row| row.cells.get(usize::from(a)))
            .map_or(p.text, cell_fg_color);
        let y = f32::from(r + 1) * cell_h - 2.0;
        with_u64_key("terminal-link-", u64::from(r), |k| el().key(k))
            .absolute(f32::from(a) * cell_w, y)
            .size(f32::from(b - a) * cell_w, 1.0)
            .fill(color)
            .inert()
    })
}

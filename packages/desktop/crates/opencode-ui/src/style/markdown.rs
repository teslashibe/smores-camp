//! The timeline's Markdown looks: a reply's ([`markdown_style`]), a prompt bubble's
//! ([`user_markdown_style`]), and the table and task-box looks both share.

use rune::{Color, TextStyle};
use rune_kit::MarkdownStyle;

use super::{CODE, bubble_font, bubble_headings, md_font, md_headings, readable_weight};
use crate::palette::Pal;

/// The timeline's Markdown look, its body text in `color`, its diagrams at most `width` points
/// wide (the column they sit in: wider ones lay out top-down or draw smaller).
///
/// Every value is Desktop's `markdown.css`: links with no underline until hovered, inline code
/// at the text's size in the medium weight, code blocks on `background-stronger` coloured by
/// the theme's `syntax-*` (shell commands plain on `layer-02`), a hairline rule, outside list
/// markers, the browser's disabled checkboxes, the Console's data table, and quotes in muted text
/// 8 pt past a hairline rule (`markdown.css:258-265`).
/// Selected text, and a quote's source while its comment is written, takes the timeline's
/// selection colour (`quote-highlight.css`).
pub fn markdown_style(p: &Pal, color: Color, width: f32) -> MarkdownStyle {
    let k = &crate::palette::kit(p);
    let readable = p.readable;
    let [h1, h2, h3, h4] = md_headings();
    let md = MarkdownStyle::from_kit(k)
        .text(color)
        .muted(p.muted)
        .link(p.accent)
        .link_underline(Color::TRANSPARENT)
        .link_hover(p.accent_hover)
        .inline_code_bg(p.inline_code_bg)
        .inline_code_font(if readable { 0.92 } else { 1.0 }, if readable { 400.0 } else { 500.0 })
        .inline_code_pad(if readable { 3.5 } else { 4.0 })
        .code_block(p.code_bg, p.border)
        // Kit's default code margins are Desktop's: 12 over a block, 24 under it, so two blocks in a
        // row stand 24 apart (`markdown.css:486-488`, `pre { margin: 12px 0 24px }`).
        // Code no token colours: Pierre's `editor.foreground`, the v1 `text-base`.
        .code_block_text(p.syntax.parameter)
        // A fence no highlighter colours takes `.highlights`' muted text (`markdown.css:276`).
        .plain_code_text(p.muted)
        .shell_code(p.code_bg, p.border_muted, p.text)
        // `border-inline-start: 0.5px solid border-base`, `padding-inline-start: 0.5rem`, `text-muted`.
        .quote(p.border, 0.5, 8.0, p.muted)
        // A `---` divider: a 0.5 pt hairline in the subtlest border, 20 pt either side, so a
        // heading after it keeps its own top margin (collapsed to the larger of the two).
        .rule(p.border_muted)
        .rule_margin(20.0, 20.0)
        .body_font(md_font(p.dark))
        .heading_font(1, h1)
        .heading_font(2, h2)
        .heading_font(3, h3)
        .heading_font(4, h4);
    let md = apply_task_checkbox(md.list(32.0, 8.0).list_markers_outside(true).list_nested_indent(16.0, 28.0), p, 12.0)
        // Wide tables and code scroll sideways (`overflow: auto`): code at a hard edge with
        // its bar hidden, a table with `scrollbar.css`'s 4 pt transparent-track overlay thumb.
        .text_width(width)
        .wide_fade(0.0)
        .table_scroll_bar(p.border_muted, p.q.border_strong);
    let md = apply_table_look(md, p, k)
        .link_icons(14.0, 4.0)
        .code_block_font(CODE)
        .selection(p.timeline_selection)
        .diagram_max_width(width)
        // A wide diagram shrinks only as far as its text stays readable (11 pt labels to about
        // 8.5 pt); wider than that it scrolls sideways in the column (session-view's
        // `diagram::frame`), and it still opens full size to be read whole.
        .diagram_min_scale(DIAGRAM_MIN_SCALE)
        .syntax_theme(p.syntax.syntax(rune_kit::syntax::SyntaxTheme::from_kit(k), p.diff_add, p.diff_del));
    if readable {
        md.strong_weight(600.0)
            .prose_width(width.min(560.0))
            .table_font(TextStyle::new(13.5, readable_weight(p.dark)).lh(20.5).tracking(0.03).features("'cv05' 1"))
    } else {
        md
    }
}

/// Shared spacing metrics for [`user_markdown_style`] and `session_view::user_markdown` height math.
pub struct UserMdLayout {
    pub para: (f32, f32), pub headings: [(f32, f32); 4], pub list: (f32, f32), pub list_nested: (f32, f32),
    pub list_margin: (f32, f32), pub block_margin: (f32, f32), pub code_pad: (f32, f32), pub rule: (f32, f32), pub image: (f32, f32),
}
pub const USER_MD: UserMdLayout = UserMdLayout {
    para: (0.0, 8.0), headings: [(12.0, 4.0), (10.0, 4.0), (8.0, 3.0), (8.0, 2.0)], list: (20.0, 3.0),
    list_nested: (14.0, 22.0), list_margin: (4.0, 8.0), block_margin: (6.0, 8.0), code_pad: (10.0, 8.0), rule: (10.0, 10.0), image: (8.0, 8.0),
};
/// Compact Markdown style for user message bubbles (`p.layer2` / pending `p.layer1`).
pub fn user_markdown_style(p: &Pal, color: Color, width: f32) -> MarkdownStyle {
    let [h1, h2, h3, h4] = bubble_headings();
    let code_span_bg = p.text.alpha(if p.forced { 0.16 } else if p.dark { 0.11 } else { 0.085 });
    let m = USER_MD;
    let md = markdown_style(p, color, width)
        .body_font(bubble_font(p.dark))
        .heading_font(1, h1).heading_font(2, h2).heading_font(3, h3).heading_font(4, h4)
        .inline_code_bg(code_span_bg)
        .paragraph_margin(m.para.0, m.para.1)
        .heading_margin(1, m.headings[0].0, m.headings[0].1)
        .heading_margin(2, m.headings[1].0, m.headings[1].1)
        .heading_margin(3, m.headings[2].0, m.headings[2].1)
        .heading_margin(4, m.headings[3].0, m.headings[3].1)
        .list(m.list.0, m.list.1)
        .list_nested_indent(m.list_nested.0, m.list_nested.1)
        .list_margin(m.list_margin.0, m.list_margin.1);
    apply_task_checkbox(md, p, 1.0)
        .quote_margin(m.block_margin.0, m.block_margin.1)
        .code_margin(m.block_margin.0, m.block_margin.1)
        .code_block_padding(m.code_pad.0, m.code_pad.1)
        .table_margin(m.block_margin.0, m.block_margin.1)
        .rule_margin(m.rule.0, m.rule.1)
        .image_margin(m.image.0, m.image.1)
}

/// Configures Markdown tables for the active [`crate::readability::TableLook`].
///
/// The default (`ConsoleV2`) keeps OpenCode's tactile `layer_01` Console tray
/// (`packages/session-ui/src/components/markdown.css`) while removing the double parallel outer
/// border (fill contrast defines the 3 pt bezel; one crisp 0.5 pt inner ring frames the concentric
/// `bg_base` body card), keeping 18 pt wrapped leading, sharing a squeezed table's width by
/// [`crate::readability::TableColumns`], letting narrow tables hug their content, respecting
/// column alignment, fading scrolling edges softly (`56 pt`), and leaving row hover off for
/// read-only text.
fn apply_table_look(md: MarkdownStyle, p: &Pal, k: &rune_kit::Kit) -> MarkdownStyle {
    use crate::readability::{TableColumns, TableLook};
    let body_font = TextStyle { weight: 400.0, tracking: 0.0, ..k.ty.ui_compact }.lh(18.0);
    let hug = crate::readability::table_hug();
    let fade = crate::readability::table_fade().points();
    let shrink = match crate::readability::table_columns() {
        TableColumns::Proportional => rune_kit::TableShrink::Proportional,
        TableColumns::WidestFirst => rune_kit::TableShrink::WidestFirst,
    };
    let shared = |md: MarkdownStyle, header_pad_y: f32| {
        md.table_rules(p.border_muted).table_header_text(p.muted).table_header_pad(12.0, header_pad_y)
            .table_cell_padding(12.0, 9.0).table_font(body_font).table_tabular_figures(true)
            .table_shrink(shrink).table_margin(16.0, 16.0).table_fade(fade)
    };
    let editorial = |md: MarkdownStyle, header_pad_y: f32| {
        shared(md, header_pad_y).table_header_weight(520.0).table_full_width(!hug).table_column_align(true).table_row_hover(None)
    };
    match crate::readability::table_look() {
        TableLook::ConsoleV2 => {
            // Under forced-colors (`p.forced`), `layer_01` and `bg_base` share the same window
            // fill, so keep solid theme `border` rings to preserve contrast.
            let (outer_ring, inner_ring, inner_drop) = if p.forced {
                (p.border, p.border, Color::TRANSPARENT)
            } else {
                (
                    if p.dark { Color::TRANSPARENT } else { p.text.alpha(0.04) },
                    p.text.alpha(if p.dark { 0.13 } else { 0.11 }),
                    Color::BLACK.alpha(if p.dark { 0.34 } else { 0.06 }),
                )
            };
            let shadows = [
                rune::Shadow { y: 1.0, blur: 3.0, color: inner_drop, ..rune::Shadow::default() },
                Pal::ring_out(inner_ring),
            ];
            // Concentric inside rune-kit's 6 pt frame radius (`6.0 - 3.0 = 3.0`).
            editorial(md.table_frame(p.layer1, outer_ring, 3.0).table_body(p.bg_base, 3.0, &shadows), 7.0)
        }
        TableLook::TonalTray => {
            let (tray, card) = if p.dark {
                (crate::palette::over(p.bg_base, p.text, 0.06), crate::palette::over(p.bg_base, Color::BLACK, 0.22))
            } else {
                (crate::palette::over(p.bg_base, p.text, 0.05), p.bg_base)
            };
            let forced_ring = [Pal::ring_out(p.border)];
            let (outer_ring, shadows): (Color, &[rune::Shadow]) = if p.forced { (p.border, &forced_ring) } else { (Color::TRANSPARENT, &[]) };
            editorial(md.table_frame(tray, outer_ring, 3.0).table_body(card, 3.0, shadows), 7.0)
        }
        TableLook::Hairline => editorial(md.table_outline(None).table_header_fill(Color::TRANSPARENT).table_header_rule(p.border).table_flush_left(true), 8.0),
        TableLook::LegacyTray => md.table_card(k).table_header_text(p.muted).table_header_weight(500.0).table_column_align(false).table_fade(0.0),
        // Keep `Flat` full-width until upstream `anomalyco/rune#4488` shrinks ringed outline frames.
        TableLook::Flat => shared(md.table_frame(p.bg_base, p.border_muted, 0.5).table_header_fill(p.text.alpha(if p.dark { 0.03 } else { 0.02 })), 8.0)
            .table_full_width(true).table_header_weight(500.0).table_column_align(false),
    }
}

/// The least a diagram in a reply shrinks to fit the column: below it labels get too small to
/// read, so the card scrolls sideways instead.
pub const DIAGRAM_MIN_SCALE: f32 = 0.78;

// A task item's checkbox is the browser's own, disabled (`<input type="checkbox" disabled>`):
// Chromium's grey fill and white tick when checked, a pale box in a grey outline when not.
fn apply_task_checkbox(md: MarkdownStyle, p: &Pal, gap: f32) -> MarkdownStyle {
    let hex = |s: &str, or: Color| rune::color::hex(s).unwrap_or(or);
    let checked = hex(if p.dark { "#757575" } else { "#d2d2d2" }, p.layer2);
    let unchecked = hex(if p.dark { "#3b3b3b" } else { "#f9f9f9" }, p.layer2);
    let mark = hex(if p.dark { "#3b3b3b" } else { "#ffffff" }, p.text);
    let border = hex(if p.dark { "#626262" } else { "#d1d1d1" }, p.border);
    md.task_checkbox(13.0, 2.0, gap, Some(4.0), checked, mark, unchecked, border)
}

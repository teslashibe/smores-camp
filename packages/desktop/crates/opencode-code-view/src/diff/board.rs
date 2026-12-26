//! DesktopReview's diff body (`.oc-diff-b`): one file's lines on 22 pt rows in a 36 | 36 | code
//! grid, each removed line just above the line that replaced it, and changed code on its tint
//! with a 2 pt bar at its left (`.oc-dl .c.add` / `.c.del`), in plain ink with no syntax colour.

use std::ops::Range;
use std::rc::Rc;

use opencode_ui::palette::{Pal, kit};
use opencode_ui::style::{UI, UI_SMALL};
use rune::{El, GrowthSpec, ScrollSpec, Shadow, TextStyle, Tx, col, el, memo, row, text};
use rune_kit::ScrollBar as _;
use rune_kit::diff::{DiffRowKind, DiffRowMeta, FileDiff, FileStatus, LineKind, LineRef, Mark, Side};

use super::state::DiffDocState;
use crate::notes::LineNotes;

type Get<S> = Rc<dyn Fn(&S) -> &DiffDocState>;
type GetMut<S> = Rc<dyn Fn(&mut S) -> &mut DiffDocState>;
type Fetch<S> = Rc<dyn Fn(&mut S, usize)>;

/// `.oc-dl`'s rows (`.oc-diff-b`'s `12px/22px`).
const ROW_H: f32 = 22.0;
/// Each line number's column (`grid-template-columns: 36px 36px 1fr`).
const NUM_W: f32 = 36.0;
/// Unchanged code and every line number: 12 pt mono on 22 pt lines.
const PLAIN: TextStyle = TextStyle::new(12.0, 400.0).mono().lh(ROW_H);
/// Changed code: `.add` / `.del` also set `500 12px/16px`, so it sits at the top of its row.
const CHANGED: TextStyle = TextStyle::new(12.0, 500.0).mono().lh(16.0);

/// One file of a [`DiffDocState`] drawn as DesktopReview draws `pricing.html`.
pub struct BoardDiff<S> {
    key: String,
    path: String,
    get: Get<S>,
    get_mut: GetMut<S>,
    notes: Option<Rc<dyn LineNotes<S>>>,
    fetch: Option<Fetch<S>>,
}

impl<S: 'static> BoardDiff<S> {
    pub fn new(
        key: impl Into<String>,
        path: impl Into<String>,
        get: impl Fn(&S) -> &DiffDocState + 'static,
        get_mut: impl Fn(&mut S) -> &mut DiffDocState + 'static,
    ) -> Self {
        Self { key: key.into(), path: path.into(), get: Rc::new(get), get_mut: Rc::new(get_mut), notes: None, fetch: None }
    }

    /// Line comments: the `+` under the pointer and saved comments under their lines.
    pub fn notes(mut self, notes: Rc<dyn LineNotes<S>>) -> Self {
        self.notes = Some(notes);
        self
    }

    /// Asks for file `f`'s whole text when showing more of its unchanged lines needs it.
    pub fn on_fetch_text(mut self, f: impl Fn(&mut S, usize) + 'static) -> Self {
        self.fetch = Some(Rc::new(f));
        self
    }

    pub fn build(self, s: &S, p: &Pal) -> El {
        let doc = (self.get)(s);
        let Some(file) = doc.file_index(&self.path) else { return el().key(self.key) };
        let (order, last) = display_order(doc, file);
        let order: Rc<[u32]> = order.into();
        // The board's 36 holds three digits; a longer file's numbers widen both columns to fit.
        let digits = last.max(1).ilog10() + 1;
        let num_w = NUM_W.max((rune::text::measure(&"0".repeat(digits as usize), &[], PLAIN, None).0 + 14.0).ceil());
        let version = (doc.keys_rev(), file, order.len(), num_w.to_bits());
        let label = opencode_i18n::t!("rune.camp.review.fileLabel", path = self.path.as_str());
        let (pal, keys, built) = (*p, order.clone(), order.clone());
        let (get_key, get_row) = (self.get.clone(), self.get.clone());
        let lines = Rc::new(Lines { path: self.path, file, num_w, get_mut: self.get_mut, notes: self.notes, fetch: self.fetch });
        let rows = col()
            .key("rows")
            .w_full()
            .growth(GrowthSpec::default())
            .selection_group(true)
            .role("table")
            .label(label)
            .virtual_rows_key_with(
                order.len(),
                ROW_H,
                move |s: &S, i, emit: &mut dyn FnMut(&str)| {
                    let mut buf = [0u8; 32];
                    emit(row_key((get_key)(s), i, keys.get(i).copied(), &mut buf));
                },
                move |s: &S, i| built.get(i).map_or_else(el, |&r| lines.row(s, (get_row)(s), &pal, i, r as usize)),
            )
            .virtual_rows_version(version);
        // `.oc-diff-b`'s 4 pt above and below scroll with the rows. Code reads left to right in
        // every language: the numbers stay at the left and each line keeps its order.
        col()
            .key(format!("{}.f{file}", self.key))
            .dir(rune::Direction::Ltr)
            .w_full()
            .grow(1.0)
            .min_h(0.0)
            .scroll(ScrollSpec { stick_bottom: false })
            .child(col().key("pad").w_full().pt(4.0).pb(4.0).child(rows))
            .scroll_bar_styled(crate::scroll_bar(p))
    }
}

/// What every row of one file needs, shared by the rows the list builds.
struct Lines<S> {
    path: String,
    file: usize,
    /// Each line number's column: [`NUM_W`], or wider for four digits and more.
    num_w: f32,
    get_mut: GetMut<S>,
    notes: Option<Rc<dyn LineNotes<S>>>,
    fetch: Option<Fetch<S>>,
}

impl<S: 'static> Lines<S> {
    fn row(&self, s: &S, doc: &DiffDocState, p: &Pal, i: usize, r: usize) -> El {
        let Some(meta) = doc.row_meta(r).filter(|m| m.file == self.file) else { return el() };
        let mut buf = [0u8; 32];
        let key = row_key(doc, i, Some(r as u32), &mut buf).to_owned();
        let look = (p.dark, p.theme, opencode_i18n::locale().id(), doc.rev(), self.num_w.to_bits());
        match meta.kind {
            DiffRowKind::FileHeader => el(),
            DiffRowKind::FileNote => memo(key.as_str(), look, || note(p, doc.files().get(self.file))),
            DiffRowKind::Gap(gap) => {
                let hidden = doc.hidden(self.file, gap).unwrap_or(0);
                memo(key.as_str(), (look, hidden), || self.gap(p, gap, hidden))
            }
            DiffRowKind::Line => {
                let (side, n) = match (meta.old_line, meta.new_line) {
                    (Some(o), None) => (Side::Old, Some(o)),
                    (_, n) => (Side::New, n),
                };
                let notes = self.notes.as_ref().map(|nc| (nc.version(s, &self.path), nc.plus_quiet_on(s, &self.path)));
                // Find's matches on this line (Cmd+F), the current one marked.
                let found: Vec<(Range<usize>, bool)> = n.map_or_else(Vec::new, |ln| {
                    doc.find_marks(self.file, LineRef::new(side, ln)).into_iter().map(|(r, m)| (r, m == Mark::Active)).collect()
                });
                memo(key.as_str(), (look, notes, found.clone()), || self.line(s, doc, p, meta, (side, n), &found))
            }
        }
    }

    fn line(&self, s: &S, doc: &DiffDocState, p: &Pal, meta: DiffRowMeta, (side, n): (Side, Option<u32>), found: &[(Range<usize>, bool)]) -> El {
        let (kind, words, _, no_newline) = super::view::resolve_unified_line(doc, meta, side, n);
        let tint = match kind {
            LineKind::Added => Some(p.v2.success),
            LineKind::Removed => Some(p.v2.danger),
            LineKind::Context => None,
        };
        let shown = if words.contains('\t') { crate::expand_tabs(words, Vec::new()).0 } else { words.to_owned() };
        let font = if tint.is_some() { CHANGED } else { PLAIN };
        let colors = (!found.is_empty()).then(|| kit(p).find_highlight_colors());
        let marks = colors.map_or_else(Vec::new, |c| {
            found
                .iter()
                .filter_map(|(r, current)| {
                    // A tab drawn as spaces moves the bytes after it.
                    let span = rune::Span::new(r.start, r.end);
                    let shifted = crate::expand_tabs(words, vec![span]).1.into_iter().next()?;
                    Some(c.highlight(shifted.start as usize..shifted.end as usize, *current))
                })
                .collect()
        });
        let mut code = row()
            .key("code")
            .grow(1.0)
            .min_w(0.0)
            .h(ROW_H)
            .pl(8.0)
            .gap(8.0)
            .items_start()
            .child(
                text(shown).key("text").font(font).color(p.text).single_line().shrink().min_w(0.0).truncate().selectable(true).text_highlights(marks),
            )
            .children(no_newline.then(|| text(opencode_i18n::t!("rune.diff.noNewline")).key("eof").font(PLAIN).color(p.faint).single_line()));
        if let Some(t) = tint {
            code = code.fill(t.bg).box_shadow(Shadow { x: 2.0, color: t.fg, inset: true, ..Shadow::default() });
        }
        let said = match (kind, n) {
            (LineKind::Added, Some(n)) => opencode_i18n::t!("rune.a11y.diff.added", line = n, code = words.trim()),
            (LineKind::Removed, Some(n)) => opencode_i18n::t!("rune.a11y.diff.removed", line = n, code = words.trim()),
            (_, n) => opencode_i18n::t!("rune.a11y.diff.line", line = n.unwrap_or(0), code = words.trim()),
        };
        let mut line = row()
            .key("line")
            .w_full()
            .h(ROW_H)
            .items_start()
            .role("row")
            .label(said)
            .child(number(p, "old", self.num_w, meta.old_line))
            .child(number(p, "new", self.num_w, meta.new_line))
            .child(code);
        let Some(nc) = &self.notes else { return line };
        if let Some(ln) = n
            && !nc.plus_quiet_on(s, &self.path)
        {
            let (nc, path) = (nc.clone(), self.path.clone());
            let label = format!("{}: {path}:{ln}", opencode_i18n::t!("ui.lineComment.add"));
            line = line.hover_group().child(crate::notes::plus_button(p, 2.0 * self.num_w, &label, move |s: &mut S, tx: &mut Tx| {
                nc.plus(s, &path, Some(side), ln, tx)
            }));
        }
        let saved: Vec<El> = meta
            .old_line
            .into_iter()
            .flat_map(|o| nc.annotations(s, p, &self.path, Side::Old, o))
            .chain(meta.new_line.into_iter().flat_map(|n| nc.annotations(s, p, &self.path, Side::New, n)))
            .collect();
        if saved.is_empty() {
            return line;
        }
        col().w_full().child(line).child(crate::notes::annotation_row(p, 2.0 * self.num_w, saved))
    }

    /// Unchanged lines the diff leaves out, between two runs of changes: pressing shows some.
    /// Its words are the full diff's for the same row.
    fn gap(&self, p: &Pal, gap: usize, hidden: u32) -> El {
        let said = opencode_i18n::t!("rune.diff.showHidden", count = hidden);
        let (f, get_mut, fetch) = (self.file, self.get_mut.clone(), self.fetch.clone());
        row()
            .w_full()
            .h(ROW_H)
            .pl(2.0 * self.num_w + 8.0)
            .center_y()
            .role("button")
            .label(said.clone())
            .hover(p.hover)
            .child(text(said).font(UI_SMALL.lh(ROW_H)).color(p.faint).single_line())
            .on_press(move |s: &mut S, tx: &mut Tx| {
                tx.instant();
                if (get_mut)(s).state.request_expand_around(f, gap)
                    && let Some(fetch) = &fetch
                {
                    fetch(s, f);
                }
            })
    }
}

/// A line number, right-aligned 10 in from its column's end (`.oc-dl .n`).
fn number(p: &Pal, key: &'static str, w: f32, n: Option<u32>) -> El {
    row()
        .key(key)
        .w(w)
        .h(ROW_H)
        .pr(10.0)
        .justify_end()
        .children(n.map(|n| text(n.to_string()).font(PLAIN).color(p.faint).single_line()))
}

/// Why a file has no lines to show: binary, moved, its mode changed, empty, or unchanged.
fn note(p: &Pal, file: Option<&FileDiff>) -> El {
    let said = file.map_or("", |f| {
        if f.binary {
            opencode_i18n::t!("rune.diff.binary")
        } else if matches!(f.status, FileStatus::Renamed | FileStatus::Copied) {
            opencode_i18n::t!("rune.diff.moved")
        } else if f.old_mode != f.new_mode {
            opencode_i18n::t!("rune.diff.modeChanged")
        } else if matches!(f.status, FileStatus::Added | FileStatus::Deleted) {
            opencode_i18n::t!("rune.diff.empty")
        } else {
            opencode_i18n::t!("plugin.review.noChanges")
        }
    });
    row()
        .w_full()
        .h(40.0)
        .px(16.0)
        .center_y()
        .role("note")
        .label(said.to_owned())
        .child(text(said.to_owned()).font(UI.lh(20.0)).color(p.muted).single_line().shrink().min_w(0.0).truncate())
}

/// The doc's rows of `file` in the order the board draws them: each removed line just above
/// the added line it pairs with ([`rune_kit::diff::Line::pair`]), not a run's removed lines
/// all first; and the largest line number among them.
fn display_order(doc: &DiffDocState, file: usize) -> (Vec<u32>, u32) {
    let n = doc.row_count();
    // Each removed line's old number to the new number of the added line that replaced it.
    let partners: std::collections::HashMap<u32, u32> = doc.files().get(file).map_or_else(Default::default, |f| {
        f.hunks
            .iter()
            .flat_map(|h| {
                h.lines.iter().filter(|l| l.kind == LineKind::Removed).filter_map(|l| Some((l.old?, h.lines.get(l.pair?)?.new?)))
            })
            .collect()
    });
    let mut placed = vec![false; n];
    let mut out = Vec::with_capacity(n);
    let mut last = 0;
    for i in 0..n {
        let Some(m) = doc.row_meta(i).filter(|m| m.file == file && m.kind != DiffRowKind::FileHeader) else { continue };
        last = last.max(m.old_line.unwrap_or(0)).max(m.new_line.unwrap_or(0));
        if placed[i] {
            continue;
        }
        out.push(i as u32);
        let paired = match (m.kind, m.old_line, m.new_line) {
            (DiffRowKind::Line, Some(o), None) => partners.get(&o).and_then(|&nn| doc.row_of_line(file, Side::New, nn)),
            _ => None,
        };
        if let Some(j) = paired.filter(|&j| j > i && j < n && !placed[j]) {
            placed[j] = true;
            out.push(j as u32);
        }
    }
    (out, last)
}

/// Row `r`'s key, as the full diff keys it (`df0.o4`); `stale{i}` when the doc changed under it.
fn row_key<'a>(doc: &DiffDocState, i: usize, r: Option<u32>, buf: &'a mut [u8; 32]) -> &'a str {
    use std::io::Write as _;
    let written = {
        let mut cur: &mut [u8] = buf;
        drop(match r.and_then(|r| doc.row_meta(r as usize)) {
            None => write!(cur, "stale{i}"),
            Some(m) => match (m.kind, m.old_line, m.new_line) {
                (DiffRowKind::FileHeader, ..) => write!(cur, "df{}", m.file),
                (DiffRowKind::FileNote, ..) => write!(cur, "df{}.note", m.file),
                (DiffRowKind::Gap(g), ..) => write!(cur, "df{}.g{g}", m.file),
                (DiffRowKind::Line, Some(o), Some(_)) => write!(cur, "df{}.c{o}", m.file),
                (DiffRowKind::Line, Some(o), None) => write!(cur, "df{}.o{o}", m.file),
                (DiffRowKind::Line, None, Some(n)) => write!(cur, "df{}.n{n}", m.file),
                (DiffRowKind::Line, None, None) => write!(cur, "df{}.r{}", m.file, m.index),
            },
        });
        32 - cur.len()
    };
    std::str::from_utf8(&buf[..written]).unwrap_or("stale")
}

//! The agent's plan as a card in the timeline, where the agent wrote it: how many to-dos are
//! done, a bar that says the same, and the to-dos under them. The timeline asks its host for
//! the card of a `todowrite` call (`session_view::activity::call_row::CampRows::plan_card`) and shows a turn's
//! latest plan where its first one stood (`session_view::activity::call_row`).
//!
//! The pill over the composer ([`crate::todos`]) shows the same plan while the session runs.

use rune::{El, TextStyle, col, el, row, text};
use session_view::palette::Pal;
use session_view::tools::Call;

use crate::todos::{Status, Todo, parse};

const HEAD: TextStyle = TextStyle::new(13.0, 500.0).lh(20.0);
const ITEM: TextStyle = TextStyle::new(13.0, 400.0).lh(20.0);
/// The header: 44 pt with its 1 pt rule, the words and the bar centred over the rule.
const HEAD_H: f32 = 44.0;
const BAR: (f32, f32) = (120.0, 6.0);
const BOX: f32 = 14.0;

/// The card for plan call `call`; `None` when the call holds no to-dos.
pub fn card(p: &Pal, call: &Call) -> Option<El> {
    let todos = parse(&call.payload.input());
    if todos.is_empty() {
        return None;
    }
    let done = todos.iter().filter(|t| t.status == Status::Completed).count();
    let said = opencode_i18n::plural!("rune.camp.timeline.todosDone", todos.len(), done = done);
    let part = done as f32 / todos.len() as f32;
    let bar = el()
        .key("progress")
        .size(BAR.0, BAR.1)
        .radius(BAR.1 / 2.0)
        .fill(p.q.neutral)
        .clip_rounded(BAR.1 / 2.0)
        .a11y_hidden()
        .child(el().key("bar").size((BAR.0 * part).round(), BAR.1).radius(BAR.1 / 2.0).fill(p.bg_accent));
    let head = row()
        .key("head")
        .w_full()
        .h(HEAD_H)
        .px(16.0)
        .gap(12.0)
        .center_y()
        .border_sides([0.0, 0.0, 1.0, 0.0], p.border_muted)
        .border_layout()
        .child(text(said.clone()).key("count").dir(rune::Direction::Auto).font(HEAD).color(p.text))
        .child(bar);
    let list = col()
        .key("list")
        .w_full()
        .px(16.0)
        .pt(8.0)
        .pb(12.0)
        .gap(6.0)
        .role("list")
        .children(todos.iter().enumerate().map(|(i, todo)| item(p, i, todo)));
    Some(
        col()
            .key(format!("todo-card-{}", call.id))
            .w_full()
            .radius(10.0)
            .fill(p.layer1)
            .border(1.0, p.border_muted)
            .border_layout()
            .role("group")
            .label(said)
            .child(head)
            .child(list),
    )
}

/// One to-do: its box, filled once it is done or dropped, and its words, struck through then.
/// The words take only their own width, as the design's `li > span` does, so what covers them
/// (the model picker over the card) covers them whole.
fn item(p: &Pal, at: usize, todo: &Todo) -> El {
    let finished = todo.finished();
    let mark = el().key("box").size(BOX, BOX).radius(4.0).a11y_hidden().border_layout();
    let mark = if finished { mark.fill(p.muted).border(1.0, p.muted) } else { mark.border(1.0, p.q.border_strong) };
    let words = text(todo.content.clone())
        .key("words")
        .dir(rune::Direction::Auto)
        .font(ITEM)
        .color(if finished { p.muted } else { p.text })
        .wrap()
        .shrink()
        .min_w(0.0);
    let words = if finished { words.strike(0, todo.content.len(), None) } else { words };
    row()
        .key(format!("todo-{at}"))
        .w_full()
        .gap(10.0)
        .role("listitem")
        .child(row().h(ITEM.line_height).center_y().child(mark))
        .child(words)
}

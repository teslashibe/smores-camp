//! Camp's rows about people and time: the line that says work was passed to a camp team
//! member, the note that stands in a scheduled run's place, and the two tree keys that name
//! the newest hand-off line and the newest reply.

use std::cell::Cell;

use opencode_kit::model::{Message, Part, ToolPayload, ToolStatus, Transcript};
use rune::{El, Tx, col, el, row, text};

use super::super::events::Event;
use super::super::{label, rules};
use crate::TimelineHost;
use crate::focus::FocusExt;
use crate::palette::Pal;
use crate::style::CALL_NOTE;
use crate::timeline::{Projection, RowContent, RowSpec};
use crate::tools;
use crate::turns::Step;

/// What a camp team member's agent is named after: `camp-team-<member id>`.
pub const AGENT_PREFIX: &str = "camp-team-";
/// What a scheduled run's prompt starts with, at its very first character.
pub const RUN_MARK: &str = "<camp-run/>";
/// The tree key on the newest hand-off line's row, and on the newest reply's.
pub const HANDOFF_LATEST: &str = "handoff-latest";
pub const REPLY_LATEST: &str = "reply-latest";

const NOTE_H: f32 = 20.0;
const HANDOFF_H: f32 = 28.0;
const FACE: f32 = 20.0;

/// The member an agent named `camp-team-<id>` or `camp-team-<id>--<face>` stands for: its id
/// and the face its name gives it. `None` for any other agent, and for one that names nobody.
fn member(agent: &str) -> Option<(&str, Option<&str>)> {
    let rest = agent.strip_prefix(AGENT_PREFIX)?;
    let (id, face) = rest.rsplit_once("--").map_or((rest, None), |(id, face)| (id, Some(face)));
    (!id.trim().is_empty()).then_some((id, face))
}

/// Whether `step` is the call that passed work to a camp team member.
pub fn is_handoff(step: &Step) -> bool {
    step.tool_ref().is_some_and(|t| rules::current_name(t.name) == "subagent" && member(t.summary().agent_or_subagent_type()).is_some())
}

/// The hand-off line for `step`: the member's face and the call's own description (or "Passed
/// this to <name>", the name being the member's id with its first letter raised). `input.face`
/// on the call wins over the agent's. A press opens the member's session once the call names
/// it. `None` for any other subagent call.
pub fn handoff<S: TimelineHost>(s: &S, p: &Pal, session: &str, step: &Step) -> Option<El> {
    let t = step.tool_ref().filter(|_| is_handoff(step))?;
    let sum = t.summary();
    let agent = sum.agent_or_subagent_type();
    let (id, named) = member(agent)?;
    let words = sum.input.description().map(tools::plain::one_line).filter(|d| !d.is_empty()).unwrap_or_else(|| {
        let mut letters = id.chars();
        let name: String = letters.next().map_or_else(String::new, |first| first.to_uppercase().chain(letters).collect());
        opencode_i18n::t!("rune.camp.timeline.passedTo", name = name)
    });
    let face = face_of(s, t.payload, named);
    let event: Option<Event> = label::step_event(step);
    let child = event.as_ref().filter(|_| s.can_open_subagent())
        .and_then(|e| s.resolve_subagent(session, e.subagent_target())).map(str::to_owned);
    // A face draws its own ground; a member with no face known gets a plain round tile.
    let face = el().key("face").size(FACE, FACE).radius(FACE / 2.0).clip_rounded(FACE / 2.0).a11y_hidden()
        .fill(if face.is_some() { rune::Color::TRANSPARENT } else { p.q.neutral })
        .children(face);
    let line = row()
        .key(format!("handoff-{}", t.id))
        .h(HANDOFF_H).ml(-4.0).pl(4.0).pr(8.0).gap(8.0).center_y().radius(6.0).shrink().min_w(0.0)
        .label(words.clone())
        .child(face)
        .child(text(words.clone()).key("words").dir(rune::Direction::Auto).font(CALL_NOTE).color(p.muted).max_lines(1).truncate_fade().shrink().min_w(0.0));
    let line = match child {
        Some(child) => {
            let (parent, agent) = (session.to_owned(), agent.to_owned());
            line.role("link").hover(p.hover).press(p.pressed).focus_default(p).on_press(move |s: &mut S, tx: &mut Tx| {
                // A click with a modifier opens nothing, as on any subagent row.
                if crate::plain_click(tx) {
                    tx.instant();
                    s.open_subagent(&parent, &child, &words, &agent, tx);
                }
            })
        }
        None => line.role("group"),
    };
    Some(row().w_full().child(line))
}

/// The face the host has for a hand-off: the one the call asks for, else its agent's.
fn face_of<S: TimelineHost>(s: &S, payload: &ToolPayload, named: Option<&str>) -> Option<El> {
    let camp = s.camp_rows()?;
    let asked = payload.input()["face"].as_str().and_then(|name| camp.face(name, FACE));
    asked.or_else(|| named.and_then(|name| camp.face(name, FACE)))
}

/// The note that stands in a scheduled run's place: when the run started, from its prompt's
/// own time. `None` for any other prompt; a run whose time is unknown draws nothing.
pub fn run_note<S: TimelineHost>(s: &S, p: &Pal, id: &str, body: &str) -> Option<El> {
    if !body.starts_with(RUN_MARK) {
        return None;
    }
    let Some(at) = opencode_kit::model::user_created(id) else { return Some(col()) };
    let clock = |ms: i64| crate::style::moment(s.camp_rows().map_or_else(|| rune::LocalTime::at(ms), |camp| camp.clock(ms)));
    let (then, now) = (clock(at), clock(s.now_minute_ms()));
    let day = opencode_i18n::date::relative_day(then.days() - now.days()).filter(|_| then.days() <= now.days()).map_or_else(
        || opencode_i18n::date::format(opencode_i18n::date::Style::MonthDay, then),
        |word| {
            let mut letters = word.chars();
            letters.next().map_or_else(String::new, |first| first.to_uppercase().chain(letters).collect())
        },
    );
    let time = opencode_i18n::date::format(opencode_i18n::date::Style::Time, then).to_lowercase();
    let words = opencode_i18n::t!("rune.camp.timeline.runAt", day = day, time = time);
    Some(row().key("run-note").w_full().h(NOTE_H).center_y().role("note").label(words.clone()).child(text(words).dir(rune::Direction::Auto).font(CALL_NOTE).color(p.muted)))
}

/// The call a permission request holds up when the request itself names none (an older
/// server): the session's latest call still waiting to run.
pub fn waiting_call(t: &Transcript) -> Option<String> {
    t.messages.iter().rev().find_map(|m| {
        let Message::Assistant(a) = m else { return None };
        a.parts.iter().rev().find_map(|part| match part {
            Part::Tool(tool) if matches!(tool.status, ToolStatus::Pending | ToolStatus::Running) => Some(tool.id.to_string()),
            _ => None,
        })
    })
}

/// Where a projection's newest reply and newest hand-off line stand, found once for each
/// projection and kept until the next: a row asks in O(1) after that.
#[derive(Clone, Copy, PartialEq, Eq)]
struct Latest {
    /// The projection's row keys (`Projection::generation` names a run of rows with the same
    /// keys in the same order) and how many of them there are.
    of: (u64, usize),
    reply: Sought,
    handoff: Sought,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Sought {
    NotYet,
    Found(Option<usize>),
}

thread_local! {
    static LATEST: Cell<Latest> = const { Cell::new(Latest { of: (0, 0), reply: Sought::NotYet, handoff: Sought::NotYet }) };
}

/// Which of the two newest-row keys `row` carries: [`REPLY_LATEST`] on the last reply in
/// `rows`, [`HANDOFF_LATEST`] on the last hand-off line.
pub(crate) fn latest_key(row: &RowSpec, at: usize, rows: &Projection) -> Option<&'static str> {
    let reply = |r: &RowSpec| matches!(r.content, RowContent::TurnText { .. });
    let passed = |r: &RowSpec| matches!(&r.content, RowContent::Turn { detail, .. } if detail.edges.is_handoff());
    let (is_reply, is_passed) = (reply(row), passed(row));
    if !is_reply && !is_passed {
        return None;
    }
    let of = (rows.generation, rows.len());
    let mut kept = LATEST.get();
    if kept.of != of {
        kept = Latest { of, reply: Sought::NotYet, handoff: Sought::NotYet };
    }
    let last = |is: &dyn Fn(&RowSpec) -> bool| Sought::Found((0..rows.len()).rev().find(|&i| rows.get(i).is_some_and(is)));
    let slot = if is_reply { &mut kept.reply } else { &mut kept.handoff };
    // A row that qualifies and stands under the one kept says the kept one is out of date.
    if matches!(*slot, Sought::Found(found) if found.is_none_or(|found| found < at)) {
        *slot = Sought::NotYet;
    }
    if *slot == Sought::NotYet {
        *slot = last(if is_reply { &reply } else { &passed });
    }
    let newest = *slot == Sought::Found(Some(at));
    LATEST.set(kept);
    newest.then_some(if is_reply { REPLY_LATEST } else { HANDOFF_LATEST })
}

mod blocks;
pub(crate) mod heights;
mod label_settle;
mod labels;
pub mod codemode;
mod view;
mod words;
pub(crate) mod plan;

pub use blocks::{block_row, calls, calls_row, events as events_row, file_run_head_is_card, subagent as subagent_row, thought_row, thoughts};
pub(crate) use blocks::thought_row_with_stream;
pub use codemode::{output_after_from_script, script_output_for_blocks, script_output_for_steps, script_placement_locs};
pub use heights::press_group;
pub(crate) use label_settle::{group_settling, has_due_settle, next_settle_due, note_live_slice, settle_due};
pub use labels::{Label, label};
pub use view::{group, group_disclosure_key, group_step_path};
pub(crate) use view::planned_group;
pub use words::{elapsed, tool_title};

use opencode_kit::model::{Assistant, Attachment, Notice, Part, ProseText, ReasoningText, ToolFileSummary, ToolPayload, ToolStatus, ToolSummary};

use crate::activity::{call_row, events, rules};
use crate::detail::{Category, Detail, Placement};

#[derive(Clone, Copy, Debug)]
pub enum Entry<'a> {
    Step(&'a Assistant),
    Notice(&'a Notice),
    Skip,
    Idle,
}

#[derive(Clone, Copy)]
pub struct ToolRef<'a> {
    pub id: &'a str,
    pub name: &'a str,
    pub status: &'a ToolStatus,
    pub files: &'a [Attachment],
    pub payload: &'a ToolPayload,
}

impl<'a> ToolRef<'a> {
    #[inline]
    pub fn summary(&self) -> &'a ToolSummary {
        self.payload.summary()
    }
}

#[derive(Debug)]
pub enum Step<'a> {
    Thought { msg: &'a str, index: usize, body: &'a ReasoningText, took_ms: Option<i64>, started: i64 },
    Tool { id: &'a str, name: &'a str, status: &'a ToolStatus, files: &'a [Attachment], payload: &'a ToolPayload },
    Synthetic(std::rc::Rc<codemode::SyntheticTool>),
    Notice(&'a Notice),
    Text { body: &'a ProseText },
    Change { msg: &'a str, script: &'a str, index: usize, file: &'a ToolFileSummary, payload: &'a ToolPayload },
}

impl<'a> Step<'a> {
    fn thought(msg: &'a str, index: usize, body: &'a ReasoningText, started: i64, completed: Option<i64>) -> Self {
        let took_ms = completed.filter(|_| started > 0).map(|c| (c - started).max(0));
        Step::Thought { msg, index, body, took_ms, started }
    }

    pub fn tool_ref(&self) -> Option<ToolRef<'_>> {
        match self {
            Step::Tool { id, name, status, files, payload } => Some(ToolRef { id, name, status, files, payload }),
            Step::Synthetic(s) => Some(ToolRef { id: &s.id, name: &s.name, status: &s.status, files: &s.files, payload: &s.payload }),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Calls {
    One,
    Reads,
    Files,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum LocKind {
    Direct,
    Notice,
    Thought(u32),
    Change(u32),
    FlattenedCall(u32),
    FlattenedError,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Loc {
    pub entry: u32,
    pub part: u32,
    pub kind: LocKind,
}

impl Loc {
    pub fn step<'a>(self, messages: &'a [opencode_kit::model::Message], script_diffs: bool) -> Option<Step<'a>> {
        use opencode_kit::model::Message;
        let m = messages.get(self.entry as usize)?;
        if self.kind == LocKind::Notice {
            return match m {
                Message::Notice(n) => Some(Step::Notice(n)),
                _ => None,
            };
        }
        let a = match m {
            Message::Assistant(a) => a,
            Message::Note { step, .. } => &**step,
            _ => return None,
        };
        Some(match (a.parts.get(self.part as usize)?, self.kind) {
            (Part::Text { text }, _) => Step::Text { body: text },
            (Part::Reasoning { text, started, completed }, LocKind::Thought(n)) => Step::thought(&a.id, n as usize, text, *started, completed.get()),
            (Part::Tool(t), LocKind::Change(idx)) => {
                Step::Change { msg: &a.id, script: &t.id, index: idx as usize, file: rules::script_change_summary_at(&t.name, &t.status, t.payload.summary(), idx as usize)?, payload: &t.payload }
            }
            (Part::Tool(t), LocKind::FlattenedCall(idx)) => {
                Step::Synthetic(codemode::resolve_shared_part(&t.id, &t.status, &t.payload, t.files(), Some(idx), script_diffs)?)
            }
            (Part::Tool(t), LocKind::FlattenedError) => {
                Step::Synthetic(codemode::resolve_shared_part(&t.id, &t.status, &t.payload, t.files(), None, script_diffs)?)
            }
            (Part::Tool(t), _) => Step::Tool { id: &t.id, name: &t.name, status: &t.status, files: t.files(), payload: &t.payload },
            _ => return None,
        })
    }
}

#[derive(Debug)]
pub enum Block<'a> {
    Group { key: String, steps: Vec<Step<'a>>, at: Vec<Loc> },
    Text { key: String, body: &'a ProseText, msg: usize, part: usize, live: bool },
    Events { key: String, steps: Vec<Step<'a>>, at: Vec<Loc> },
    Subagent { key: String, step: Step<'a>, at: Loc },
    Question { id: &'a str, status: &'a ToolStatus, payload: &'a ToolPayload, at: Loc },
    Secret { id: &'a str, status: &'a ToolStatus, payload: &'a ToolPayload, at: Loc },
    Thought { key: String, steps: Vec<Step<'a>>, at: Vec<Loc>, live: bool },
    Calls { key: String, kind: Calls, steps: Vec<Step<'a>>, at: Vec<Loc> },
}

pub(crate) fn all_thoughts(group: &[Step]) -> bool {
    !group.is_empty() && group.iter().all(|s| matches!(s, Step::Thought { .. }))
}

pub fn notice_row_key(n: &Notice, detail: &Detail) -> String {
    match events::notice_event(n) {
        Some(ev) if ev.kind == events::Kind::Subagent => format!("a-{}", n.id),
        Some(_) => format!("c-ev-{}", n.id),
        None if crate::detail::notice_folds(n, detail) => format!("c-{}", n.id),
        None => format!("n-{}", n.id),
    }
}

struct GroupAccum<'a, 'd> {
    scope: (&'d str, usize),
    detail: &'d Detail,
    out: Vec<Block<'a>>,
    group: Vec<Step<'a>>,
    at: Vec<Loc>,
    key: Option<String>,
}

impl<'a, 'd> GroupAccum<'a, 'd> {
    fn new(scope: (&'d str, usize), detail: &'d Detail) -> Self {
        Self { scope, detail, out: Vec::new(), group: Vec::new(), at: Vec::new(), key: None }
    }

    fn flush(&mut self) {
        let seeded = self.key.take().filter(|k| k.len() > 2);
        if !self.group.is_empty() {
            let key = if all_thoughts(&self.group) {
                thought_row_key(&self.group, &self.at, self.scope)
            } else {
                let loc = self.at.first().copied().unwrap_or(Loc { entry: 0, part: 0, kind: LocKind::Direct });
                seeded.unwrap_or_else(|| format!("c-{}", fallback_step_id(self.scope, loc)))
            };
            self.out.push(Block::Group { key, steps: std::mem::take(&mut self.group), at: std::mem::take(&mut self.at) });
        }
    }

    fn push_grouped(&mut self, first: impl FnOnce() -> String, step: Step<'a>, loc: Loc) {
        if self.key.is_none() { self.key = Some(first()); }
        self.group.push(step);
        self.at.push(loc);
    }

    fn push_event(&mut self, key: String, step: Step<'a>, loc: Loc) {
        let notice = matches!(step, Step::Notice(_));
        match self.out.last_mut() {
            Some(Block::Events { steps, at: locs, .. }) if events_of_notices(steps) == notice => { steps.push(step); locs.push(loc); }
            _ => self.out.push(Block::Events { key, steps: vec![step], at: vec![loc] }),
        }
    }

    fn take_tail(&mut self, tail_floor: u32) -> (Vec<Step<'a>>, Vec<Loc>) {
        if self.group.is_empty() {
            if !matches!(self.out.last(), Some(Block::Thought { live: false, at: locs, .. }) if locs.last().is_some_and(|l| l.entry >= tail_floor)) {
                return (Vec::new(), Vec::new());
            }
            return match self.out.pop() {
                Some(Block::Thought { steps, at, .. }) => (steps, at),
                _ => (Vec::new(), Vec::new()),
            };
        }
        let from = self.group.iter().zip(self.at.iter()).rposition(|(s, loc)| !matches!(s, Step::Thought { .. }) || loc.entry < tail_floor).map_or(0, |i| i + 1);
        (self.group.split_off(from), self.at.split_off(from))
    }

    fn place_tool(&mut self, (mi, pi): (usize, usize), step: Step<'a>, loc_kind: LocKind, group_id: Option<&str>) {
        let Some(t) = step.tool_ref() else { return };
        let sum = t.summary();
        let rule = rules::rule_summary(t.name, sum);
        let loc = Loc { entry: mi as u32, part: pi as u32, kind: loc_kind };
        let id = if t.id.is_empty() { fallback_step_id(self.scope, loc) } else { t.id.to_owned() };
        let failed = rules::failed_summary(t.name, t.status, sum);
        let placement = if t.name == "wait" {
            let claimed = *t.status == ToolStatus::Completed && sum.wait_output() != opencode_kit::model::WaitOutput::StatusOnly;
            if !claimed && !failed { return; }
            Placement::Separate
        } else {
            self.detail.placement(rule.category)
        };
        let step = match call_row::place(placement, &rule, &id, step, loc) {
            Ok(block) => {
                self.flush();
                return call_row::push(&mut self.out, block);
            }
            Err(step) => step,
        };
        if rule.hidden { return; }
        if rule.category == Category::Subagents {
            if placement != Placement::Hidden {
                self.flush();
                self.out.push(Block::Subagent { key: format!("a-{id}"), step, at: loc });
            }
            return;
        }
        match placement {
            Placement::Hidden => {}
            Placement::Grouped if rule.layout != rules::Layout::Event || !failed => {
                self.push_grouped(|| format!("c-{}", group_id.unwrap_or(&id)), step, loc);
            }
            _ if rule.layout == rules::Layout::Event => {
                self.flush();
                self.push_event(format!("c-ev-{id}"), step, loc);
            }
            _ => {
                self.flush();
                let kind = if grouped_read(&step) { Calls::Reads } else if !failed && file_tool(&step) { Calls::Files } else { Calls::One };
                match self.out.last_mut() {
                    Some(Block::Calls { kind: k, steps, at: locs, .. })
                        if *k == kind && (kind == Calls::Files || (kind == Calls::Reads && steps.first().map(source_call_id) == Some(source_call_id(&step)))) =>
                    {
                        steps.push(step);
                        locs.push(loc);
                    }
                    _ => self.out.push(Block::Calls { key: format!("p-{id}"), kind, steps: vec![step], at: vec![loc] }),
                }
            }
        }
    }

    #[allow(clippy::type_complexity)]
    fn place_changes(&mut self, (mi, pi): (usize, usize), (msg, id, name, status, payload): (&'a str, &'a str, &str, &ToolStatus, &'a ToolPayload)) {
        let placement = self.detail.placement(Category::Edit);
        if placement == Placement::Hidden { return; }
        for (k, file) in rules::script_change_summaries(name, status, payload.summary()) {
            let loc = Loc { entry: mi as u32, part: pi as u32, kind: LocKind::Change(k as u32) };
            let stem = if !msg.is_empty() || !id.is_empty() { format!("{msg}-{id}-f{k}") } else { fallback_step_id(self.scope, loc) };
            let step = Step::Change { msg, script: id, index: k, file, payload };
            if placement == Placement::Grouped {
                if self.key.is_none() { self.key = Some(format!("c-{stem}")); }
                self.group.push(step);
                self.at.push(loc);
                continue;
            }
            self.flush();
            match self.out.last_mut() {
                Some(Block::Calls { kind: Calls::Files, steps, at: locs, .. }) => { steps.push(step); locs.push(loc); }
                _ => self.out.push(Block::Calls { key: format!("p-{stem}"), kind: Calls::Files, steps: vec![step], at: vec![loc] }),
            }
        }
    }
}

pub fn live_thinking_shows(detail: &Detail) -> bool {
    detail.placement(Category::Thinking) != Placement::Hidden
}

pub(crate) fn step_halted(a: &Assistant) -> bool {
    a.has_error() || a.retry().is_some() || a.failure().is_some_and(|f| crate::timeline::interrupted(&f.kind))
}

pub fn ends_in_thought(messages: &[opencode_kit::model::Message], detail: &Detail, executing: bool) -> bool {
    crate::working::walk_trailing_thoughts(messages, detail, executing, |_, _, _, _| false)
}

fn thought_row_key(steps: &[Step], locs: &[Loc], scope: (&str, usize)) -> String {
    match steps.first() {
        Some(Step::Thought { msg, index, .. }) if !msg.is_empty() => format!("th-{msg}-{index}"),
        _ => {
            let loc = locs.first().copied().unwrap_or(Loc { entry: 0, part: 0, kind: LocKind::Thought(0) });
            format!("th-{}", fallback_step_id(scope, loc))
        }
    }
}

fn fallback_step_id((session, entry_base): (&str, usize), loc: Loc) -> String {
    let entry = entry_base + loc.entry as usize;
    let tag = match loc.kind {
        LocKind::Direct => format!("{entry}-{}", loc.part),
        LocKind::Notice => format!("n{entry}-{}", loc.part),
        LocKind::Thought(n) => format!("{entry}-{}-th{n}", loc.part),
        LocKind::Change(n) => format!("{entry}-{}-ch{n}", loc.part),
        LocKind::FlattenedCall(n) => format!("{entry}-{}-fc{n}", loc.part),
        LocKind::FlattenedError => format!("{entry}-{}-fe", loc.part),
    };
    if session.is_empty() { tag } else { format!("{session}:{tag}") }
}

pub fn fold<'a>(steps: &[&'a Assistant], live: bool) -> Vec<Block<'a>> {
    let entries: Vec<Entry<'a>> = steps.iter().map(|a| Entry::Step(a)).collect();
    fold_with(&entries, live, &Detail::default())
}

fn events_of_notices(steps: &[Step]) -> bool {
    steps.iter().all(|s| matches!(s, Step::Notice(_)))
}

fn launched(group: &[Step], e: &events::Event) -> bool {
    let Some(key) = events::work_key(e) else { return false };
    group.iter().any(|st| st.tool_ref().is_some() && crate::activity::label::step_event(st).is_some_and(|l| events::work_key(&l) == Some(key)))
}

pub fn fold_with<'a>(entries: &[Entry<'a>], live: bool, detail: &Detail) -> Vec<Block<'a>> {
    fold_with_flags(("", 0), entries, live, detail, false, false)
}

pub fn fold_with_flags<'a>(
    scope: (&str, usize),
    entries: &[Entry<'a>],
    live: bool,
    detail: &Detail,
    script_diffs: bool,
    flatten_code_mode: bool,
) -> Vec<Block<'a>> {
    fold_turn(scope, entries, Phase::of(entries, live, false), detail, script_diffs, flatten_code_mode)
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Phase { Live, Interrupted, Settled }

impl Phase {
    pub(crate) fn of(entries: &[Entry], live: bool, stopped: bool) -> Self {
        if stopped || aborted(entries) { Self::Interrupted } else if live { Self::Live } else { Self::Settled }
    }
}

fn aborted(entries: &[Entry]) -> bool {
    entries.iter().rev().find_map(|e| match e {
        Entry::Step(a) => Some(a.failure().is_some_and(|f| crate::timeline::interrupted(&f.kind))),
        _ => None,
    }).unwrap_or(false)
}

pub(crate) fn fold_turn<'a>(
    scope: (&str, usize), entries: &[Entry<'a>], phase: Phase, detail: &Detail,
    script_diffs: bool, flatten_code_mode: bool,
) -> Vec<Block<'a>> {
    let live = phase == Phase::Live;
    let execute_block = script_diffs && !flatten_code_mode;
    let commentary = commentary(entries, phase == Phase::Settled);
    let mut acc = GroupAccum::new(scope, detail);
    let last = entries.iter().rposition(|e| matches!(e, Entry::Step(_)));
    let (mut ends_on_thought, mut tail_floor) = (false, 0u32);
    for (mi, e) in entries.iter().enumerate() {
        let a = match e {
            Entry::Notice(n) => {
                ends_on_thought = false;
                let loc = Loc { entry: mi as u32, part: 0, kind: LocKind::Notice };
                if let Some(ev) = events::notice_event(n) {
                    if ev.kind == events::Kind::Subagent {
                        acc.flush();
                        let row_key = if n.id.is_empty() { format!("a-{}", fallback_step_id(scope, loc)) } else { notice_row_key(n, detail) };
                        acc.out.push(Block::Subagent { key: row_key, step: Step::Notice(n), at: loc });
                    } else if !ev.failed && launched(&acc.group, &ev) {
                        acc.group.push(Step::Notice(n));
                        acc.at.push(loc);
                    } else {
                        acc.flush();
                        let row_key = if n.id.is_empty() { format!("c-ev-{}", fallback_step_id(scope, loc)) } else { notice_row_key(n, detail) };
                        acc.push_event(row_key, Step::Notice(n), loc);
                    }
                    continue;
                }
                if all_thoughts(&acc.group) { acc.flush(); }
                if acc.key.is_none() {
                    let id = if n.id.is_empty() { fallback_step_id(scope, loc) } else { n.id.clone() };
                    acc.key = Some(format!("c-{id}"));
                }
                acc.group.push(Step::Notice(n));
                acc.at.push(loc);
                continue;
            }
            Entry::Skip => continue,
            Entry::Idle if phase == Phase::Interrupted && last.is_some_and(|i| mi > i) => continue,
            Entry::Idle => { ends_on_thought = false; tail_floor = mi as u32 + 1; continue; }
            Entry::Step(a) => *a,
        };
        let halted = step_halted(a);
        let live_msg = live && !halted && Some(mi) == last && a.completed.is_none();
        let (mut texts, mut thoughts) = (0, 0);
        for (pi, part) in a.parts.iter().enumerate() {
            let is_last = live_msg && pi + 1 == a.parts.len();
            match part {
                Part::Text { text } => {
                    let n = texts;
                    texts += 1;
                    if text.is_blank() { continue; }
                    ends_on_thought = false;
                    let (loc, placement, key) = text_placement_and_key(scope, &commentary, detail, &a.id, (mi, pi, n));
                    match placement {
                        Placement::Hidden => {}
                        Placement::Grouped => acc.push_grouped(|| key, Step::Text { body: text }, loc),
                        Placement::Separate => {
                            acc.flush();
                            acc.out.push(Block::Text { key, body: text, msg: mi, part: pi, live: is_last });
                        }
                    }
                }
                Part::Reasoning { text, started, completed } => {
                    let n = thoughts;
                    thoughts += 1;
                    ends_on_thought = live_thinking_shows(detail);
                    if !ends_on_thought { continue; }
                    let loc = Loc { entry: mi as u32, part: pi as u32, kind: LocKind::Thought(n as u32) };
                    let msg_stem = if a.id.is_empty() { fallback_step_id(scope, loc) } else { a.id.clone() };
                    let step = Step::thought(&a.id, n, text, *started, completed.get());
                    let grouped = detail.placement(Category::Thinking) == Placement::Grouped;
                    if !grouped && is_last && (completed.is_none() || text.is_blank()) {
                        let (mut steps, mut locs) = acc.take_tail(tail_floor);
                        acc.flush();
                        steps.push(step);
                        locs.push(loc);
                        acc.out.push(Block::Thought { key: thought_row_key(&steps, &locs, scope), steps, at: locs, live: true });
                        continue;
                    }
                    if text.is_blank() {
                        if grouped && acc.group.is_empty() && acc.key.is_none() {
                            acc.key = Some(format!("c-{msg_stem}-{n}"));
                        }
                        continue;
                    }
                    match detail.placement(Category::Thinking) {
                        Placement::Grouped => acc.push_grouped(|| format!("c-{msg_stem}-{n}"), step, loc),
                        _ if acc.group.is_empty() && matches!(acc.out.last(), Some(Block::Thought { live: false, at: locs, .. }) if locs.last().is_some_and(|l| l.entry >= tail_floor)) => {
                            if let Some(Block::Thought { steps, at: locs, .. }) = acc.out.last_mut() {
                                steps.push(step);
                                locs.push(loc);
                            }
                        }
                        _ => {
                            acc.flush();
                            let (steps, locs) = (vec![step], vec![loc]);
                            acc.out.push(Block::Thought { key: thought_row_key(&steps, &locs, scope), steps, at: locs, live: false });
                        }
                    }
                }
                Part::Tool(t) => {
                    let (id, name, status, files, payload) = (&*t.id, t.name.as_str(), &t.status, t.files(), &t.payload);
                    if name == "execute" && let Some(flat_parts) = codemode::shared_execute_parts(id, status, payload, files, script_diffs, execute_block) {
                        ends_on_thought = false;
                        for p in flat_parts.iter() {
                            let loc_kind = p.id.rsplit_once(":call:").and_then(|(_, s)| s.parse().ok())
                                .map_or(LocKind::FlattenedError, LocKind::FlattenedCall);
                            let seed = flat_parts.get(1).filter(|_| loc_kind == LocKind::FlattenedError).map(|call| call.id.as_str());
                            acc.place_tool((mi, pi), Step::Synthetic(p.clone()), loc_kind, seed);
                        }
                        if script_diffs { acc.place_changes((mi, pi), (&a.id, id, name, status, payload)); }
                        continue;
                    }
                    let sum = payload.summary();
                    let rule = rules::rule_summary(name, sum);
                    if rule.hidden && name != call_row::PLAN_TOOL { continue; }
                    if rules::stopped_summary(status, sum) && sum.input.empty_input {
                        if acc.key.is_none() && name != "wait" && !rule.alone && rule.category != Category::Subagents
                            && detail.placement(rule.category) == Placement::Grouped
                        {
                            let loc = Loc { entry: mi as u32, part: pi as u32, kind: LocKind::Direct };
                            let stem = if id.is_empty() { fallback_step_id(scope, loc) } else { id.to_owned() };
                            acc.key = Some(format!("c-{stem}"));
                        }
                        if script_diffs { acc.place_changes((mi, pi), (&a.id, id, name, status, payload)); }
                        continue;
                    }
                    ends_on_thought = false;
                    if rule.alone {
                        let loc = Loc { entry: mi as u32, part: pi as u32, kind: LocKind::Direct };
                        if rule.name == "request_secret" {
                            acc.flush();
                            acc.out.push(Block::Secret { id, status, payload, at: loc });
                        } else if !matches!(status, ToolStatus::Pending | ToolStatus::Running) {
                            acc.flush();
                            acc.out.push(Block::Question { id, status, payload, at: loc });
                        }
                        continue;
                    }
                    acc.place_tool((mi, pi), Step::Tool { id, name, status, files, payload }, LocKind::Direct, None);
                    if script_diffs { acc.place_changes((mi, pi), (&a.id, id, name, status, payload)); }
                }
            }
        }
        if halted && !(phase == Phase::Interrupted && Some(mi) == last) {
            ends_on_thought = false;
            tail_floor = mi as u32 + 1;
        }
    }
    let (tail, tail_at) = if phase != Phase::Settled && ends_on_thought { acc.take_tail(tail_floor) } else { (Vec::new(), Vec::new()) };
    acc.flush();
    if !tail.is_empty() {
        acc.out.push(Block::Thought { key: thought_row_key(&tail, &tail_at, scope), steps: tail, at: tail_at, live });
    }
    acc.out
}

#[inline]
fn text_placement_and_key(
    scope: (&str, usize),
    commentary: &[(usize, usize)],
    detail: &Detail,
    a_id: &str,
    (mi, pi, n): (usize, usize, usize),
) -> (Loc, Placement, String) {
    let loc = Loc { entry: mi as u32, part: pi as u32, kind: LocKind::Direct };
    let stem = if a_id.is_empty() { fallback_step_id(scope, loc) } else { a_id.to_owned() };
    let placement = if commentary.binary_search(&(mi, pi)).is_ok() {
        detail.placement(Category::Commentary)
    } else {
        Placement::Separate
    };
    let (prefix, sep) = if placement == Placement::Separate { ("t", "-") } else { ("c", "-t") };
    (loc, placement, format!("{prefix}-{stem}{sep}{n}"))
}

pub(crate) fn last_separate_text(
    scope: (&str, usize),
    entries: &[Entry<'_>],
    settled: bool,
    detail: &Detail,
) -> Option<(usize, usize, String)> {
    let comm = commentary(entries, settled);
    for (mi, e) in entries.iter().enumerate().rev() {
        let Entry::Step(a) = e else { continue };
        let mut rem = a.parts.iter().filter(|p| matches!(p, Part::Text { .. })).count();
        for (pi, part) in a.parts.iter().enumerate().rev() {
            let Part::Text { text } = part else { continue };
            rem -= 1;
            if text.is_blank() { continue; }
            let (_, placement, key) = text_placement_and_key(scope, &comm, detail, &a.id, (mi, pi, rem));
            if placement == Placement::Separate {
                return Some((mi, pi, key));
            }
        }
    }
    None
}

fn commentary(entries: &[Entry], settled: bool) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let mut from = 0;
    for (i, e) in entries.iter().enumerate() {
        if matches!(e, Entry::Idle) {
            run_commentary(entries, from..i, true, &mut out);
            from = i + 1;
        }
    }
    run_commentary(entries, from..entries.len(), settled, &mut out);
    out
}

fn run_commentary(entries: &[Entry], run: std::ops::Range<usize>, settled: bool, out: &mut Vec<(usize, usize)>) {
    use opencode_kit::model::TextPhase;
    let parts = || entries[run.clone()].iter().zip(run.clone()).flat_map(|(e, mi)| {
        let step = match e {
            Entry::Step(a) => Some(*a),
            Entry::Notice(_) | Entry::Skip | Entry::Idle => None,
        };
        step.into_iter().flat_map(move |a| a.parts.iter().enumerate().map(move |(pi, p)| ((mi, pi), p, a.text_phase(pi))))
    });
    let last_tool = parts().rfind(|(_, p, _)| matches!(p, Part::Tool(_))).map(|(at, _, _)| at);
    let start = out.len();
    for (at, p, phase) in parts() {
        if !matches!(p, Part::Text { .. }) {
            continue;
        }
        let is_commentary = phase == Some(TextPhase::Commentary)
            || (phase != Some(TextPhase::FinalAnswer) && last_tool.is_some_and(|lt| at < lt));
        if is_commentary {
            out.push(at);
        }
    }
    if start == out.len() {
        return;
    }
    let slice = &out[start..];
    let has_answer = parts().any(|(at, p, _)| {
        matches!(p, Part::Text { text } if !text.is_blank()) && slice.binary_search(&at).is_err()
    });
    if settled && !has_answer && !aborted(&entries[run.clone()]) {
        let last_visible = parts().rfind(|(_, p, _)| matches!(p, Part::Text { text } if !text.is_blank())).map(|(at, _, _)| at);
        if let Some(answer) = last_visible
            && let Some(i) = out[start..].iter().position(|t| *t == answer)
        {
            out.remove(start + i);
        }
    }
}

fn call<'a>(st: &'a Step<'a>) -> Option<crate::tools::Call<'a>> {
    let t = st.tool_ref()?;
    Some(crate::tools::Call::from_payload(t.id, t.name, t.status, t.payload))
}

fn grouped_read(st: &Step) -> bool {
    let Some(t) = st.tool_ref().filter(|t| t.name == "read") else { return false };
    let sum = t.summary();
    let image = crate::images::shows(t.files) || sum.input.path().is_some_and(crate::media::parse::has_image_suffix);
    *t.status != ToolStatus::Error && !image && sum.loaded().is_empty() && sum.repeat_count().is_none()
}

fn file_tool(st: &Step) -> bool {
    call(st).is_some_and(|c| crate::tools::is_file_tool(&c))
}

fn script_change(st: &Step) -> bool { matches!(st, Step::Change { .. }) }

fn file_like(st: &Step) -> bool { file_tool(st) || script_change(st) }

fn named_skill(st: &Step) -> bool {
    st.tool_ref().is_some_and(|t| {
        let sum = t.summary();
        t.name == "skill" && *t.status != ToolStatus::Error && sum.repeat_count().is_none() && sum.skill_name().is_some()
    })
}

fn source_call_id<'a>(st: &'a Step<'a>) -> Option<&'a str> {
    st.tool_ref().and_then(|t| t.summary().source_call_id())
}

#[cfg(test)]
mod tests {
    use super::{Block, Detail, GroupAccum, LocKind, Step, ToolPayload, ToolStatus, view};
    use crate::activity::label::activity;
    use serde_json::json;

    #[test]
    fn direct_skills_and_tools_share_one_expandable_group() {
        let calls = [
            ("a", "skill", json!({"name": "research"})),
            ("b", "skill", json!({"name": "draft"})),
            ("c", "skill", json!({"name": "review"})),
            ("d", "opencode.list", json!({})),
            ("e", "opencode.get", json!({})),
            ("f", "smore.lookup", json!({})),
            ("g", "lookup", json!({})),
        ];
        let calls = calls.map(|(id, name, input)| (id, name, ToolPayload::new(name, input, json!({}))));
        let detail = Detail::default();
        let mut rows = GroupAccum::new(("turn", 0), &detail);
        for (i, &(id, name, ref payload)) in calls.iter().enumerate() {
            let step = Step::Tool { id, name, payload, status: &ToolStatus::Completed, files: &[] };
            rows.place_tool((0, i), step, LocKind::Direct, None);
        }
        rows.flush();
        let [Block::Group { steps, at, .. }] = rows.out.as_slice() else { panic!("expected one activity group") };
        assert_eq!(steps.len(), calls.len());
        assert_eq!(view::plan(steps, &[]), [(0, 3), (3, 1), (4, 1), (5, 1), (6, 1)]);
        assert_eq!(view::item_key(steps, at, 0), "skills-a");
        for (step, (id, name, _)) in steps.iter().zip(&calls) {
            let tool = step.tool_ref().unwrap();
            assert_eq!((tool.id, tool.name), (*id, *name));
        }
        let label = activity(steps).unwrap();
        assert_eq!(label.chips, ["S’more Camp", "smore"]);
        assert!(!label.text().contains("opencode"));
        assert!(label.other_clauses.iter().any(|c| c.id == "skill" && c.count == Some(3)));
        assert!(label.cars.iter().any(|car| car.id == "tool" && car.chips == label.chips));
    }

    #[test]
    fn named_calls_keep_their_own_lines() {
        let detail = Detail::default();
        for name in ["read", "write", "edit", "patch", "list", "shell", "glob", "grep", "webfetch", "websearch", "browser_check", "bash", "apply_patch"] {
            let payload = ToolPayload::new(name, json!({}), json!({}));
            let step = Step::Tool { id: "call", name, payload: &payload, status: &ToolStatus::Completed, files: &[] };
            let mut rows = GroupAccum::new(("turn", 0), &detail);
            rows.place_tool((0, 0), step, LocKind::Direct, None);
            rows.flush();
            assert!(matches!(rows.out.as_slice(), [Block::Calls { key, .. }] if key == "l-call"), "{name}");
        }
    }
}

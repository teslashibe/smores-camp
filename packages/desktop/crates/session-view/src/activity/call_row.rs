mod people;

pub use people::{AGENT_PREFIX, HANDOFF_LATEST, REPLY_LATEST, RUN_MARK, handoff, is_handoff, run_note, waiting_call};
pub(crate) use people::latest_key;

use opencode_kit::model::{ToolPayload, ToolStatus, ToolSummary};
use rune::{El, Icon, LocalTime, Tx, col, icon, row, text};

use super::rules;
use crate::TimelineHost;
use crate::detail::{Category, Detail, Placement};
use crate::focus::FocusExt;
use crate::palette::Pal;
use crate::style::{CALL_COUNT, CALL_NOTE, CALL_NOUN, CALL_VERB};
use crate::timeline::rhythm;
use crate::tools::{self, Call};
use crate::turns::{Block, Calls, Loc, LocKind, Step};

pub trait CampRows {
    fn plan_card(&self, p: &Pal, call: &Call) -> Option<El>;
    fn allowed_once(&self, call: &str) -> bool;
    fn face(&self, name: &str, size: f32) -> Option<El>;
    fn clock(&self, epoch_ms: i64) -> LocalTime {
        LocalTime::at(epoch_ms)
    }
    fn squad(&self, _p: &Pal, _session: &str, _child: Option<&str>) -> Option<El> {
        None
    }
    fn squad_stamp(&self, _session: &str, _child: Option<&str>) -> Option<u64> {
        None
    }
    fn squad_working(&self, _session: &str) -> Option<&str> {
        None
    }
}

pub const LINE_H: f32 = 20.0;

macro_rules! glyph {
    ($name:literal, $body:literal) => {
        Icon { name: $name, view: 24.0, body: concat!("<g ", r#"fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round""#, ">", $body, "</g>") }
    };
}
static FILE: Icon = glyph!("camp-call-file", r#"<path d="M6 3h9l5 5v13H6Z M14 3v6h6"/>"#);
static PLUS: Icon = glyph!("camp-call-plus", r#"<path d="M12 5v14 M5 12h14"/>"#);
static PENCIL: Icon = glyph!("camp-call-pencil", r#"<path d="M4 20h4L19 9l-4-4L4 16Z"/>"#);
static EYE: Icon = glyph!("camp-call-eye", r#"<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6"/>"#);
static PROMPT: Icon = glyph!("camp-call-prompt", r#"<path d="m5 8 4 4-4 4"/><path d="M12 16h7"/>"#);
static SEARCH: Icon = glyph!("camp-call-search", r#"<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>"#);
static TOOL: Icon = glyph!("camp-call-tool", r#"<path d="M4 7h10"/><path d="M18 7h2"/><circle cx="16" cy="7" r="2"/><path d="M4 17h4"/><path d="M12 17h8"/><circle cx="10" cy="17" r="2"/>"#);

#[derive(Default, serde::Deserialize)]
struct Marks {
    #[serde(default)]
    card: serde_json::Value,
    #[serde(default)]
    permission: serde_json::Value,
}

fn marks(payload: &ToolPayload) -> Marks {
    let metadata = payload.raw_metadata();
    if !metadata.contains("\"card\"") && !metadata.contains("\"permission\"") {
        return Marks::default();
    }
    serde_json::from_str(&metadata).unwrap_or_default()
}

pub fn has_card(payload: &ToolPayload) -> bool {
    marks(payload).card.as_bool() == Some(true)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Rhythm {
    Line,
    Card,
    Handoff,
}

pub fn rhythm_of(b: &Block) -> Option<Rhythm> {
    match b {
        Block::Calls { key, .. } if key.starts_with(CARD_KEY) => Some(Rhythm::Card),
        Block::Calls { key, .. } if key.starts_with(LINE_KEY) => Some(Rhythm::Line),
        Block::Subagent { step, .. } if is_handoff(step) => Some(Rhythm::Handoff),
        _ => None,
    }
}

pub(crate) const PLAN_TOOL: &str = "todowrite";
const LINE_KEY: &str = "l-";
const CARD_KEY: &str = "td-";
const OPEN_PART: &str = "line";

#[derive(Clone, Copy, PartialEq, Eq)]
enum Reads {
    Path,
    Code,
    Words,
}

fn subject<'a>(name: &str, sum: &'a ToolSummary) -> Option<(&'a str, Reads)> {
    let (found, reads) = match name {
        "read" | "write" => (sum.input.path(), Reads::Path),
        "edit" | "patch" => (sum.input.path().or_else(|| sum.files().first().map(|f| &*f.file)), Reads::Path),
        "list" => (sum.input.path().or_else(|| sum.generic_subtitle()), Reads::Path),
        "shell" => (sum.command(), Reads::Code),
        "glob" | "grep" => (sum.input.pattern().or_else(|| sum.generic_subtitle()), Reads::Code),
        "webfetch" => (sum.generic_subtitle(), Reads::Code),
        _ => (sum.generic_subtitle(), Reads::Words),
    };
    found.filter(|n| !n.trim().is_empty()).map(|n| (n, reads))
}

fn named(name: &str) -> bool {
    matches!(name, "read" | "write" | "edit" | "patch" | "list" | "shell" | "glob" | "grep" | "webfetch" | "websearch") || name.ends_with("_check")
}

pub(crate) fn place<'a>(placement: Placement, rule: &rules::Rule, id: &str, step: Step<'a>, loc: Loc) -> Result<Option<Block<'a>>, Step<'a>> {
    let Some(t) = step.tool_ref() else { return Err(step) };
    let (sum, name) = (t.summary(), rules::current_name(t.name));
    let unfinished = matches!(*t.status, ToolStatus::Pending | ToolStatus::Running);
    let prefix = if *t.status == ToolStatus::Completed && has_card(t.payload) {
        return Ok(None);
    } else if rule.category == Category::Subagents {
        return if unfinished && sum.input.empty_input { Ok(None) } else { Err(step) };
    } else if t.name == PLAN_TOOL {
        if placement == Placement::Hidden || *t.status != ToolStatus::Completed {
            return Err(step);
        }
        CARD_KEY
    } else if placement == Placement::Grouped && loc.kind == LocKind::Direct && is_line(t.name, rule, sum) {
        if unfinished && subject(name, sum).is_none() {
            return Ok(None);
        }
        LINE_KEY
    } else {
        return Err(step);
    };
    Ok(Some(Block::Calls { key: format!("{prefix}{id}"), kind: Calls::One, steps: vec![step], at: vec![loc] }))
}

pub(crate) fn push<'a>(out: &mut Vec<Block<'a>>, block: Option<Block<'a>>) {
    let Some(block) = block else { return };
    let is_card = |b: &Block| matches!(b, Block::Calls { key, .. } if key.starts_with(CARD_KEY));
    if !is_card(&block) {
        return out.push(block);
    }
    let empty = match &block {
        Block::Calls { steps, .. } => steps.first().and_then(Step::tool_ref).is_none_or(|t| t.payload.input()["todos"].as_array().is_none_or(Vec::is_empty)),
        _ => true,
    };
    match (out.iter().rposition(is_card), empty) {
        (Some(card), true) => drop(out.remove(card)),
        (Some(card), false) => {
            if let (Block::Calls { steps, at, .. }, Block::Calls { steps: new, at: new_at, .. }) = (&mut out[card], block) {
                (*steps, *at) = (new, new_at);
            }
        }
        (None, true) => {}
        (None, false) => out.push(block),
    }
}

fn is_line(name: &str, rule: &rules::Rule, sum: &ToolSummary) -> bool {
    if rule.alone || rule.hidden || rule.layout == rules::Layout::Event || sum.shell_message || sum.has_mcp_app() || sum.repeat_count().is_some() {
        return false;
    }
    named(rules::current_name(name))
}

pub fn draws(detail: &Detail, c: &Call) -> bool {
    let sum = c.summary();
    let rule = rules::rule_summary(c.name, sum);
    detail.placement(rule.category) == Placement::Grouped && is_line(c.name, &rule, sum)
}

#[allow(clippy::too_many_arguments)]
pub fn calls_row<S: TimelineHost>(s: &S, p: &Pal, session: &str, kind: Calls, steps: &[Step], live: bool, pt: f32, detail: &dyn Fn() -> El) -> Option<El> {
    let [step] = steps else { return None };
    let t = step.tool_ref().filter(|_| kind == Calls::One)?;
    let c = Call::from_payload(t.id, t.name, t.status, t.payload);
    let camp = s.camp_rows();
    if t.name == PLAN_TOOL {
        return Some(camp.and_then(|host| host.plan_card(p, &c)).map_or_else(col, |card| col().w_full().pt(pt).child(card)));
    }
    if !draws(&s.timeline_detail(), &c) {
        return None;
    }
    let noted = camp.is_some_and(|host| host.allowed_once(c.id)) || marks(c.payload).permission.as_str() == Some("once");
    let pt = if noted && (pt - rhythm::LINE_GAP).abs() < 0.5 { rhythm::S } else { pt };
    let note = noted.then(|| text(opencode_i18n::t!("rune.camp.timeline.allowedOnce")).key("allowed-once").dir(rune::Direction::Auto).font(CALL_NOTE).color(p.success));
    let key = tools::sub_key(c.id, OPEN_PART);
    let open = s.expanded().contains(&key);
    let opened = col().w_full().gap(rhythm::LINE_GAP).child(line(s, p, session, &c, live, open, key)).children(open.then(detail));
    Some(col().w_full().pt(pt).gap(rhythm::S).children(note).child(opened))
}

fn line<S: TimelineHost>(s: &S, p: &Pal, session: &str, c: &Call, live: bool, open: bool, key: String) -> El {
    use opencode_i18n::t;
    let sum = c.summary();
    let name = rules::current_name(c.name);
    let unfinished = matches!(c.status, ToolStatus::Pending | ToolStatus::Running);
    let failed = rules::failed_summary(c.name, c.status, sum);
    let (glyph, verb): (&Icon, &str) = match name {
        "read" | "webfetch" => (&FILE, if unfinished { t!("rune.camp.timeline.reading") } else { t!("rune.activity.read") }),
        "write" => (&PLUS, if unfinished { t!("rune.camp.timeline.writing") } else { t!("rune.camp.timeline.wrote") }),
        "edit" | "patch" => (&PENCIL, if unfinished { t!("rune.camp.timeline.editing") } else { t!("ui.timeline.activity.edited") }),
        "shell" => (&PROMPT, if unfinished { t!("rune.camp.timeline.running") } else { t!("ui.timeline.activity.ran") }),
        "list" | "glob" | "grep" | "websearch" => (&SEARCH, if unfinished { t!("rune.camp.timeline.searching") } else { t!("rune.camp.timeline.searched") }),
        other if other.ends_with("_check") => (&EYE, if unfinished { t!("rune.camp.timeline.checking") } else { t!("rune.camp.timeline.checked") }),
        _ => (&TOOL, if unfinished { t!("rune.camp.timeline.using") } else { t!("ui.timeline.activity.used") }),
    };
    let (noun, reads) = match subject(name, sum) {
        Some((path, Reads::Path)) => (Some(tools::session_relative(s, session, path).to_owned()), Reads::Path),
        Some((words, reads)) => (Some(tools::plain::one_line(words)), reads),
        None => (None, Reads::Words),
    };
    let verb = if failed { crate::turns::tool_title(name) } else { verb };
    let noun = noun.filter(|n| !n.is_empty());
    let (added, removed) = if !failed && matches!(name, "write" | "edit" | "patch") { tools::files::raw_entries(c).fold((0, 0), |(a, d), e| (a + e.1, d + e.2)) } else { (0, 0) };
    let said = noun.as_deref().map_or_else(|| verb.to_owned(), |n| format!("{verb} {n}"));
    let said = if failed { format!("{said}, {}", t!("ui.toolErrorCard.failed")) } else { said };
    let verb = if live && unfinished { crate::working::shimmer(s, p, verb, CALL_VERB) } else { text(verb).key("verb").font(CALL_VERB).color(p.text) };
    let glyph = if failed { icon(&rune_theme_opencode::icons::OUTLINE_HEXAGONAL_WARNING, 16.0).key("glyph").color(p.danger) } else { icon(glyph, 16.0).key("glyph").color(p.muted) };
    let count = |key: &'static str, sign: char, n: u64, ink| (n > 0).then(|| text(format!("{sign}{n}")).key(key).dir(rune::Direction::Ltr).font(CALL_COUNT).color(ink));
    let dir = if reads == Reads::Words { rune::Direction::Auto } else { rune::Direction::Ltr };
    let tool = tools::key(c.id);
    let line = row()
        .key(format!("call-{}", c.id))
        .h(LINE_H).ml(-4.0).pl(4.0).pr(8.0).gap(8.0).center_y().radius(6.0).shrink().min_w(0.0)
        .role("button")
        .label(said)
        .expanded(open)
        .hover(p.hover).press(p.pressed).focus_default(p)
        .child(glyph.a11y_hidden())
        .child(verb)
        .children(noun.map(|n| text(n).key("noun").dir(dir).font(CALL_NOUN).color(p.muted).max_lines(1).truncate_fade().shrink().min_w(0.0)))
        .children(count("added", '+', added, p.success))
        .children(count("removed", '\u{2212}', removed, p.danger))
        .on_press(move |s: &mut S, tx: &mut Tx| {
            if crate::plain_click(tx) {
                tx.instant();
                if crate::disclosure::toggle_expanded(s, &key) {
                    crate::disclosure::set_open(s, &tool, true);
                }
            }
        });
    row().w_full().child(line)
}

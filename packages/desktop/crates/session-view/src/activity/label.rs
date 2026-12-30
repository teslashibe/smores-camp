use rustc_hash::{FxHashMap, FxHashSet};

use super::events::{self, Event, Kind, Verb};
use super::rules::{self, Layout, Mode};
use crate::turns::Step;

fn display_name(name: &str) -> &str {
    if name.eq_ignore_ascii_case("opencode") { "S’more Camp" } else { name }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Clause {
    pub id: String,
    pub count: Option<usize>,
    pub text: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Car {
    pub id: String,
    pub verb: String,
    pub chips: Vec<String>,
    pub clauses: Vec<Clause>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Activity {
    pub verb: String,
    pub chips: Vec<String>,
    pub main: String,
    pub main_clauses: Vec<Clause>,
    pub others: Vec<String>,
    pub other_clauses: Vec<Clause>,
    pub other_chips: Vec<String>,
    pub other_chips_verb: Option<String>,
    pub cars: Vec<Car>,
}

impl Activity {
    pub fn text(&self) -> String {
        let words = |v: &[String]| v.iter().map(|s| s.len() + 2).sum::<usize>();
        let chips = words(&self.chips) + words(&self.others) + words(&self.other_chips);
        let cap = self.verb.len() + self.main.len() + chips + self.other_chips_verb.as_ref().map_or(0, |v| v.len() + 1) + 6;
        let mut out = String::with_capacity(cap);
        let verb = (!self.verb.is_empty()).then_some(self.verb.as_str());
        let main = (!self.main.is_empty()).then_some(self.main.as_str());
        let head = verb.into_iter().chain(self.chips.iter().map(String::as_str)).chain(main);
        push_joined(&mut out, head, " ");
        if self.others.is_empty() && self.other_chips.is_empty() {
            return out;
        }
        out.push_str(" · ");
        push_joined(&mut out, self.others.iter().map(String::as_str), ", ");
        if !self.other_chips.is_empty() {
            if !self.others.is_empty() {
                out.push_str(", ");
            }
            if let Some(v) = &self.other_chips_verb {
                out.push_str(v);
                out.push(' ');
            }
            push_joined(&mut out, self.other_chips.iter().map(String::as_str), " ");
        }
        out
    }
}

fn push_joined<'a>(out: &mut String, parts: impl Iterator<Item = &'a str>, sep: &str) {
    for (i, part) in parts.enumerate() {
        if i > 0 {
            out.push_str(sep);
        }
        out.push_str(part);
    }
}

pub fn step_event(st: &Step) -> Option<Event> {
    if let Some(t) = st.tool_ref() {
        let sum = t.summary();
        return (rules::rule_summary(t.name, sum).layout == Layout::Event)
            .then(|| events::tool_event_summary(t.id, t.name, t.status, sum))
            .flatten();
    }
    match st {
        Step::Notice(n) => events::notice_event(n),
        _ => None,
    }
}

pub fn work_events(steps: &[Step]) -> Vec<Event> {
    enum Fate { Drop, Keep, Ended { verb: Verb, failed: bool } }
    let evs: Vec<Option<Event>> = steps.iter().map(step_event).collect();
    let fates: Vec<Fate> = {
        let launched: FxHashSet<(Kind, &str)> =
            steps.iter().zip(&evs).filter(|(st, _)| st.tool_ref().is_some()).filter_map(|(_, e)| events::work_key(e.as_ref()?)).collect();
        let notices = steps.iter().zip(&evs).filter(|(st, _)| matches!(st, Step::Notice(_))).filter_map(|(_, e)| e.as_ref());
        let reports: FxHashMap<(Kind, &str), &Event> = notices.filter_map(|e| events::work_key(e).map(|key| (key, e))).collect();
        steps
            .iter()
            .zip(&evs)
            .map(|(st, e)| match (st, e) {
                (_, None) => Fate::Drop,
                (Step::Notice(_), Some(e)) => {
                    if events::work_key(e).is_none_or(|key| !launched.contains(&key)) { Fate::Keep } else { Fate::Drop }
                }
                (st, Some(e)) if st.tool_ref().is_some() => match events::work_key(e).and_then(|key| reports.get(&key)) {
                    Some(o) if e.verb == Verb::Started => Fate::Ended { verb: o.verb, failed: o.failed },
                    _ => Fate::Keep,
                },
                _ => Fate::Drop,
            })
            .collect()
    };
    evs.into_iter()
        .zip(fates)
        .filter_map(|(e, fate)| match fate {
            Fate::Drop => None,
            Fate::Keep => e,
            Fate::Ended { verb, failed } => e.map(|e| Event { verb, failed, running: false, ..e }),
        })
        .collect()
}

const PRIORITY: [Mode; 4] = [Mode::Edit, Mode::Run, Mode::Tool, Mode::Explore];

#[derive(Default)]
struct Counts<'s> {
    files: Vec<&'s str>,
    seen_files: FxHashSet<&'s str>,
    reads: FxHashSet<&'s str>,
    direct_namespaces: Vec<&'s str>,
    seen_namespaces: FxHashSet<&'s str>,
    used: Vec<&'s str>,
    seen_used: FxHashSet<&'s str>,
    searches: u32,
    web_searches: u32,
    pages: u32,
    skills: u32,
    runs: u32,
    model_calls: u32,
    flags: u8,
}

#[cfg(target_pointer_width = "64")]
const _: () = assert!(std::mem::size_of::<Counts<'_>>() <= 296);

impl<'s> Counts<'s> {
    const FLAG_EDIT: u8 = 1 << 0;
    const FLAG_RUN: u8 = 1 << 1;
    const FLAG_TOOL: u8 = 1 << 2;
    const FLAG_EXPLORE: u8 = 1 << 3;
    const FLAG_UNKNOWN_TOOL: u8 = 1 << 4;

    #[inline]
    fn set_flag(&mut self, bit: u8) { self.flags |= bit; }

    #[inline]
    const fn has_flag(&self, bit: u8) -> bool { (self.flags & bit) != 0 }

    fn add_file(&mut self, p: &'s str) {
        if self.seen_files.insert(p) {
            self.files.push(p);
        }
    }

    fn use_tool(&mut self, title: &'s str, unknown: bool) {
        if unknown {
            self.set_flag(Self::FLAG_UNKNOWN_TOOL);
        } else if self.seen_used.insert(title) {
            self.used.push(title);
        }
    }

    fn record_summary(&mut self, raw_name: &'s str, summary: &'s opencode_kit::model::ToolSummary, rule: rules::Rule, script_steps: bool) {
        match rule.mode {
            Mode::Edit => {
                self.set_flag(Self::FLAG_EDIT);
                let mut any = false;
                for f in summary.files() {
                    self.add_file(&f.file);
                    any = true;
                }
                if !any && let Some(p) = summary.input.path() {
                    self.add_file(p);
                }
            }
            Mode::Run => {
                self.set_flag(Self::FLAG_RUN);
                bump(&mut self.runs, 1);
            }
            Mode::Tool => {
                self.set_flag(Self::FLAG_TOOL);
                let name = rules::current_name(raw_name);
                if name == crate::turns::codemode::CODEMODE_LLM_TOOL {
                    bump(&mut self.model_calls, 1);
                } else if let Some((ns, _)) = crate::turns::codemode::split_tool_namespace(name) {
                    if self.seen_namespaces.insert(ns) {
                        self.direct_namespaces.push(ns);
                    }
                } else {
                    let title = crate::turns::tool_title(name);
                    self.use_tool(title, script_steps && title == name);
                }
            }
            Mode::Explore => self.set_flag(Self::FLAG_EXPLORE),
        }
        match rule.name {
            "read" => {
                if let Some(p) = summary.input.path() {
                    self.reads.insert(p);
                }
            }
            "glob" | "grep" | "list" | "codemode_search" => bump(&mut self.searches, 1),
            "websearch" => bump(&mut self.web_searches, 1),
            "webfetch" => bump(&mut self.pages, 1),
            "skill" => bump(&mut self.skills, 1),
            _ => {}
        }
    }

    fn record_script_summary(&mut self, summary: &'s opencode_kit::model::ToolSummary) -> bool {
        let Some(exec) = summary.execute() else { return false };
        let g = &exec.group;
        if !g.any {
            return false;
        }
        let modes = [(g.has_edit, Self::FLAG_EDIT), (g.has_explore, Self::FLAG_EXPLORE), (g.runs > 0, Self::FLAG_RUN), (g.model_calls > 0, Self::FLAG_TOOL)];
        for (_, bit) in modes.into_iter().filter(|&(on, _)| on) {
            self.set_flag(bit);
        }
        for r in &g.reads {
            self.reads.insert(r.as_ref());
        }
        for (n, by) in [(&mut self.runs, g.runs), (&mut self.model_calls, g.model_calls), (&mut self.searches, g.searches)] {
            bump(n, by);
        }
        for (n, by) in [(&mut self.web_searches, g.web_searches), (&mut self.pages, g.pages), (&mut self.skills, g.skills)] {
            bump(n, by);
        }
        for tool in &g.tools {
            self.set_flag(Self::FLAG_TOOL);
            let title = crate::turns::tool_title(tool);
            self.use_tool(title, title == tool.as_ref());
        }
        true
    }

    fn has_mode(&self, m: Mode) -> bool {
        match m {
            Mode::Edit => self.has_flag(Self::FLAG_EDIT),
            Mode::Run => self.has_flag(Self::FLAG_RUN),
            Mode::Tool => self.has_flag(Self::FLAG_TOOL),
            Mode::Explore => self.has_flag(Self::FLAG_EXPLORE),
        }
    }
}

fn bump(n: &mut u32, by: usize) {
    *n = n.saturating_add(u32::try_from(by).unwrap_or(u32::MAX));
}

fn clause(id: impl Into<String>, count: Option<usize>, text: String) -> Clause {
    Clause { id: id.into(), count, text }
}

fn car(id: impl Into<String>, verb: &str, chips: Vec<String>, clauses: Vec<Clause>) -> Car {
    Car { id: id.into(), verb: verb.to_owned(), chips, clauses }
}

fn shell_clause(b: &events::Bucket, text: String) -> Clause {
    clause(format!("shell-{:?}", b.verb), Some(b.count), text)
}

fn shell_car(b: &events::Bucket) -> Car {
    let text = opencode_i18n::plural!("ui.timeline.event.shells", b.count);
    car(format!("shell-{:?}", b.verb), events::verb_word(b.verb), Vec::new(), vec![shell_clause(b, text)])
}

fn mode_verb(mode: Mode) -> &'static str {
    match mode {
        Mode::Explore => opencode_i18n::t!("ui.timeline.activity.explored"),
        Mode::Edit => opencode_i18n::t!("ui.timeline.activity.edited"),
        Mode::Run => opencode_i18n::t!("ui.timeline.activity.ran"),
        Mode::Tool => opencode_i18n::t!("ui.timeline.activity.used"),
    }
}

pub fn activity<'s>(steps: &[Step<'s>]) -> Option<Activity> {
    activity_with(steps, false)
}

pub fn activity_with<'s>(steps: &[Step<'s>], script_steps: bool) -> Option<Activity> {
    let work = work_events(steps);
    activity_with_work(steps, &work, script_steps)
}

pub fn activity_with_work<'s>(steps: &[Step<'s>], work: &[Event], script_steps: bool) -> Option<Activity> {
    use opencode_i18n::{plural, t};
    let mut counts = Counts::default();
    let mut fallback_scripts: Vec<&str> = Vec::new();
    let mut non_fallback_calls = false;
    for st in steps {
        let Some(t) = st.tool_ref() else { continue };
        let sum = t.summary();
        let rule = rules::rule_summary(t.name, sum);
        if rule.layout == Layout::Event {
            continue;
        }
        if rule.name == "shell" && !sum.from_execute() && !rules::shell_started(t.status, sum) {
            continue;
        }
        if (script_steps || sum.script_error()) && rule.name == "execute" {
            if counts.record_script_summary(sum) {
                non_fallback_calls = true;
            } else {
                fallback_scripts.push(t.id);
            }
            continue;
        }
        non_fallback_calls = true;
        counts.record_summary(t.name, sum, rule, script_steps);
    }
    let (buckets, _) = events::summarize_shells(work);
    let launched: Vec<String> = buckets.iter().map(|b| events::launch_count(b.verb, b.count)).collect();
    let mut other_script_files = false;
    for st in steps {
        if let &Step::Change { script, file, .. } = st
            && !file.file.is_empty()
        {
            counts.add_file(&file.file);
            if !fallback_scripts.contains(&script) {
                other_script_files = true;
            }
        }
    }
    if !fallback_scripts.is_empty() && !non_fallback_calls && !other_script_files && buckets.is_empty() {
        counts.set_flag(Counts::FLAG_RUN);
        bump(&mut counts.runs, fallback_scripts.len());
    }
    let edits = |m: Mode| m == Mode::Edit && !counts.files.is_empty();
    let Some(mode) = PRIORITY.into_iter().find(|&m| edits(m) || (!(m == Mode::Edit && script_steps) && counts.has_mode(m))) else {
        let first = buckets.first()?;
        let main = plural!("ui.timeline.event.shells", first.count);
        return Some(Activity {
            verb: events::verb_word(first.verb).to_owned(),
            chips: Vec::new(),
            main_clauses: vec![shell_clause(first, main.clone())],
            main,
            others: launched[1..].to_vec(),
            other_clauses: buckets[1..].iter().zip(&launched[1..]).map(|(b, text)| shell_clause(b, text.clone())).collect(),
            other_chips: Vec::new(),
            other_chips_verb: None,
            cars: buckets.iter().map(shell_car).collect(),
        });
    };
    let files = &counts.files;
    let explore = |main: bool| -> Vec<Clause> {
        let n = counts.reads.len();
        let [searches, web_searches, pages, skills] = [counts.searches, counts.web_searches, counts.pages, counts.skills].map(|n| n as usize);
        [
            ("read", n, if main { plural!("ui.timeline.activity.files", n) } else { plural!("ui.timeline.activity.reads", n) }),
            ("search", searches, plural!("ui.timeline.activity.searches", searches)),
            ("web-search", web_searches, plural!("ui.timeline.activity.webSearches", web_searches)),
            ("page", pages, plural!("ui.timeline.activity.pages", pages)),
            ("skill", skills, plural!("ui.timeline.activity.skills", skills)),
        ]
        .into_iter()
        .filter(|&(_, n, _)| n > 0)
        .map(|(id, n, text)| clause(id, Some(n), text))
        .collect()
    };
    let runs = counts.runs as usize;
    let commands: Vec<Clause> = (runs > 0).then(|| clause("command", Some(runs), plural!("ui.timeline.activity.commands", runs))).into_iter().collect();
    let calls = counts.model_calls as usize;
    let mut used: Vec<Clause> = (calls > 0).then(|| clause("model-call", Some(calls), plural!("ui.timeline.activity.modelCalls", calls))).into_iter().collect();
    let unknown_tool = counts.has_flag(Counts::FLAG_UNKNOWN_TOOL);
    used.extend(counts.used.into_iter().map(|u| clause(format!("tool-{u}"), None, display_name(u).to_owned())));
    if unknown_tool {
        let other = t!("ui.timeline.activity.otherTool");
        if counts.seen_used.insert(other) {
            used.push(clause("tool-other", None, other.to_owned()));
        }
    }
    let others_of = |m: Mode| -> Vec<Clause> {
        match m {
            Mode::Explore => explore(false),
            Mode::Edit if !files.is_empty() => vec![clause("edit", Some(files.len()), plural!("ui.timeline.activity.editedFiles", files.len()))],
            Mode::Edit => Vec::new(),
            Mode::Run => commands.clone(),
            Mode::Tool => used.clone(),
        }
    };
    let edit_clauses = || -> Vec<Clause> {
        if files.len() > 2 {
            return vec![clause("edit", Some(files.len()), plural!("ui.timeline.activity.files", files.len()))];
        }
        files
            .iter()
            .map(|p| {
                let name = crate::tools::file_name(p).to_owned();
                clause(format!("edit-file-{name}"), None, name)
            })
            .collect()
    };
    let main_clauses: Vec<Clause> = match mode {
        Mode::Edit => edit_clauses(),
        Mode::Run => commands.clone(),
        Mode::Tool => used.clone(),
        Mode::Explore => explore(true),
    };
    let mut main = String::with_capacity(main_clauses.iter().map(|c| c.text.len() + 2).sum());
    push_joined(&mut main, main_clauses.iter().map(|c| c.text.as_str()), ", ");
    let launched_clauses = buckets.iter().zip(&launched).map(|(b, text)| shell_clause(b, text.clone()));
    let other_clauses: Vec<Clause> = PRIORITY.into_iter().filter(|m| *m != mode).flat_map(others_of).chain(launched_clauses).collect();
    let others = other_clauses.iter().map(|c| c.text.clone()).collect();
    let direct_namespaces: Vec<String> = counts.direct_namespaces.into_iter().map(|ns| display_name(ns).to_owned()).collect();
    let (chips, other_chips) = if mode == Mode::Tool {
        (direct_namespaces, Vec::new())
    } else {
        (Vec::new(), direct_namespaces)
    };
    let other_chips_verb = (!other_chips.is_empty()).then(|| t!("ui.timeline.activity.usedOther").to_owned());
    let mut cars: Vec<Car> = Vec::new();
    if !files.is_empty() {
        cars.push(car("edit", mode_verb(Mode::Edit), Vec::new(), edit_clauses()));
    }
    if !commands.is_empty() {
        cars.push(car("run", mode_verb(Mode::Run), Vec::new(), commands.clone()));
    }
    let ns_chips = if mode == Mode::Tool { chips.clone() } else { other_chips.clone() };
    if !used.is_empty() || !ns_chips.is_empty() {
        cars.push(car("tool", mode_verb(Mode::Tool), ns_chips, used.clone()));
    }
    let explore_clauses = explore(true);
    if !explore_clauses.is_empty() {
        let verb = if counts.reads.is_empty() { mode_verb(Mode::Explore) } else { t!("rune.activity.read") };
        cars.push(car("explore", verb, Vec::new(), explore_clauses));
    }
    cars.extend(buckets.iter().map(shell_car));
    Some(Activity { verb: mode_verb(mode).to_owned(), chips, main, main_clauses, others, other_clauses, other_chips, other_chips_verb, cars })
}

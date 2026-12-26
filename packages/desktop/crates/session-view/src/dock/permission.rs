//! The permission dock stands in the composer's card while a tool waits for approval
//! (DesktopPermission). Requests appear in FIFO order and stay pinned until resolved, cancelled,
//! or switched away from. A queue counter shows when more than one waits, and the first line
//! names a subagent that asks. With auto-accept on, only requests marked `required` appear.
//!
//! A press claims the request: its buttons go off until the server takes the reply, then the dock
//! goes and the next queued request (or the composer with its draft) takes its place
//! (`permission-machine.ts`).

use opencode_i18n::t;
use opencode_kit::model::{Pending, PermissionAutomation};
use rune::{Direction, El, TextStyle, Tx, col, el, icon, row, text};
use rune_theme_opencode::icons as ic;

use super::camp::{self, Kind};
use super::{DockHost, face_transition, ops};
use crate::palette::Pal;

/// Queue position (`1 of 3`): muted tabular digits so width stays steady as the queue drains.
const COUNTER: TextStyle = TextStyle::new(13.0, 400.0).lh(20.0).features("\"tnum\"");
/// Scroll longer requests without moving the decisions off screen.
const PATTERNS_MAX_H: f32 = 240.0;

/// Single-slot FIFO permission queue state.
///
/// Intentional divergence from official Desktop's `sessionPermissionRequest`
/// (`packages/app/src/session/requests/session-request-tree.ts:57-64`), which walks
/// `[sessionID, ...descendants]` on every read and lets a later main-session request replace an
/// unanswered subagent request mid-read (`anomalyco/opencode#63838`, `#64010`). Pinning the open
/// request here keeps it stable until resolved, cancelled, or switched away from, and drains
/// concurrent requests strictly in FIFO arrival order.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum QueueState {
    #[default]
    Empty,
    Showing {
        session: String,
        request_id: String,
    },
}

/// Events that advance [`QueueState`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum QueueEvent<'a> {
    /// Reconcile the pinned request against the active session and its FIFO queue of waiting
    /// permission IDs.
    Sync {
        session: Option<&'a str>,
        queue: &'a [&'a str],
    },
    /// Drop the pinned request immediately (e.g. when forgotten on reply/cancel).
    Clear,
}

/// Pure transition for the permission dock's single-slot FIFO queue. Returns `true` when the
/// pinned `(session, request_id)` changed.
pub fn step(state: &mut QueueState, event: QueueEvent<'_>) -> bool {
    let next = match event {
        QueueEvent::Clear => QueueState::Empty,
        QueueEvent::Sync { session: None, .. } | QueueEvent::Sync { queue: &[], .. } => {
            QueueState::Empty
        }
        QueueEvent::Sync {
            session: Some(session),
            queue,
        } => {
            let keep = match state {
                QueueState::Showing {
                    session: cur,
                    request_id,
                } if cur == session => queue
                    .contains(&request_id.as_str())
                    .then(|| request_id.clone()),
                _ => None,
            };
            let request_id = keep.unwrap_or_else(|| queue[0].to_owned());
            QueueState::Showing {
                session: session.to_owned(),
                request_id,
            }
        }
    };
    if *state == next {
        return false;
    }
    *state = next;
    true
}

/// What the tool does, in Desktop's words (`settings.permissions.tool.<action>.description`).
/// Desktop has none for `shell` (its key is still `bash`), so a command shows the tool's name.
pub fn description(action: &str) -> Option<&'static str> {
    Some(match action {
        "read" => opencode_i18n::t!("settings.permissions.tool.read.description"),
        "edit" => opencode_i18n::t!("settings.permissions.tool.edit.description"),
        "glob" => opencode_i18n::t!("settings.permissions.tool.glob.description"),
        "grep" => opencode_i18n::t!("settings.permissions.tool.grep.description"),
        "list" => opencode_i18n::t!("settings.permissions.tool.list.description"),
        "bash" => opencode_i18n::t!("settings.permissions.tool.bash.description"),
        "task" => opencode_i18n::t!("settings.permissions.tool.task.description"),
        "skill" => opencode_i18n::t!("settings.permissions.tool.skill.description"),
        "lsp" => opencode_i18n::t!("settings.permissions.tool.lsp.description"),
        "todowrite" => opencode_i18n::t!("settings.permissions.tool.todowrite.description"),
        "webfetch" => opencode_i18n::t!("settings.permissions.tool.webfetch.description"),
        "websearch" => opencode_i18n::t!("settings.permissions.tool.websearch.description"),
        "external_directory" => {
            opencode_i18n::t!("settings.permissions.tool.external_directory.description")
        }
        "doom_loop" => opencode_i18n::t!("settings.permissions.tool.doom_loop.description"),
        _ => return None,
    })
}

/// The key of the permission's card, which takes focus when the request arrives.
pub const PERMISSION_FOCUS: &str = "permission-card";

/// Last reconciled permission-sync inputs stored directly on `Dock` (interior-mutable so
/// settled-frame updates never dirty the tracked `Dock` slot, with full per-host isolation).
pub(super) struct SettledSync {
    pub(super) session: String,
    stamp: u64,
    auto_accept: bool,
    pub(super) pinned: Option<String>,
}

fn queue_matches(state: &QueueState, session: &str, pinned: Option<&str>) -> bool {
    match (state, pinned) {
        (QueueState::Empty, None) => true,
        (
            QueueState::Showing {
                session: cur,
                request_id,
            },
            Some(id),
        ) => cur == session && request_id == id,
        _ => false,
    }
}

fn sync_str(slot: &mut String, value: &str) {
    if slot != value {
        slot.clear();
        slot.push_str(value);
    }
}

pub(super) fn is_settled(dock: &super::Dock, session: &str, stamp: u64, auto_accept: bool) -> bool {
    dock.permission_sync.borrow().as_ref().is_some_and(|e| {
        e.stamp == stamp
            && e.auto_accept == auto_accept
            && e.session == session
            && queue_matches(&dock.permission, session, e.pinned.as_deref())
    })
}

pub(super) fn record_settled(
    dock: &super::Dock,
    session: &str,
    stamp: u64,
    auto_accept: bool,
    pinned: Option<&str>,
) {
    let mut slot = dock.permission_sync.borrow_mut();
    if let Some(entry) = slot.as_mut() {
        sync_str(&mut entry.session, session);
        entry.stamp = stamp;
        entry.auto_accept = auto_accept;
        match (&mut entry.pinned, pinned) {
            (Some(cur), Some(val)) => sync_str(cur, val),
            (p, val) => *p = val.map(str::to_owned),
        }
        return;
    }
    *slot = Some(SettledSync {
        session: session.to_owned(),
        stamp,
        auto_accept,
        pinned: pinned.map(str::to_owned),
    });
}

pub(super) fn clear_settled(dock: &super::Dock) {
    if dock.permission_sync.borrow().is_some() {
        *dock.permission_sync.borrow_mut() = None;
    }
}

/// Reconciles the pinned permission request with the active session's FIFO queue. Only writes to
/// `Dock` when the state actually changes so idle frames never dirty the tracked dock slot.
#[inline]
pub fn sync<S: DockHost>(s: &mut S) -> bool {
    ops::perm_sync(s)
}

/// The permission the open page shows: none while a question stands in the composer's place or
/// auto-accept answers them. A subagent's page shows its own and its subagents'.
#[inline]
pub fn asked<S: DockHost>(s: &S) -> Option<Pending> {
    ops::perm_asked(s)
}

/// Active permission id only when it is both the displayed dock face and the exact permission
/// currently rendered in this window (matching server, active session, id, and request session).
#[inline]
pub fn rendered_id<S: DockHost>(s: &S) -> Option<String> {
    ops::perm_rendered_id(s)
}

/// Display label identifying the subagent session that raised a permission request when it
/// differs from the currently viewed session.
#[inline]
pub fn origin<S: DockHost>(s: &S, request_session: &str) -> Option<String> {
    ops::perm_origin(s, request_session)
}

/// A press on the dock: the reply goes, the queue advances if already settled, and the composer
/// (or the next request) takes the dock's place.
#[inline]
pub fn decide<S: DockHost>(s: &mut S, id: &str, decision: &str, tx: &mut Tx) {
    ops::perm_decide(s, id, decision, tx);
}

/// What kind of thing the request is, in the header's badge.
fn badge(action: &str, automation: bool) -> &'static str {
    if automation {
        return t!("rune.camp.docks.permission.badge.automation");
    }
    match action.trim() {
        "shell" | "bash" => t!("rune.camp.docks.permission.badge.command"),
        "edit" | "write" | "patch" | "multiedit" | "apply_patch" => t!("rune.camp.docks.permission.badge.edit"),
        "read" | "list" | "glob" | "grep" | "lsp" => t!("rune.camp.docks.permission.badge.read"),
        "webfetch" | "websearch" => t!("rune.camp.docks.permission.badge.web"),
        "external_directory" => t!("rune.camp.docks.permission.badge.outside"),
        "task" | "subagent" => t!("rune.camp.docks.permission.badge.helper"),
        _ => t!("rune.camp.docks.permission.badge.tool"),
    }
}

/// The first line: who asks and in which folder. A subagent's request names the subagent; the
/// host names a team member, else the line names the assistant.
fn who_line<S: DockHost>(s: &S, action: &str, request_session: &str, automation: bool) -> Option<String> {
    let asker = s.dock_asker(s.active_session_id()?)?;
    let who = origin(s, request_session)
        .or(asker.name)
        .unwrap_or_else(|| t!("rune.camp.docks.assistant").to_owned());
    Some(match asker.folder {
        Some(folder) if matches!(action.trim(), "shell" | "bash") && !automation => {
            t!("rune.camp.docks.permission.who.command", who = who, folder = folder)
        }
        Some(folder) => t!("rune.camp.docks.permission.who.other", who = who, folder = folder),
        None => t!("rune.camp.docks.permission.who.noFolder", who = who),
    })
}

/// The tint under the command and the badge: the board's `surface-2`.
fn tint(p: &Pal) -> rune::Color {
    p.look.map_or(p.q.neutral, |look| look.tint)
}

#[inline(never)]
fn header_row(p: &Pal, badge: &str, total: usize, chip: Option<El>) -> El {
    let counter = (total > 1).then(|| {
        text(t!("rune.permission.queue", current = 1, total = total))
            .key("permission-queue-count")
            .font(COUNTER)
            .color(p.muted)
    });
    // The session's permission mode, as the composer's chip shows it, under its word, which names
    // the pair for a screen reader.
    let mode = chip.map(|chip| {
        row()
            .key("permission-mode")
            .role("group")
            .labelled_by("permission-mode-word")
            .gap(8.0)
            .center_y()
            .child(text(t!("rune.camp.composer.permissions")).key("permission-mode-word").font(camp::WORDS).color(p.muted))
            .child(chip)
    });
    row()
        .key("permission-header")
        .w_full()
        .h(28.0)
        .gap(8.0)
        .center_y()
        .child(icon(&camp::LOCK, 16.0).key("permission-icon").a11y_hidden().color(p.icon))
        .child(
            text(t!("notification.permission.title"))
                .key("permission-title")
                .font(camp::WORDS_MED)
                .color(p.text)
                .max_lines(1)
                .shrink()
                .min_w(0.0),
        )
        .child(opencode_ui::widgets::badge(p, badge).key("permission-badge"))
        .children(counter)
        .child(el().grow(1.0))
        .children(mode)
}

#[inline(never)]
fn permission_patterns_list(p: &Pal, action: &str, lines: Vec<(String, Detail)>, limit: f32) -> (El, El) {
    let list = col()
        .key("permission-pattern-list")
        .w_full()
        .gap(10.0)
        .children(lines.into_iter().enumerate().map(|(i, (line, kind))| detail_row(p, action, i, line, kind)));
    (col().w_full().max_h(limit).scroll_edge_fade(12.0), list)
}

#[inline(never)]
fn permission_card_frame(said: String, header: El, details: Option<El>, answers: (El, Option<El>, El), fade: rune::Transition) -> El {
    let (deny, always, once) = answers;
    let footer = row()
        .key("permission-footer")
        .w_full()
        .mt(4.0)
        .gap(8.0)
        .center_y()
        .child(deny)
        .child(el().grow(1.0))
        .children(always)
        .child(once);
    col()
        .key(PERMISSION_FOCUS)
        .role("region")
        .labelled_by("permission-title")
        .description(said)
        .focusable(true)
        .tab_index(-1)
        .landmark_entry()
        .w_full()
        .padding(16.0)
        .gap(10.0)
        .transition(fade)
        .child(header)
        .children(details)
        .child(footer)
}

/// The approval covers future runs of the named automation rather than a single invocation.
pub fn automation_question(action: &str) -> String {
    let action = action.trim();
    match action {
        "" => t!("rune.permission.allowAutomation").to_owned(),
        "read" => t!("rune.permission.automationRead").to_owned(),
        _ => t!("rune.permission.automation", action = action),
    }
}

/// Only shell commands and automation source are executable. Paths, URLs and tool
/// arguments are ordinary rows, even when they share a scroll area with code.
enum Detail {
    Text,
    /// The tool's own note on what the request does, in the muted colour under the command.
    Note,
    Argument,
    Target,
    Code,
}

fn detail_row(p: &Pal, action: &str, index: usize, line: String, kind: Detail) -> El {
    let key = format!("pattern-{index}");
    let ink = if matches!(kind, Detail::Note) { p.muted } else { p.text };
    let words = text(line).key(key).font(camp::WORDS).color(ink).wrap_anywhere();
    match kind {
        Detail::Text | Detail::Note => words.dir(Direction::Auto),
        Detail::Argument => words.dir(Direction::Ltr),
        Detail::Code => col()
            .w_full()
            .px(12.0)
            .py(10.0)
            .radius(6.0)
            .fill(tint(p))
            .child(words.font(camp::CODE).dir(Direction::Ltr)),
        Detail::Target => {
            let glyph = match action {
                "read" | "edit" => &ic::FILE_DOCUMENT,
                "external_directory" | "list" => &ic::FOLDER,
                "webfetch" => &ic::GLOBE,
                "websearch" | "glob" | "grep" => &ic::MAGNIFYING_GLASS,
                _ => return words.dir(Direction::Auto),
            };
            let dir = if action == "websearch" { Direction::Auto } else { Direction::Ltr };
            row().w_full().gap(8.0)
                .child(el().size(20.0, 20.0).center().child(icon(glyph, 16.0).color(p.icon_muted)))
                .child(words.shrink().min_w(0.0).dir(dir))
        }
    }
}

fn push_resources(lines: &mut Vec<(String, Detail)>, is_shell: bool, resources: Vec<String>) {
    if resources.is_empty() {
        return;
    }
    if is_shell {
        lines.push((resources.join("\n"), Detail::Code));
    } else {
        lines.extend(resources.into_iter().map(|resource| (resource, Detail::Target)));
    }
}

/// The rows under the header, in the board's order: who asks, what runs, then the tool's note.
#[inline(never)]
fn build_permission_details(
    action: &str,
    who: Option<String>,
    message: String,
    input: Vec<String>,
    resources: Vec<String>,
    automation: Option<&PermissionAutomation>,
    schedule: Option<String>,
) -> (Vec<(String, Detail)>, String) {
    let mut lines = Vec::new();
    if let Some(who) = who {
        lines.push((who, Detail::Text));
    }
    let is_shell = matches!(action, "shell" | "bash");
    let wildcard_is_scope = is_shell || action == "external_directory";
    if let Some(job) = automation {
        let name = match (job.name.is_empty(), schedule) {
            (false, Some(when)) => format!("{} · {when}", job.name),
            (false, None) => job.name.clone(),
            (true, Some(when)) => when,
            (true, None) => String::new(),
        };
        if !name.is_empty() {
            lines.push((name, Detail::Text));
        }
        let has_command = !job.command.trim().is_empty();
        let has_code = !job.code.trim().is_empty();
        let has_prompt = !job.prompt.trim().is_empty();
        if has_command {
            lines.push((job.command.clone(), Detail::Code));
        }
        if has_code {
            lines.push((job.code.clone(), Detail::Code));
        }
        if has_prompt {
            lines.push((job.prompt.clone(), Detail::Text));
        }
        let has_input = !input.is_empty();
        lines.extend(input.into_iter().map(|arg| (arg, Detail::Argument)));
        // Fail closed: keep `resources` visible unless already shown verbatim inside the command
        // or code block (never matching a bare `*` as a substring, and never suppressing `*` for
        // `shell`, `bash`, or `external_directory`).
        let has_body = has_command || has_code || has_prompt;
        let placeholder = !wildcard_is_scope && resources == ["*"] && (has_body || has_input);
        if !placeholder && !resources.is_empty() {
            let remaining: Vec<String> = resources
                .into_iter()
                .filter(|r| {
                    let shown_in = |body: &str, non_empty: bool| {
                        non_empty && if r == "*" { body == "*" } else { body.contains(r.as_str()) }
                    };
                    !(is_shell && shown_in(&job.command, has_command)) && !shown_in(&job.code, has_code)
                })
                .collect();
            push_resources(&mut lines, is_shell, remaining);
        }
    } else {
        // Tool-wide requests (questions, todos, MCP calls) use "*" in place of a target.
        // Keep actual patterns such as a glob of "*" and shell/external_directory "*" visible.
        let placeholder = !wildcard_is_scope
            && resources == ["*"]
            && (!input.is_empty() || matches!(action, "question" | "todowrite"));
        lines.extend(input.into_iter().map(|arg| (arg, Detail::Argument)));
        if !placeholder {
            push_resources(&mut lines, is_shell, resources);
        }
    }
    if !message.trim().is_empty() {
        lines.push((message, Detail::Note));
    }
    let said = lines.iter().map(|(line, _)| line.as_str()).collect::<Vec<_>>().join(". ");
    (lines, said)
}

/// The permission in the composer's card, as DesktopPermission draws it: the padlock, the title
/// and what kind of request it is, with the session's permission mode at the right; who asks and
/// where; the command or files; the tool's note; and Deny, Allow always and Allow once. Allow
/// always shows only for a request with a nonempty `save` list (`packages/schema/src/permission.ts`).
/// Long requests scroll above the answers so they never leave the composer's bottom edge.
pub fn face<S: DockHost>(s: &S, p: &Pal) -> Option<Vec<El>> {
    let (
        Pending::Permission {
            id,
            session,
            action,
            resources,
            message,
            input,
            save,
            automation,
            ..
        },
        total,
    ) = ops::perm_active(s)?
    else {
        return None;
    };
    let who = who_line(s, &action, &session, automation.is_some());
    let schedule = automation
        .as_ref()
        .and_then(|job| job.trigger.as_ref())
        .map(|trigger| s.dock_automation_schedule(trigger));
    let (lines, said) =
        build_permission_details(&action, who, message, input, resources, automation.as_deref(), schedule);
    let details = (!lines.is_empty()).then(|| {
        let limit = s.dock_pane_h().map_or(PATTERNS_MAX_H, |h| (h * 0.4).min(PATTERNS_MAX_H));
        let (vp, list) = permission_patterns_list(p, &action, lines, limit);
        let scroll = crate::scroller::scroller("permission-patterns")
            .always_visible()
            .build::<S>(p, vp, list);
        col().key(format!("permission-{id}")).w_full().transition(face_transition(s.knobs())).child(scroll)
    });
    let live = !s.dock_busy(&id);
    let bound = super::BoundRequest::capture(s, &id, &session);
    s.dock().set_rendered(Some(super::RenderedDock {
        kind: super::DockKind::Permission,
        bound: std::rc::Rc::clone(&bound),
    }));
    let answer = |key: &str, label: &str, kind: Kind, decision: &'static str| {
        let bound = std::rc::Rc::clone(&bound);
        let press = live.then(|| {
            move |s: &mut S, tx: &mut Tx| {
                if ops::perm_matches_bound(s, &bound) {
                    decide(s, &bound.id, decision, tx);
                }
            }
        });
        camp::button::<S>(p, key, label, kind, press)
    };
    let deny = answer("perm-deny", t!("ui.permission.deny"), Kind::Ghost, "reject");
    // What Allow always would cover goes in its tooltip; the board draws no line for it.
    let always = (!save.is_empty()).then(|| {
        answer("perm-always", t!("ui.permission.allowAlways"), Kind::Outline, "always")
            .help(format!("{}: {}", t!("rune.permission.savedScope"), save.join(", ")))
            .help_above()
    });
    let once_label = if automation.is_some() { t!("rune.permission.allowAutomation") } else { t!("ui.permission.allowOnce") };
    let once = answer("perm-once", once_label, Kind::Primary, "once");
    let header = header_row(p, badge(&action, automation.is_some()), total, s.dock_permission_chip(p));
    let card = permission_card_frame(said, header, details, (deny, always, once), face_transition(s.knobs()));
    Some(vec![card])
}

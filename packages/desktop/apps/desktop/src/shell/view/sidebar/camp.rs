//! The sidebar as the Camp design draws it (`Desktop.dc.html` `.oc-side`): its text styles and
//! metrics, the row, heading, tile and mark every part of it shares, the Folders group and the
//! foot with Settings and Help. The sessions list's own rows are in `shell/navigation`.

use opencode_feature_projects::ProjectsHost;
use opencode_i18n::{plural, t};

use super::*;
use crate::plugin_host::services::session::owners;
use crate::shell::navigation::{self as nav, model::{NavProject, NavSession, Status, ViewInput}};
use crate::view::header::owner;

/// `.oc-nav`, `.oc-srow`: 13/20 text, 500 on the selected row.
pub(crate) const ROW: TextStyle = TextStyle::new(13.0, 400.0).lh(20.0);
pub(crate) const ROW_ON: TextStyle = TextStyle::new(13.0, 500.0).lh(20.0);
/// `.m`, `.k`: the age, the count and the shortcut at a row's end.
pub(crate) const META: TextStyle = TextStyle::new(12.0, 400.0).lh(20.0);
pub(crate) const META_ON: TextStyle = TextStyle::new(12.0, 500.0).lh(20.0);
/// `.oc-sh`, `.oc-gh`: a heading and a group's name.
pub(crate) const HEAD: TextStyle = TextStyle::new(12.0, 500.0).lh(16.0);
const TILE: TextStyle = TextStyle::new(12.0, 600.0).lh(16.0);
const TILE_SUB: TextStyle = TextStyle::new(10.0, 600.0).lh(16.0);

/// `.oc-nav`, `.oc-srow`: 32 high, 8 in at both ends, 10 between its parts, 6 round.
pub(crate) const ROW_H: f32 = 32.0;
pub(crate) const ROW_PAD: f32 = 8.0;
pub(crate) const ROW_PART_GAP: f32 = 10.0;
pub(crate) const RADIUS: f32 = 6.0;
/// `.oc-srow.child`: a helper under its parent, 28 high and 22 in.
pub(crate) const CHILD_H: f32 = 28.0;
pub(crate) const CHILD_PAD: f32 = 22.0;
/// `.oc-side`, `.oc-side-foot`: 2 between the column's parts.
pub(crate) const GAP: f32 = 2.0;
/// `.oc-folders`: 8 under the last folder.
const FOLDERS_BELOW: f32 = 8.0;
/// `.oc-sh`: a heading 28 high, 12 below what precedes it.
pub(crate) const HEAD_H: f32 = 28.0;
pub(crate) const HEAD_ABOVE: f32 = 12.0;
/// `.oc-gh`, `.oc-grp`, `.oc-side-list`: a group's name 24 high, its rows 1 apart, groups 8 apart.
pub(crate) const GROUP_H: f32 = 24.0;
pub(crate) const GROUP_ROW_GAP: f32 = 1.0;
pub(crate) const GROUP_GAP: f32 = 8.0;

/// The design's pine tile, the paper ink on it and the graham dot, which the theme has no
/// token for.
const PINE: u32 = 0x2c_3c31;
const PAPER: u32 = 0xf5_f4ee;
const GRAHAM: u32 = 0xd2_9a62;

macro_rules! glyph {
    ($name:literal, $body:literal) => {
        Icon { name: $name, view: 24.0, body: concat!("<g ", r#"fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round""#, ">", $body, "</g>") }
    };
}
pub(crate) static NEW_SESSION: Icon = glyph!("side-new-session", r#"<path d="M12 20h8"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>"#);
pub(crate) static VIEW_OPTIONS: Icon = glyph!("side-view-options", r#"<path d="M4 7h10M18 7h2"/><circle cx="16" cy="7" r="2"/><path d="M4 17h4M12 17h8"/><circle cx="10" cy="17" r="2"/>"#);
static SETTINGS: Icon = glyph!("side-settings", r#"<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>"#);
static HELP: Icon = glyph!("side-help", r#"<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6"/><path d="M12 17h.01"/>"#);

/// The forced screens (`--openwork-screen NAME`) whose boards draw the sessions list.
const LIST_SCREENS: &[&str] = &[
    "session", "session-view-options", "session-squad", "session-question", "session-permission", "session-review", "session-terminal", "session-menu",
    "model-picker", "model-picker-credits", "commands", "mentions", "attach", "permissions", "no-credits", "no-credits-member",
];

/// On a forced screen, whether its board draws the sessions list; none on any other run. The
/// name follows the option as `--openwork-screen NAME` or `--openwork-screen=NAME`.
fn forced_list() -> Option<bool> {
    static FORCED: std::sync::OnceLock<Option<bool>> = std::sync::OnceLock::new();
    *FORCED.get_or_init(|| {
        let name = crate::arg("--openwork-screen").or_else(|| rune::extra_args().iter().find_map(|a| a.strip_prefix("--openwork-screen=").map(str::to_owned)))?;
        Some(LIST_SCREENS.contains(&name.as_str()))
    })
}

/// Session history is opt-in. Creating or restoring a job cannot change the
/// user's choice. Forced design screens still follow their own layout.
pub(crate) fn sessions_on(s: &App) -> bool {
    s.settings.sessions_sidebar.chosen().or_else(forced_list).unwrap_or(false)
}

/// Whether sessions have a place on screen: the sidebar lists them, or their tabs run along the
/// top, which Sessions in the sidebar leaves as they are. New session, session search and
/// stepping through the tabs follow this.
pub(crate) fn sessions_in_reach(s: &App) -> bool {
    (!s.narrow() && s.settings.new_navigation.mode == crate::settings::new_navigation::NavMode::Tabs) || sessions_on(s)
}

/// New session from its shortcut or the menu: with sessions out of the sidebar there is no list
/// for a new one to join, so it goes Home, where work starts with the camp leader.
pub(crate) fn new_session(s: &mut App, tx: &mut Tx) {
    if sessions_in_reach(s) { s.new_session(tx) } else { s.open_home(tx) }
}

/// `.oc-nav`: an icon, a name and, at its end, a shortcut in its font ([`keys_font`]).
pub(crate) fn nav_row(p: &Pal, key: &str, glyph: &'static Icon, label: &str, keys: Option<(String, TextStyle)>, on: bool) -> El {
    row()
        .key(key)
        .role("button")
        .label(label)
        .w_full()
        .h(ROW_H)
        .px(ROW_PAD)
        .gap(ROW_PART_GAP)
        .center_y()
        .radius(RADIUS)
        .focus_inset(p)
        .fill(if on { p.layer3 } else { Color::TRANSPARENT })
        .hover(if on { p.layer3 } else { p.hover })
        .child(icon(glyph, 16.0).color(p.muted))
        .child(text(label).font(if on { ROW_ON } else { ROW }).color(p.text).grow(1.0).shrink().min_w(0.0).truncate())
        .children(keys.map(|(k, font)| text(k).key("keys").font(font).color(p.faint).a11y_hidden()))
}

/// `.k`: the design draws ⌘N in Inter, the default UI font. A text with no family of its own
/// draws a key sign (⌘, ⇧) from the system's symbol face, which every other UI font keeps: a mono
/// face's ⌘ is small beside its letters, and a typed font name is only known as a string.
pub(crate) fn keys_font(st: &crate::settings::Settings) -> TextStyle {
    let ui = crate::appearance::UI_FONTS;
    let family = ui[st.ui_font.min(ui.len() - 1)].family;
    if st.ui_font_name.trim().is_empty() && family == "Inter" { META.family(rune::Family::Named(family)) } else { META }
}

/// `.oc-sh`: a section's name with one small button at its end.
pub(crate) fn head(p: &Pal, key: &str, label: &str, button: El) -> El {
    row()
        .key(key)
        .w_full()
        .h(HEAD_H)
        .pl(ROW_PAD)
        .pr(4.0)
        .center_y()
        .child(text(label).key("name").font(HEAD).color(p.muted).grow(1.0).shrink().min_w(0.0).truncate())
        .child(button)
}

/// `.oc-sh .oc-ib`'s glyph: the boards draw it 6 in from the button's left, 2 right of its middle.
pub(crate) const HEAD_GLYPH_IN: f32 = 4.0;

/// `.oc-ib` in a heading: 24 square, lit while its menu is open.
pub(crate) fn head_button(p: &Pal, key: &str, glyph: &'static Icon, label: &str, open: bool) -> El {
    el().key(key)
        .role("button")
        .label(label)
        .help(label)
        .size(24.0, 24.0)
        .radius(RADIUS)
        .pl(HEAD_GLYPH_IN)
        .center()
        .focus_inset(p)
        .fill(if open { p.layer3 } else { Color::TRANSPARENT })
        .hover(if open { p.layer3 } else { p.hover })
        .child(icon(glyph, 16.0).color(if open { p.text } else { p.muted }))
}

/// `.oc-tile`: a folder's 20 tile with its initial, or a helper's 16 tile with its number.
pub(crate) fn tile(p: &Pal, name: &str, helper: Option<usize>) -> El {
    let (size, fill, ink, font, label) = match helper {
        Some(n) => (16.0, p.text.alpha(0.06), p.text, TILE_SUB, n.to_string()),
        None => (20.0, Color::srgb(PINE), Color::srgb(PAPER), TILE, name.trim().chars().next().map(|c| c.to_uppercase().collect()).unwrap_or_default()),
    };
    el().key("avatar").size(size, size).radius(4.0).fill(fill).center().a11y_hidden().child(text(label).font(font).color(ink))
}

/// `.oc-dot`, `.oc-spin`: what a session waits on, with the mark's width. A question is flame,
/// an approval graham, an unread reply moss; work in hand is the ring.
pub(crate) fn mark(p: &Pal, status: Status) -> Option<(El, f32)> {
    let dot = |c: Color| Some((el().key("dot").size(8.0, 8.0).radius(4.0).fill(c), 8.0));
    match status {
        // `.oc-spin`: a 12 ring, 2 wide, in the border colour with its top in ink, turning once
        // a second and still under reduced motion. One box, so the ink is a hard stop in its border.
        Status::Working => {
            let turn = rune::LoopSpec::rotation(1.0).fps(if opencode_ui::style::settled_software() { 8.0 } else { rune::AnimRate::DEFAULT_ICON_FPS });
            let ring = [(0.0, p.text), (0.18, p.text), (0.18, p.border), (1.0, p.border)];
            Some((
                el().key("ring")
                    .role("progressbar")
                    .label(rune::labels::label(rune::Label::Loading))
                    .size(12.0, 12.0)
                    .radius(6.0)
                    .border_linear_gradient(2.0, std::f32::consts::PI, ring)
                    .looping(turn),
                12.0,
            ))
        }
        Status::Question => dot(p.bg_accent),
        Status::Approval => dot(Color::srgb(GRAHAM)),
        Status::Failed => dot(p.danger),
        Status::Unread => dot(p.muted),
        Status::Idle => None,
    }
}

static FOLDED: Icon = glyph!("camp-folder-folded", r#"<path d="m9 6 6 6-6 6"/>"#);
static UNFOLDED: Icon = glyph!("camp-folder-unfolded", r#"<path d="m6 9 6 6 6-6"/>"#);

#[derive(Default)]
pub(crate) struct FolderHistory {
    source: (u64, u64),
    server: String,
    index: (u64, u64, u64),
    requested: std::collections::HashSet<String>,
}

pub(crate) static HISTORY: opencode_kernel::Slot<FolderHistory> = opencode_kernel::Slot::new();

/// The launch index only includes roots. The normal chat-open path lists
/// children for the foreground chat, but folders need unopened owners too.
/// Only request metadata while history is enabled, once per live owner.
pub(crate) fn load_folder_history(s: &mut App) {
    use rune::Tracked;
    if !crate::windows::peer::holds_copy(s) { return; }
    let history = s.kernel.slots.untracked(&HISTORY);
    if !Tracked::untracked(&s.settings).sessions_sidebar.shown()
        || !matches!(Tracked::untracked(&s.source), crate::Source::Live { requests: Some(_), .. })
        || crate::launch::waiting(s)
    {
        if !history.server.is_empty() {
            *s.kernel.slots.get_mut(&HISTORY) = FolderHistory::default();
        }
        return;
    }
    let server = s.checkout.active_untracked().as_str();
    let source = (Tracked::id(&s.source), Tracked::version(&s.source));
    let index = (Tracked::id(&s.sessions), Tracked::version(&s.sessions), s.kernel.slots.version(&owners::SESSION_OWNERS));
    let same = history.server == server && history.source == source;
    if same && history.index == index { return; }
    let mut requested = std::collections::HashSet::new();
    if let Some(slot) = s.kernel.slots.try_untracked(&owners::SESSION_OWNERS) {
        for sid in slot.by_session.keys() {
            if owners::kind_of(s, sid).is_none() || !s.session_untracked(sid).is_some_and(|info| !info.is_archived()) { continue; }
            if (!same || !history.requested.contains(sid))
                && !matches!(Tracked::untracked(&s.route), crate::Route::Session { server: on, id } if on.as_str() == server && id == sid)
            {
                s.list_children(sid);
            }
            requested.insert(sid.clone());
        }
    }
    let next = FolderHistory { source, server: server.to_owned(), index, requested };
    *s.kernel.slots.get_mut(&HISTORY) = next;
}

/// Keep ordinary sessions in their project and include a Camp job only under
/// its actual owner. Project names alone cannot identify a teammate.
pub(crate) fn folders(s: &App, p: &Pal, input: &ViewInput) -> (El, bool) {
    let add = head_button(p, "nav-folder-add", &super::super::chrome::ROW_PLUS, t!("rune.sidebar.addFolder"), false)
        .on_press(|s: &mut App, tx: &mut Tx| s.open_project_dialog(tx));
    let mut pages = std::collections::HashMap::new();
    if let Some(owners) = s.kernel.slots.try_untracked(&owners::SESSION_OWNERS) {
        for sid in owners.by_session.keys() {
            let Some(info) = s.session_untracked(sid) else { continue };
            if let Some(page) = owner::page(s, info) {
                pages.insert((s.checkout.active_untracked().as_str(), info.project.as_str()), (sid, page));
            }
        }
    }
    let mut groups = std::collections::HashMap::<_, Vec<&NavSession>>::new();
    for item in input.sessions.iter() {
        if item.archived || item.hidden { continue; }
        let Some(project) = item.project_id.as_deref() else { continue };
        let key = (item.server.as_str(), project);
        if let Some(parent) = item.parent_id.as_deref()
            && !pages.get(&key).is_some_and(|(sid, _)| sid.as_str() == parent)
        {
            continue;
        }
        groups.entry(key).or_default().push(item);
    }
    let mut has_history = false;
    let rows = input.projects.iter().map(|pr| {
        let key = (pr.server.as_str(), pr.id.as_ref());
        let page = pages.get(&key).map(|(_, page)| page);
        let entries = groups.remove(&key).unwrap_or_default();
        has_history |= !entries.is_empty();
        folder_row(s, p, pr, page, entries)
    });
    // The rows scroll on their own once they outgrow their room, so they never run under the foot.
    let view = col().w_full().shrink().min_h(0.0);
    let view = match folders_room() { Some(room) => view.max_h(room), None => view };
    let rows = opencode_ui::scroller::scroller("nav-folders-scroll").hidden(view, col().key("nav-folders-rows").w_full().gap(GROUP_ROW_GAP).children(rows));
    let folders = col()
        .key("nav-folders")
        .w_full()
        .gap(GAP)
        .pb(FOLDERS_BELOW)
        .child(head(p, "nav-folders-head", t!("rune.sidebar.folders"), add).mt(HEAD_ABOVE))
        .child(rows);
    (folders, has_history)
}

/// How tall the folder rows may be, from the column as last laid out: what is left between the
/// Sessions heading and the foot once the list has its rows, the list keeping up to half of it.
/// The design pins the folders under a list that scrolls; this is that, for any window.
fn folders_room() -> Option<f32> {
    let top = rune::memo::layout_with("list-header", |r| r[1])?;
    let foot = rune::memo::layout_with("sidebar-foot", |r| r[1])?;
    let list = rune::memo::layout_with("nav-sessions-body", |r| r[3]).unwrap_or(0.0);
    let room = foot - top - (HEAD_H + GAP) - GAP - (HEAD_ABOVE + HEAD_H + GAP + FOLDERS_BELOW) - GAP;
    Some((room - list.min(room / 2.0)).max(ROW_H))
}

fn folder_row(s: &App, p: &Pal, pr: &NavProject, page: Option<&owner::Page<'_>>, mut entries: Vec<&NavSession>) -> El {
    let folder = nav::nav_key(&pr.server, &pr.id);
    let open = nav::state(s).expanded_folders.contains(&folder);
    let name = if pr.name.is_empty() { t!("navigation.section.noProject") } else { &*pr.name };
    let count = plural!("settings.workspaces.sessions.filtered", entries.len());
    let glyph = page.map_or_else(|| tile(p, name, None), |page| owner::face(p, page, 20.0));
    let header = row()
        .key(format!("nav-folder-{}", pr.id))
        .role("button")
        .expanded(open)
        .label(name)
        .help(count)
        .w_full()
        .h(ROW_H)
        .px(ROW_PAD)
        .gap(ROW_PART_GAP)
        .center_y()
        .radius(RADIUS)
        .focus_inset(p)
        .hover(p.hover)
        .on_press(move |s: &mut App, _: &mut Tx| {
            let expanded = &mut nav::state_mut(s).expanded_folders;
            if !expanded.remove(&folder) { expanded.insert(folder.clone()); }
        })
        .child(glyph)
        .child(text(name.to_owned()).key("name").font(ROW).color(p.text).grow(1.0).shrink().min_w(0.0).truncate().dir(rune::Direction::Auto))
        .child(text(entries.len().to_string()).key("count").font(META).color(p.faint))
        .child(icon(if open { &UNFOLDED } else { &FOLDED }, 14.0).color(p.muted));
    let group = col().key(format!("folder-{}-{}", pr.server.as_str(), pr.id)).w_full().gap(GROUP_ROW_GAP).child(header);
    if !open { return group; }
    entries.sort_by_key(|entry| std::cmp::Reverse(entry.activity));
    let rows = entries.into_iter().map(|entry| {
        let (server, id) = (entry.server.clone(), entry.id.clone());
        let selected = matches!(&*s.route, crate::Route::Session { server: on, id: current } if on == &server && current == &id);
        let title = if entry.title.is_empty() { t!("rune.session.untitled") } else { &*entry.title };
        row()
            .key(format!("folder-session-{}", entry.uid))
            .role("button")
            .label(title)
            .help(title)
            .focus_selected(selected)
            .w_full()
            .h(CHILD_H)
            .pl(CHILD_PAD + ROW_PAD)
            .pr(ROW_PAD)
            .radius(RADIUS)
            .center_y()
            .focus_inset(p)
            .fill(if selected { p.layer3 } else { Color::TRANSPARENT })
            .hover(if selected { p.layer3 } else { p.hover })
            .on_press(move |s: &mut App, tx: &mut Tx| s.open_session(&server, &id, tx))
            .child(text(title.to_owned()).font(if selected { ROW_ON } else { ROW }).color(p.text).truncate().shrink().min_w(0.0))
    });
    let (server, id) = (pr.server.clone(), pr.id.clone());
    let new = nav_row(p, "folder-new", &NEW_SESSION, t!("command.session.new"), None, false)
        .pl(CHILD_PAD + ROW_PAD)
        .on_press(move |s: &mut App, tx: &mut Tx| {
            let Some(pr) = s.project(&id).cloned() else { return };
            project_head::new_session(s, &server, &project_head::Place::Project(pr), tx);
        });
    group.children(rows).child(new)
}

/// `.oc-empty`: what the list says with no session in it.
pub(crate) fn empty(p: &Pal) -> El {
    col()
        .key("nav-empty")
        .w_full()
        .py(12.0)
        .px(ROW_PAD)
        .gap(GAP)
        .child(text(t!("navigation.empty.title")).font(ROW_ON).color(p.text))
        .child(text(t!("navigation.empty.description")).font(ROW).color(p.muted))
}

/// `.oc-side-foot`: Settings and Help under a rule, at the sidebar's foot.
pub(crate) fn foot(p: &Pal) -> El {
    col()
        .key("sidebar-foot")
        .w_full()
        // 8 under the 1 point rule, which is drawn inside the box and takes no room of its own.
        .pt(9.0)
        .pb(4.0)
        .gap(GAP)
        .border_sides([1.0, 0.0, 0.0, 0.0], p.border_muted)
        .child(nav_row(p, "sidebar-settings", &SETTINGS, t!("sidebar.settings"), None, false).on_press(|s: &mut App, tx: &mut Tx| s.toggle_settings(tx)))
        .child(nav_row(p, "sidebar-help", &HELP, t!("sidebar.help"), None, false).on_press(|_: &mut App, tx: &mut Tx| {
            crate::open_in::open_external(tx, "https://opencode.ai/docs/");
        }))
}

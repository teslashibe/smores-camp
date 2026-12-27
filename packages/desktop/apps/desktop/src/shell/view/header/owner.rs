//! The header of the camp leader's and a team member's page, and what every session header
//! shares with them: the project tile, the "N files changed" button and the terminal button.
//!
//! Whose page a session is comes from `owners::page_of` (`Sessions.SetOwner` with `kind`, or a
//! forced screen's stage). A plain session keeps the header in `header.rs`.

use opencode_i18n::{plural, t};
use rune::Icon;

use super::super::*;
use super::ANCHOR;
use crate::panels::SessionPane;
use crate::plugin_host::services::session::owners::{self, OwnerKind, SessionOwner};
use crate::popup::MenuButton as _;
use crate::session_menu::{Spot, Target};

/// `.oc-h-name`, the schedule line and the tile's slash: 13/500.
const NAME: TextStyle = TextStyle::new(13.0, 500.0).lh(20.0);
/// `.oc-role` and `.oc-btn.sm`: 12/500.
const SMALL: TextStyle = TextStyle::new(12.0, 500.0).lh(16.0);
/// The widest a role badge grows. The schedule line gets half as much again.
const LONG: f32 = 220.0;
/// What a name keeps of its width when the header runs out of room: a longer name is cut to
/// this first, then the schedule line gives way, then the role.
const NAME_FLOOR: f32 = 160.0;
/// Flex shrink factors a whole tier apart. Overflow is split in proportion to factor times
/// width, so with factors this far apart the lower tier's share is under what an `f32` width
/// can hold and it keeps its full width until the tier above has reached its minimum.
const GIVES_FIRST: f32 = 1e18;
const GIVES_NEXT: f32 = 1e9;

macro_rules! glyph {
    ($name:literal, $body:literal) => {
        Icon { name: $name, view: 24.0, body: concat!("<g ", r#"fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round""#, ">", $body, "</g>") }
    };
}
static TERMINAL: Icon = glyph!("camp-head-terminal", r#"<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3"/><path d="M13 15h4"/>"#);
pub(super) static DOTS: Icon = glyph!("camp-head-dots", r#"<circle cx="6" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="18" cy="12" r="1"/>"#);

// The six team faces, each drawn in its own colours inside a circle. The drawings come from the
// boards; the plugin's pages draw the same six from `plugins/smore-openwork/camp_faces.js`, so a
// face that changes there changes here too.
static FOX: Icon = Icon { name: "camp-face-fox", view: 24.0, body: r##"<rect width="24" height="24" fill="#FFE3D3"/><path d="M4.6 4.4 10 7.6 6 11.4Z" fill="#E8551B"/><path d="M19.4 4.4 14 7.6l4 3.8Z" fill="#E8551B"/><path d="M12 21c-4.4-1.5-7.4-4.6-7.4-8.3 0-3.2 3.3-5.5 7.4-5.5s7.4 2.3 7.4 5.5c0 3.7-3 6.8-7.4 8.300Z" fill="#FF6A2B"/><path d="M12 21c-3-1-5.4-2.900-6.600-5.200 2.600-.5 4.900.4 6.600 2.400 1.700-2 4-2.900 6.600-2.400-1.200 2.300-3.600 4.200-6.600 5.200Z" fill="#FFF8F1"/><circle cx="9.2" cy="12.8" r="1.05" fill="#1E2A22"/><circle cx="14.8" cy="12.8" r="1.05" fill="#1E2A22"/><ellipse cx="12" cy="18.3" rx="1.3" ry="1" fill="#1E2A22"/>"## };
static RACCOON: Icon = Icon { name: "camp-face-raccoon", view: 24.0, body: r##"<rect width="24" height="24" rx="12" fill="#DCEAEE"/><path fill="#394950" d="M4.5 10Q2.8 6 4.2 4.3Q5.8 3.8 9.3 6.6L8 10ZM19.5 10Q21.2 6 19.8 4.3Q18.2 3.8 14.7 6.6L16 10Z"/><path fill="#ECA88A" d="M5.3 8.7Q4.6 7 5.1 5.6L8.2 7.8ZM18.7 8.7Q19.4 7 18.9 5.6L15.8 7.8Z"/><path fill="#8298A0" d="M12 5.6C7.6 5.6 5.8 8.2 4.4 11.2L2.6 13.5L4.2 13.6L3.1 15.4Q7.5 19.6 12 19.9Q16.5 19.6 20.9 15.4L19.8 13.6L21.4 13.5L19.6 11.2C18.2 8.2 16.4 5.6 12 5.6Z"/><path fill="#FFF9EF" d="M3.9 15.2Q5.5 8.3 9 9.1Q10.5 9.3 12 11.6Q13.5 9.3 15 9.1Q18.5 8.3 20.1 15.2Q16.2 19.2 12 19.9Q7.8 19.2 3.9 15.2Z"/><path fill="#314149" d="M4.3 13.5Q7.8 7.6 11 12.2L12 13.3L13 12.2Q16.2 7.6 19.7 13.5Q19 16.2 15.6 15.9Q13.4 15.8 12 16.9Q10.6 15.8 8.4 15.9Q5 16.2 4.3 13.5Z"/><circle cx="8.8" cy="12.85" r="1.57" fill="#FFF9EF"/><circle cx="15.2" cy="12.85" r="1.57" fill="#FFF9EF"/><circle cx="9.04" cy="12.9" r=".94" fill="#1E2A22"/><circle cx="14.96" cy="12.9" r=".94" fill="#1E2A22"/><ellipse cx="12" cy="17" rx="3.1" ry="2.3" fill="#FFF9EF"/><path fill="#1E2A22" d="M10.5 16.05Q10.4 15.4 12 15.4T13.5 16.05Q13.2 17.15 12 17.25Q10.8 17.15 10.5 16.05Z"/>"## };
static BEAVER: Icon = Icon { name: "camp-face-beaver", view: 24.0, body: r##"<rect width="24" height="24" fill="#F8EBCB"/><circle cx="6.6" cy="8" r="2.2" fill="#7A4E36"/><circle cx="17.4" cy="8" r="2.2" fill="#7A4E36"/><ellipse cx="12" cy="13.4" rx="7" ry="6.6" fill="#93603F"/><ellipse cx="12" cy="16.8" rx="3.6" ry="2.8" fill="#E9C9A6"/><circle cx="9.1" cy="12" r="2.1" fill="#FFF8F1" stroke="#1E2A22" stroke-width=".7"/><circle cx="14.9" cy="12" r="2.1" fill="#FFF8F1" stroke="#1E2A22" stroke-width=".7"/><path d="M11.2 12h1.6" stroke="#1E2A22" stroke-width=".7"/><circle cx="9.3" cy="12.2" r=".8" fill="#1E2A22"/><circle cx="14.7" cy="12.2" r=".8" fill="#1E2A22"/><ellipse cx="12" cy="15.5" rx="1.2" ry=".8" fill="#1E2A22"/><rect x="10.9" y="16.8" width="2.2" height="2.6" rx=".4" fill="#FFF8F1"/><path d="M12 16.8v2.6" stroke="#D8C7B0" stroke-width=".4"/>"## };
static OWL: Icon = Icon { name: "camp-face-owl", view: 24.0, body: r##"<rect width="24" height="24" fill="#DCE4DA"/><path d="M5.4 6.200 9 7.600 6.200 10Z" fill="#3D5545"/><path d="M18.600 6.200 15 7.600l2.800 2.400Z" fill="#3D5545"/><ellipse cx="12" cy="13.6" rx="6.8" ry="7" fill="#4B6753"/><ellipse cx="12" cy="17.4" rx="3.6" ry="2.9" fill="#A3C7AC"/><circle cx="9" cy="11.6" r="2.9" fill="#FDFEFC"/><circle cx="15" cy="11.6" r="2.9" fill="#FDFEFC"/><circle cx="9.9" cy="11.9" r="1.15" fill="#1E2A22"/><circle cx="14.1" cy="11.9" r="1.15" fill="#1E2A22"/><path d="M12 13.3 13.200 15.300h-2.400Z" fill="#F2A93B"/>"## };
static DEER: Icon = Icon { name: "camp-face-deer", view: 24.0, body: r##"<rect width="24" height="24" fill="#F3E7D6"/><path d="M8.3 7.6 6.8 3.2M7.4 5.3 5.1 4.7M15.7 7.6 17.2 3.2M16.600 5.3 18.900 4.7" fill="none" stroke="#8B5632" stroke-width="1.1" stroke-linecap="round"/><ellipse cx="5.3" cy="10.4" rx="2.7" ry="1.5" fill="#8B5632" transform="rotate(-22 5.3 10.4)"/><ellipse cx="18.7" cy="10.4" rx="2.7" ry="1.5" fill="#8B5632" transform="rotate(22 18.7 10.4)"/><path d="M12 21.600c-3 0-4.700-2.600-5.100-6.100C6.500 11.500 8.700 8.300 12 8.300s5.500 3.200 5.100 7.200c-.4 3.500-2.100 6.100-5.100 6.100Z" fill="#A9703F"/><ellipse cx="12" cy="18.5" rx="2.8" ry="2.4" fill="#E9C9A6"/><circle cx="9.3" cy="13.7" r="1" fill="#1E2A22"/><circle cx="14.7" cy="13.7" r="1" fill="#1E2A22"/><ellipse cx="12" cy="17.5" rx="1.2" ry=".85" fill="#1E2A22"/>"## };
static BIRD: Icon = Icon { name: "camp-face-bird", view: 68.0, body: r##"<g transform="translate(3.5 6)"><rect x="-3.5" y="-6" width="68" height="68" fill="#E6ECDD"/><path d="M25 42Q23.6 45.9 24 50Q25.4 46.1 25 42ZM31 42Q30.1 46 31 50Q31.9 46 31 42ZM21 50Q27.5 50.7 34 50Q27.5 49.3 21 50Z" fill="#8B5632"></path><path d="M41 28 C 45 21 49 14 53 8 C 56 8 58 10 57 13 C 54 20 50 27 47 33 Z" fill="#2C3C31"></path><path d="M46 24Q50.7 17.9 54 11Q49.3 17.1 46 24Z" fill="#F5F4EE"></path><path d="M12 31 C12.5 28.7 13.7 25 16 23 C18.3 21 22.5 19.3 26 19 C29.5 18.7 33.8 19.5 37 21 C40.2 22.5 43.5 25.7 45 28 C46.5 30.3 46.8 32.8 46 35 C45.2 37.2 42.7 39.5 40 41 C37.3 42.5 33.3 43.8 30 44 C26.7 44.2 22.8 43.2 20 42 C17.2 40.8 14.3 38.8 13 37 C11.7 35.2 11.5 33.3 12 31 Z" fill="#4B6753"></path><clipPath id="wnk44"><path d="M12 31 C12.5 28.7 13.7 25 16 23 C18.3 21 22.5 19.3 26 19 C29.5 18.7 33.8 19.5 37 21 C40.2 22.5 43.5 25.7 45 28 C46.5 30.3 46.8 32.8 46 35 C45.2 37.2 42.7 39.5 40 41 C37.3 42.5 33.3 43.8 30 44 C26.7 44.2 22.8 43.2 20 42 C17.2 40.8 14.3 38.8 13 37 C11.7 35.2 11.5 33.3 12 31 Z"></path></clipPath><g clip-path="url(#wnk44)"><path d="M10 30 C9.8 32.2 11.2 35.8 13 38 C14.8 40.2 18 41.8 21 43 C24 44.2 28.8 45.3 31 45 C33.2 44.7 34.5 42.5 34 41 C33.5 39.5 30.3 37.8 28 36 C25.7 34.2 22.3 31.8 20 30 C17.7 28.2 15.7 25 14 25 C12.3 25 10.2 27.8 10 30 Z" fill="#F2CB5E"></path></g><path d="M25 29 C25.8 27.5 30.3 26.2 33 26 C35.7 25.8 38.8 26.8 41 28 C43.2 29.2 45.7 31.5 46 33 C46.3 34.5 44.8 36.2 43 37 C41.2 37.8 37.5 38.3 35 38 C32.5 37.7 29.7 36.5 28 35 C26.3 33.5 24.2 30.5 25 29 Z" fill="#2C3C31"></path><path d="M29 31Q34.9 32.8 41 33Q35.1 31.2 29 31ZM31 35Q36.4 36.2 42 36Q36.6 34.8 31 35Z" fill="#F5F4EE"></path><g transform="rotate(-15 28 23)"><path d="M11 21 C 11 13 17 8 24 8 C 31 8 35 13 34 19 C 33 25 27 28 21 28 C 15 28 11 26 11 21 Z" fill="#4B6753"></path><clipPath id="wnk43"><path d="M11 21 C 11 13 17 8 24 8 C 31 8 35 13 34 19 C 33 25 27 28 21 28 C 15 28 11 26 11 21 Z"></path></clipPath><g clip-path="url(#wnk43)"><path d="M5 16 C 10 10 18 5 28 5 C 34 5 38 10 38 16 C 30 13 20 13 5 18 Z" fill="#2C3C31"></path></g><path d="M12 17 L 3 19.5 L 12 21.5 Z" fill="#2C3C31"></path></g></g>"## };

/// Whose page a session is, with what its header and empty state say.
pub(crate) struct Page<'a> {
    pub(crate) kind: OwnerKind,
    pub(crate) owner: &'a SessionOwner,
    /// The owner's name, else "Camp leader" on the leader's page and the session's title on a member's.
    pub(crate) name: String,
}

/// The page of `info`, or `None` for a plain session.
pub(crate) fn page<'a>(s: &'a App, info: &SessionInfo) -> Option<Page<'a>> {
    let (_, owner) = owners::page_of(s, &info.id)?;
    let kind = owner.kind?;
    let name = owner.name.clone().unwrap_or_else(|| match kind {
        OwnerKind::Leader => t!("rune.camp.pagekind.leader").to_owned(),
        OwnerKind::Member => title_of(info).to_owned(),
    });
    Some(Page { kind, owner, name })
}

/// The face an owner's `icon` names (`face:fox` and its five friends) in a circle `size` across;
/// any other value draws the name's first letter on a round tile.
pub(crate) fn face(p: &Pal, page: &Page<'_>, size: f32) -> El {
    let drawn = match page.owner.icon.as_deref().and_then(|i| i.strip_prefix("face:")) {
        Some("fox") => Some(&FOX),
        Some("raccoon") => Some(&RACCOON),
        Some("beaver") => Some(&BEAVER),
        Some("owl") => Some(&OWL),
        Some("deer") => Some(&DEER),
        Some("bird") => Some(&BIRD),
        _ => None,
    };
    let frame = el().key("face").size(size, size);
    match drawn {
        Some(face) => frame.clip_rounded(size / 2.0).child(icon(face, size)),
        None => {
            let initial: String = page.name.trim().chars().next().map(|c| c.to_uppercase().collect()).unwrap_or_default();
            frame.radius(size / 2.0).fill(p.layer3).center().a11y_hidden().child(text(initial).font(TextStyle::new(size / 2.0, 600.0).lh(size / 2.0 + 4.0)).color(p.muted))
        }
    }
}

/// What the header's regions put in their inputs for the facts drawn here: whose page it is,
/// whether the page has a message yet, the changed files and which of the two panes is open.
pub(super) fn stamp(s: &App, info: &SessionInfo) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::hash::DefaultHasher::new();
    owners::watch(s).hash(&mut h);
    let page = owners::page_of(s, &info.id);
    page.hash(&mut h);
    // Only a member's header changes with its first message, so only there is the transcript watched.
    if page.is_some_and(|(_, owner)| owner.kind == Some(OwnerKind::Member)) {
        s.transcripts.get(info.id.as_str()).map(|t| t.messages.is_empty()).hash(&mut h);
    }
    // The side and bottom panes' open tabs decide both buttons' states.
    let _ = s.kernel.slots.try_get(&crate::panels::SIDE);
    (changed_files(s, &info.id), review_open(s), terminal_open(s), s.session_busy(&info.id)).hash(&mut h);
    h.finish()
}

/// The camp leader's or a team member's header in place of a plain session's. The leader's is the face and the name. A member's adds the role, the session
/// menu, the schedule line and the two buttons; while the member's page has no message yet it
/// keeps the setup actions and omits the menu and terminal controls.
pub(super) fn bar(s: &App, p: &Pal, info: &SessionInfo, page: &Page<'_>, t: Option<&Transcript>, status: Option<El>, find: Option<El>) -> El {
    let member = page.kind == OwnerKind::Member;
    let full = member && !t.is_some_and(|t| t.messages.is_empty());
    // The member bar replaces the standard session header. Render its plugin
    // actions even before the first turn so a new member can be set up here.
    let actions = if member {
        crate::plugin_host::slot_with_orders(s, p, "session.header", &info.id, true, true)
    } else {
        Vec::new()
    };
    let (name, badge, note) = parts(p, page);
    let inner = row()
        .key("owner-head")
        .grow(1.0)
        .min_w(0.0)
        .gap(8.0)
        .center_y()
        .child(face(p, page, 24.0))
        .child(name)
        .children(badge)
        .children(full.then(|| dots(s, p, info, false, 0)))
        .child(el().key("owner-gap").grow(1.0).min_w(0.0))
        .children(working(s, p, &info.id))
        .children(status)
        .children(find.map(|bar| bar.shrink().min_w(0.0)))
        .children(note)
        .children((!actions.is_empty()).then(|| {
            row()
                .key("owner-actions")
                .gap(8.0)
                .center_y()
                .shrink()
                .min_w(0.0)
                .no_window_drag()
                .children(actions.into_iter().map(|(_, el)| el))
        }))
        .children(if full { buttons(s, p, &info.id) } else { Vec::new() });
    let bar = row()
        .key("session-header")
        .w_full()
        .h(48.0)
        .px(16.0)
        .center_y()
        .child(collapsed_slot(s))
        .child(inner)
        .child(el().key(ANCHOR).size(0.0, 28.0).pin(None, Some(10.0), Some(16.0), None));
    if super::super::chrome::chrome().sidebar_header() { bar.window_drag_thresholded() } else { bar }
}

/// The name, the role badge and the schedule line of a page's header. When they do not fit, a
/// name longer than `NAME_FLOOR` is cut to it first, then the schedule line gives way, then the
/// role, so a short name is the last thing lost.
fn parts(p: &Pal, page: &Page<'_>) -> (El, Option<El>, Option<El>) {
    let member = page.kind == OwnerKind::Member;
    let floor = super::text_w(&page.name, NAME).min(NAME_FLOOR);
    // The page's one level-1 heading: the name, once.
    let name = text(page.name.clone()).key("title").role("heading").level(1).font(NAME).color(p.text).truncate().shrink_by(GIVES_FIRST).min_w(floor).dir(rune::Direction::Auto);
    let badge = page.owner.badge.as_deref().filter(|_| member).map(|role| {
        row().key("owner-role").h(16.0).px(6.0).radius(4.0).fill(p.text.alpha(0.06)).center_y().max_w(LONG).shrink().min_w(0.0)
            .child(text(role.to_owned()).font(SMALL).color(p.muted).truncate().shrink().min_w(0.0).dir(rune::Direction::Auto))
    });
    let note = page.owner.note.as_deref().filter(|_| member).map(|note| text(note.to_owned()).key("owner-note").font(NAME).color(p.muted).truncate().max_w(LONG * 1.5).shrink_by(GIVES_NEXT).min_w(0.0).dir(rune::Direction::Auto));
    (name, badge, note)
}

/// A narrow window hides the session header, so its location bar shows whose page it is: the
/// face, the name, the role and the schedule line, with no control.
pub(crate) fn narrow_head(p: &Pal, page: &Page<'_>) -> El {
    let (name, badge, note) = parts(p, page);
    row()
        .key("owner-head")
        .grow(1.0)
        .min_w(0.0)
        .h(28.0)
        .px(6.0)
        .gap(8.0)
        .center_y()
        .child(face(p, page, 20.0))
        .child(name)
        .children(badge)
        .child(el().key("owner-gap").grow(1.0).min_w(0.0))
        .children(note)
}

/// What the narrow location bar puts in its inputs for [`narrow_head`].
pub(crate) fn narrow_stamp(s: &App, sid: &str) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::hash::DefaultHasher::new();
    (owners::watch(s), owners::page_of(s, sid)).hash(&mut h);
    h.finish()
}

/// The project's 20 tile that opens the location card, in place of the tile and name.
pub(super) fn tile_trigger(s: &App, p: &Pal, name: Option<&str>, worktree: Option<&str>, launch: bool) -> El {
    let trigger = super::super::location::TRIGGER;
    let open = s.popup.open_at(trigger);
    let name = name.unwrap_or_else(|| t!("navigation.section.noProject"));
    let label = match worktree {
        Some(w) => [name, " / ", w].concat(),
        None => name.to_owned(),
    };
    let t = row()
        .key(trigger)
        .role("button")
        .label(label)
        .expanded(open)
        .h(28.0)
        .px(6.0)
        .center_y()
        .radius(6.0)
        .focus_default(p)
        .menu_button(trigger, |s: &mut App, tx: &mut Tx| super::super::location_card::open_card(s, tx))
        .child(super::crumb(crate::view::sidebar::camp::tile(p, name, None), launch, 0));
    if open { t.fill(p.hover) } else { t.hover(p.hover).press(p.pressed) }
}

/// `.oc-ib`: the session menu's 32 button beside the title.
pub(super) fn dots(s: &App, p: &Pal, info: &SessionInfo, launch: bool, beat: usize) -> El {
    let target = Target::on(s.checkout.active_untracked(), &info.id, Spot::Header);
    let marked = s.kernel.slots.get(&crate::session_menu::MENUS).on.as_ref() == Some(&target);
    let dots = el().key("header-more").role("button").label_static(t!("rune.camp.pagekind.sessionMenu")).expanded(marked).size(32.0, 32.0).radius(6.0).center().focus_default(p)
        .menu_button("header-more", move |s: &mut App, tx: &mut Tx| crate::session_menu::open(s, target.clone(), "header-more", tx))
        .child(super::crumb(icon(&DOTS, 16.0).color(if marked { p.text } else { p.muted }), launch, beat));
    if marked { dots.fill(p.pressed) } else { dots.hover(p.hover).press(p.pressed) }
}

/// `.oc-spin`: the ring a working session's header shows before its buttons.
pub(super) fn working(s: &App, p: &Pal, sid: &str) -> Option<El> {
    // Like the sidebar, show detached work without marking a finished model turn as busy.
    if !s.session_busy(sid) && s.working_job(sid).is_none() {
        return None;
    }
    crate::view::sidebar::camp::mark(p, crate::shell::navigation::model::Status::Working).map(|(ring, _)| ring.key("header-working"))
}

/// The header's end: "N files changed" while the session has changed files (outlined, and filled
/// while the review pane shows), then the terminal button.
pub(super) fn buttons(s: &App, p: &Pal, sid: &str) -> Vec<El> {
    let mut out = Vec::with_capacity(2);
    // Asked here, where the button is drawn, and for the server shown now.
    crate::plugin_host::native::diff::ensure_loaded_for_summary(s, sid);
    let count = changed_files(s, sid);
    if count > 0 {
        let open = review_open(s);
        let b = row().key("header-review").role("button").expanded(open).h(28.0).px(9.0).radius(6.0).center().no_window_drag().focus_default(p)
            // Its own direction, so the count leads in a right-to-left window while the words are English.
            .child(text(plural!("rune.camp.pagekind.filesChanged", count)).font(SMALL).color(p.text).single_line().dir(rune::Direction::Auto))
            .on_press(|s: &mut App, tx: &mut Tx| {
                tx.instant();
                if review_open(s) {
                    s.close_side_tab(crate::review::REVIEW_KEY, tx);
                } else {
                    crate::plugin_host::bridge::commands::run_command(s, "review.open", tx);
                }
            });
        out.push(if open { b.fill(p.layer3).press(p.pressed) } else { b.border(1.0, p.border).hover(p.hover).press(p.pressed) });
    }
    out.push(
        el().key("header-terminal").role("button").label_static(t!("rune.camp.pagekind.terminal")).expanded(terminal_open(s)).size(32.0, 32.0).radius(6.0).center().no_window_drag().focus_default(p)
            .hover(p.hover)
            .press(p.pressed)
            .on_press(|s: &mut App, tx: &mut Tx| {
                tx.instant();
                s.toggle_terminal(tx);
            })
            .child(icon(&TERMINAL, 16.0).color(p.muted)),
    );
    out
}

/// How many files the session changed: 0 until its summary has loaded ([`buttons`] asks for it).
fn changed_files(s: &App, sid: &str) -> usize {
    match crate::files::split::ready_module(s) {
        Some(module) if (module.diff_has_session)(s, sid) => (module.diff_totals_version)(s, sid).0,
        _ => 0,
    }
}

fn review_open(s: &App) -> bool {
    s.side_open() && [SessionPane::Side, SessionPane::Split].into_iter().any(|pane| s.pane_shown_tab(pane).as_deref() == Some(crate::review::REVIEW_KEY))
}

fn terminal_open(s: &App) -> bool {
    [SessionPane::Side, SessionPane::Split, SessionPane::Bottom].into_iter().any(|pane| {
        let shown = if pane == SessionPane::Bottom { s.bottom_open() } else { s.side_open() };
        shown && s.pane_shown_tab(pane).is_some_and(|key| key.starts_with("terminal:"))
    })
}

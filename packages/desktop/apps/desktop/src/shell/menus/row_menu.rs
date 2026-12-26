//! The session row's menu, as the session menu board draws it (`DesktopSessionMenu`): the board's
//! popover 216 wide, a 16 pt glyph before each item, a chevron after an item that opens a list,
//! rules between the groups. It hangs over the row, 28 in from the row's leading edge and 2 above
//! it, or 2 under it when there is no room above. Its lists (Add to section, Copy) open beside
//! the item, on the pointer or with → and Enter.
//!
//! The navigation's row builds the lines and runs the pick (`row_actions::open_session_menu`);
//! this file holds the menu while it is open, draws it and answers its keys. While it is open it
//! takes every key, as the drawn menus before it did, and it closes when its row leaves the
//! screen (another page took the window). With macOS's Styled menus setting off the same lines
//! open as a native menu instead ([`open`]).

use opencode_i18n::t;
use opencode_kernel::{Feature, KernelBuilder, OverlayRegistration, Slot};
use opencode_ui::popover as pop;
use opencode_ui::popover::board;
use opencode_ui::popup::{self, PopupHost as _};
use rune::{Align, El, Icon, Key, KeyEvent, Side, Tx, icon};

use crate::App;
use crate::palette::Pal;

/// One line of the menu or of a list it opens.
pub(crate) enum Line {
    Rule,
    Item(Item),
}

pub(crate) struct Item {
    pub id: String,
    pub label: String,
    pub glyph: Option<&'static Icon>,
    pub enabled: bool,
    /// A list's current choice (the section the session is in).
    pub checked: bool,
    /// The list it opens; empty for an item that runs.
    pub list: Vec<Line>,
}

impl Item {
    pub(crate) fn new(id: impl Into<String>, label: impl Into<String>, glyph: &'static Icon) -> Item {
        Item { id: id.into(), label: label.into(), glyph: Some(glyph), enabled: true, checked: false, list: Vec::new() }
    }

    pub(crate) fn enabled(mut self, on: bool) -> Item {
        self.enabled = on;
        self
    }

    /// The list this item opens, from a menu the app already builds for it.
    pub(crate) fn list(mut self, menu: &popup::Menu) -> Item {
        self.list = lines_of(&menu.native().entries);
        self
    }
}

/// A menu the app builds (Copy's, Add to section's), as lines.
fn lines_of(entries: &[rune::PopupEntry]) -> Vec<Line> {
    entries
        .iter()
        .filter_map(|entry| match entry {
            rune::PopupEntry::Item(item) => Some(Line::Item(Item { id: item.id.clone(), label: item.title.clone(), glyph: None, enabled: item.enabled, checked: item.checked, list: Vec::new() })),
            rune::PopupEntry::Separator => Some(Line::Rule),
            rune::PopupEntry::Submenu { title, menu, enabled } => Some(Line::Item(Item { id: title.clone(), label: title.clone(), glyph: None, enabled: *enabled, checked: false, list: lines_of(&menu.entries) })),
            // A kind of entry this build of Rune does not know yet is left out.
            _ => None,
        })
        .collect()
}

type Pick = Box<dyn FnOnce(&mut App, Option<&str>, &mut Tx)>;

/// The menu while it is open.
pub(crate) struct Open {
    lines: Vec<Line>,
    /// The key of the row the menu hangs from.
    row: String,
    /// The item the pointer or the arrows are on, by its place in `lines`.
    lit: Option<usize>,
    /// The list open beside an item.
    list: Option<List>,
    /// The keys opened it: focus comes back to the row with its ring.
    keyboard: bool,
    pick: Pick,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct List {
    /// The item it opened from, by its place in the menu's lines.
    parent: usize,
    lit: Option<usize>,
    /// The keys are in it (→ or Enter opened it), not in the menu.
    keys: bool,
}

#[derive(Default)]
pub(crate) enum RowMenu {
    #[default]
    Closed,
    Open(Box<Open>),
}

pub(crate) static ROW_MENU: Slot<RowMenu> = Slot::new();

/// Why the menu closed.
pub(crate) enum Close {
    /// Escape or Tab: focus goes back to the row.
    Keys,
    /// A press outside: focus stays where it landed.
    Outside,
    /// An item was chosen: focus goes back to the row first, as the older pop-up menus give it
    /// back to what opened them, with its ring when a key chose; what the item does may move it
    /// on (a dialog takes it).
    Picked(String),
    /// The row left the screen: as a press outside, focus stays where the page that took the
    /// window put it.
    Gone,
}

pub(crate) enum Event {
    Opened(Box<Open>),
    /// The pointer is on the menu's item `i`: its list, if it has one, opens beside it.
    Lit(usize),
    /// The pointer is on item `i` of the open list.
    ListLit(usize),
    /// ↑ or ↓, in the list when the keys are in it.
    Step(i64),
    /// Home (`false`) or End (`true`).
    Edge(bool),
    /// → or Enter on an item with a list: the keys go into it.
    Enter,
    /// ← in a list: it closes and the keys come back to the menu.
    Leave,
    Closed(Close),
}

pub(crate) enum Effect {
    FocusMenu,
    FocusList,
    /// The menu closed: run its pick with the chosen item, if any.
    Run(Pick, Option<String>),
}

fn item(lines: &[Line], at: usize) -> Option<&Item> {
    match lines.get(at) {
        Some(Line::Item(item)) => Some(item),
        _ => None,
    }
}

/// The next enabled item from `from`, `d` steps on and wrapping round; the first or the last
/// when nothing is lit.
fn next(lines: &[Line], from: Option<usize>, d: i64) -> Option<usize> {
    let n = lines.len() as i64;
    let mut at = from.map_or(if d > 0 { -1 } else { n }, |i| i as i64);
    for _ in 0..n {
        at = (at + d).rem_euclid(n);
        if item(lines, at as usize).is_some_and(|item| item.enabled) {
            return Some(at as usize);
        }
    }
    None
}

/// The menu's one transition.
pub(crate) fn step(menu: &mut RowMenu, event: Event) -> Option<Effect> {
    if let Event::Opened(open) = event {
        let keyboard = open.keyboard;
        let mut open = open;
        open.lit = if keyboard { next(&open.lines, None, 1) } else { None };
        // A menu that opens over another closes that one, as if a press outside had.
        let before = std::mem::replace(menu, RowMenu::Open(open));
        return match before {
            RowMenu::Open(old) => Some(Effect::Run(old.pick, None)),
            RowMenu::Closed => Some(Effect::FocusMenu),
        };
    }
    let RowMenu::Open(open) = menu else { return None };
    match event {
        Event::Opened(_) => None,
        Event::Lit(at) => {
            open.lit = Some(at);
            let has_list = item(&open.lines, at).is_some_and(|item| item.enabled && !item.list.is_empty());
            if open.list.is_none_or(|list| list.parent != at) {
                open.list = has_list.then_some(List { parent: at, lit: None, keys: false });
            }
            None
        }
        Event::ListLit(at) => {
            if let Some(list) = open.list.as_mut() {
                list.lit = Some(at);
            }
            None
        }
        Event::Step(_) | Event::Edge(_) if open.list.is_some_and(|list| list.keys) => {
            let list = open.list.as_mut()?;
            let lines = &item(&open.lines, list.parent)?.list;
            list.lit = match event {
                Event::Edge(end) => next(lines, None, if end { -1 } else { 1 }),
                Event::Step(d) => next(lines, list.lit, d),
                _ => list.lit,
            };
            None
        }
        Event::Step(d) => {
            open.lit = next(&open.lines, open.lit, d);
            open.list = None;
            None
        }
        Event::Edge(end) => {
            open.lit = next(&open.lines, None, if end { -1 } else { 1 });
            open.list = None;
            None
        }
        Event::Enter => {
            let at = open.lit?;
            let lines = &item(&open.lines, at).filter(|item| item.enabled)?.list;
            let first = next(lines, None, 1);
            (!lines.is_empty()).then(|| {
                open.list = Some(List { parent: at, lit: first, keys: true });
                Effect::FocusList
            })
        }
        Event::Leave => {
            let list = open.list.take()?;
            open.lit = Some(list.parent);
            list.keys.then_some(Effect::FocusMenu)
        }
        Event::Closed(why) => {
            let RowMenu::Open(open) = std::mem::take(menu) else { return None };
            let open = *open;
            match why {
                Close::Picked(id) => Some(Effect::Run(
                    Box::new(move |s: &mut App, picked: Option<&str>, tx: &mut Tx| {
                        let ring = tx.by_keys();
                        tx.focus(open.row, ring);
                        (open.pick)(s, picked, tx);
                    }),
                    Some(id),
                )),
                Close::Outside | Close::Gone => Some(Effect::Run(open.pick, None)),
                // The pick hears the close first; focus then goes back to the row.
                Close::Keys => Some(Effect::Run(
                    Box::new(move |s: &mut App, picked: Option<&str>, tx: &mut Tx| {
                        (open.pick)(s, picked, tx);
                        tx.focus(open.row, open.keyboard || tx.by_keys());
                    }),
                    None,
                )),
            }
        }
    }
}

impl App {
    pub(crate) fn row_menu(&mut self, event: Event, tx: &mut Tx) {
        let effect = step(&mut self.kernel.slots.get_mut(&ROW_MENU), event);
        match effect {
            Some(Effect::FocusMenu) => tx.focus_when_shown("row-menu", false),
            Some(Effect::FocusList) => tx.focus_when_shown("row-menu-list", false),
            Some(Effect::Run(pick, picked)) => {
                tx.instant();
                pick(self, picked.as_deref(), tx);
                // A menu that replaced this one still takes the keys.
                if self.row_menu_open() {
                    tx.focus_when_shown("row-menu", false);
                }
            }
            None => {}
        }
    }

    pub(crate) fn row_menu_open(&self) -> bool {
        matches!(*self.kernel.slots.get(&ROW_MENU), RowMenu::Open(_))
    }

    /// The menu's keys, wherever in it focus is.
    fn row_menu_key(&mut self, ev: &KeyEvent, tx: &mut Tx) -> bool {
        let rtl = opencode_i18n::direction() == opencode_i18n::Direction::Rtl;
        let (into, out) = if rtl { (Key::Left, Key::Right) } else { (Key::Right, Key::Left) };
        let chosen = |s: &App| -> Option<(String, bool)> {
            let RowMenu::Open(open) = &*s.kernel.slots.get(&ROW_MENU) else { return None };
            match open.list {
                Some(list) if list.keys => item(&item(&open.lines, list.parent)?.list, list.lit?).filter(|item| item.enabled).map(|item| (item.id.clone(), false)),
                _ => item(&open.lines, open.lit?).filter(|item| item.enabled).map(|item| (item.id.clone(), !item.list.is_empty())),
            }
        };
        let in_list = matches!(&*self.kernel.slots.get(&ROW_MENU), RowMenu::Open(open) if open.list.is_some_and(|list| list.keys));
        tx.instant();
        match &ev.key {
            Key::Down => self.row_menu(Event::Step(1), tx),
            Key::Up => self.row_menu(Event::Step(-1), tx),
            Key::Home => self.row_menu(Event::Edge(false), tx),
            Key::End => self.row_menu(Event::Edge(true), tx),
            Key::Escape if in_list => self.row_menu(Event::Leave, tx),
            Key::Escape | Key::Tab => self.row_menu(Event::Closed(Close::Keys), tx),
            key if *key == out && in_list => self.row_menu(Event::Leave, tx),
            key if *key == into && !in_list => self.row_menu(Event::Enter, tx),
            Key::Enter | Key::Text(_) if matches!(&ev.key, Key::Enter) || matches!(&ev.key, Key::Text(t) if t == " ") => match chosen(self) {
                Some((_, true)) => self.row_menu(Event::Enter, tx),
                Some((id, false)) => self.row_menu(Event::Closed(Close::Picked(id)), tx),
                None => {}
            },
            _ => return false,
        }
        true
    }

    /// The window's keys while the menu is open: the menu's own wherever focus is, and the rest
    /// go nowhere, as the drawn menus before it took every key (`opencode_ui::popup::key`), so
    /// no shortcut acts on the page under the menu.
    fn row_menu_window_key(&mut self, ev: &KeyEvent, tx: &mut Tx) -> bool {
        if !self.row_menu_open() {
            return false;
        }
        self.row_menu_key(ev, tx);
        true
    }
}

/// Opens the menu of `lines` hanging from the row keyed `row`; `pick` runs once it closes, with
/// the chosen item's id or `None`. With macOS's Styled menus setting off it opens as a native menu.
pub(crate) fn open(s: &mut App, lines: Vec<Line>, row: String, tx: &mut Tx, pick: impl FnOnce(&mut App, Option<&str>, &mut Tx) + 'static) {
    tx.instant();
    if s.native_menus() {
        let menu = native(t!("rune.camp.menus.session.label"), &lines);
        popup::open(s, menu, rune::PopupAnchor::Key(row), tx, pick);
        return;
    }
    let keyboard = tx.by_keys();
    s.row_menu(Event::Opened(Box::new(Open { lines, row, lit: None, list: None, keyboard, pick: Box::new(pick) })), tx);
}

/// The lines as the app's own menu, for the native one.
fn native(label: &str, lines: &[Line]) -> popup::Menu {
    lines.iter().fold(popup::Menu::new(label), |menu, line| match line {
        Line::Rule => menu.separator(),
        Line::Item(item) if item.list.is_empty() => menu.item(popup::Item::new(item.id.clone(), item.label.clone()).enabled(item.enabled).checked(item.checked)),
        Line::Item(item) => menu.submenu_enabled(item.id.clone(), item.label.clone(), item.enabled, native(&item.label, &item.list)),
    })
}

// The session menu board's glyphs: a 24 grid, 1.6 strokes, round ends.

/// After an item that opens a list.
static CHEVRON: Icon = Icon {
    name: "board-chevron",
    view: 24.0,
    body: r#"<path d="m9 6 6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
/// Rename.
pub(crate) static RENAME: Icon = Icon {
    name: "board-rename",
    view: 24.0,
    body: r#"<path d="M4 20h4L19 9l-4-4L4 16Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
/// Pin and Unpin.
pub(crate) static PIN: Icon = Icon {
    name: "board-pin",
    view: 24.0,
    body: r#"<path d="M12 17v5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M8 3h8l-1 6 3 4H6l3-4Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
/// Mark as unread and Mark as read.
pub(crate) static DOT: Icon = Icon {
    name: "board-dot",
    view: 24.0,
    body: r#"<path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
/// Mute and Unmute.
pub(crate) static BELL: Icon = Icon {
    name: "board-bell",
    view: 24.0,
    body: r#"<path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 19a2 2 0 0 0 4 0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
/// Add to section.
pub(crate) static FOLDER: Icon = Icon {
    name: "board-folder",
    view: 24.0,
    body: r#"<path d="M3 6h6l2 3h10v10H3Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
/// Copy.
pub(crate) static COPY: Icon = Icon {
    name: "board-copy",
    view: 24.0,
    body: r#"<path d="M9 9h11v11H9Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 15V4h11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
/// Export.
pub(crate) static EXPORT: Icon = Icon {
    name: "board-export",
    view: 24.0,
    body: r#"<path d="M12 3v12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M7 10l5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 21h14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
/// Delete.
pub(crate) static DELETE: Icon = Icon {
    name: "board-delete",
    view: 24.0,
    body: r#"<path d="M4 7h16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 7V4h6v3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M6 7l1 13h10l1-13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
/// Move up, which a pinned row adds (no board draws it).
pub(crate) static UP: Icon = Icon {
    name: "board-up",
    view: 24.0,
    body: r#"<path d="M12 19V5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="m6 11 6-6 6 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
/// Move down.
pub(crate) static DOWN: Icon = Icon {
    name: "board-down",
    view: 24.0,
    body: r#"<path d="M12 5v14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="m6 13 6 6 6-6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};

/// The whole layer: the press-catcher, the menu and the list open beside it.
pub(crate) fn layer(s: &App, p: &Pal) -> Vec<El> {
    let RowMenu::Open(open) = &*s.kernel.slots.get(&ROW_MENU) else { return Vec::new() };
    if !super::anchor_shows(&open.row) {
        return vec![super::closer("row-menu-gone", |s: &mut App, tx: &mut Tx| s.row_menu(Event::Closed(Close::Gone), tx))];
    }
    let scrim = pop::scrim(&s.diag.knobs, "row-menu-dismiss", |s: &mut App, tx: &mut Tx| s.row_menu(Event::Closed(Close::Outside), tx)).press_on_down();
    let rows = open.lines.iter().enumerate().map(|(at, line)| match line {
        // Each rule its own key: siblings may not share one.
        Line::Rule => board::separator(p).key(format!("row-menu-rule-{at}")),
        Line::Item(item) => {
            let lit = open.lit == Some(at) && open.list.is_none_or(|list| !list.keys || list.parent == at);
            line_row(p, "row-menu-", item, lit, move |s, tx| {
                if s.kernel.slots.get(&ROW_MENU).lit() != Some(at) {
                    s.row_menu(Event::Lit(at), tx);
                }
            })
        }
    });
    let mut menu = board::surface(p, "row-menu", board::W_SESSION, board::PAD_MENU, board::GAP_MENU)
        .role("menu")
        .label_static(t!("rune.camp.menus.session.label"))
        .focusable(true)
        .tab_index(-1)
        .no_focus_ring()
        .instant_changes()
        .on_key(App::row_menu_key)
        .on_press(|_: &mut App| {})
        .children(rows);
    if let Some(at) = open.lit.filter(|_| open.list.is_none_or(|list| !list.keys)) {
        menu = menu.active_descendant(row_key("row-menu-", item(&open.lines, at).map_or("", |item| item.id.as_str())));
    }
    let menu = place(menu, &open.row);
    let mut layer = vec![scrim, menu];
    if let Some(list) = open.list {
        if let Some(parent) = item(&open.lines, list.parent) {
            layer.push(list_view(p, parent, list));
        }
    }
    layer
}

/// The list open beside `parent`: its first row level with `parent`, on the side with room.
fn list_view(p: &Pal, parent: &Item, list: List) -> El {
    let rows = parent.list.iter().enumerate().map(|(at, line)| match line {
        Line::Rule => board::separator(p).key(format!("row-menu-list-rule-{at}")),
        Line::Item(item) => line_row(p, "row-menu-list-", item, list.lit == Some(at), move |s, tx| s.row_menu(Event::ListLit(at), tx)),
    });
    let mut surface = board::surface(p, "row-menu-list", board::W_SESSION, board::PAD_MENU, board::GAP_MENU)
        .role("menu")
        .label(parent.label.clone())
        .focusable(true)
        .tab_index(-1)
        .no_focus_ring()
        .instant_changes()
        .on_key(App::row_menu_key)
        .on_press(|_: &mut App| {})
        .children(rows);
    if let Some(at) = list.lit {
        surface = surface.active_descendant(row_key("row-menu-list-", item(&parent.list, at).map_or("", |item| item.id.as_str())));
    }
    let parent_key = row_key("row-menu-", &parent.id);
    let inset = board::PAD_MENU + 1.0;
    match rune::memo::window_layout(&parent_key) {
        // The frame's edges, so the list sits beside the menu and its first row level with the item.
        Some([x, y, w, h]) => surface.anchored_rect([x - inset, y - inset, w + 2.0 * inset, h], Side::Right, Align::Start, 2.0),
        None => surface.anchored(parent_key, Side::Right, Align::Start, inset + 2.0),
    }
}

/// An item's row: its glyph, its words, a check or a chevron; lit, it takes the pointer's fill.
fn line_row(p: &Pal, prefix: &str, item: &Item, lit: bool, hover: impl Fn(&mut App, &mut Tx) + 'static) -> El {
    let id = item.id.clone();
    let opens = !item.list.is_empty();
    let line = board::option(p, row_key(prefix, &item.id), false)
        .role("menuitem")
        .label(item.label.clone())
        .disabled(!item.enabled)
        .children(item.glyph.map(|glyph| icon(glyph, board::ICON).color(p.icon_muted)))
        // Each label in its own direction (a section's name may run the other way from the
        // menu), so it fades at its own end.
        .child(board::words(p, item.label.clone(), false).dir(rune::Direction::Auto))
        .children(item.checked.then(|| board::check(p)))
        .children(opens.then(|| icon(&CHEVRON, board::ICON).color(p.icon_muted).mirror_in_rtl()));
    let line = if opens { line.has_popup(rune::HasPopup::Menu) } else { line };
    if !item.enabled {
        return line.layer_opacity(0.5);
    }
    let line = if lit { line.fill(p.hover) } else { line };
    let hover = std::rc::Rc::new(hover);
    let lights = hover.clone();
    line.on_hover_change(move |s: &mut App, inside, tx: &mut Tx| {
        if inside {
            tx.instant();
            hover(s, tx);
        }
    })
    .on_press(move |s: &mut App, tx: &mut Tx| {
        tx.instant();
        // A press the pointer did not move to first (a tap) lights the item before it acts.
        lights(s, tx);
        if opens {
            s.row_menu(Event::Enter, tx);
        } else {
            s.row_menu(Event::Closed(Close::Picked(id.clone())), tx);
        }
    })
}

fn row_key(prefix: &str, id: &str) -> String {
    [prefix, id].concat()
}

/// The menu where it hangs: over the row, 28 in from its leading edge and 2 above it (under it
/// when there is no room above).
fn place(menu: El, row: &str) -> El {
    let rtl = opencode_i18n::direction() == opencode_i18n::Direction::Rtl;
    match rune::memo::window_layout(row) {
        // Right to left the runtime mirrors the anchor, so the x is the menu's right edge.
        Some([x, y, w, h]) => menu.anchored_rect([if rtl { x + w - 28.0 } else { x + 28.0 }, y, 0.0, h], Side::Top, Align::Start, 2.0).anchored_flip_align(false),
        None => menu.anchored(row.to_owned(), Side::Top, Align::Start, 2.0),
    }
}

impl RowMenu {
    fn lit(&self) -> Option<usize> {
        match self {
            RowMenu::Open(open) => open.lit,
            RowMenu::Closed => None,
        }
    }
}

/// Registers the menu's state and its layer.
pub(crate) struct RowMenuFeature;

impl Feature<App> for RowMenuFeature {
    fn id(&self) -> &'static str {
        "feature.row_menu"
    }

    fn register(&self, builder: &mut KernelBuilder<App>) {
        builder.register_slot(&ROW_MENU);
        builder.register_overlay(
            OverlayRegistration::<App>::new("overlay.row_menu")
                .with_is_open(|s| s.row_menu_open())
                .with_render(crate::overlays::layer::CHROME_POPUP, |s, cx| layer(s, &crate::palette::pal(s.dark(cx))))
                .with_key(App::row_menu_window_key),
        );
    }
}

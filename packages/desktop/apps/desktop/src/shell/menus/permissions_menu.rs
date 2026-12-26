//! The permissions menu over the composer's permission chip, as the permissions board draws it
//! (`DesktopPermissions`): the five modes with the one in force ticked and the
//! default marked, a note on which modes are listed, and the way to Preferences.
//!
//! What a choice changes. This build runs two of the five modes: Full access (the Auto-accept
//! permissions rule on) and Ask first (off). In a session, or a draft whose folder the app knows
//! (`permissions::folder`), the choice is that folder's own Auto-accept value, kept in this app's
//! settings for the window's server as ⇧⌘A sets it and the folder's Settings page shows, so every
//! session of the folder follows it, the one the draft starts too; a choice that is the default
//! mode clears the folder's value. Anywhere else the choice is the default: `permissions.mode`
//! and the Auto-accept permissions setting (`store_mode`). Auto, Accept edits and Plan are drawn
//! disabled and explain that they are unavailable.
//!
//! While it is open the menu takes every key, as the add menu does, and it closes when the chip
//! leaves the screen (another page took the window), so nothing waits unseen over that page.
//!
//! Auto-accept answers only the requests the server's permission rules raise, and the agent's own
//! rules let edits and commands run unasked. So while the chip shows Ask first the session gets
//! rules that ask before every edit and shell command (`permissions::session_rules`): the session
//! a draft starts begins with them, the open session gets them as Ask first is chosen, and any
//! session gets them before a prompt from the composer runs. A session that runs without a
//! prompt from this app (a job, another client) and never had them goes on without asking.

use opencode_i18n::t;
use opencode_kernel::{Feature, KernelBuilder, OverlayRegistration, Slot};
use opencode_ui::focus::FocusExt;
use opencode_ui::popover as pop;
use opencode_ui::popover::board;
use rune::{Align, El, Key, KeyEvent, Side, Tx, col, row, text};

use crate::App;
use crate::palette::Pal;
use crate::session::composer::permissions::{self, PermissionMode};

/// The modes in the order the board lists them.
const MODES: [PermissionMode; 5] = [PermissionMode::Auto, PermissionMode::AskFirst, PermissionMode::AcceptEdits, PermissionMode::Plan, PermissionMode::FullAccess];

/// The menu: shut, or open and whether the keys opened it (its focus ring then shows).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum Menu {
    #[default]
    Closed,
    Open { keyboard: bool },
}

/// Why the menu closed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Close {
    /// Escape: focus goes back to the chip.
    Keys,
    /// A press outside: focus stays where it landed.
    Outside,
    /// A mode was chosen: focus goes back to the chip.
    Picked,
    /// Preferences opened: focus goes there.
    Away,
    /// The chip left the screen: focus stays where the page that took the window put it.
    Gone,
}

pub(crate) enum Event {
    Opened { keyboard: bool },
    Closed(Close),
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Effect {
    /// Focus the first row to show: the mode in force.
    FocusMode { ring: bool },
    FocusChip { ring: bool },
}

/// The menu's one transition.
pub(crate) fn step(menu: &mut Menu, event: Event) -> Option<Effect> {
    match (*menu, event) {
        (Menu::Closed, Event::Opened { keyboard }) => {
            *menu = Menu::Open { keyboard };
            Some(Effect::FocusMode { ring: keyboard })
        }
        (Menu::Open { keyboard }, Event::Closed(why)) => {
            *menu = Menu::Closed;
            matches!(why, Close::Keys | Close::Picked).then_some(Effect::FocusChip { ring: keyboard })
        }
        _ => None,
    }
}

pub(crate) static PERMISSIONS_MENU: Slot<Menu> = Slot::new();

/// Each row's key: `permissions-mode-` and the word the mode is saved as.
fn row_key(mode: PermissionMode) -> String {
    ["permissions-mode-", permissions::word(mode)].concat()
}

impl App {
    pub(crate) fn permissions_menu(&mut self, event: Event, tx: &mut Tx) -> bool {
        let effect = step(&mut self.kernel.slots.get_mut(&PERMISSIONS_MENU), event);
        match effect {
            Some(Effect::FocusMode { ring }) => {
                self.composer.focused = false;
                tx.focus_when_shown(row_key(permissions::shown_mode(self)), ring);
            }
            // A key that shuts the menu (Escape, or Enter on a mode) shows the ring on the chip.
            Some(Effect::FocusChip { ring }) => tx.focus("permissions", ring || tx.by_keys()),
            None => {}
        }
        self.permissions_menu_open()
    }

    pub(crate) fn permissions_menu_open(&self) -> bool {
        matches!(*self.kernel.slots.get(&PERMISSIONS_MENU), Menu::Open { .. })
    }
}

/// A press on the chip opens the menu, or shuts it when it is open.
pub(crate) fn toggle(s: &mut App, tx: &mut Tx) {
    tx.instant();
    if s.permissions_menu_open() {
        s.permissions_menu(Event::Closed(Close::Keys), tx);
        return;
    }
    let keyboard = tx.by_keys() || tx.focus_visible();
    s.permissions_menu(Event::Opened { keyboard }, tx);
}

/// Runs a choice (see the module's notes for what it changes) and closes the menu.
fn choose(s: &mut App, mode: PermissionMode, tx: &mut Tx) {
    tx.instant();
    s.permissions_menu(Event::Closed(Close::Picked), tx);
    if !permissions::supported(mode) {
        crate::status_toast::say(s, t!("rune.camp.menus.permissions.notReady", mode = permissions::mode_face(mode).label), "");
        return;
    }
    let full = mode == PermissionMode::FullAccess;
    match permissions::folder(s).map(|(scope, project)| (scope.into_owned(), project.to_owned())) {
        Some((scope, project)) => {
            let own = (mode != permissions::stored_mode(s)).then_some(full);
            crate::auto_accept::set_project_auto_accept_scoped(s, &scope, &project, own);
        }
        None => {
            permissions::store_mode(s, mode);
            // Answers the requests already waiting that the default now covers.
            s.set_auto_accept(full);
        }
    }
    permissions::hold_in_session(s);
}

/// The whole layer: the press-catcher that closes the menu, and the menu over the chip.
pub(crate) fn layer(s: &App, p: &Pal) -> Vec<El> {
    if !s.permissions_menu_open() {
        return Vec::new();
    }
    if !super::anchor_shows("permissions") {
        return vec![super::closer("permissions-menu-gone", |s: &mut App, tx: &mut Tx| {
            s.permissions_menu(Event::Closed(Close::Gone), tx);
        })];
    }
    let scrim = pop::scrim(&s.diag.knobs, "permissions-menu-dismiss", |s: &mut App, tx: &mut Tx| {
        s.permissions_menu(Event::Closed(Close::Outside), tx);
    })
    .press_on_down()
    .press_focuses_below()
    // The menu holds the keyboard as a dialog does; a press outside it still lands here.
    .modal_exempt(true);
    let shown = permissions::shown_mode(s);
    let default = permissions::default_mode(s);
    let surface = board::surface(p, "permissions-menu", board::W_PERMISSIONS, board::PAD_MENU, board::GAP_LIST)
        .role("dialog")
        .label_static(t!("rune.camp.composer.permissions"))
        .instant_changes()
        .preserve_focus_on_press(true)
        .on_press(|_: &mut App| {})
        .on_key(step_focus)
        // Tab stays inside, on available modes and the way to Preferences; Escape closes.
        .modal_tx(false, |s: &mut App, tx: &mut Tx| {
            tx.instant();
            s.permissions_menu(Event::Closed(Close::Keys), tx);
        })
        .child(board::title(p, t!("rune.camp.menus.permissions.title")))
        .children(MODES.map(|mode| mode_row(p, mode, mode == shown, mode == default)))
        .child(board::separator(p))
        .child(note(p))
        .child(settings_button(p))
        .anchored("permissions", Side::Top, Align::Start, 8.0);
    vec![scrim, surface]
}

/// One mode: its name over the line that says what it does, then the Default badge and the
/// check where they apply. A button that is pressed while its mode is in force.
fn mode_row(p: &Pal, mode: PermissionMode, on: bool, default: bool) -> El {
    let face = permissions::mode_face(mode);
    let available = permissions::supported(mode);
    let line = if available { face.line.to_owned() } else { t!("rune.camp.menus.permissions.notReady", mode = face.label) };
    let main = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .child(text(face.label).font(board::ROW_ON).color(if available { p.text } else { p.faint }))
        // The board breaks lines greedily, as a browser does: the last word may sit alone.
        .child(text(line).font(if on { board::ROW_ON } else { board::ROW }).color(p.muted).wrap().wrap_greedy());
    board::option_two(p, row_key(mode), on)
        .role("button")
        .label(face.label)
        .checked(on)
        .disabled(!available)
        .focusable(available)
        .focus_inset(p)
        .on_press(move |s: &mut App, tx: &mut Tx| choose(s, mode, tx))
        .child(main)
        .children(default.then(|| badge(p)))
        .children(on.then(|| board::check(p)))
}

/// The Default badge (`.oc-badge`): 16 high, 6 in, 4 pt corners, on the 6% ink wash.
fn badge(p: &Pal) -> El {
    row()
        .key("permissions-default")
        .h(16.0)
        .px(6.0)
        .center_y()
        .radius(4.0)
        .fill(p.look.map_or(p.layer2, |look| look.tint))
        .child(text(t!("rune.camp.menus.permissions.default")).font(board::TITLE).color(p.muted))
}

/// The note under the rule, in the section heading's words and place, wrapping where it runs out.
fn note(p: &Pal) -> El {
    row()
        .key("permissions-note")
        .w_full()
        .px(8.0)
        .pt(8.0)
        .pb(4.0)
        .child(text(t!("rune.camp.menus.permissions.note")).font(board::TITLE).color(p.faint).wrap().wrap_greedy().shrink().min_w(0.0))
}

/// The ghost button to Preferences (`.oc-btn.ghost`): 32 high, 12 in past its clear border, no
/// fill until the pointer is on it.
fn settings_button(p: &Pal) -> El {
    row()
        .key("permissions-settings")
        .role("button")
        .label_static(t!("rune.camp.menus.permissions.settings"))
        .h(board::ROW_H)
        .px(13.0)
        .center_y()
        .radius(board::ROW_RADIUS)
        .hover(p.hover)
        .focusable(true)
        .focus_inset(p)
        .on_press(|s: &mut App, tx: &mut Tx| {
            tx.instant();
            s.permissions_menu(Event::Closed(Close::Away), tx);
            s.open_settings();
        })
        .child(text(t!("rune.camp.menus.permissions.settings")).font(board::ROW_ON).color(p.muted))
}

/// Up and Down move between the modes, Home and End to the first and the last.
fn step_focus(_: &mut App, ev: &KeyEvent, tx: &mut Tx) -> bool {
    let keys: Vec<String> = MODES.iter().copied().filter(|mode| permissions::supported(*mode)).map(row_key).collect();
    let at = tx.focused().and_then(|focused| keys.iter().position(|key| key == focused));
    let to = match (ev.key.clone(), at) {
        (Key::Down, Some(i)) => (i + 1) % keys.len(),
        (Key::Up, Some(i)) => (i + keys.len() - 1) % keys.len(),
        (Key::Down | Key::Home, None) | (Key::Home, Some(_)) => 0,
        (Key::Up | Key::End, None) | (Key::End, Some(_)) => keys.len() - 1,
        _ => return false,
    };
    tx.focus(keys[to].clone(), true);
    true
}

/// The window's keys while the menu is open. The menu's own work wherever focus is (Escape
/// closes, the arrows move); the rest go nowhere, as with the add menu, so no shortcut acts on
/// the page under the menu.
fn window_key(s: &mut App, ev: &KeyEvent, tx: &mut Tx) -> bool {
    if !s.permissions_menu_open() {
        return false;
    }
    if ev.key == Key::Escape {
        tx.instant();
        s.permissions_menu(Event::Closed(Close::Keys), tx);
        return true;
    }
    step_focus(s, ev, tx);
    true
}

/// Registers the menu's state and its layer over the composer.
pub(crate) struct PermissionsMenuFeature;

impl Feature<App> for PermissionsMenuFeature {
    fn id(&self) -> &'static str {
        "feature.permissions_menu"
    }

    fn register(&self, builder: &mut KernelBuilder<App>) {
        builder.register_slot(&PERMISSIONS_MENU);
        builder.register_overlay(
            OverlayRegistration::<App>::new("overlay.permissions_menu")
                .with_is_open(|s| s.permissions_menu_open())
                .with_render(crate::overlays::layer::SURFACE_POPOVER, |s, cx| layer(s, &crate::palette::pal(s.dark(cx))))
                .with_key(window_key)
                .above("overlay.pickers"),
        );
    }
}

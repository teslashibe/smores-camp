use opencode_i18n::t;
use opencode_kernel::{Feature, KernelBuilder, OverlayRegistration, Slot};
use opencode_ui::focus::FocusExt;
use opencode_ui::popover as pop;
use opencode_ui::popover::board;
use rune::{Align, El, Key, KeyEvent, Side, Tx, col, row, text};

use crate::App;
use crate::palette::Pal;
use crate::session::composer::permissions::{self, PermissionMode};

const MODES: [PermissionMode; 5] = [PermissionMode::Auto, PermissionMode::AskFirst, PermissionMode::AcceptEdits, PermissionMode::Plan, PermissionMode::FullAccess];

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum Menu {
    #[default]
    Closed,
    Open { keyboard: bool },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Close {
    Keys,
    Outside,
    Picked,
    Away,
    Gone,
}

pub(crate) enum Event {
    Opened { keyboard: bool },
    Closed(Close),
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Effect {
    FocusMode { ring: bool },
    FocusChip { ring: bool },
}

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
            Some(Effect::FocusChip { ring }) => tx.focus("permissions", ring || tx.by_keys()),
            None => {}
        }
        self.permissions_menu_open()
    }

    pub(crate) fn permissions_menu_open(&self) -> bool {
        matches!(*self.kernel.slots.get(&PERMISSIONS_MENU), Menu::Open { .. })
    }
}

pub(crate) fn toggle(s: &mut App, tx: &mut Tx) {
    tx.instant();
    if s.permissions_menu_open() {
        s.permissions_menu(Event::Closed(Close::Keys), tx);
        return;
    }
    let keyboard = tx.by_keys() || tx.focus_visible();
    s.permissions_menu(Event::Opened { keyboard }, tx);
}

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
            s.set_auto_accept(full);
        }
    }
    permissions::hold_in_session(s);
}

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

fn mode_row(p: &Pal, mode: PermissionMode, on: bool, default: bool) -> El {
    let face = permissions::mode_face(mode);
    let available = permissions::supported(mode);
    let line = if available { face.line.to_owned() } else { t!("rune.camp.menus.permissions.notReady", mode = face.label) };
    let main = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .child(text(face.label).font(board::ROW_ON).color(if available { p.text } else { p.faint }))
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
        .children((!available).then(|| text("Unavailable").font(board::TITLE).color(p.faint)))
        .children((available && default).then(|| badge(p)))
        .children((available && on).then(|| board::check(p)))
}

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

fn note(p: &Pal) -> El {
    row()
        .key("permissions-note")
        .w_full()
        .px(8.0)
        .pt(8.0)
        .pb(4.0)
        .child(text(t!("rune.camp.menus.permissions.note")).font(board::TITLE).color(p.faint).wrap().wrap_greedy().shrink().min_w(0.0))
}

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

//! The composer's + menu and what it opens, as in Desktop (`composer/editor/editor.tsx`
//! `ComposerEditorAddMenu`, `suggestions/machine.ts`, `composer/submit.ts`): ⌘U's file picker,
//! the `/` command popover, `@` context and `!` shell mode.
//!
//! A `/name` the server knows sends its arguments to `POST …/command`; shell mode sends the
//! composer's text to `POST …/shell` and can't wait in the queue.

mod pending;

use std::collections::VecDeque;

use self::pending::PendingExec;

use opencode_ui::focus::FocusExt;
use opencode_ui::popover::board;
use rustc_hash::FxHashMap;

use rune::{El, Key, KeyEvent, Tx, el, icon, row, text};
use session_view::composer::mode::{self, Effect, Event, Mode};

use opencode_kit::client::{Prompt, Write};
use opencode_kit::model::Delivery;

use crate::palette::Pal;
use crate::slash::Slash;
use crate::{App, Route, Source};
use opencode_i18n::t;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Item {
    Attach,
    Secret,
    Commands,
    Context,
    Shell,
}

impl Item {
    fn visible(env_secrets: bool) -> Vec<Item> {
        if env_secrets {
            vec![Item::Attach, Item::Secret, Item::Commands, Item::Context, Item::Shell]
        } else {
            vec![Item::Attach, Item::Commands, Item::Context, Item::Shell]
        }
    }

    fn key(self) -> &'static str {
        match self {
            Item::Attach => "attach",
            Item::Secret => "secret",
            Item::Commands => "commands",
            Item::Context => "context",
            Item::Shell => "shell",
        }
    }

    fn label(self) -> &'static str {
        match self {
            Item::Attach => t!("ui.promptInput.attachments"),
            Item::Secret => t!("settings.secrets.action.add"),
            Item::Commands => t!("ui.promptInput.commands"),
            Item::Context => t!("ui.promptInput.context"),
            Item::Shell => t!("ui.promptInput.shell"),
        }
    }

    /// The character that opens the same thing from the composer, as the attach board shows it.
    fn hint(self) -> Option<&'static str> {
        match self {
            Item::Attach | Item::Secret => None,
            Item::Commands => Some("/"),
            Item::Context => Some("@"),
            Item::Shell => Some("!"),
        }
    }

    /// The board's glyph before the item's words.
    fn glyph(self) -> &'static rune::Icon {
        match self {
            Item::Attach => &FILE,
            Item::Secret => &SECRET,
            Item::Commands => &SLASH,
            Item::Context => &AT,
            Item::Shell => &SHELL,
        }
    }
}

/// The attach board's glyphs: a 24 grid, 1.6 strokes, round ends.
static FILE: rune::Icon = rune::Icon {
    name: "board-file",
    view: 24.0,
    body: r#"<path d="M6 3h9l5 5v13H6Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M14 3v6h6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
static SLASH: rune::Icon = rune::Icon {
    name: "board-slash",
    view: 24.0,
    body: r#"<path d="m15 4-6 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
static AT: rune::Icon = rune::Icon {
    name: "board-at",
    view: 24.0,
    body: r#"<path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M16 8v5a3 3 0 0 0 5 0v-1a9 9 0 1 0-4 7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
static SHELL: rune::Icon = rune::Icon {
    name: "board-shell",
    view: 24.0,
    body: r#"<path d="m5 8 4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 16h7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
/// The secret row, which shows only with its flag on; no board draws it.
static SECRET: rune::Icon = rune::Icon {
    name: "board-secret",
    view: 24.0,
    body: r#"<path d="M6 11h12v9H6Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 11V8a3 3 0 0 1 6 0v3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};

/// The + menu, as Desktop's dropdown menu machine runs it (`ui/src/navigation/menu/machine.ts`):
/// shut, or open with the item hovered or moved to, if any, and whether the keys opened it
/// (`MenuOpenModality`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Menu {
    #[default]
    Closed,
    Open { active: Option<Item>, keyboard: bool },
}

/// Why the menu closed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Close {
    /// Escape: focus goes back to the +, its ring only for a menu the keys opened
    /// (`selectMenuRestoreTriggerWithoutRing`, `pointerFocusReturn` in `editor.tsx`).
    Keys,
    /// A press outside: focus stays where it landed.
    Outside,
    /// A pick: what the item does decides focus.
    Picked,
}

pub enum MenuEvent {
    Opened { keyboard: bool },
    Lit(Item),
    Step(i64),
    Closed(Close),
}

#[derive(Debug, PartialEq, Eq)]
pub enum MenuEffect {
    FocusTrigger { ring: bool },
}

pub fn step_menu(menu: &mut Menu, items: &[Item], event: MenuEvent) -> Option<MenuEffect> {
    match (*menu, event) {
        (Menu::Closed, MenuEvent::Opened { keyboard }) => {
            *menu = Menu::Open { active: keyboard.then(|| items.first().copied()).flatten(), keyboard };
            None
        }
        (Menu::Open { keyboard, .. }, MenuEvent::Lit(item)) => {
            *menu = Menu::Open { active: Some(item), keyboard };
            None
        }
        (Menu::Open { active, keyboard }, MenuEvent::Step(d)) if !items.is_empty() => {
            let n = items.len() as i64;
            let at = active.and_then(|i| items.iter().position(|x| *x == i)).map_or(if d > 0 { -1 } else { 0 }, |p| p as i64);
            *menu = Menu::Open { active: Some(items[(at + d).rem_euclid(n) as usize]), keyboard };
            None
        }
        (Menu::Open { keyboard, .. }, MenuEvent::Closed(why)) => {
            *menu = Menu::Closed;
            (why == Close::Keys).then_some(MenuEffect::FocusTrigger { ring: keyboard })
        }
        _ => None,
    }
}

#[derive(Default)]
pub struct AddMenu {
    pub menu: Menu,
    active_plugin: Option<String>,
    /// The open draft's mode: prompts or shell commands (see [`mode`]).
    pub mode: Mode,
    /// The other drafts' shell modes, by draft key: Desktop keeps the mode in each draft. Draft
    /// keys are the app's own ids, so Fx.
    parked: FxHashMap<String, Mode>,
    /// Bounded FIFO queue of unconfirmed `/command` and `!shell` writes by request message ID.
    pending_exec: VecDeque<(String, PendingExec)>,
    pub slash: Slash,
}

pub(crate) static ADD_MENU: opencode_kernel::Slot<AddMenu> = opencode_kernel::Slot::new();

impl AddMenu {
    pub fn open(&self) -> bool {
        matches!(self.menu, Menu::Open { .. })
    }

    fn active(&self) -> Option<Item> {
        match self.menu {
            Menu::Open { active, .. } => active,
            Menu::Closed => None,
        }
    }

    /// The composer sends shell commands instead of prompts.
    pub fn shell(&self) -> bool {
        self.mode == Mode::Shell
    }

    /// Draft `key`'s mode, kept while another draft shows (or come back from the last run).
    pub fn parked(&self) -> impl Iterator<Item = (&str, Mode)> {
        self.parked.iter().map(|(k, m)| (k.as_str(), *m))
    }

    /// Draft `key` keeps `mode` until it shows: the saved drafts at launch.
    pub fn park(&mut self, key: String, mode: Mode) {
        if mode == Mode::Shell { self.parked.insert(key, mode); } else { self.parked.remove(&key); }
    }

    /// The composer moves from draft `from` to draft `to`: each keeps its own mode.
    pub fn swap_draft(&mut self, from: Option<&str>, to: Option<&str>) {
        if let Some(from) = from {
            if self.shell() { self.parked.insert(from.to_owned(), Mode::Shell); } else { self.parked.remove(from); }
        }
        let next = to.and_then(|k| self.parked.remove(k)).unwrap_or_default();
        mode::step(&mut self.mode, Event::Synced(next));
    }

    /// Approximate heap bytes retained by parked draft shell modes, pending command/shell writes,
    /// and `Slash` command slots and projection buffers.
    #[cfg(feature = "perf-monitor")]
    pub(crate) fn estimated_bytes(&self) -> usize {
        let mut total = self
            .parked
            .capacity()
            .saturating_mul(size_of::<String>() + size_of::<Mode>() + 1);
        for key in self.parked.keys() {
            total = total.saturating_add(key.capacity());
        }
        total = total
            .saturating_add(
                self.pending_exec
                    .capacity()
                    .saturating_mul(size_of::<(String, PendingExec)>()),
            )
            .saturating_add(self.slash.estimated_bytes());
        total
    }
}

impl App {
    /// The open page has a composer: a draft, or a session that isn't a subagent's.
    pub fn has_composer(&self) -> bool {
        match &*self.route {
            Route::Draft(_) => true,
            Route::Session { server, id } => {
                (!self.live()
                    || crate::servers::runtime::same_peer_key(server, crate::servers::runtime::active(self)))
                    && self.session(id).is_none_or(|i| i.parent.is_none())
            }
            Route::Home | Route::Automations => false,
        }
    }

    pub fn add_menu(&mut self, event: MenuEvent, tx: &mut Tx) {
        let items = Item::visible(crate::session::meta::flags::env_secrets_for_composer(self));
        let slot: &mut AddMenu = &mut *self.kernel.slots.get_mut(&ADD_MENU);
        slot.active_plugin = None;
        if let Some(MenuEffect::FocusTrigger { ring }) = step_menu(&mut slot.menu, &items, event) {
            self.composer.focused = false;
            tx.focus("add", ring);
        }
    }

    pub fn open_add_menu(&mut self, tx: &mut Tx) {
        if self.kernel.slots.get(&ADD_MENU).shell() {
            return;
        }
        let keyboard = !(!tx.by_keys() && !tx.focus_visible() && tx.focused() == Some("add"));
        self.composer.focused = false;
        self.add_menu(MenuEvent::Opened { keyboard }, tx);
        if self.kernel.slots.get(&ADD_MENU).open() { tx.focus_when_shown("add-menu", false); }
    }

    pub fn close_add_menu(&mut self, why: Close, tx: &mut Tx) {
        self.add_menu(MenuEvent::Closed(why), tx);
    }

    pub fn choose_add(&mut self, item: Item, tx: &mut Tx) {
        tx.instant();
        self.close_add_menu(Close::Picked, tx);
        match item {
            Item::Attach => self.pick_attachment(tx),
            Item::Secret => crate::session::composer::secrets::open_add(self, "", tx),
            Item::Commands => self.open_commands(tx),
            Item::Context => self.open_context(tx),
            Item::Shell => {
                tx.animated();
                self.enter_shell(tx);
            }
        }
    }

    /// Steps the composer's mode and runs what it asks; true when it took the key.
    pub fn composer_mode(&mut self, event: Event) -> bool {
        let was = self.kernel.slots.get(&ADD_MENU).shell();
        let step = mode::step(&mut self.kernel.slots.get_mut(&ADD_MENU).mode, event);
        for effect in step.effects {
            match effect {
                Effect::ClosePopovers => self.kernel.slots.get_mut(&ADD_MENU).menu = Menu::Closed,
                Effect::ClearDraft => self.composer.clear(),
            }
        }
        // The suggestion lists hear the mode when it changes (`mode.shell`, `mode.normal`), not
        // on every keystroke, which would close the @ list a shell command's `@` opened.
        if self.kernel.slots.get(&ADD_MENU).shell() != was {
            self.suggest_mode();
        }
        step.handled
    }

    pub fn enter_shell(&mut self, tx: &Tx) {
        self.composer_mode(Event::Shell);
        if crate::auto_focus_composer(tx) {
            self.composer.focused = true;
        }
    }

    pub fn exit_shell(&mut self) {
        self.composer_mode(Event::Normal);
    }

    /// The draft became exactly `!`: prompt mode switches to shell (`inputChanged`).
    pub fn composer_typed(&mut self) -> bool {
        let bang = self.composer.text == "!" && self.composer.preedit().is_none();
        self.composer_mode(Event::Input { bang })
    }

    /// Keys for the + menu, ⌘U, shell mode and the command popover. The composer's handler
    /// and the window's both call it.
    pub fn add_key(&mut self, ev: &KeyEvent, tx: &mut Tx) -> bool {
        if let Menu::Open { active, .. } = self.kernel.slots.get(&ADD_MENU).menu {
            match ev.key {
                // Tab leaves the menu as Escape does: focus goes back to the +.
                Key::Escape | Key::Tab => {
                    tx.instant();
                    self.close_add_menu(Close::Keys, tx);
                }
                Key::Down => self.move_add_active(Some(1), false),
                Key::Up => self.move_add_active(Some(-1), false),
                Key::Home | Key::End => self.move_add_active(None, ev.key == Key::End),
                Key::Enter | Key::Text(_) if matches!(&ev.key, Key::Enter) || matches!(&ev.key, Key::Text(t) if t == " ") => {
                    if let Some(pkey) = self.kernel.slots.get_mut(&ADD_MENU).active_plugin.take() {
                        if crate::plugin_host::commands::composer_add_menu_items(self).iter().any(|(k, _, en, _)| *en && k == &pkey) {
                            tx.instant();
                            self.close_add_menu(Close::Picked, tx);
                            crate::plugin_host::run_menu_item(self, &pkey, "", tx);
                        }
                    } else if let Some(item) = active {
                        self.choose_add(item, tx);
                    }
                }
                _ => {}
            }
            return true;
        }
        if !crate::keys::is_bare_escape(ev, tx)
            && crate::keymap::Bind::Attach.matches_tx(ev, tx)
            && self.has_composer()
        {
            if !self.kernel.slots.get(&ADD_MENU).shell() {
                self.pick_attachment(tx);
            }
            return true;
        }
        if !self.composer.focused {
            return false;
        }
        // With no list open, Escape and Backspace reach the machine, which leaves shell mode.
        let event = match ev.key {
            Key::Escape => Event::Escape,
            Key::Backspace => Event::Backspace { empty: self.composer.text.is_empty() },
            _ => return false,
        };
        if self.composer.preedit().is_some() || self.kernel.slots.get(&crate::suggestions::SUGGEST).state.is_open() || !self.composer_mode(event) {
            return false;
        }
        // The + button and the pickers fade back in (`editor.tsx:178-182`).
        tx.animated();
        true
    }

    fn move_add_active(&mut self, step: Option<i64>, end: bool) {
        let items = Item::visible(crate::session::meta::flags::env_secrets_for_composer(self));
        let plugins: Vec<String> = crate::plugin_host::commands::composer_add_menu_items(self).into_iter().filter(|x| x.2).map(|x| x.0).collect();
        let total = items.len() + plugins.len();
        if total == 0 { return; }
        let slot: &mut AddMenu = &mut *self.kernel.slots.get_mut(&ADD_MENU);
        let Menu::Open { active, .. } = &mut slot.menu else { return };
        let cur = slot.active_plugin.as_deref().and_then(|p| plugins.iter().position(|x| x == p).map(|i| items.len() + i)).or_else(|| active.and_then(|a| items.iter().position(|x| *x == a)));
        let idx = match step {
            Some(d) => (cur.map_or(if d > 0 { -1 } else { 0 }, |i| i as i64) + d).rem_euclid(total as i64) as usize,
            None => if end { total - 1 } else { 0 },
        };
        if idx < items.len() { *active = Some(items[idx]); slot.active_plugin = None; } else { *active = None; slot.active_plugin = Some(plugins[idx - items.len()].clone()); }
    }

    /// Runs a `/command` prompt: in the open session (steered or queued while it works, by
    /// the server), or in a new one from a draft. Moves inline attachments into [`PendingExec`]
    /// immediately on send so they never leak into subsequent prompts and restore cleanly if the
    /// server rejects or fails the command.
    pub fn send_command(&mut self, mut prompt: Prompt, alternate: bool, tx: &mut Tx) {
        let req_id = prompt.id.get_or_insert_with(opencode_kit::client::message_id).clone();
        let target = crate::restore::draft_key(&self.route).unwrap_or_default();
        let draft = crate::prompt_history::Entry::of(&self.composer);
        match (*self.route).clone() {
            Route::Session { .. } if matches!(*self.source, Source::Fixture) => {
                crate::status_toast::say(self, t!("rune.composer.commandsNeedServer"), t!("rune.composer.needServer.description"));
                return;
            }
            Route::Session { id, .. } => {
                if self.busy(&id) {
                    let queue = alternate != (self.settings.follow_up == crate::settings::FollowUp::Queue);
                    prompt.delivery = Some(if queue { Delivery::Queue } else { Delivery::Steer });
                }
                let switched = (prompt.delivery != Some(Delivery::Queue)).then(|| prompt.model.clone()).flatten();
                let staged = self.session(&id).is_some_and(opencode_kit::model::SessionInfo::has_revert);
                let w = if staged {
                    Write::SendFromRevert { session: id.clone(), prompt }
                } else {
                    Write::Send { session: id.clone(), prompt }
                };
                if !self.write(w) {
                    return;
                }
                if let Some(model) = switched {
                    self.composer_ext.pickers.note_switched(&id, model);
                }
                if staged {
                    self.commit_staged_revert(&id);
                }
            }
            Route::Draft(_) if self.live() => {
                if !self.write(Write::Start { directory: self.draft_dir().to_owned(), prompt }) {
                    return;
                }
                *self.diag.status = t!("rune.composer.starting").into();
            }
            _ => {
                crate::status_toast::say(self, t!("rune.composer.openSession"), "");
                return;
            }
        }
        if session_view::TimelineHost::smooth_timeline(self) {
            tx.animated();
            tx.motion(opencode_ui::roll::SLIDE);
            tx.follow_edge();
        } else {
            tx.instant();
        }
        let sub_sid = self.active_session_id().map(str::to_owned);
        let sub_dir = self.composer_directory();
        let sub_mode = if alternate { "alternate" } else { "default" };
        crate::plugin_host::composer_submitted(self, sub_sid, sub_dir, sub_mode);
        self.composer.clear();
        let files = std::mem::take(&mut self.composer_ext.attach.files);
        if self.fixture_run.stage.is_some() {
            if !target.is_empty() {
                self.cancel_pending_draft_blobs(&target);
            }
        } else {
            let server = crate::servers::runtime::active(self).clone();
            self.push_pending_exec(req_id, PendingExec { server, target, draft, files, shell: false });
        }
    }

    /// Sends shell mode's command: now, in the open session, never queued. Holds the shell draft
    /// in [`PendingExec`] until server confirmation so auth/network failures restore it cleanly.
    pub fn submit_shell(&mut self, alternate: bool, tx: &mut Tx) {
        let command = self.composer.text.trim().to_owned();
        if command.is_empty() {
            return;
        }
        let Route::Session { id, .. } = (*self.route).clone() else {
            crate::status_toast::say(self, t!("rune.composer.shell.needsSession"), t!("rune.composer.shell.needsSession.description"));
            return;
        };
        if alternate && self.busy(&id) {
            crate::status_toast::say(self, t!("rune.composer.shell.noQueue"), t!("rune.composer.shell.noQueue.description"));
            return;
        }
        if matches!(*self.source, Source::Fixture) {
            crate::status_toast::say(self, t!("rune.composer.shell.needsServer"), t!("rune.composer.needServer.description"));
            return;
        }
        let req_id = opencode_kit::client::message_id();
        let draft = crate::prompt_history::Entry::of(&self.composer);
        let target = id.clone();
        let w = Write::Shell { session: id, id: Some(req_id.clone()), command };
        if self.write(w) {
            if session_view::TimelineHost::smooth_timeline(self) {
                tx.animated();
                tx.motion(opencode_ui::roll::SLIDE);
                tx.follow_edge();
            } else {
                tx.instant();
            }
            if self.fixture_run.stage.is_none() {
                let server = crate::servers::runtime::active(self).clone();
                self.push_pending_exec(req_id, PendingExec { server, target, draft, files: Vec::new(), shell: true });
            }
            self.composer.clear();
            self.exit_shell();
        }
    }

}

/// The + button and the pickers in shell mode: still in their places, faded out over 200 ms
/// and out of reach of the pointer, Tab and assistive technology (`editor.tsx:178-182`,
/// `aria-hidden` and `inert` at 426-460).
pub fn shell_hidden(s: &App, el: El) -> El {
    let el = el.opacity_motion(rune::Anim::new(rune::Curve::tween(0.2, rune::Easing::EASE)));
    if s.kernel.slots.get(&ADD_MENU).shell() { el.opacity(0.0).inert().a11y_hidden() } else { el.opacity(1.0) }
}

/// "Exit Esc" before Send in shell mode (`editor.tsx:499-516`): `button-v2` ghost-faint at size
/// small (`button.css:46-50,304-326`), 24 tall, 6 in and the word 6 from the keys, 4 pt
/// corners, 12 before Send (`me-3`: the toolbar's 2 pt gap and 10), its ring 2 inside
/// (`editor.css:70-73`). The keys show only in a window at least 640 wide (`hidden sm:block`).
/// It goes back to prompts and the caret to the composer.
pub fn exit_shell_button(p: &Pal, wide: bool) -> El {
    let word = text(t!("ui.promptInput.exitShell")).font(crate::view::UI_MED).color(p.faint);
    row()
        .key("exit-shell")
        .role("button")
        .label_static(t!("ui.promptInput.exitShell"))
        .h(24.0)
        .px(6.0)
        .mr(10.0)
        .gap(6.0)
        .center_y()
        .radius(4.0)
        .hover(p.hover)
        .press(p.pressed)
        .focus_inset(p)
        // It shows and goes at once with all it holds, as Desktop's `<Show>` does.
        .transition(rune::Transition::none())
        .instant_changes()
        .on_press(|s: &mut App, tx: &mut Tx| {
            s.exit_shell();
            if crate::auto_focus_composer(tx) {
                s.composer.focused = true;
            }
        })
        .child(word)
        .children(wide.then(|| opencode_ui::keycap::chord(p, [t!("common.key.esc")], opencode_ui::keycap::Size::Sm, opencode_ui::keycap::Tone::Row)))
}

/// The menu over the + button, as the attach board draws it (`DesktopAttach`): the board's
/// popover 240 wide, flush with the composer's leading edge and 3 above the +, a 16 pt glyph
/// before each item and the character that opens it after, a rule under Add images and files.
/// The scrim that closes it is its sibling, so the anchored menu keeps its overlay paint rank
/// above composer suggestion popovers (`update_layer_paint_order`). When the + leaves the screen
/// (another page took the window) the menu closes, as a press outside closes it.
pub fn menu(s: &App, p: &Pal) -> Option<Vec<El>> {
    if !s.kernel.slots.get(&ADD_MENU).open() {
        return None;
    }
    if !super::anchor_shows("add") {
        return Some(vec![super::closer("add-menu-gone", |s: &mut App, tx: &mut Tx| s.close_add_menu(Close::Outside, tx))]);
    }
    let plugin_add = crate::plugin_host::commands::composer_add_menu_items(s);
    let active_plugin = s.kernel.slots.get(&ADD_MENU).active_plugin.as_deref().filter(|&pk| plugin_add.iter().any(|(k, _, en, _)| *en && k.as_str() == pk));
    // `on_key` runs before `focus_key` so `web_focus` Enter does not hit the backdrop-guard `on_press`.
    let mut menu = board::surface(p, "add-menu", board::W_ADD, board::PAD_MENU, board::GAP_MENU)
        .role("menu").label_static(t!("ui.common.add"))
        .focusable(true).tab_index(-1).no_focus_ring()
        .instant_changes().on_key(App::add_key).on_press(|_: &mut App| {});
    if let Some(pk) = active_plugin {
        menu = menu.active_descendant(format!("add-plugin-{pk}"));
    } else if let Some(active) = s.kernel.slots.get(&ADD_MENU).active() {
        menu = menu.active_descendant(format!("add-{}", active.key()));
    }
    for item in Item::visible(crate::session::meta::flags::env_secrets_for_composer(s)) {
        if item == Item::Commands {
            menu = menu.child(board::separator(p));
        }
        let active = active_plugin.is_none() && s.kernel.slots.get(&ADD_MENU).active() == Some(item);
        let line = board::option(p, ["add-", item.key()].concat(), false).role("menuitem").label(item.label());
        menu = menu.child(
            if active { line.fill(p.hover) } else { line }
                .on_hover_change(move |s: &mut App, inside, tx: &mut Tx| {
                    if inside && s.kernel.slots.get(&ADD_MENU).open() { tx.instant(); s.add_menu(MenuEvent::Lit(item), tx); }
                })
                .on_press(move |s: &mut App, tx: &mut Tx| s.choose_add(item, tx))
                .child(icon(item.glyph(), board::ICON).color(p.icon_muted))
                .child(board::words(p, item.label(), false))
                .children(item.hint().map(|hint| board::meta(p, hint, false))),
        );
    }
    if !plugin_add.is_empty() {
        menu = menu.child(board::separator(p).key("add-plugin-sep"));
        for (pkey, title, enabled, glyph) in plugin_add {
            let p_active = active_plugin == Some(pkey.as_str());
            let mut r = board::option(p, format!("add-plugin-{pkey}"), false).role("menuitem").label(title.clone()).disabled(!enabled);
            if p_active {
                r = r.fill(p.hover);
            }
            if enabled {
                let (pkey_hover, pkey_run) = (pkey.clone(), pkey.clone());
                r = r
                    .on_hover_change(move |s: &mut App, inside, tx: &mut Tx| {
                        if inside {
                            let sl: &mut AddMenu = &mut *s.kernel.slots.get_mut(&ADD_MENU);
                            if let Menu::Open { active, .. } = &mut sl.menu { tx.instant(); *active = None; sl.active_plugin = Some(pkey_hover.clone()); }
                        }
                    })
                    .on_press(move |s: &mut App, tx: &mut Tx| {
                        tx.instant();
                        s.close_add_menu(Close::Picked, tx);
                        crate::plugin_host::run_menu_item(s, &pkey_run, "", tx);
                    });
            } else {
                r = r.layer_opacity(0.5);
            }
            if let Some(g) = glyph {
                r = r.child(icon(g, board::ICON).color(p.icon_muted));
            }
            // A plugin's title in its own direction, so it fades at its own end.
            menu = menu.child(r.child(board::words(p, title, false).dir(rune::Direction::Auto)));
        }
    }
    // Flush with the composer's leading edge, 3 over the +. Right to left the runtime mirrors
    // the anchor, so the x is the menu's right edge.
    let rtl = opencode_i18n::direction() == opencode_i18n::Direction::Rtl;
    let menu = match (rune::memo::window_layout("composer"), rune::memo::window_layout("add")) {
        (Some(c), Some(add)) => menu.anchored_rect([if rtl { c[0] + c[2] } else { c[0] }, add[1], 0.0, add[3]], rune::Side::Top, rune::Align::Start, 3.0).anchored_flip_align(false),
        _ => menu.above("add", 3.0),
    };
    let scrim = el().key("add-dismiss").a11y_hidden()
        .transition(rune::Transition::none())
        .absolute(0.0, 0.0)
        .w_full()
        .h_full()
        .focusable(false)
        .on_press(|s: &mut App, tx: &mut Tx| {
            tx.instant();
            s.close_add_menu(Close::Outside, tx);
        });
    let scrim = if crate::popup::PRESS_ON_DOWN { scrim.press_on_down() } else { scrim };
    Some(vec![scrim, menu])
}

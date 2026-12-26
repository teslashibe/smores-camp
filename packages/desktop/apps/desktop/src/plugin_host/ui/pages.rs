//! Plugin pages in the main pane (`main.page`), where a window lands, and the sidebar hold.
//!
//! A plugin page shows in place of Home, a draft or a session while the route is `Route::Home`
//! with the app's own Home closed (`home_open` false): the pane's frame, the top row and the
//! sidebar stay the app's. Which page is open is one explicit state ([`MainPage`]) with one
//! transition function ([`step`]).
//!
//! What closes a page:
//! - opening a session, a draft or Automations (the route leaves Home);
//! - the app's own Home, when no plugin registers a `home_page`;
//! - `Layout.ClosePage()`, after which the window lands as it does with nothing open;
//! - its plugin stopping, no longer contributing that slot, or the slot's render failing;
//! - the window's server not answering, for the `home_page` and the `landing_page`: Home's
//!   connection card takes the pane until the server answers, and the window lands again.
//!
//! Settings covers the page and gives it back when it closes. Back and Forward step through pages
//! like any other place: a page is part of a history entry (`shell/nav/history.rs`).
//!
//! A page that opens with the keyboard driving takes focus on its first control. After a press
//! of the pointer focus is left to the window's own rescue, which hands it to the control just
//! before the pane, so the next Tab reaches the page.
//!
//! plugin.toml registers the two pages the app opens by itself, known before any plugin runs:
//! `landing_page` (a window with no tab to show lands on it and makes no draft) and `home_page`
//! (it shows wherever the app's own Home would). The first plugin that names one wins, and the
//! others are told in their console.
//!
//! `Layout.HideSidebar()` closes the sidebar for a plugin and remembers how the person had it
//! ([`SidebarHold`], stepped by [`step_hold`]); `Layout.ReleaseSidebar()` puts that back.

use opencode_kernel::Slot;
use opencode_plugin_spec::{Manifest, SlotName};
use rune::{El, Tx, col};
use rune_psychoscript::Data;

use super::slots::{hash_f64_bits, hash_of, norm_opt_str, opt_str};
use super::surfaces::render_opt_lazy;
use crate::palette::Pal;
use crate::plugin_host::services::map;
use crate::plugin_host::{Life, dormant};
use crate::{App, Route};

/// One plugin page: the `main.page` slot `id` of `plugin`, and what it was opened with.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct PageRef {
    pub plugin: String,
    pub id: String,
    pub param: Option<String>,
}

/// What fills the main pane on `Route::Home`: the app's own pages, or a plugin's.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum MainPage {
    #[default]
    Native,
    Plugin(PageRef),
}

pub enum Event {
    /// `Layout.OpenPage`, a landing, Home with a `home_page`, or Back and Forward.
    Open(PageRef),
    /// `Layout.ClosePage`.
    Close,
    /// The route left Home, or the app's own Home or its connection card took the pane.
    RouteLeft,
    /// The page's plugin stopped, no longer contributes the slot, or its render failed.
    Gone,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Effect {
    None,
    /// Put the window on Home's route with the app's own Home closed, so the page shows.
    /// `entered`: it is not the page that was open, so it takes the keyboard.
    Show { entered: bool },
    /// Nothing fills the pane: let the landing pick the last tab, a landing page or a draft.
    Land,
}

pub fn step(state: &mut MainPage, event: Event) -> Effect {
    match (&*state, event) {
        (_, Event::Open(page)) => {
            let entered = !matches!(&*state, MainPage::Plugin(open) if *open == page);
            *state = MainPage::Plugin(page);
            Effect::Show { entered }
        }
        (MainPage::Plugin(_), Event::Close | Event::Gone) => {
            *state = MainPage::Native;
            Effect::Land
        }
        (MainPage::Plugin(_), Event::RouteLeft) => {
            *state = MainPage::Native;
            Effect::None
        }
        (MainPage::Native, Event::Close | Event::Gone | Event::RouteLeft) => Effect::None,
    }
}

/// The sidebar as a plugin holds it closed, with how the person had it.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum SidebarHold {
    #[default]
    Free,
    Held { by: String, own_open: bool },
}

pub enum HoldEvent {
    /// `Layout.HideSidebar` by plugin `by`, with the sidebar `open` or not just before.
    Hide { by: String, open: bool },
    /// `Layout.ReleaseSidebar` by plugin `by`.
    Release { by: String },
    /// The person opened the sidebar during the hold.
    Opened,
    /// The window's saved state arrived with the person's own choice.
    Restored(bool),
    /// The holding plugin stopped.
    Gone,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HoldEffect {
    None,
    /// Open or close the sidebar.
    Set(bool),
}

pub fn step_hold(state: &mut SidebarHold, event: HoldEvent) -> HoldEffect {
    match (&mut *state, event) {
        (SidebarHold::Free, HoldEvent::Hide { by, open }) => {
            *state = SidebarHold::Held { by, own_open: open };
            HoldEffect::Set(false)
        }
        // A second plugin takes the hold over; what to give back stays the person's own.
        (SidebarHold::Held { by: holder, .. }, HoldEvent::Hide { by, .. }) => {
            *holder = by;
            HoldEffect::Set(false)
        }
        (SidebarHold::Held { by: holder, own_open }, HoldEvent::Release { by }) if *holder == by => {
            let open = *own_open;
            *state = SidebarHold::Free;
            HoldEffect::Set(open)
        }
        (SidebarHold::Held { own_open, .. }, HoldEvent::Gone) => {
            let open = *own_open;
            *state = SidebarHold::Free;
            HoldEffect::Set(open)
        }
        // The person's own press stands.
        (SidebarHold::Held { .. }, HoldEvent::Opened) => {
            *state = SidebarHold::Free;
            HoldEffect::None
        }
        (SidebarHold::Held { own_open, .. }, HoldEvent::Restored(open)) => {
            *own_open = open;
            HoldEffect::None
        }
        (SidebarHold::Free, HoldEvent::Restored(open)) => HoldEffect::Set(open),
        (SidebarHold::Held { .. }, HoldEvent::Release { .. })
        | (SidebarHold::Free, HoldEvent::Release { .. } | HoldEvent::Opened | HoldEvent::Gone) => HoldEffect::None,
    }
}

#[derive(Default)]
pub struct Pages {
    state: MainPage,
    sidebar: SidebarHold,
    /// plugin.toml's `home_page` and `landing_page`, of the first usable plugin that names one.
    home: Option<PageRef>,
    landing: Option<PageRef>,
}

/// Kernel slot: the open plugin page, the sidebar hold and the registered pages.
pub static PAGES: Slot<Pages> = Slot::new();

/// Whether a plugin and its `main.page` slot can show.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Presence {
    /// Running with the slot.
    Ready,
    /// Asleep with the slot on record, or still on its way in.
    Waiting,
    Gone,
}

/// The element the page's cached region is keyed by.
pub(crate) const REGION: &str = "plugin-page-region";

const SURFACE: &str = "slot:main.page:";

fn has_page(p: &crate::plugin_host::Plugin, id: &str) -> bool {
    p.half.contribs.borrow().slots.iter().any(|s| s.spec.at == SlotName::MainPage && s.spec.id == id)
}

/// Whether the page's render failed: it draws nothing until its plugin reloads.
fn failed(p: &crate::plugin_host::Plugin, id: &str) -> bool {
    p.half.failed.borrow().iter().any(|key| key.strip_prefix(SURFACE) == Some(id))
}

fn presence(app: &App, plugin: &str, id: &str) -> Presence {
    let plugins = rune::Tracked::untracked(&app.plugins);
    if let Some(p) = plugins.list.iter().find(|p| p.manifest.id == plugin) {
        return match &p.life {
            // A page that cannot draw is as good as absent: the window lands elsewhere.
            _ if failed(p, id) => Presence::Gone,
            Life::Running(_) | Life::Reloading(_) if has_page(p, id) => Presence::Ready,
            // Its setup ran and what it contributed is not taken in yet.
            Life::Running(_) | Life::Reloading(_) if p.half.made.borrow().is_some() => Presence::Waiting,
            Life::Dormant if has_page(p, id) => Presence::Waiting,
            Life::Discovered | Life::Loading => Presence::Waiting,
            _ => Presence::Gone,
        };
    }
    let queued = plugins.boot.later().iter().any(|f| f.manifest.id == plugin) && !plugins.is_disabled(plugin);
    if queued || !plugins.boot.folders_read() { Presence::Waiting } else { Presence::Gone }
}

/// The first usable plugin's page under manifest key `key`, as `(plugin, slot id)`.
fn registered<'a>(app: &'a App, key: fn(&Manifest) -> Option<&String>) -> Option<(&'a str, &'a str)> {
    let plugins = rune::Tracked::untracked(&app.plugins);
    let listed = plugins.list.iter().map(|p| &p.manifest);
    let queued = plugins.boot.later().iter().map(|f| &f.manifest);
    listed
        .chain(queued)
        .filter_map(|m| Some((m.id.as_str(), key(m)?.as_str())))
        .find(|(plugin, id)| !id.is_empty() && presence(app, plugin, id) != Presence::Gone)
}

fn pages(app: &App) -> Option<&Pages> {
    app.kernel.slots.try_untracked(&PAGES)
}

/// The plugin page that is open on Home's route, shown or under Settings. Untracked.
pub(crate) fn current(app: &App) -> Option<&PageRef> {
    match &pages(app)?.state {
        MainPage::Plugin(page) if *rune::Tracked::untracked(&app.route) == Route::Home => Some(page),
        _ => None,
    }
}

/// The plugin page the main pane shows now. Tracked: a view that asks runs again when it changes.
pub(crate) fn shown(app: &App) -> Option<&PageRef> {
    match &app.kernel.slots.try_get(&PAGES)?.state {
        MainPage::Plugin(page) if *app.route == Route::Home && !app.settings_open() => Some(page),
        _ => None,
    }
}

/// Whether the page that shows is the registered `home_page`, so Home's button reads active. Untracked.
pub(crate) fn home_page_shown(app: &App) -> bool {
    !app.settings_open() && pages(app).is_some_and(|pg| pg.home.is_some() && pg.home.as_ref() == current(app))
}

/// What a narrow window's top row calls the page that shows: its plugin's name. The `home_page`
/// keeps Home's own title. Untracked.
pub(crate) fn title(app: &App) -> Option<String> {
    let page = current(app).filter(|_| !app.settings_open() && !home_page_shown(app))?;
    let plugins = rune::Tracked::untracked(&app.plugins);
    plugins.list.iter().find(|p| p.manifest.id == page.plugin).map(|p| p.manifest.name.clone())
}

/// Whether a window with no tab rests on a plugin's page: one is open, or the landing opens one.
/// Like the app's own Home, it needs no folder from the server until a session is started.
pub(crate) fn rests(app: &App) -> bool {
    pages(app).is_some_and(|pg| matches!(pg.state, MainPage::Plugin(_)) || pg.landing.is_some())
}

/// The slot's version, for keys that must change when the open page does.
pub(crate) fn version(app: &App) -> u64 {
    app.kernel.slots.try_tracked(&PAGES).map_or(0, rune::Tracked::version)
}

/// How the person has the sidebar, whatever a plugin's hold shows now: what the window saves.
pub(crate) fn own_sidebar_open(app: &App) -> bool {
    match pages(app).map(|pg| &pg.sidebar) {
        Some(SidebarHold::Held { own_open, .. }) => *own_open,
        _ => *app.sidebar_open,
    }
}

/// The window's saved sidebar state arrives: under a hold it is kept for the release.
pub(crate) fn restore_sidebar_open(app: &mut App, open: bool) {
    let effect = step_hold(&mut app.kernel.slots.get_or_default(&PAGES).sidebar, HoldEvent::Restored(open));
    if let HoldEffect::Set(open) = effect {
        *app.sidebar_open = open;
    }
}

fn set_sidebar(app: &mut App, effect: HoldEffect, tx: &mut Tx) {
    let HoldEffect::Set(open) = effect else { return };
    if *app.sidebar_open == open {
        return;
    }
    // The dock flies as it does for the person's own toggle; the layout stays as it is.
    if app.shows_sidebar() {
        crate::view::sidebar::toggle_dock(app, tx);
    }
    *app.sidebar_open = open;
    let event = if open { crate::layout_state::PeekEvent::DockOpened } else { crate::layout_state::PeekEvent::DockClosed };
    app.peek_event(event, *app.clock);
    tx.settle();
}

/// `Layout.HideSidebar` (`hide`) and `Layout.ReleaseSidebar` of plugin `by`.
pub(crate) fn hold_sidebar(app: &mut App, by: &str, hide: bool, tx: &mut Tx) {
    let event = if hide {
        HoldEvent::Hide { by: by.to_owned(), open: *app.sidebar_open }
    } else {
        HoldEvent::Release { by: by.to_owned() }
    };
    let effect = step_hold(&mut app.kernel.slots.get_or_default(&PAGES).sidebar, event);
    set_sidebar(app, effect, tx);
}

fn apply(app: &mut App, event: Event, tx: &mut Tx) {
    let waking = match &event {
        Event::Open(page) => Some(page.plugin.clone()),
        _ => None,
    };
    match step(&mut app.kernel.slots.get_or_default(&PAGES).state, event) {
        Effect::None => {}
        Effect::Show { entered } => {
            tx.instant();
            app.go_home(tx);
            if *app.gestures.home_open {
                *app.gestures.home_open = false;
            }
            // A page of a plugin that is asleep or still queued shows once it runs.
            if let Some(plugin) = waking {
                crate::plugin_host::runtime::boot::ensure_plugin_running(app, &plugin);
            }
            // With the keyboard driving, focus goes to the page's first control. It stays put
            // under a dialog or a whole-window page, which keep Tab among their own controls, and
            // for a page that has no control yet.
            if entered && tx.focus_visible() {
                tx.focus_next_in(REGION, true);
            }
        }
        Effect::Land => tx.settle(),
    }
}

/// `Layout.OpenPage(pageId, param)` of plugin `by`: its own page, or `<pluginId>:<pageId>`.
pub(crate) fn open(app: &mut App, by: &str, page: &str, param: Option<String>, tx: &mut Tx) {
    let (plugin, id) = page.split_once(':').unwrap_or((by, page));
    if id.is_empty() || presence(app, plugin, id) == Presence::Gone {
        let plugins = rune::Tracked::untracked(&app.plugins);
        let line = if plugins.list.iter().any(|p| p.manifest.id == plugin && failed(p, id)) {
            format!("Layout.OpenPage: the main.page slot \"{id}\" of plugin \"{plugin}\" failed to draw and stays closed until the plugin reloads")
        } else {
            format!("Layout.OpenPage: no main.page slot \"{id}\" in plugin \"{plugin}\"")
        };
        crate::plugin_host::console::push(by, rune_psychoscript::LogLevel::Warn, &line);
        return;
    }
    let param = param.filter(|v| !v.is_empty());
    apply(app, Event::Open(PageRef { plugin: plugin.to_owned(), id: id.to_owned(), param }), tx);
}

/// `Layout.ClosePage()`.
pub(crate) fn close(app: &mut App, tx: &mut Tx) {
    if matches!(pages(app).map(|pg| &pg.state), Some(MainPage::Plugin(_))) {
        apply(app, Event::Close, tx);
    }
}

/// Back or Forward reached an entry: the page it holds, or none.
pub(crate) fn travel(app: &mut App, page: Option<PageRef>, tx: &mut Tx) {
    match page {
        Some(page) => apply(app, Event::Open(page), tx),
        None if matches!(pages(app).map(|pg| &pg.state), Some(MainPage::Plugin(_))) => apply(app, Event::RouteLeft, tx),
        None => {}
    }
}

/// The app's own Home is asked for: the registered `home_page` shows in its place. False when no
/// plugin registers one, or while the window's server does not answer (Home holds the connection
/// card), and then any open page gives way to Home.
pub(crate) fn open_home(app: &mut App, tx: &mut Tx) -> bool {
    refresh_registered(app);
    let home = pages(app).and_then(|pg| pg.home.clone()).filter(|_| !crate::view::home::connection_required(app));
    match home {
        Some(home) => {
            apply(app, Event::Open(home), tx);
            true
        }
        None => {
            travel(app, None, tx);
            false
        }
    }
}

/// The landing has no tab to show: the registered `landing_page` opens, and no draft is made.
pub(crate) fn land(app: &mut App, tx: &mut Tx) -> bool {
    let Some(landing) = pages(app).and_then(|pg| pg.landing.clone()) else { return false };
    apply(app, Event::Open(landing), tx);
    true
}

fn refresh_registered(app: &mut App) {
    let same = |held: &Option<PageRef>, found: Option<(&str, &str)>| {
        held.as_ref().map(|page| (page.plugin.as_str(), page.id.as_str())) == found
    };
    let owned = |found: Option<(&str, &str)>| {
        found.map(|(plugin, id)| PageRef { plugin: plugin.to_owned(), id: id.to_owned(), param: None })
    };
    let (home, landing) = (
        registered(app, |m| m.home_page.as_ref()),
        registered(app, |m| m.landing_page.as_ref()),
    );
    if pages(app).is_some_and(|pg| same(&pg.home, home) && same(&pg.landing, landing)) {
        return;
    }
    warn_unused(app, "home_page", home, |m| m.home_page.as_ref());
    warn_unused(app, "landing_page", landing, |m| m.landing_page.as_ref());
    let (home, landing) = (owned(home), owned(landing));
    let pg = app.kernel.slots.get_or_default(&PAGES);
    pg.home = home;
    pg.landing = landing;
}

/// Tells every other plugin that names `key` that `used`'s page is the one the app opens. Once
/// each time the page in use changes.
fn warn_unused(app: &App, key: &str, used: Option<(&str, &str)>, of: fn(&Manifest) -> Option<&String>) {
    let Some((winner, _)) = used else { return };
    let plugins = rune::Tracked::untracked(&app.plugins);
    let listed = plugins.list.iter().map(|p| &p.manifest);
    let queued = plugins.boot.later().iter().map(|f| &f.manifest);
    for m in listed.chain(queued).filter(|m| m.id != winner) {
        let Some(id) = of(m).filter(|id| !id.is_empty()) else { continue };
        let line = format!("plugin.toml: {key} \"{id}\" is not used, plugin \"{winner}\" names one first");
        crate::plugin_host::console::push(&m.id, rune_psychoscript::LogLevel::Warn, &line);
    }
}

/// Once a pass, before the landing: keeps the page and the sidebar hold in step with the route,
/// the plugins that run, the window's server and the person's own moves.
pub(crate) fn sync(app: &mut App, tx: &mut Tx) {
    refresh_registered(app);
    let Some(pg) = pages(app) else { return };
    if let SidebarHold::Held { by, .. } = &pg.sidebar {
        let running = rune::Tracked::untracked(&app.plugins).list.iter().any(|p| p.manifest.id == *by && p.running());
        let event = if *app.sidebar_open { Some(HoldEvent::Opened) } else { (!running).then_some(HoldEvent::Gone) };
        if let Some(event) = event {
            let effect = step_hold(&mut app.kernel.slots.get_or_default(&PAGES).sidebar, event);
            set_sidebar(app, effect, tx);
        }
    }
    let Some(pg) = pages(app) else { return };
    let home_asked = *app.route == Route::Home && *app.gestures.home_open;
    let offline = crate::view::home::connection_required(app);
    let event = match &pg.state {
        // The server does not answer: the pages the app opens by itself give way to Home's
        // connection card, and the landing brings them back when it does.
        MainPage::Plugin(page) if offline && (pg.home.as_ref() == Some(page) || pg.landing.as_ref() == Some(page)) => {
            Some(Event::RouteLeft)
        }
        // Every path to the app's own Home ends on the plugin's, when one is registered.
        _ if home_asked && !offline && pg.home.is_some() => pg.home.clone().map(Event::Open),
        MainPage::Plugin(_) if home_asked || *app.route != Route::Home => Some(Event::RouteLeft),
        MainPage::Plugin(page) if presence(app, &page.plugin, &page.id) == Presence::Gone => Some(Event::Gone),
        _ => None,
    };
    if let Some(event) = event {
        apply(app, event, tx);
    }
}

/// The open page's content for the pane's content box, `dims` wide and high.
pub(crate) fn view(app: &App, p: &Pal, page: &PageRef, dims: [f32; 2]) -> El {
    let frame = col().key("plugin-page").grow(1.0).w_full().min_h(0.0);
    match slot(app, p, page, dims) {
        Some(built) => frame.child(built),
        None => {
            // A render that failed leaves the pane empty: wake the app so the next pass sees the
            // page gone and lands the window elsewhere.
            let plugins = rune::Tracked::untracked(&app.plugins);
            if plugins.list.iter().any(|pl| pl.manifest.id == page.plugin && failed(pl, &page.id))
                && let Some(wake) = rune::Tracked::untracked(&app.waker).as_ref()
            {
                wake();
            }
            frame
        }
    }
}

fn slot(app: &App, p: &Pal, page: &PageRef, dims: [f32; 2]) -> Option<El> {
    let plugins = rune::Tracked::untracked(&app.plugins);
    let (i, plugin) = plugins.listed().find(|(_, pl)| pl.manifest.id == page.plugin)?;
    let render = {
        let contribs = plugin.half.contribs.borrow();
        let found = contribs.slots.iter().find(|s| s.spec.at == SlotName::MainPage && s.spec.id == page.id)?;
        found.f("render").cloned()
    };
    if !plugin.running() {
        dormant::want_now(app, &plugin.manifest.id);
    }
    let server = norm_opt_str(Some(crate::servers::runtime::active(app).as_str()));
    let dir = norm_opt_str(app.home_selected().map(|proj| proj.directory.as_str()));
    let (w, h) = (f64::from(dims[0].max(0.0)), f64::from(dims[1].max(0.0)));
    let param = page.param.as_deref();
    let props_hash = hash_of(&(server, dir, hash_f64_bits(w), hash_f64_bits(h), param));
    render_opt_lazy(app, p, i, &format!("{SURFACE}{}", page.id), &render?, props_hash, || {
        map([
            ("server", opt_str(server)),
            ("directory", opt_str(dir)),
            ("width", Data::Number(w)),
            ("height", Data::Number(h)),
            ("param", opt_str(param)),
        ])
    })
}

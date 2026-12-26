//! Plugin tips: `Popover.Open` with `surface: "tip"`.
//!
//! A tip is one of a plugin's popovers drawn in the boards' dark frame beside a target, with a
//! pointer that touches the target (`opencode_ui::popover::tip`). It takes no focus and has no
//! dismiss layer: presses and typing elsewhere leave it open, and so do the plugin's ordinary
//! popovers and dialogs. It closes on Escape, when its target leaves the screen, when the plugin
//! opens another tip, and on `Popover.Close(id)`. Each plugin shows one tip at a time.
//!
//! A tip is the last thing Escape closes. Every open list, menu, popover, dialog and bar has it
//! first, and so does a run the focused composer would stop: with the composer's command list
//! open, the first Escape closes the list and the second the tip.
//!
//! One explicit machine per plugin ([`TipState`], [`TipEvent`], [`step`]) lives in a kernel
//! [`Slot`](opencode_kernel::Slot), with no field on `struct App`. The target is a tree key: a
//! keyed element of the plugin in any of its surfaces (`anchorKey`) or one of the app's own
//! (`nativeKey`). An `anchorKey` is looked for inside the plugin's own surfaces only.

use std::cell::{Cell, RefCell};
use std::rc::Rc;

use opencode_plugin_spec as spec;
use opencode_ui::popover::tip;
use rune::{Cx, El, KeyEvent, Tx, el};
use rune_psychoscript::{Data, JsError, JsResult};
use rustc_hash::FxHashMap;

use super::surfaces::render;
use crate::App;
use crate::plugin_host::cx::{self, Request};
use crate::plugin_host::services::{map, with_app};

/// Kernel slot holding this window's plugin tips.
pub(crate) static TIPS: opencode_kernel::Slot<Tips> = opencode_kernel::Slot::new();

/// How many targets the app remembers the whereabouts of.
const SEEN_CAP: usize = 32;

/// An open tip: which popover it draws and the target it points at.
#[derive(Clone, Debug)]
pub struct Tip {
    pub id: String,
    /// The tree key of the element it points at.
    pub target: String,
    /// Whether the target is an element of the app (`nativeKey`) and not one of the plugin's own
    /// (`anchorKey`).
    pub native: bool,
    pub ask: tip::Ask,
    pub data: Data,
}

/// One plugin's tip.
#[derive(Clone, Debug, Default)]
pub enum TipState {
    #[default]
    Closed,
    Open(Tip),
}

/// What happens to a plugin's tip.
pub enum TipEvent {
    /// `Popover.Open` with `surface: "tip"`, once its target is known to be on screen.
    Open(Tip),
    /// `Popover.Close(id)`, or the plugin stopped.
    Close,
    Escape,
    /// The target left the screen.
    TargetGone,
}

/// Why the host closed a tip, as the popover's `onClose(reason)` hears it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reason {
    Escape,
    Target,
    Replaced,
}

impl Reason {
    fn as_str(self) -> &'static str {
        match self {
            Reason::Escape => "escape",
            Reason::Target => "target",
            Reason::Replaced => "replaced",
        }
    }
}

/// The tip a step closed, and why when the host closed it: the caller runs `onClose` for a reason.
pub struct Shut {
    pub id: String,
    pub reason: Option<Reason>,
}

/// The one transition function. Opening the same popover again moves it without a callback.
pub fn step(state: &mut TipState, ev: TipEvent) -> Option<Shut> {
    match (std::mem::take(state), ev) {
        (TipState::Closed, TipEvent::Open(tip)) => {
            *state = TipState::Open(tip);
            None
        }
        (TipState::Open(old), TipEvent::Open(tip)) => {
            let shut = (old.id != tip.id).then(|| Shut { id: old.id, reason: Some(Reason::Replaced) });
            *state = TipState::Open(tip);
            shut
        }
        (TipState::Open(old), TipEvent::Close) => Some(Shut { id: old.id, reason: None }),
        (TipState::Open(old), TipEvent::Escape) => Some(Shut { id: old.id, reason: Some(Reason::Escape) }),
        (TipState::Open(old), TipEvent::TargetGone) => Some(Shut { id: old.id, reason: Some(Reason::Target) }),
        (TipState::Closed, TipEvent::Close | TipEvent::Escape | TipEvent::TargetGone) => None,
    }
}

/// The native elements tips point at. They are watched while a plugin has a popover it could
/// open as a tip, so a `Popover.Open` that names one already knows whether it shows.
const NATIVE: [&str; 3] = ["composer", "handoff-latest", "reply-latest"];

/// This window's tips.
#[derive(Default)]
pub struct Tips {
    /// Each plugin with an open tip, oldest first.
    open: Vec<(Rc<str>, TipState)>,
    /// Whether an element with each key a plugin asked about showed at the last draw, so
    /// `Popover.Open` can answer at once. The draw keeps it current.
    seen: RefCell<FxHashMap<String, bool>>,
    /// The surface each plugin's tip last found its own target in: the next draw looks there first.
    found_in: RefCell<FxHashMap<Rc<str>, String>>,
    /// The window's size at the last draw.
    window: Cell<[f32; 2]>,
}

impl Tips {
    fn tip(&self, plugin: &str) -> Option<&Tip> {
        self.open.iter().find_map(|(pl, state)| match state {
            TipState::Open(tip) if &**pl == plugin => Some(tip),
            _ => None,
        })
    }

    /// Records whether `target` shows, forgetting another that no open tip points at when full.
    fn note(&self, target: &str, shows: bool) {
        let mut seen = self.seen.borrow_mut();
        if seen.len() >= SEEN_CAP && !seen.contains_key(target) {
            let spare = seen
                .keys()
                .find(|k| !NATIVE.contains(&k.as_str()) && !self.open.iter().any(|(_, s)| matches!(s, TipState::Open(t) if t.target == **k)))
                .cloned();
            if let Some(spare) = spare {
                seen.remove(&spare);
            }
        }
        seen.insert(target.to_owned(), shows);
    }
}

/// Whether `spec` asks for a tip.
pub(in crate::plugin_host) fn wanted(spec: &spec::PopoverOpenSpec) -> bool {
    spec.surface.as_deref() == Some("tip")
}

/// `Popover.Open` for a tip. Answers `false` and asks for nothing when the plugin has no popover
/// of that id, or when no element with the target's key was on screen at the last draw. A target
/// never asked about is looked up as the request is carried out, and a plugin's own target is
/// then looked for inside its surfaces: a tip whose target turns out to be missing is never
/// drawn, and its `onClose("target")` says so.
pub(in crate::plugin_host) fn ask_open(plugin: &Rc<str>, s: spec::PopoverOpenSpec) -> JsResult<bool> {
    let key = |k: Option<String>| k.filter(|k| !k.is_empty());
    let (native, anchor) = (key(s.native_key), key(s.anchor_key));
    let is_native = native.is_some();
    let Some(target) = native.or(anchor) else {
        return Err(JsError::runtime("Popover.Open: a tip needs nativeKey or anchorKey"));
    };
    let (known, shows) = with_app("Popover.Open", |app| {
        let known = app.plugins.running().any(|(_, pl)| {
            pl.half.id == *plugin && pl.half.contribs.try_borrow().map_or(true, |c| c.popovers.iter().any(|c| c.spec.id == s.id))
        });
        Ok((known, app.kernel.slots.untracked(&TIPS).seen.borrow().get(&target).copied()))
    })?;
    if !known || shows == Some(false) {
        return Ok(false);
    }
    let side = match s.side {
        Some(spec::Side::Top) => rune::Side::Top,
        Some(spec::Side::Left) => rune::Side::Left,
        Some(spec::Side::Right) => rune::Side::Right,
        _ => rune::Side::Bottom,
    };
    let align = match s.align {
        Some(spec::Align::Center) => rune::Align::Center,
        Some(spec::Align::End) => rune::Align::End,
        _ => rune::Align::Start,
    };
    let finite = |v: Option<f64>, or: f32| v.filter(|v| v.is_finite()).map_or(or, |v| v as f32);
    let ask = tip::Ask { side, align, gap: finite(s.gap, tip::GAP).max(0.0), offset: finite(s.offset, 0.0) };
    let data = s.data.map_or(Data::Nil, |d| crate::plugin_host::services::json_to_data(&serde_json::Value::Object(d.into_iter().collect())));
    cx::ask(plugin, Request::OpenTip(Box::new(Tip { id: s.id, target, native: is_native, ask, data })));
    Ok(true)
}

/// Whether `plugin` shows the popover `id` as a tip.
pub(crate) fn is_open(app: &App, plugin: &str, id: &str) -> bool {
    app.kernel.slots.untracked(&TIPS).tip(plugin).is_some_and(|tip| tip.id == id)
}

/// Carries out `Popover.Open` for a tip: looks the target's key up where the last layout put it,
/// then opens the tip, or reports a missing target.
pub(in crate::plugin_host) fn open(plugin: &Rc<str>, tip: Tip, tx: &mut Tx) {
    let plugin = plugin.clone();
    tx.read_layout(tip.target.clone(), move |app: &mut App, rect: Option<[f32; 4]>, tx: &mut Tx| {
        // Marks the slot changed either way, so the next draw starts watching the target.
        let tips = app.kernel.slots.get_mut(&TIPS);
        // Before the first draw the window's size is not known here: the draw then checks it.
        let window = Some(tips.window.get()).filter(|w| w[0] > 0.0).unwrap_or([f32::INFINITY; 2]);
        let shows = rect.is_some_and(|r| tip::on_screen(r, window));
        tips.note(&tip.target, shows);
        if shows {
            apply(app, &plugin, TipEvent::Open(tip), tx);
        } else {
            tx.instant();
            run_on_close(app, &plugin, &tip.id, Reason::Target, tx);
        }
    });
}

/// Carries out `Popover.Close(id)`. False when `plugin` shows no tip of that id.
pub(in crate::plugin_host) fn close(app: &mut App, plugin: &Rc<str>, id: &str, tx: &mut Tx) -> bool {
    if !is_open(app, plugin, id) {
        return false;
    }
    apply(app, plugin, TipEvent::Close, tx);
    true
}

/// Drops a stopped or reloaded plugin's tip without a callback.
pub(crate) fn clear_plugin(app: &mut App, plugin: &str) {
    if app.kernel.slots.untracked(&TIPS).tip(plugin).is_some() {
        app.kernel.slots.get_mut(&TIPS).open.retain(|(pl, _)| &**pl != plugin);
    }
    app.kernel.slots.untracked(&TIPS).found_in.borrow_mut().remove(plugin);
}

/// Whether the tips' layer has anything to do: a tip is open, or a running plugin has a popover
/// it could open as one. The layer then also watches the app's own targets, so the first
/// `Popover.Open` for one of them already answers from what is on screen.
fn can_tip(app: &App) -> bool {
    any_open(app) || app.plugins.running().any(|(_, pl)| pl.half.contribs.try_borrow().is_ok_and(|c| !c.popovers.is_empty()))
}

/// Whether any plugin shows a tip.
fn any_open(app: &App) -> bool {
    !app.kernel.slots.get(&TIPS).open.is_empty()
}

/// Escape closes the tip opened last.
fn escape(app: &mut App, _: &KeyEvent, tx: &mut Tx) {
    let Some(plugin) = app.kernel.slots.untracked(&TIPS).open.last().map(|(pl, _)| pl.clone()) else { return };
    apply(app, &plugin, TipEvent::Escape, tx);
}

/// Steps `plugin`'s machine and runs what the step asks for.
fn apply(app: &mut App, plugin: &Rc<str>, ev: TipEvent, tx: &mut Tx) {
    let tips = app.kernel.slots.get_mut(&TIPS);
    let at = tips.open.iter().position(|(pl, _)| pl == plugin);
    let mut state = at.map_or(TipState::Closed, |at| tips.open.remove(at).1);
    let shut = step(&mut state, ev);
    if matches!(state, TipState::Open(_)) {
        tips.open.push((plugin.clone(), state));
    }
    tx.instant();
    if let Some(Shut { id, reason: Some(reason) }) = shut {
        run_on_close(app, plugin, &id, reason, tx);
    }
}

/// Runs the popover's `onClose(reason)`, when it has one.
fn run_on_close(app: &mut App, plugin: &Rc<str>, id: &str, reason: Reason, tx: &mut Tx) {
    let found = app.plugins.running().find_map(|(i, pl)| {
        (pl.half.id == *plugin)
            .then(|| pl.half.contribs.borrow().popovers.iter().find(|c| c.spec.id == id).and_then(|c| c.f("onClose").cloned()).map(|f| (i, f)))
            .flatten()
    });
    if let Some((i, f)) = found {
        crate::plugin_host::commands::spawn(app, i, &f, &[Data::String(reason.as_str().into())], tx);
    }
}

/// Registers the slot, the layer the tips draw in (over the page and under every other overlay:
/// the composer's lists and pickers, menus, plugin popovers and dialogs) and the tips' place in
/// Escape's order.
pub(in crate::plugin_host) fn register(builder: &mut opencode_kernel::KernelBuilder<App>) {
    use crate::overlays::escape_band;
    use opencode_kernel::EscapeLayer;
    builder.register_slot(&TIPS);
    builder.register_overlay(
        opencode_kernel::OverlayRegistration::<App>::new("plugin.tips")
            .with_is_open(can_tip)
            .with_render(crate::overlays::layer::TIPS, overlay),
    );
    // A tip is the last thing Escape closes: the composer's lists, every menu, popover and dialog,
    // and each of these layers come first.
    let last = EscapeLayer::<App>::new("escape.plugin_tip", escape_band::FALLBACK, any_open, escape).after_all(&[
        "escape.toast",
        "escape.tool_step",
        "escape.sidebar_sections",
        "escape.sidebar_selection",
        "escape.child_session",
    ]);
    // Registered with `DictationFeature`, which the web build leaves out.
    #[cfg(not(target_arch = "wasm32"))]
    let last = last.after("escape.dictation_error");
    builder.register_escape_layer(last);
}

/// Draws every open tip beside its target and keeps [`Tips::seen`] current. A tip whose target no
/// longer shows, or whose popover the plugin took away, draws nothing but a marker that closes it
/// as it mounts.
fn overlay(app: &App, cx: &mut Cx<App>) -> Vec<El> {
    let tips = app.kernel.slots.get(&TIPS);
    let (w, h) = cx.window_size();
    let window = [w, h];
    tips.window.set(window);
    let p = &crate::palette::pal(app.dark(cx));
    let rtl = opencode_i18n::direction() == opencode_i18n::Direction::Rtl;
    let mut out = Vec::new();
    for (plugin, state) in &tips.open {
        let TipState::Open(tip) = state else { continue };
        let Some((i, pl)) = app.plugins.running().find(|(_, pl)| pl.half.id == *plugin) else { continue };
        let key = format!("plugin-tipbox-{plugin}.{}", tip.id);
        let found = pl.half.contribs.borrow().popovers.iter().find(|c| c.spec.id == tip.id).map(|c| (c.spec.width, c.spec.title.clone(), c.f("render").cloned()));
        let Some((width, title, Some(f))) = found else {
            out.push(closer(&key, plugin, false));
            continue;
        };
        let Some(rect) = target_rect(cx, tips, plugin, &pl.half.reads, tip, window) else {
            out.push(closer(&key, plugin, true));
            continue;
        };
        let width = width.filter(|w| w.is_finite() && *w > 0.0).map_or(tip::WIDTH, |w| w as f32);
        let inside = render(app, p, i, &["popover:", tip.id.as_str()].concat(), &f, map([("data", tip.data.clone())]));
        let at = tip::place(rect, tip.ask, width, window, cx.window_layout(&key), rtl);
        out.extend(tip::layer::<App>(p, &key, title.unwrap_or_else(|| tip.id.clone()), width, inside, at));
    }
    // Every key asked about, and the app's own that tips point at: only whether each shows is
    // read, so one that moves redraws nothing.
    let mut seen = tips.seen.borrow_mut();
    for key in NATIVE {
        if !seen.contains_key(key) {
            seen.insert(key.to_owned(), false);
        }
    }
    for (target, shows) in seen.iter_mut() {
        *shows = cx.window_layout_with(target, move |r| tip::on_screen(r, window)).unwrap_or(false);
    }
    out
}

/// Where `tip`'s target shows in the window. An element of the app is found by its key. A
/// plugin's own is looked for inside that plugin's surfaces only, the one it was last found in
/// first, so a key that an element of the app or of another plugin carries never matches.
fn target_rect<D>(cx: &Cx<App>, tips: &Tips, plugin: &Rc<str>, surfaces: &RefCell<FxHashMap<String, D>>, tip: &Tip, window: [f32; 2]) -> Option<[f32; 4]> {
    let shows = |r: &[f32; 4]| tip::on_screen(*r, window);
    if tip.native {
        return cx.window_layout(&tip.target).filter(shows);
    }
    // The key every surface of a plugin is drawn under (`surfaces::render`): the script's memo
    // prefix, then the surface.
    let within = |surface: &str| cx.window_layout_in(&format!("js:{plugin}:{surface}"), &tip.target).filter(shows);
    let last = tips.found_in.borrow().get(plugin).cloned();
    if let Some(rect) = last.as_deref().and_then(within) {
        return Some(rect);
    }
    // The tip's own inside is no target for it.
    let own = ["popover:", tip.id.as_str()].concat();
    let surfaces = surfaces.borrow();
    let (surface, rect) = surfaces.keys().filter(|s| **s != own).find_map(|s| Some((s, within(s)?)))?;
    tips.found_in.borrow_mut().insert(plugin.clone(), surface.clone());
    Some(rect)
}

/// A marker that closes `plugin`'s tip as it mounts: with `onClose("target")` when its target
/// went, without a callback when its popover did.
fn closer(key: &str, plugin: &Rc<str>, target_gone: bool) -> El {
    let plugin = plugin.clone();
    el().key([key, "-gone"].concat()).role("none").absolute(0.0, 0.0).on_mount(move |app: &mut App, tx: &mut Tx| {
        apply(app, &plugin, if target_gone { TipEvent::TargetGone } else { TipEvent::Close }, tx);
    })
}

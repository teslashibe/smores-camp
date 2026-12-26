//! Memoized composer toolbar rows (`composer-toolbar-items` and `composer-toolbar-trailing`) and
//! narrow fold layout.
//!
//! Cached in their own `rune::region_with` regions so plain typing (characters 2..N, backspace,
//! cursor moves, multiline auto-grow) hits cache and reuses the flattened toolbar slices without
//! re-cloning model selections, re-measuring labels via `narrow::text_w`, or rebuilding pickers.

use std::borrow::Cow;
use std::cell::{OnceCell, RefCell};
use std::rc::Rc;

use opencode_i18n::t;
use session_view::composer::{BAR_GAP, CONTROL};

use super::super::narrow::{self, Agent};
use super::super::*;
use super::chips;
use super::kind::{self, Bar, Look};
use crate::session::composer::permissions;

/// Pre-resolved toolbar model/agent metadata shared across `trailing()`, `items()`,
/// `folds()`, and `items_inner()` within one composer build so `s.selection()`,
/// `SharedModels::find_key`, and `narrow::text_w` shaping run once instead of twice.
struct ToolbarModelMeta {
    selected: crate::pickers::Selection,
    presets: bool,
    show_agent: bool,
    has_effort: bool,
    badge_stamp: Option<(bool, Option<u64>)>,
    measured: OnceCell<ToolbarMeasured>,
}

struct ToolbarMeasured {
    default_effort: bool,
    agent: Option<String>,
    model_name: String,
    provider: Option<String>,
    /// The words in the model's chip: its provider, the slash and its name.
    model_w: f32,
    badge: Option<(String, bool)>,
    /// The speed a preset runs at, when it is not the standard one: its name and its bolts.
    speed: Option<(String, u8)>,
    agent_w: Option<f32>,
    badge_w: f32,
    effort_w: Option<f32>,
}

struct PendingToolbarMeta {
    app: usize,
    scope: Cow<'static, str>,
    meta: Rc<ToolbarModelMeta>,
}

thread_local! {
    /// One-shot handoff from `trailing()` to `items()` inside the same synchronous
    /// `session_view::composer::view` build (same `&App`, same `scope`, same `ReadScope`).
    static PENDING_META: RefCell<Option<PendingToolbarMeta>> = const { RefCell::new(None) };
}

/// Caches whether `catalog.models` contains any duplicate `provider:id` keys (including colon
/// collisions like `("a:b", "c")` vs `("a", "b:c")`) per `(Tracked::id, Tracked::version)` so
/// `has_effort` uses O(log N) exact-pair lookup when keys are unique and preserves exact
/// first-match linear scan semantics whenever duplicate keys exist.
fn catalog_has_duplicate_keys(s: &App, models: &[opencode_kit::model::Model]) -> bool {
    const CAP: usize = 4;
    thread_local! {
        static CACHE: RefCell<std::collections::VecDeque<(u64, u64, bool)>> =
            const { RefCell::new(std::collections::VecDeque::new()) };
    }
    let cid = rune::Tracked::id(&s.composer_ext.pickers.catalog);
    let ver = rune::Tracked::version(&s.composer_ext.pickers.catalog);
    CACHE.with_borrow_mut(|entries| {
        if let Some((_, _, has_dups)) = entries.iter().find(|(id, v, _)| *id == cid && *v == ver) {
            return *has_dups;
        }
        let mut seen = rustc_hash::FxHashSet::with_capacity_and_hasher(models.len(), Default::default());
        let has_dups = models.iter().any(|m| !seen.insert(m.key.as_ref()));
        if let Some(pos) = entries.iter().position(|(id, _, _)| *id == cid) {
            entries[pos] = (cid, ver, has_dups);
        } else {
            if entries.len() >= CAP {
                entries.pop_front();
            }
            entries.push_back((cid, ver, has_dups));
        }
        has_dups
    })
}

impl ToolbarModelMeta {
    fn resolve(s: &App) -> Self {
        let selected = s.selection();
        let presets = s.picker_model_presets();
        let show_agent = s.picker_show_agent();
        let (has_effort, badge_stamp) = if presets {
            (false, None)
        } else {
            let catalog = &*s.composer_ext.pickers.catalog;
            let provider = selected.model.provider.as_str();
            let model_id = selected.model.id.as_str();
            let has_dups = catalog_has_duplicate_keys(s, &catalog.models);
            super::super::header::plugins::with_colon_key(provider, model_id, |key| {
                let by_key = catalog.models.find_key(key);
                let exact_model = if has_dups {
                    catalog.models.iter().find(|m| m.id() == model_id && m.provider() == provider)
                } else {
                    by_key.filter(|m| m.id() == model_id && m.provider() == provider)
                };
                let has_effort = exact_model.is_some_and(|m| !m.variants.is_empty());
                let badge_stamp = (!model_id.is_empty())
                    .then(|| {
                        let model = by_key?;
                        let left = (!model.free())
                            .then(|| s.model_budget_left(key).map(f64::to_bits))
                            .flatten();
                        Some((model.free(), left))
                    })
                    .flatten();
                (has_effort, badge_stamp)
            })
        };
        Self {
            selected,
            presets,
            show_agent,
            has_effort,
            badge_stamp,
            measured: OnceCell::new(),
        }
    }

    /// Lazily resolves label strings and pre-measured widths once per toolbar build while keeping
    /// both `"composer-toolbar-trailing"` and `"composer-toolbar-items"` subscribed to `catalog`
    /// and `diag.knobs`.
    fn measured(&self, s: &App) -> &ToolbarMeasured {
        let _ = (&*s.composer_ext.pickers.catalog, &*s.diag.knobs);
        self.measured.get_or_init(|| {
            let model = &self.selected.model;
            let default_effort = model.variant.is_empty() || model.variant == "default";
            // A preset carries its effort beside the chip; "Default" has no word there.
            let effort_w = (self.has_effort || (self.presets && !default_effort)).then(|| {
                let effort: Cow<'static, str> = if model::is_default_effort(&model.variant) {
                    Cow::Borrowed(t!("common.default"))
                } else {
                    Cow::Owned(model::effort_label(&model.variant))
                };
                narrow::text_w(effort.as_ref(), chips::WORD)
            });
            let agent = self.show_agent.then(|| model::capitalize(&self.selected.agent));
            let model_name = s.composer_ext.pickers.model_name(model);
            let provider = s.composer_ext.pickers.provider_label(model);
            let lead_w = provider.as_deref().map_or(0.0, |provider| {
                narrow::text_w(provider, chips::WORD) + narrow::text_w(chips::SEP, chips::WORD) + 2.0 * chips::CHIP_GAP
            });
            // A preset's speed is set in the model's list and marked in its chip, as before.
            let speed = self.presets.then(|| s.current_speed()).flatten().map(|speed| {
                let bolts = opencode_pickers::presets::bolts_of(&speed, &s.composer_ext.pickers.speeds_for(&model.key()));
                (opencode_pickers::presets::speed_name(Some(&speed)), bolts)
            });
            let speed_w = speed.as_ref().map_or(0.0, |(_, bolts)| {
                chips::CHIP_GAP + chips::SPEED + if *bolts > 1 { chips::BOLT_STEP } else { 0.0 }
            });
            let model_w = lead_w + narrow::text_w(&model_name, chips::WORD) + speed_w;
            let badge = resolve_badge(s, model, self.badge_stamp);
            let agent_w = agent.as_deref().map(|name| narrow::text_w(name, chips::WORD));
            let badge_w = badge.as_ref().map_or(0.0, |(b, _)| {
                chips::CHIP_GAP + narrow::text_w(b, opencode_pickers::view::TRIGGER_BADGE)
            });
            ToolbarMeasured {
                default_effort,
                agent,
                model_name,
                provider,
                model_w,
                badge,
                speed,
                agent_w,
                badge_w,
                effort_w,
            }
        })
    }
}

/// The leading items and spacer (`room`) before the trailing cluster in the bar under the editor,
/// cached inside its own `region_with`.
pub(super) fn items(s: &App, p: &Pal, scope: &str, queues: bool) -> Vec<El> {
    let editing_ready = super::ComposerHost::composer_editing(s) && session_view::composer::ready(s);
    let app_ptr = std::ptr::from_ref(s) as usize;
    let meta = PENDING_META
        .with_borrow_mut(|slot| {
            slot.take()
                .filter(|p| p.app == app_ptr && p.scope.as_ref() == scope)
                .map(|p| p.meta)
        })
        .unwrap_or_else(|| Rc::new(ToolbarModelMeta::resolve(s)));
    let has_queue = queues
        && !editing_ready
        && matches!(
            rune::Tracked::untracked(&s.route),
            Route::Session { id, .. } if !crate::queue::rows(s, id).is_empty()
        );
    let toolbar_slots_ver = crate::plugin_host::ui::slots::slot_surfaces_version(
        s,
        opencode_plugin_spec::SlotName::ComposerToolbar,
    );
    let key = super::super::header::scoped(scope, "composer-toolbar-items");
    let inputs = (
        (p.theme, p.generation, p.dark, p.forced, p.readable, opencode_ui::readability::stamp()),
        opencode_i18n::locale().id(),
        (session_view::composer::composer_w().to_bits(), kind::look_stamp(s)),
        session_view::scroller::device_scale().to_bits(),
        (session_view::style::hover_none(), session_view::style::touch_controls()),
        (s.narrow(), s.layout.narrow.sm()),
        crate::keymap::overrides::version(),
        crate::speech::listening(s),
        (
            queues,
            editing_ready,
            has_queue,
            meta.has_effort,
            toolbar_slots_ver,
            (toolbar_slots_ver != 0).then(|| crate::plugin_host::composer_surfaces_version(s)),
        ),
        (
            &meta.selected.model,
            &meta.selected.agent,
            meta.show_agent,
            meta.presets,
            meta.badge_stamp,
        ),
    );
    vec![rune::region_with(key.clone(), inputs, || {
        row()
            .key(key)
            .grow(1.0)
            .shrink()
            .min_w(0.0)
            .h(CONTROL)
            .gap(BAR_GAP)
            .center_y()
            .children(items_inner(s, p, scope, queues, editing_ready, has_queue, &meta, &kind::look(s)))
    })]
}

/// Trailing toolbar controls placed immediately before `submit-slot` (`exit-shell` and the
/// dictation mic), cached in their own `region_with` and grouped inside `toolbar-trailing` so
/// wide-to-dock launches glide them together with `submit-slot` along the shrinking right edge.
pub(super) fn trailing(s: &App, p: &Pal, scope: &str) -> Vec<El> {
    let meta = Rc::new(ToolbarModelMeta::resolve(s));
    let scope_key = if scope.is_empty() { Cow::Borrowed("") } else { Cow::Owned(scope.to_owned()) };
    PENDING_META.with_borrow_mut(|slot| {
        *slot = Some(PendingToolbarMeta {
            app: std::ptr::from_ref(s) as usize,
            scope: scope_key,
            meta: Rc::clone(&meta),
        });
    });
    let key = super::super::header::scoped(scope, "composer-toolbar-trailing");
    let inputs = (
        (p.theme, p.generation, p.dark, p.forced, p.readable, opencode_ui::readability::stamp()),
        opencode_i18n::locale().id(),
        (session_view::composer::composer_w().to_bits(), kind::look_stamp(s)),
        session_view::scroller::device_scale().to_bits(),
        (session_view::style::hover_none(), session_view::style::touch_controls()),
        (s.narrow(), s.layout.narrow.sm()),
        crate::keymap::overrides::version(),
        crate::speech::listening(s),
        (
            &meta.selected.model,
            &meta.selected.agent,
            meta.show_agent,
            meta.has_effort,
            meta.presets,
            meta.badge_stamp,
        ),
    );
    vec![rune::region_with(key.clone(), inputs, || {
        row()
            .key(key)
            .h(CONTROL)
            .center_y()
            .shrink()
            .children(trailing_inner(s, p, scope, &meta, &kind::look(s)))
    })]
}

fn resolve_badge(
    s: &App,
    model: &opencode_kit::model::ModelRef,
    badge_stamp: Option<(bool, Option<u64>)>,
) -> Option<(String, bool)> {
    match badge_stamp {
        Some((true, _)) => Some((t!("model.tag.free").into(), false)),
        Some((false, Some(_))) => super::super::header::plugins::with_colon_key(&model.provider, &model.id, |key| {
            opencode_pickers::view::model_trigger_badge(s, key)
        }),
        _ => None,
    }
}

/// Builds the bar's leading things and the `room` spacer, as the page's bar asks ([`Bar`]). In a
/// narrow window they fold, a step at a time (`narrow::Toolbar`), so Send never clips (p263).
#[allow(clippy::too_many_arguments)]
fn items_inner(
    s: &App,
    p: &Pal,
    scope: &str,
    queues: bool,
    editing_ready: bool,
    has_queue: bool,
    meta: &ToolbarModelMeta,
    look: &Look,
) -> Vec<El> {
    let m = meta.measured(s);
    let model = &meta.selected.model;
    let full = look.bar == Bar::Full;
    let hidden = |el: El| crate::add_menu::shell_hidden(s, el);
    let mut out = Vec::new();
    if look.bar == Bar::Landing {
        out.push(chips::landing_mark(p));
        out.push(chips::landing_word(p));
    } else {
        let fold_with = |effort_w: Option<f32>| folds(s, scope, m, look, effort_w);
        let fold = fold_with(m.effort_w.filter(|_| !m.default_effort));
        out.push(chips::add(s, p));
        if full {
            let agent = m.agent.as_deref().and_then(|name| match fold.agent {
                Agent::Name => Some(chips::word(s, p, Kind::Agent, name)),
                Agent::Icon => Some(agent_icon(s, p, name)),
                Agent::Gone => None,
            });
            out.extend(agent.map(hidden));
            out.push(hidden(chips::permission(s, p, look.mode)));
        }
        let face = chips::ModelFace {
            provider: m.provider.as_deref(),
            name: &m.model_name,
            badge: m.badge.as_ref().map(|(l, d)| (l.as_str(), *d)),
            speed: m.speed.as_ref().map(|(name, bolts)| (name.as_str(), *bolts)),
        };
        out.push(hidden(chips::model_chip(s, p, &face, meta.presets, fold.model_whole)));
        if full && meta.presets {
            if !m.default_effort && fold.effort {
                out.push(hidden(chips::preset_effort(p, &model.variant)));
            }
        } else if full {
            if meta.has_effort && fold.effort && (!m.default_effort || fold_with(m.effort_w) == fold) {
                out.push(hidden(chips::effort(s, p, &model.variant)));
            }
            if let Some(sp) = opencode_pickers::view::speed_trigger(s, p, false) {
                out.push(hidden(sp));
            }
        }
    }
    let actions = (!s.kernel.slots.get(&crate::add_menu::ADD_MENU).shell())
        .then(|| {
            // An open queued prompt's other delivery steers it, whether or not a turn runs
            // (`editor.tsx:1430-1440`).
            let editing = editing_ready;
            let steer = editing || s.settings.follow_up == crate::settings::FollowUp::Queue;
            (queues || editing)
                .then(|| crate::queue::alternate_hint_for_room::<App>(p, "room", s.layout.narrow.sm(), steer, has_queue))
                .flatten()
        })
        .flatten();
    if look.bar != Bar::Landing && !s.kernel.slots.get(&crate::add_menu::ADD_MENU).shell() {
        out.extend(crate::plugin_host::composer_toolbar_slots(s, p, s.layout.narrow.sm()));
    }
    out.push(spacer().key("room").h(CONTROL).min_w(0.0).justify_end().center_y().children(actions));
    out
}

// The mic and Send share one trailing cluster, as far apart as the bar's other things.
const MIC_GAP: f32 = BAR_GAP;

fn trailing_inner(s: &App, p: &Pal, scope: &str, meta: &ToolbarModelMeta, look: &Look) -> Vec<El> {
    let shell = s.kernel.slots.get(&crate::add_menu::ADD_MENU).shell();
    let theirs = crate::dictation::toolbar(s, p);
    let dictating = crate::dictation::is_active(s) || crate::dictation::has_error(s);
    let m = meta.measured(s);
    let mut out = Vec::new();
    // Shell mode keeps Exit 12 pt before Send, unless a dictation also runs beside it
    // (`editor.tsx:491-528`).
    if shell {
        out.push(crate::add_menu::exit_shell_button(p, s.layout.narrow.sm()).mr(12.0));
    }
    // The boards draw the mic on every composer. While a dictation runs or has failed, its own
    // stop, spinner or red mic stands there; otherwise the boards' mic, which starts one when
    // dictation is there and says it is not ready when it is not.
    let mic = match (theirs, dictating) {
        (Some(m), true) => Some(el().key("mic-box").size(CONTROL, CONTROL).center().child(m)),
        (None, true) => None,
        (ready, false) if !shell && (look.bar == Bar::Landing || folds(s, scope, m, look, m.effort_w.filter(|_| !m.default_effort)).mic) => {
            Some(chips::mic(s, p, ready.is_some()))
        }
        _ => None,
    };
    out.extend(mic.map(|m| m.mr(MIC_GAP)));
    out
}

fn shell_exit_w(s: &App) -> Option<f32> {
    s.kernel.slots.get(&crate::add_menu::ADD_MENU).shell().then(|| {
        // Exit and its keys (from 640 wide), 6 in and 6 apart, and 10 before Send.
        let keys = if s.layout.narrow.sm() { 6.0 + narrow::text_w(t!("common.key.esc"), UI_SMALL) + 8.0 } else { 0.0 };
        narrow::text_w(t!("ui.promptInput.exitShell"), UI_MED) + keys + 12.0 + 10.0
    })
}

/// How far the bar folds to fit the width the composer had at the last layout. `effort_w` is
/// the effort word that would show, if any.
fn folds(s: &App, scope: &str, m: &ToolbarMeasured, look: &Look, effort_w: Option<f32>) -> narrow::Toolbar {
    let full = look.bar == Bar::Full;
    let dictating = crate::dictation::is_active(s) || crate::dictation::has_error(s);
    let shell_w = shell_exit_w(s);
    let agent_w = m.agent_w.filter(|_| full);
    let mode_w = full.then(|| 16.0 + chips::CHIP_GAP + narrow::text_w(permissions::mode_face(look.mode).label, chips::WORD));
    let effort_w = effort_w.filter(|_| full);
    let model_w = m.model_w + m.badge_w;
    // A chip: its words and 8 at each end.
    let chip = |words_w: f32| words_w + 2.0 * chips::CHIP_PAD;
    let need = |k: usize| {
        let t = narrow::Toolbar::after(k);
        // The add button, the room, and Send.
        let (mut sum, mut count) = (CONTROL + 0.0 + CONTROL, 3usize);
        if dictating || (shell_w.is_none() && t.mic) {
            sum += CONTROL + MIC_GAP;
        }
        let mut push = |w: f32| {
            sum += w;
            count += 1;
        };
        if let Some(w) = shell_w {
            push(w);
        }
        match (agent_w, t.agent) {
            (Some(w), Agent::Name) => push(w),
            (Some(_), Agent::Icon) => push(28.0),
            _ => {}
        }
        if let Some(w) = mode_w {
            push(chip(w));
        }
        let whole = chip(model_w);
        push(if t.model_whole { whole } else { whole.min(narrow::MODEL_FLOOR) });
        if let Some(w) = effort_w.filter(|_| t.effort) {
            push(w);
        }
        sum + BAR_GAP * (count - 1) as f32
    };
    // Compare against the 7 fold thresholds inside `layout_with` so continuous pane-resize drags
    // return an unchanged step `0..=6` instead of a raw width, avoiding per-pixel `composer-dock`
    // invalidations and extra Rune layout-convergence view passes (`PASSES = 2`).
    let needs: [f32; narrow::Toolbar::FOLDS + 1] = std::array::from_fn(need);
    let step = rune::memo::layout_with(&super::super::header::scoped(scope, "composer"), move |r| {
        // Less the box's hairline at each side, 16 before the bar's first thing and 8 after Send.
        narrow::steps(Some(r[2] - 26.0), narrow::Toolbar::FOLDS, |k| needs[k])
    })
    .unwrap_or(0);
    narrow::Toolbar::after(step)
}

fn agent_icon(s: &App, p: &Pal, name: &str) -> El {
    opencode_pickers::view::agent_icon(s, p, name)
}
//! Settings › About as the board draws it: Camp's name, the version this build was made with
//! (pressing it copies it) and what Camp is built on in one card, then Updates, whose Check for
//! updates opens S’more's download page, and Third-party notices, whose View opens the notices.
//! OpenCode's credits and licence head the notices ([`credits`]); the wordmark's scramble state
//! stays here for them.

mod credits;
pub mod notices;

use std::cell::Cell;

use opencode_i18n::t;
use opencode_ui::focus::FocusExt;
use opencode_ui::palette::Pal;
use opencode_ui::virtual_key::{format_u64, with_stack_key_parts};
use rune::{Cursor, El, TextStyle, Tx, col, el, row, text};

pub use self::notices::{NoticesState, close as close_notices, dialog as notices_dialog};
use super::platforms::outline_button;
use super::{header, page, section};
use crate::host::SettingsHost;

/// Where S’more lists Camp's newest version, on every system. The app's own updater reads
/// OpenCode's feed on a Mac (`features/updater`), so About never asks it.
const DOWNLOAD_PAGE: &str = "https://makesmores.com/camp/";

/// `.oc-about b`: 16 on 24 at 500, in Inter's 14 pt cut as the boards draw it.
const NAME: TextStyle = TextStyle::new(16.0, 500.0).lh(24.0).variations("'opsz' 14");
/// The card's other lines: 13 on 20 at 400.
const LINE: TextStyle = opencode_ui::kit_look::UI;

/// `FALLBACK_OTHER_CONTRIBUTORS`, until GitHub answers.
pub const FALLBACK_OTHERS: u32 = 935;

/// The 16 credited writers on Settings › About (hosts subtract `WRITERS_COUNT` from total contributors).
pub const WRITERS_COUNT: u32 = credits::WRITERS.len() as u32;

fn copy_version(host: &mut dyn SettingsHost, value: &str, tx: &mut Tx) {
    tx.copy(value.to_owned());
    host.mark_copied("settings-about-version", tx);
}

/// The version line, a button that copies it: the board's text at rest.
fn version_button<H: SettingsHost + 'static>(s: &H, p: &Pal, version: &str) -> El {
    let label = t!("settings.about.version", version = version);
    let copied = s.is_copied("settings-about-version");
    let copy = label.clone();
    row()
        .key("settings-about-version")
        .role("button")
        .label(label.clone())
        .help(if copied { t!("common.copied") } else { t!("ui.message.copy") })
        .help_above()
        .help_open(copied)
        .self_start()
        .h(24.0)
        .my(-2.0)
        .radius(4.0)
        .center_y()
        .cursor(Cursor::Pointer)
        .hover_group_focus()
        .hover(p.layer2)
        // The fill and ring keep to the line's own width, so nothing reaches past the card's text.
        .focus_default(p)
        .on_press(move |s: &mut H, tx: &mut Tx| copy_version(s, &copy, tx))
        .child(text(label).font(LINE).color(p.muted).group_color(p.text))
}

pub fn view<H: SettingsHost + 'static>(s: &H, p: &Pal) -> El {
    // A forced screen draws the board's sample (`SettingsHost::board_sample`): its 1.0.0. Live,
    // the version this build was made with.
    let sample = s.board_sample();
    let version = if sample { "1.0.0" } else { crate::build_version() };
    let camp = col()
        .key("setting-settings-about-camp")
        .w_full()
        .py(24.0)
        .gap(4.0)
        .child(text(t!("rune.camp.setabout.about.name")).key("settings-about-name").font(NAME).color(p.text).wrap())
        .child(version_button(s, p, version))
        .child(text(t!("rune.camp.setabout.about.builtOn")).key("settings-about-built-on").font(LINE).color(p.muted).wrap());
    let card = crate::list(p, "settings-about-card", super::rows(s, p, 20.0, vec![("settings-about-camp", camp)]));
    // Nothing checks for a newer version here, so live the line says where to look, not that this is the latest.
    let line = if sample { t!("rune.camp.setabout.about.latest") } else { t!("rune.camp.setabout.about.updatesLine") };
    let check = outline_button(p, "settings-about-check".to_owned(), t!("plugin.updater.check.title"), |s: &mut H, tx: &mut Tx| crate::open_external(s, DOWNLOAD_PAGE, tx));
    let view = outline_button(p, notices::TRIGGER_KEY.to_owned(), t!("rune.camp.setabout.about.view"), |s: &mut H, tx: &mut Tx| notices::open(s, tx))
        .label(t!("rune.camp.setabout.about.viewNotices"));
    let rows = vec![
        ("settings-about-updates", crate::setting(p, "settings-about-updates", t!("plugin.updater.section.title"), line, check)),
        ("settings-about-notices", crate::setting(p, "settings-about-notices", t!("settings.about.notices.title"), t!("rune.camp.setabout.about.noticesLine"), view)),
    ];
    let body = col()
        .w_full()
        .gap(16.0)
        .child(card)
        .child(section(p, "settings-about-more", None, crate::list(p, "settings-about-list", super::rows(s, p, 20.0, rows))));
    page(p, "settings-about-page", header(p, t!("settings.tab.about"), t!("rune.camp.setabout.about.description")), body)
}

/// The wordmark's letters, as `AnimatedWordmark` spells it: o p e n c o d e.
const TARGET: [u8; 8] = [0, 1, 2, 3, 4, 0, 5, 2];
/// The letters a scramble draws from: o, p, e, n, c, d.
const CHOICES: u8 = 6;
/// Each letter's rects in its 24 by 42 cell (`settings-about-letter-*`), `true` for its shadow.
type LetterRect = (u8, u8, u8, u8, bool);

const LETTERS: [&[LetterRect]; 6] = [
    &[(0, 6, 24, 6, false), (0, 12, 6, 24, false), (18, 12, 6, 24, false), (6, 30, 12, 6, false), (6, 18, 12, 12, true)],
    &[(0, 6, 24, 6, false), (0, 12, 6, 30, false), (18, 12, 6, 24, false), (6, 30, 12, 6, false), (6, 18, 12, 12, true)],
    &[(0, 6, 24, 6, false), (0, 12, 6, 24, false), (18, 12, 6, 12, false), (6, 18, 12, 6, false), (6, 30, 18, 6, false), (6, 24, 18, 6, true)],
    &[(0, 6, 18, 6, false), (0, 12, 6, 24, false), (18, 12, 6, 24, false), (6, 18, 12, 18, true)],
    &[(0, 6, 24, 6, false), (0, 12, 6, 18, false), (0, 30, 24, 6, false), (6, 18, 18, 12, true)],
    &[(0, 6, 18, 6, false), (18, 0, 6, 36, false), (0, 12, 6, 24, false), (6, 30, 12, 6, false), (6, 18, 12, 12, true)],
];
/// A scramble's step (`tick * 75` ms).
const TICK: f64 = 0.075;

/// The wordmark's letters while the page shows (`AnimatedWordmark`'s `active`): each opening
/// starts every letter on a random one, which changes each 75 ms tick until its own settle tick,
/// 6 to 13, then stays right. Under Reduce Motion it is spelled at once.
#[derive(Clone)]
pub struct Wordmark {
    pub letters: [u8; 8],
    scramble: Scramble,
    /// Interior-mutable so idle `poll` frames update the clock without dirtying `SETTINGS_PAGES`.
    clock: Cell<f64>,
    #[cfg(target_arch = "wasm32")]
    brush_rev: u64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Scramble {
    Still,
    Pending { since: f64 },
    Running { start: f64, settles: [u8; 8], drawn: u8 },
}

enum Event {
    Active(bool),
    Poll { now: f64, reduced: bool },
}

#[derive(Default)]
struct Effects {
    drew: bool,
    wake: Option<f64>,
}

impl Default for Wordmark {
    fn default() -> Self {
        Wordmark {
            letters: TARGET,
            scramble: Scramble::Still,
            clock: Cell::new(0.0),
            #[cfg(target_arch = "wasm32")]
            brush_rev: 0,
        }
    }
}

impl Wordmark {
    pub fn activate(&mut self, active: bool, now: f64) {
        self.clock.set(now);
        self.step(Event::Active(active), |_| 0.0);
    }

    /// Formats the current 8 letters as a string (for diagnostic traces).
    pub fn letters_string(&self) -> String {
        const NAMES: [char; 6] = ['o', 'p', 'e', 'n', 'c', 'd'];
        self.letters.iter().map(|&l| NAMES[usize::from(l) % NAMES.len()]).collect()
    }

    fn step(&mut self, event: Event, mut next_unit: impl FnMut(u64) -> f64) -> Effects {
        match (self.scramble, event) {
            (_, Event::Active(active)) => {
                self.scramble = if active { Scramble::Pending { since: self.clock.get() } } else { Scramble::Still };
                self.letters = TARGET;
                Effects::default()
            }
            (Scramble::Still, Event::Poll { .. }) => Effects::default(),
            (_, Event::Poll { reduced: true, .. }) => {
                self.scramble = Scramble::Still;
                let drew = self.letters != TARGET;
                self.letters = TARGET;
                Effects { drew, wake: None }
            }
            (Scramble::Pending { since }, Event::Poll { now, .. }) => {
                let seed = now.to_bits();
                let starts: [u8; 8] = std::array::from_fn(|_| pick(&mut next_unit, seed, CHOICES));
                let settles: [u8; 8] = std::array::from_fn(|_| 6 + pick(&mut next_unit, seed, 8));
                self.letters = starts;
                self.scramble = Scramble::Running { start: since, settles, drawn: 0 };
                let fx = self.step(Event::Poll { now, reduced: false }, next_unit);
                Effects { drew: true, wake: fx.wake }
            }
            (Scramble::Running { start, settles, drawn }, Event::Poll { now, .. }) => {
                let tick = ((now - start + 1e-9) / TICK).floor().clamp(0.0, 255.0) as u8;
                let last = settles.iter().copied().max().unwrap_or(0);
                let tick = tick.min(last);
                let seed = now.to_bits();
                for at in drawn + 1..=tick {
                    for i in 0..8 {
                        self.letters[i] = if at >= settles[i] { TARGET[i] } else { pick(&mut next_unit, seed, CHOICES) };
                    }
                }
                let drew = tick > drawn;
                if tick >= last {
                    self.scramble = Scramble::Still;
                    return Effects { drew, wake: None };
                }
                self.scramble = Scramble::Running { start, settles, drawn: tick.max(drawn) };
                Effects { drew, wake: Some(start + f64::from(tick + 1) * TICK) }
            }
        }
    }
}

thread_local! {
    static LOCAL_RNG: Cell<u64> = const { Cell::new(0) };
}

fn local_unit(seed: u64) -> f64 {
    LOCAL_RNG.with(|cell| {
        let mut s = cell.get();
        if s == 0 {
            s = seed | 1;
        }
        s ^= s >> 12;
        s ^= s << 25;
        s ^= s >> 27;
        cell.set(s);
        (s.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 11) as f64 / (1u64 << 53) as f64
    })
}

fn pick(next_unit: &mut impl FnMut(u64) -> f64, seed: u64, below: u8) -> u8 {
    (next_unit(seed).clamp(0.0, 0.999_999_999_999) * f64::from(below)).floor() as u8
}

/// Runs the scramble on the app's clock: an opening's first letters, then each tick's.
pub fn poll(s: &mut dyn SettingsHost, now: f64, tx: &mut Tx) -> bool {
    #[cfg(target_arch = "wasm32")]
    let web_changed = poll_web_assets(s, tx);
    #[cfg(not(target_arch = "wasm32"))]
    let web_changed = false;
    let reduced = s.reduced_motion();
    let wm = &s.settings_pages().wordmark;
    // The wordmark is drawn in the notices alone; opening them starts its scramble afresh.
    if wm.scramble == Scramble::Still || !s.settings_pages().about_notices.open {
        wm.clock.set(now);
        return web_changed;
    }
    let mut w = wm.clone();
    let fx = w.step(Event::Poll { now, reduced }, |seed| s.about_random_unit(seed).unwrap_or_else(|| local_unit(seed)));
    if fx.drew || w.scramble != wm.scramble || w.letters != wm.letters {
        w.clock.set(now);
        let letters = w.letters_string();
        s.settings_pages_mut().wordmark = w;
        s.on_wordmark_tick(now, &letters);
    } else {
        wm.clock.set(now);
    }
    if fx.drew {
        tx.instant();
    }
    if let Some(due) = fx.wake {
        tx.wake_after(std::time::Duration::from_secs_f64((due - now).max(0.001)));
    }
    fx.drew || web_changed
}

#[cfg(target_arch = "wasm32")]
pub(super) fn request_brush_on_open(waker: Option<rune::Waker>) {
    brush_web::request_on_open(waker);
}

#[cfg(target_arch = "wasm32")]
fn poll_web_assets(s: &mut dyn SettingsHost, tx: &mut Tx) -> bool {
    let mut changed = false;
    let rev = brush_web::revision();
    if s.settings_pages().wordmark.brush_rev != rev {
        s.settings_pages_mut().wordmark.brush_rev = rev;
        changed = true;
    }
    if notices::poll(s) {
        changed = true;
    }
    if changed {
        tx.instant();
    }
    changed
}

#[cfg(target_arch = "wasm32")]
mod brush_web {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::{Mutex, PoisonError};

    use rune::{OwnedIcon, SvgLimits, Waker};

    const URL: &str = "assets/anomaly-brush.svg.body";
    /// Leaves room for the `<svg viewBox="0 0 110 110">...</svg>` wrapper within `LIMITS.max_svg_bytes`.
    const MAX_BYTES: u64 = (256 * 1024 - 64) as u64;
    /// Restricted sanitizer limits sized for `anomaly-brush.svg.body` (~92.5 KiB, 5 paths, max 2,411 cmds).
    const LIMITS: SvgLimits = SvgLimits {
        max_svg_bytes: 256 * 1024,
        max_output_bytes: 256 * 1024,
        max_path_bytes: 64 * 1024,
        max_path_commands: 4096,
        ..SvgLimits::DEFAULT_ICON
    };

    enum State {
        Unloaded,
        Loading(Option<Waker>),
        Ready(OwnedIcon),
        Failed,
    }

    enum Event {
        Request(Option<Waker>),
        Retry(Option<Waker>),
        Loaded(OwnedIcon),
        Failed,
    }

    enum Effect {
        None,
        Fetch,
        Wake(Option<Waker>),
    }

    fn step(state: &mut State, event: Event) -> Effect {
        match (std::mem::replace(state, State::Unloaded), event) {
            (State::Unloaded, Event::Request(waker) | Event::Retry(waker))
            | (State::Failed, Event::Retry(waker)) => {
                *state = State::Loading(waker);
                Effect::Fetch
            }
            (State::Loading(existing), Event::Request(waker) | Event::Retry(waker)) => {
                *state = State::Loading(waker.or(existing));
                Effect::None
            }
            (State::Loading(waker), Event::Loaded(icon)) => {
                *state = State::Ready(icon);
                Effect::Wake(waker)
            }
            (State::Loading(_), Event::Failed) => {
                *state = State::Failed;
                Effect::None
            }
            (cur, _) => {
                *state = cur;
                Effect::None
            }
        }
    }

    static STATE: Mutex<State> = Mutex::new(State::Unloaded);
    static REV: AtomicU64 = AtomicU64::new(0);

    pub(super) fn revision() -> u64 {
        REV.load(Ordering::Acquire)
    }

    pub(super) fn request_on_open(waker: Option<Waker>) {
        let effect = {
            let mut state = STATE.lock().unwrap_or_else(PoisonError::into_inner);
            step(&mut state, Event::Retry(waker))
        };
        if matches!(effect, Effect::Fetch) {
            spawn_fetch();
        }
    }

    pub(super) fn icon_for(waker: Option<Waker>) -> Option<OwnedIcon> {
        let effect = {
            let mut state = STATE.lock().unwrap_or_else(PoisonError::into_inner);
            if let State::Ready(ic) = &*state {
                return Some(ic.clone());
            }
            step(&mut state, Event::Request(waker))
        };
        if matches!(effect, Effect::Fetch) {
            spawn_fetch();
        }
        None
    }

    fn spawn_fetch() {
        let started = opencode_kit::async_task::spawn_async("about-brush", async {
            let fetched = opencode_kit::client::Server::anonymous("")
                .get_bytes_with_limit(URL, MAX_BYTES)
                .await
                .ok()
                .and_then(|bytes| String::from_utf8(bytes).ok())
                .and_then(|body| {
                    let trimmed = body.trim();
                    if trimmed.is_empty() {
                        return None;
                    }
                    let wrapped = ["<svg viewBox=\"0 0 110 110\">", trimmed, "</svg>"].concat();
                    OwnedIcon::from_restricted_svg_with_limits("about-anomaly-brush", &wrapped, &LIMITS).ok()
                });
            let event = match fetched {
                Some(ic) => Event::Loaded(ic),
                None => Event::Failed,
            };
            let effect = {
                let mut state = STATE.lock().unwrap_or_else(PoisonError::into_inner);
                step(&mut state, event)
            };
            if let Effect::Wake(waker) = effect {
                REV.fetch_add(1, Ordering::Release);
                if let Some(wake) = waker {
                    wake();
                }
            }
        });
        if started.is_err() {
            let mut state = STATE.lock().unwrap_or_else(PoisonError::into_inner);
            drop(step(&mut state, Event::Failed));
        }
    }
}

/// The wordmark spelling `letters`, `k` points a unit of its 234 by 42 grid, each letter 30 on.
/// Matches `.settings-about-wordmark { width: 178px; height: 32px; }` (avoiding `42 * 178/234 = 31.95`
/// flooring by 1 px at 1.5x scale).
fn wordmark(letters: &[u8; 8], k: f32, stem: rune::Color, weak: rune::Color) -> El {
    let mut logo = el().size((234.0 * k).round(), (42.0 * k).round()).dir(rune::Direction::Ltr).pixel_snap(false);
    let (mut ib, mut xb, mut yb, mut wb, mut hb) =
        ([0u8; 20], [0u8; 20], [0u8; 20], [0u8; 20], [0u8; 20]);
    for (i, &letter) in letters.iter().enumerate() {
        let idx = format_u64(i as u64, &mut ib);
        for &(x, y, w, h, shadow) in LETTERS[usize::from(letter) % LETTERS.len()] {
            logo = logo.child(
                with_stack_key_parts(
                    &[
                        "l",
                        idx,
                        "-",
                        format_u64(u64::from(x), &mut xb),
                        "-",
                        format_u64(u64::from(y), &mut yb),
                        "-",
                        format_u64(u64::from(w), &mut wb),
                        "-",
                        format_u64(u64::from(h), &mut hb),
                    ],
                    |key| el().key(key),
                )
                .absolute((f32::from(x) + i as f32 * 30.0) * k, f32::from(y) * k)
                .size(f32::from(w) * k, f32::from(h) * k)
                .fill(if shadow { weak } else { stem }),
            );
        }
    }
    logo
}

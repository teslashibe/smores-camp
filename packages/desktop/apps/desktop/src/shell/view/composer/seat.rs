//! The composer's seat: the place at the foot of a session or New session page where the
//! composer sits. A dock takes that place in two ways only. A dock the host builds itself is
//! handed to [`in_composer_seat`]. A plugin answers the shell slot `composer.replace`, and while
//! its render returns a node the host draws that node there and draws no composer. Either way
//! the composer's text, attachments and caret stay in the app's state and come back with it.
//!
//! [`step`] is the one transition function: it says where the keys go as a plugin's dock comes
//! and goes. Docks the host builds itself move the keys in `session_view::dock`.

use std::time::Duration;

use opencode_kernel::Slot;
use rune::{El, Transition, Tx, col};

use crate::{App, Route};

/// Tree key of a plugin's dock in the composer's place.
pub(crate) const REPLACE_KEY: &str = "composer-replace";

/// What holds the seat on the page that shows.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) enum Seat {
    #[default]
    Composer,
    /// A plugin's dock holds it on `owner`'s page (a session or draft id). `refocus`: the
    /// keys were the composer's as the dock came or are the dock's now, and nothing else has
    /// taken them since, so the composer takes them as the dock goes.
    Dock { owner: String, refocus: bool },
}

/// Where the keys are while a dock is drawn in the seat.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Keys {
    /// With the composer the dock hides.
    Composer,
    Dock,
    /// With something else on the page.
    Elsewhere,
    Nowhere,
}

pub(crate) enum SeatEvent<'a> {
    /// A dock is drawn in the seat on `owner`'s page.
    Docked { owner: &'a str, keys: Keys },
    /// The composer is drawn on `owner`'s page.
    Freed { owner: &'a str },
    /// No page with a seat shows.
    Left,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum SeatEffect {
    None,
    FocusDock,
    FocusComposer,
}

pub(crate) fn step(state: &mut Seat, event: SeatEvent<'_>) -> SeatEffect {
    match (&*state, event) {
        (Seat::Dock { owner: held, refocus }, SeatEvent::Docked { owner, keys }) if held == owner => {
            let (refocus, effect) = match keys {
                // Something handed the hidden composer the keys again: the dock takes them back.
                Keys::Composer => (true, SeatEffect::FocusDock),
                Keys::Dock => (true, SeatEffect::None),
                Keys::Elsewhere => (false, SeatEffect::None),
                Keys::Nowhere => (*refocus, SeatEffect::None),
            };
            *state = Seat::Dock { owner: owner.to_owned(), refocus };
            effect
        }
        (_, SeatEvent::Docked { owner, keys }) => {
            *state = Seat::Dock { owner: owner.to_owned(), refocus: keys == Keys::Composer };
            SeatEffect::FocusDock
        }
        (Seat::Dock { owner: held, refocus }, SeatEvent::Freed { owner }) => {
            let back = held == owner && *refocus;
            *state = Seat::Composer;
            if back { SeatEffect::FocusComposer } else { SeatEffect::None }
        }
        (Seat::Dock { .. }, SeatEvent::Left) => {
            *state = Seat::Composer;
            SeatEffect::None
        }
        (Seat::Composer, SeatEvent::Freed { .. } | SeatEvent::Left) => SeatEffect::None,
    }
}

/// The seat's holder, and the `composer.replace` version [`poll`] last saw.
#[derive(Default)]
pub(crate) struct SeatState {
    seat: Seat,
    seen: u64,
}

/// The `composer.replace` version the last tick saw. The New session page is stamped with it,
/// so the page draws again as a plugin's dock comes and goes.
pub(crate) fn version(s: &App) -> u64 {
    s.kernel.slots.get(&COMPOSER_SEAT).seen
}

pub(crate) static COMPOSER_SEAT: Slot<SeatState> = Slot::new();

/// A dock in the composer's place: the composer's own frame, 12 from the pane's sides and
/// bottom inside `composer-dock`, as wide as the composer. `key` is the dock's tree key and
/// `dock` its face, drawn as it is.
pub(crate) fn in_composer_seat(key: &str, dock: El) -> El {
    col()
        .key(key)
        .transition(Transition::none())
        .w_full()
        .max_w(session_view::composer::composer_w())
        .child(dock)
}

/// A plugin's `composer.replace` node for the New session page, in the seat. `None` while no
/// render returns one, and the page draws its composer.
pub(crate) fn draft_dock(s: &App, p: &crate::palette::Pal) -> Option<El> {
    crate::plugin_host::ui::slots::composer_replace::node(s, p, true).map(|node| in_composer_seat(REPLACE_KEY, node))
}

/// Whether a plugin's dock holds the seat on the page that shows.
pub(crate) fn replaced(s: &App) -> bool {
    matches!(s.kernel.slots.try_untracked(&COMPOSER_SEAT), Some(SeatState { seat: Seat::Dock { .. }, .. }))
}

/// Moves the keys as a plugin's `composer.replace` dock comes and goes. Reads nothing and costs
/// nothing while no plugin has the slot; with one, a tick with no dock reads the slot's version
/// and what its renders last answered, and stops there.
pub(crate) fn poll(s: &mut App, tx: &mut Tx) -> bool {
    let ver = crate::plugin_host::ui::slots::composer_replace::version(s);
    let Some(held) = s.kernel.slots.try_untracked(&COMPOSER_SEAT) else { return false };
    if ver == 0 && held.seat == Seat::Composer {
        return false;
    }
    // What a render answers is known once the build after this change has run.
    let stale = held.seen != ver;
    if stale {
        tx.wake_after(Duration::from_millis(32));
    }
    let docked = crate::plugin_host::ui::slots::composer_replace::shown(s);
    // The usual tick once a plugin has the slot: the composer has the seat and no dock asks
    // for it, so no key moves and nothing is copied.
    if !docked && held.seat == Seat::Composer {
        if stale {
            s.kernel.slots.get_mut(&COMPOSER_SEAT).seen = ver;
        }
        return false;
    }
    let owner = match rune::Tracked::untracked(&s.route) {
        Route::Session { id, .. } | Route::Draft(id) => Some(id.clone()),
        _ => None,
    };
    let mut seat = held.seat.clone();
    let keys = if s.composer.focused {
        Keys::Composer
    } else if tx.focus_within(REPLACE_KEY) {
        Keys::Dock
    } else if tx.focused().is_some() {
        Keys::Elsewhere
    } else {
        Keys::Nowhere
    };
    let effect = step(&mut seat, match &owner {
        Some(owner) if docked => SeatEvent::Docked { owner, keys },
        Some(owner) => SeatEvent::Freed { owner },
        None => SeatEvent::Left,
    });
    if seat != held.seat {
        s.kernel.slots.get_mut(&COMPOSER_SEAT).seat = seat;
    }
    if stale {
        s.kernel.slots.get_mut(&COMPOSER_SEAT).seen = ver;
    }
    match effect {
        SeatEffect::None => false,
        SeatEffect::FocusDock => {
            s.composer.focused = false;
            if !tx.focus_within(REPLACE_KEY) {
                tx.focus_next_in(REPLACE_KEY, tx.focus_visible());
            }
            true
        }
        SeatEffect::FocusComposer => {
            // The keys go back to the prompt once it shows again, with its caret where it was:
            // a key that found nothing focused would move the caret to the end first.
            if s.has_composer() && crate::auto_focus_composer(tx) {
                s.composer.focused = true;
                tx.focus_when_shown("prompt", false);
            }
            true
        }
    }
}

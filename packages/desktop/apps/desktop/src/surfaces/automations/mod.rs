#![forbid(unsafe_code)]

pub use opencode_feature_automations::*;

mod adapter;
#[cfg(all(not(target_arch = "wasm32"), feature = "stories"))]
pub(super) mod story;

#[cfg(any(target_arch = "wasm32", feature = "stories"))]
pub(crate) use adapter::AUTOMATIONS;
pub use adapter::AutomationsFeature;

mod loading;

use crate::App;
use loading::Load;
use opencode_kernel::Slot;
use opencode_ui::palette::{Pal, kit};
use opencode_ui::widgets::button;
use rune::{El, Tx, col, text};
use rune_kit::ButtonVariant;

static LOAD: Slot<Load> = Slot::new();

pub(crate) fn page_stamp(s: &App) -> (u64, u64) {
    (s.kernel.slots.version(&adapter::AUTOMATIONS), s.kernel.slots.version(&LOAD))
}

fn poll(s: &mut App, now: f64, tx: &mut Tx) -> bool {
    let changed = source::poll(s, now, tx);
    let previous = *s.kernel.slots.untracked(&LOAD);
    let empty = s.is_automations_open() && source::projection(s).entries.is_empty();
    let next = previous.observe(now, empty && source::is_loading(s), empty && source::is_failed(s));
    if previous == next {
        return changed;
    }
    if let Load::Waiting(deadline) = next {
        tx.wake_after(std::time::Duration::from_secs_f64(deadline - now));
    }
    *s.kernel.slots.get_mut(&LOAD) = next;
    true
}

fn retry(s: &mut App, tx: &mut Tx) {
    if !s.is_automations_open() {
        return;
    }
    if !s.kernel.slots.get_mut(&LOAD).retry() {
        return;
    }
    let st = s.automations_mut();
    for srv in st.servers.values_mut() {
        if srv.rows.is_empty() && matches!(srv.phase, source::FetchPhase::Idle | source::FetchPhase::Pending
            | source::FetchPhase::PendingRevalidate | source::FetchPhase::Failed { .. }) {
            srv.endpoint_token = source::ServerState::default().endpoint_token;
            srv.commands.retain(|_, offer| *offer == source::CmdOffer::Offered);
            srv.phase = source::FetchPhase::Idle;
        }
    }
    st.poll_stamp.set(None);
    tx.instant();
    tx.wake_after(std::time::Duration::ZERO);
}

pub(crate) fn page(s: &App, p: &Pal, size: [f32; 2]) -> El {
    if *s.kernel.slots.get(&LOAD) != Load::Failed {
        return view::page(s, p, size);
    }
    col().key("automations-panel").w_full().h_full().center().gap(12.0)
        .child(text("Couldn’t load automations").role("heading").level(2).color(p.text))
        .child(text("Check the Camp server connection and try again.").color(p.muted).wrap())
        .child(button("Retry", ButtonVariant::Neutral).on_press(retry).build(&kit(p)).key("automations-retry"))
}

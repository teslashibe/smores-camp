//! The app's half of a squad's one timeline line (`agent_rows::squad`): it finds the lead's
//! helpers, draws the working ring and the pane's Hide squad or Show squad button, and moves the
//! squad pane (the squad plugin's `squad` panel) when it is pressed.

use std::hash::{DefaultHasher, Hash, Hasher};

use opencode_i18n::t;
use opencode_kernel::{KernelBuilder, Slot};
use opencode_kit::model::SessionInfo;
use rune::{El, Tx};
use rune_kit::ButtonVariant;
use session_view::palette::Pal;

use crate::App;
use crate::session::timeline::agent_rows::squad;

/// The squad pane: the squad plugin's panel in a session's side region.
const PANE: &str = "smore-openwork:squad";
/// `tab_state` of a tab that shows.
const SHOWN: u64 = 3;

/// A forced screen's sample count, found and wanted ("27 of 40 found"). Live it stays empty: the
/// lead has no way yet to report one, so a live line never shows a count.
pub(crate) static SAMPLE: Slot<Option<(u32, u32)>> = Slot::new();

/// The lead root whose pane Show squad opened into a side region that had never shown, and
/// whether a frame has laid the region out since. Until a session's region first shows, the host
/// keeps the window's width from wherever it last measured it, so `size_pane` may have worked
/// from an old window; once a frame has measured it, the pane is sized again (`refit`).
static REFIT: Slot<Option<(String, bool)>> = Slot::new();

pub(crate) fn register(builder: &mut KernelBuilder<App>) {
    builder.schedule(crate::tick::stage::REACT_SHELL, "squad.refit", |s, _, tx| refit(s, tx));
}

/// What stands in the row of lead `session`'s call that started `child`: the line on the first
/// helper's row, nothing on the others; `None` when `child` is no helper of a squad.
pub(crate) fn row(s: &App, p: &Pal, session: &str, child: Option<&str>) -> Option<El> {
    helper(s, child?)?;
    let found = squad::of(children(s, session))?;
    if Some(found.first) != child {
        return Some(squad::hidden());
    }
    let sample = s.kernel.slots.try_untracked(&SAMPLE).copied().flatten();
    let shown = s.tab_state(s.panel_root(session), PANE) == SHOWN;
    let ring = found.running.then(|| crate::view::sidebar::camp::mark(p, crate::shell::navigation::model::Status::Working).map(|(ring, _)| ring.key("squad-ring"))).flatten();
    let lead = session.to_owned();
    let toggle = crate::widgets::button(if shown { t!("rune.camp.squad.hide") } else { t!("rune.camp.squad.show") }, ButtonVariant::Ghost)
        .on_press(move |s: &mut App, tx: &mut Tx| move_pane(s, &lead, tx))
        .build(&crate::palette::kit(p))
        .key("squad-toggle")
        .expanded(shown);
    Some(squad::line(p, squad::words(&found, sample), ring, toggle))
}

/// What the line reads beyond its own call: each helper, whether it works and how it ended,
/// whether the pane shows, and a forced screen's sample count. `None` when `child` is no helper.
pub(crate) fn stamp(s: &App, session: &str, child: Option<&str>) -> Option<u64> {
    helper(s, child?)?;
    let mut h = DefaultHasher::new();
    children(s, session).for_each(|(info, busy)| (info.id.as_str(), busy, info.outcome_str()).hash(&mut h));
    (s.tab_state(s.panel_root(session), PANE), s.kernel.slots.try_untracked(&SAMPLE).copied().flatten()).hash(&mut h);
    Some(h.finish())
}

/// While a helper of lead `session` works, the helper whose call's row draws the line, so the
/// line stands in for the status of the turn that call is in.
pub(crate) fn working<'a>(s: &'a App, session: &str) -> Option<&'a str> {
    squad::of(children(s, session)).filter(|found| found.running).map(|found| found.first)
}

/// Whether `session` is a squad's helper: the squad's line and pane show it, so the activity
/// capsule over the composer leaves it out (`SubagentsHost::in_activity`).
pub(crate) fn is_helper(s: &App, session: &str) -> bool {
    helper(s, session).is_some()
}

/// `child` when it is a squad's helper.
fn helper<'a>(s: &'a App, child: &str) -> Option<&'a SessionInfo> {
    s.session_untracked(child).filter(|info| info.agent.as_str() == squad::AGENT)
}

/// Lead `session`'s helpers, each with whether it or a session below it runs now: what the
/// squad pane reads as a helper's busy state (the plugin host's `Session.busy`).
fn children<'a>(s: &'a App, session: &str) -> impl Iterator<Item = (&'a SessionInfo, bool)> {
    rune::Tracked::untracked(&s.sessions)
        .iter()
        .filter(move |x| x.parent.as_deref() == Some(session) && x.agent.as_str() == squad::AGENT)
        .map(|x| (x, s.subtree_running(&x.id)))
}

/// Hide squad shuts the pane; Show squad opens it again on the squad. Both land at once, the way
/// the header's squad button asks (`Layout.TogglePanel` with `transition: "none"`): once a pane
/// was shut, the side region's slide can stay 0 wide while its tab counts as shown. Opening the
/// side region, the pane takes its 380 as the header's button does (`Layout.ResizeSide`), and
/// again once a frame has laid the region out (`REFIT`).
fn move_pane(s: &mut App, lead: &str, tx: &mut Tx) {
    let root = s.panel_root(lead).to_owned();
    if s.tab_state(&root, PANE) == SHOWN {
        crate::panels::close_side_tab_for_session(s, &root, PANE, true, tx);
    } else {
        let closed = !s.kernel.slots.untracked(&crate::panels::SIDE).sessions.get(&root).is_some_and(|st| st.visibility.open());
        s.open_side_tab_for_session(lead, PANE, None, false, false);
        if closed {
            size_pane(s, &root);
            s.kernel.slots.insert(&REFIT, Some((root, false)));
        }
    }
    crate::panels::state::flight::cancel(s);
    tx.instant();
}

/// After Show squad opened the region (`REFIT`): the first tick notes that the pane shows, so the
/// next one sizes it from the width the frame between them measured.
fn refit(s: &mut App, tx: &mut Tx) -> bool {
    let Some((root, laid)) = s.kernel.slots.try_untracked(&REFIT).cloned().flatten() else { return false };
    if s.tab_state(&root, PANE) != SHOWN {
        s.kernel.slots.insert(&REFIT, None);
        return false;
    }
    if !laid {
        s.kernel.slots.insert(&REFIT, Some((root, true)));
        tx.wake_after(std::time::Duration::from_millis(16));
        return false;
    }
    s.kernel.slots.insert(&REFIT, None);
    size_pane(s, &root);
    tx.instant();
    true
}

/// `.oc-squadpane`: 380 beside the chat. The side region has no width of its own, so the chat
/// keeps the rest of the row, within its bounds (`Request::ResizeSide`).
fn size_pane(s: &mut App, root: &str) {
    const PANE_W: f32 = 380.0;
    let laid_w = s.kernel.slots.untracked(&crate::panels::SIDE).laid_w.get();
    if laid_w <= 0.0 {
        return;
    }
    let max_chat = s.chat_width_max(laid_w);
    let chat_w = (s.session_row_available(laid_w) - PANE_W).clamp(crate::panels::width::SESSION_MIN_W.min(max_chat), max_chat);
    crate::panels::session_side_mut(s, root).session_width = Some(chat_w);
}

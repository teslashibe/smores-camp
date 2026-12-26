//! A squad's one line in its lead's timeline (`DesktopSquad`, `.oc-sqline`): it stands in the
//! place of the rows its helpers' calls would draw ("Started North Austin", "Completed South
//! Austin"), with the squad pane's Hide squad or Show squad at its end. The host finds the squad
//! and builds the ring and the button; this file decides who is in it, what the line says, and
//! lays it out.

use opencode_kit::model::SessionInfo;
use rune::{El, col, row, text};
use session_view::palette::Pal;

/// The agent a squad's helpers run as: the squad plugin sets it up (`squad.js`) and reads its
/// helpers by it (`squad_panel.js`). A child session of the lead that runs as it is a helper.
pub const AGENT: &str = "camp-member";

/// `.oc-sqline`: 10 between the ring, the words and the button.
const GAP: f32 = 10.0;
/// The thread puts 16 between the line and what stands before it; a call's row gives 10.
const ABOVE: f32 = 6.0;

/// A lead's squad as its line tells it.
pub struct Squad<'a> {
    /// The helper started first: its call's row draws the line, the others' rows nothing.
    pub first: &'a str,
    pub helpers: usize,
    /// Whether any helper is working now.
    pub running: bool,
    /// Helpers whose run failed, and helpers stopped before they finished.
    pub failed: usize,
    pub stopped: usize,
}

/// The squad among a lead's child sessions (each with whether it runs now): the children that
/// run as [`AGENT`]. `None` when none does.
pub fn of<'a>(children: impl IntoIterator<Item = (&'a SessionInfo, bool)>) -> Option<Squad<'a>> {
    let mut first: Option<&SessionInfo> = None;
    let (mut helpers, mut running, mut failed, mut stopped) = (0, false, 0, 0);
    for (info, busy) in children.into_iter().filter(|(info, _)| info.agent.as_str() == AGENT) {
        helpers += 1;
        running |= busy;
        match info.outcome_str() {
            Some("failed") if !busy => failed += 1,
            Some("interrupted") if !busy => stopped += 1,
            _ => {}
        }
        if first.is_none_or(|f| (info.created, info.id.as_str()) < (f.created, f.id.as_str())) {
            first = Some(info);
        }
    }
    first.map(|f| Squad { first: f.id.as_str(), helpers, running, failed, stopped })
}

/// What the line says: while a helper works, "Squad working" with how many helpers there are,
/// or with how many the lead has found once it says (`found`, found and wanted); after, how it
/// ended, a failed helper never counted as finished.
pub fn words(squad: &Squad<'_>, found: Option<(u32, u32)>) -> String {
    match (squad.running, found) {
        (true, Some((found, total))) => opencode_i18n::t!("rune.camp.squad.workingFound", found = found, total = total),
        (true, None) => opencode_i18n::plural!("rune.camp.squad.working", squad.helpers),
        (false, _) if squad.failed > 0 => opencode_i18n::plural!("rune.camp.squad.someFailed", squad.helpers, failed = squad.failed),
        (false, _) if squad.stopped > 0 => opencode_i18n::plural!("rune.camp.squad.stopped", squad.helpers),
        (false, _) => opencode_i18n::plural!("rune.camp.squad.finished", squad.helpers),
    }
}

/// The line: the host's ring while a helper works (`ring`), the words in the muted ink taking the
/// room left, and the host's button (`toggle`) at the end.
pub fn line(p: &Pal, said: String, ring: Option<El>, toggle: El) -> El {
    col().w_full().child(
        row()
            .key("squad-line")
            .w_full()
            .mt(ABOVE)
            .gap(GAP)
            .center_y()
            .role("group")
            .label(said.clone())
            .children(ring)
            .child(text(said).key("words").font(session_view::style::CALL_NOTE).color(p.muted).max_lines(1).truncate_fade().grow(1.0).shrink().min_w(0.0))
            .child(toggle),
    )
}

/// What the other helpers' rows hold: nothing, and out of the thread's flow, so the space a
/// call's row gives above itself adds no gap under the line.
pub fn hidden() -> El {
    col().absolute(0.0, 0.0).inert().a11y_hidden()
}
